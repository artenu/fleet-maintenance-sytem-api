# Puts the build of the current folder live in APP_DIR on the Windows office server.
# Run by .github/workflows/deploy.yml (Windows PowerShell 5.1).
# Order: check -> back up database -> migrate -> stop app -> copy files -> start app -> health check.
# Never touched in APP_DIR: .env and uploads.
$ErrorActionPreference = 'Stop'

function Fail([string]$message) {
  Write-Output "::error::$message"
  exit 1
}

function Need([string]$name) {
  $value = [Environment]::GetEnvironmentVariable($name)
  if (-not $value) { Fail "Set the variable $name" }
  return $value
}

$appDir = Need 'APP_DIR'
$backupDir = Need 'BACKUP_DIR'
$pm2App = Need 'PM2_APP'
$keepBackups = 14

# pg_dump: PG_BIN, else the newest PostgreSQL in Program Files
$pgBin = $env:PG_BIN
if (-not $pgBin) {
  $pgBin = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin' -Directory -ErrorAction SilentlyContinue |
    Sort-Object { [int]$_.Parent.Name } -Descending | Select-Object -First 1 -ExpandProperty FullName
}
$pgDump = if ($pgBin) { Join-Path $pgBin 'pg_dump.exe' } else { '' }
if (-not $pgDump -or -not (Test-Path $pgDump)) { Fail 'pg_dump.exe not found: set the variable PG_BIN' }

# pm2 of the account the runner runs as (the same one that started the app)
$pm2 = $env:PM2_PATH
if (-not $pm2) {
  $found = Get-Command pm2.cmd -ErrorAction SilentlyContinue
  $pm2 = if ($found) { $found.Source } else { Join-Path $env:APPDATA 'npm\pm2.cmd' }
}
if (-not (Test-Path $pm2)) { Fail "pm2 not found ($pm2): set the variable PM2_PATH" }

if (-not (Test-Path (Join-Path $appDir '.env'))) { Fail "$appDir\.env not found: is APP_DIR right?" }
if (-not (Test-Path 'dist\main.js')) { Fail 'dist\main.js not found: run npm run build first' }
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

# One value from the server's .env (real environment variables do not count)
function EnvValue([string]$key) {
  # no double quotes inside: Windows PowerShell 5.1 does not escape them for native programs
  $script = 'const u=require(''node:util''),f=require(''node:fs'');process.stdout.write(u.parseEnv(f.readFileSync(process.argv[1],''utf8''))[process.argv[2]]??'''')'
  return (& node -e $script (Join-Path $appDir '.env') $key)
}
$databaseUrl = EnvValue 'DATABASE_URL'
$port = EnvValue 'PORT'
if (-not $databaseUrl) { Fail "DATABASE_URL is missing in $appDir\.env" }
if (-not $port) { $port = '3001' }

Write-Output '== Back up the database'
$url = [Uri]($databaseUrl -replace '\?.*$', '')
$user, $password = $url.UserInfo -split ':', 2
$backup = Join-Path $backupDir ('fms-{0:yyyyMMdd-HHmmss}.dump' -f (Get-Date))
$env:PGPASSWORD = [Uri]::UnescapeDataString($password)
try {
  $dbPort = if ($url.Port -gt 0) { $url.Port } else { 5432 }
  & $pgDump --format=custom --file $backup --host $url.Host --port $dbPort `
    --username ([Uri]::UnescapeDataString($user)) ([Uri]::UnescapeDataString($url.AbsolutePath.TrimStart('/')))
  if ($LASTEXITCODE -ne 0) {
    Remove-Item $backup -ErrorAction SilentlyContinue
    Fail 'Backup failed, nothing was changed'
  }
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
Write-Output $backup
Get-ChildItem $backupDir -Filter 'fms-*.dump' | Sort-Object Name -Descending |
  Select-Object -Skip $keepBackups | Remove-Item

Write-Output '== Apply migrations'
$env:DATABASE_URL = $databaseUrl
& npm run db:deploy
if ($LASTEXITCODE -ne 0) { Fail "Migration failed. The app was not touched; backup: $backup" }

Write-Output '== Copy files (the app is stopped meanwhile: Windows locks files in use)'
& $pm2 stop $pm2App
$copyFailed = $false
try {
  foreach ($dir in 'dist', 'node_modules', 'prisma', 'src') {
    & robocopy $dir (Join-Path $appDir $dir) /MIR /R:3 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { $copyFailed = $true; break }
  }
  if (-not $copyFailed) {
    foreach ($file in 'package.json', 'package-lock.json', 'prisma.config.ts', 'tsconfig.json') {
      Copy-Item $file (Join-Path $appDir $file) -Force
    }
  }
} finally {
  Write-Output '== Start the app'
  & $pm2 restart $pm2App --update-env
  & $pm2 save | Out-Null
}
if ($copyFailed) { Fail "Copying $dir failed; the app was restarted on what is there. Backup: $backup" }

Write-Output '== Health check'
$health = "http://127.0.0.1:$port/api/v1/health"
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 2
  try {
    $answer = Invoke-RestMethod -Uri $health -TimeoutSec 3
    if ($answer.data.database -eq 'up' -or $answer.database -eq 'up') {
      Write-Output "Live: $health"
      exit 0
    }
  } catch {
    # not up yet
  }
}
Fail "The app does not answer on $health. Check: pm2 logs $pm2App. Backup: $backup"

#!/usr/bin/env bash
# Puts the build of the current folder live in APP_DIR. Run by .github/workflows/deploy.yml.
# Order: check → back up database → migrate → copy files → restart → health check.
# Never touched in APP_DIR: .env and uploads.
set -euo pipefail

: "${APP_DIR:?Set the variable APP_DIR}"
: "${BACKUP_DIR:?Set the variable BACKUP_DIR}"
: "${RESTART_COMMAND:?Set the variable RESTART_COMMAND}"
KEEP_BACKUPS=14

fail() {
  echo "::error::$1"
  exit 1
}

for tool in node rsync curl pg_dump; do
  command -v "$tool" >/dev/null || fail "$tool is not installed on the server"
done
[[ -f "$APP_DIR/.env" ]] || fail "$APP_DIR/.env not found: is APP_DIR right?"
[[ -f dist/main.js ]] || fail "dist/main.js not found: run npm run build first"
mkdir -p "$BACKUP_DIR"

# Reads one value from the server's .env (real environment variables do not count).
env_value() {
  node -e '
    const { parseEnv } = require("node:util");
    const { readFileSync } = require("node:fs");
    const [file, key] = process.argv.slice(1);
    process.stdout.write(parseEnv(readFileSync(file, "utf8"))[key] ?? "");
  ' "$APP_DIR/.env" "$1"
}

DATABASE_URL="$(env_value DATABASE_URL)"
PORT="$(env_value PORT)"
[[ -n "$DATABASE_URL" ]] || fail "DATABASE_URL is missing in $APP_DIR/.env"
export DATABASE_URL

echo "== Back up the database"
backup="$BACKUP_DIR/fms-$(date +%Y%m%d-%H%M%S).dump"
# pg_dump does not know Prisma's ?schema=; the URL goes through the environment, not the process list
umask 077
PGDATABASE="${DATABASE_URL%%\?*}" node -e '
  const { spawnSync } = require("node:child_process");
  const url = new URL(process.env.PGDATABASE);
  const env = {
    ...process.env,
    PGHOST: url.hostname,
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
  };
  const args = ["--format=custom", "--file", process.argv[1]];
  process.exit(spawnSync("pg_dump", args, { env, stdio: "inherit" }).status ?? 1);
' "$backup" || { rm -f "$backup"; fail "Backup failed, nothing was changed"; }
echo "$backup"
find "$BACKUP_DIR" -maxdepth 1 -name 'fms-*.dump' | sort -r | tail -n +$((KEEP_BACKUPS + 1)) |
  while IFS= read -r old; do rm -f -- "$old"; done

echo "== Apply migrations"
npm run db:deploy

echo "== Copy files"
umask 022
for dir in dist node_modules prisma src; do
  rsync -a --delete "$dir/" "$APP_DIR/$dir/"
done
rsync -a package.json package-lock.json prisma.config.ts tsconfig.json "$APP_DIR/"

echo "== Restart"
(cd "$APP_DIR" && bash -c "$RESTART_COMMAND")

echo "== Health check"
url="http://127.0.0.1:${PORT:-3001}/api/v1/health"
for _ in $(seq 1 30); do
  sleep 2
  if curl -fsS --max-time 3 "$url" 2>/dev/null | grep -q '"database":"up"'; then
    echo "Live: $url"
    exit 0
  fi
done
fail "The app does not answer on $url. Check its log; backup: $backup"

import { execSync } from 'node:child_process';
import { resolveTestDatabaseUrl } from './test-database-url.js';

/** Applies all migrations to the fms_test database before the e2e run. */
export default function setup(): void {
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: resolveTestDatabaseUrl() },
  });
}

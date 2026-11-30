import { config as loadDotenv } from 'dotenv';

/**
 * URL of the e2e database: TEST_DATABASE_URL, or the dev DATABASE_URL with the
 * database name swapped to `fms_test`. Throws if it would point anywhere else,
 * so tests can never truncate development or production data.
 */
export function resolveTestDatabaseUrl(): string {
  const devEnv = loadDotenv({ quiet: true }).parsed ?? {};
  const base = process.env.TEST_DATABASE_URL ?? devEnv.DATABASE_URL ?? '';
  const url = base.replace(/\/[^/?]+(\?|$)/, '/fms_test$1');
  if (!/\/fms_test(\?|$)/.test(url)) {
    throw new Error('E2E tests must use a database named fms_test');
  }
  return url;
}

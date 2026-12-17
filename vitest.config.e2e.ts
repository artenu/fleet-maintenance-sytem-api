import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { resolveTestDatabaseUrl } from './test/test-database-url.js';

// E2E tests run against a separate database (fms_test), never fms_dev.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // one shared test database: run files one after another
    fileParallelism: false,
    globalSetup: ['./test/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: resolveTestDatabaseUrl(),
      CORS_ORIGINS: 'http://localhost:5174',
      JWT_ACCESS_SECRET: 'test-access-secret-at-least-32-characters-long',
      JWT_ACCESS_TTL_SECONDS: '900',
      JWT_REFRESH_TTL_DAYS: '7',
      UPLOAD_DIR: join(tmpdir(), 'fms-e2e-uploads'),
      MAX_UPLOAD_MB: '1',
      // never call the real ATMS from a test, even if .env has a key
      ATMS_API_KEY: '',
    },
  },
});

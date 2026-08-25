import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrationsPath = path.join(import.meta.dirname, 'migrations');
      const migrations = await readD1Migrations(migrationsPath);
      return {
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            TEST_MIGRATIONS_0001: migrations.slice(0, 1),
            BOOTSTRAP_TOKEN: 'test-bootstrap-token',
            IP_HASH_PEPPER: 'test-ip-pepper',
          },
          d1Databases: ['DB', 'MIGRATION_FRESH', 'MIGRATION_INCR'],
          assets: {
            directory: path.join(import.meta.dirname, 'tests/fixtures/spa'),
            binding: 'ASSETS',
          },
        },
      };
    }),
  ],
  test: {
    include: ['tests/integration/**/*.test.ts'],
    globalSetup: ['./tests/integration/ensure-assets.ts'],
    setupFiles: ['./tests/integration/apply-migrations.ts'],
    reporters: ['default'],
  },
});

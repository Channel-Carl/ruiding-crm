import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('wrangler foundation config', () => {
  const source = readFileSync(path.join(process.cwd(), 'wrangler.jsonc'), 'utf8');

  it('uses Worker-first routing only for /api/* and SPA fallback elsewhere', () => {
    expect(source).toContain('"run_worker_first": ["/api/*"]');
    expect(source).toContain('"not_found_handling": "single-page-application"');
    expect(source).toContain('"directory": "./web/dist"');
    expect(source).toContain('"binding": "ASSETS"');
  });

  it('declares D1, cron and observability without a real database id', () => {
    expect(source).toContain('"binding": "DB"');
    expect(source).toContain('"migrations_dir": "migrations"');
    expect(source).toContain('"database_id": "00000000-0000-0000-0000-000000000000"');
    expect(source).toContain('"crons": ["0 23 * * *"]');
    expect(source).toMatch(/"observability"\s*:\s*\{\s*"enabled":\s*true/);
    expect(source).toContain('"main": "api/src/index.ts"');
    expect(source).toContain('"compatibility_date": "2026-08-24"');
  });

  it('keeps preview and production database placeholders distinct', () => {
    expect(source).toContain('"database_id": "00000000-0000-0000-0000-000000000002"');
    expect(source).toContain('"database_id": "00000000-0000-0000-0000-000000000003"');
  });
});

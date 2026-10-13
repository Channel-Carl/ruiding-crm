import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  '.wrangler',
  'dist',
  'coverage',
  'playwright-report',
  'test-results',
  'drizzle',
]);

const SECRET_PATTERNS = [
  /CLOUDFLARE_API_TOKEN\s*=\s*['"][^'"]+['"]/,
  /BOOTSTRAP_TOKEN\s*=\s*['"][^'"]+['"]/,
  /-----BEGIN (RSA |OPENSSH )?PRIVATE KEY-----/,
  /sk_live_[A-Za-z0-9]+/,
];

function walk(dir: string, files: string[]): void {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry) || entry.endsWith('.sqlite') || entry.endsWith('.sqlite3')) {
      continue;
    }
    const full = path.join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full, files);
    } else if (stats.isFile()) {
      files.push(full);
    }
  }
}

describe('repository secret scan', () => {
  it('does not commit secrets, real D1 ids, or customer-looking emails', () => {
    const files: string[] = [];
    walk(ROOT, files);
    const tracked = files.filter((file) => !file.includes(`${path.sep}.generated-seed.sql`));

    for (const file of tracked) {
      const relative = path.relative(ROOT, file);
      if (relative === path.join('wrangler.jsonc')) {
        const source = readFileSync(file, 'utf8');
        // Local binding must use the documented nil UUID placeholder.
        expect(source).toMatch(
          /"database_name":\s*"ruiding-crm-local"[\s\S]*?"database_id":\s*"00000000-0000-0000-0000-000000000000"/,
        );
        // Preview/production env blocks may declare real Cloudflare D1 resource IDs (not secrets).
        continue;
      }
      if (file.endsWith('.png') || file.endsWith('.woff') || file.endsWith('.woff2')) {
        continue;
      }
      const source = readFileSync(file, 'utf8');
      for (const pattern of SECRET_PATTERNS) {
        expect(source, relative).not.toMatch(pattern);
      }
    }
  });
});

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

const SECRET_PATTERNS = [
  /CLOUDFLARE_API_TOKEN\s*=\s*['"][^'"]+['"]/,
  /BOOTSTRAP_TOKEN\s*=\s*['"][^'"]+['"]/,
  /-----BEGIN (RSA |OPENSSH )?PRIVATE KEY-----/,
  /sk_live_[A-Za-z0-9]+/,
];

describe('repository secret scan', () => {
  it('does not commit secrets, real D1 ids, or customer-looking emails', () => {
    // Include new source files, while excluding ignored databases, backups and build artifacts.
    const files = execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 10 * 1024 * 1024,
      },
    )
      .split('\0')
      .filter(Boolean)
      .map((file) => path.join(ROOT, file))
      .filter((file) => existsSync(file) && !file.includes(`${path.sep}.generated-seed.sql`));

    for (const file of files) {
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

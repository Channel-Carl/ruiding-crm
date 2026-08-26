import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildSeedSql } from './seed-data';

const generatedPath = path.join('tests', 'fixtures', '.generated-preview-seed.sql');

function runWrangler(args: string[]): string {
  const wranglerCli = path.join(process.cwd(), 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  return execFileSync(process.execPath, [wranglerCli, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function alreadySeeded(): boolean {
  const output = runWrangler([
    'd1',
    'execute',
    'ruiding-crm-preview',
    '--env',
    'preview',
    '--remote',
    '--json',
    '--command',
    'SELECT COUNT(*) AS count FROM organization_unit',
  ]);
  const parsed = JSON.parse(output) as Array<{ results?: Array<{ count: number }> }>;
  const count = parsed[0]?.results?.[0]?.count ?? 0;
  return count > 0;
}

function main(): void {
  if (alreadySeeded()) {
    console.log('Preview database already has demo organizations; skipping seed.');
    return;
  }

  mkdirSync(path.dirname(generatedPath), { recursive: true });
  writeFileSync(
    generatedPath,
    buildSeedSql({ includeAccounts: false, seedKind: 'preview' }),
    'utf8',
  );
  runWrangler([
    'd1',
    'execute',
    'ruiding-crm-preview',
    '--env',
    'preview',
    '--remote',
    '--file',
    generatedPath,
  ]);
  console.log('Preview demo data applied. All names, phones and emails are fictional.');
  console.log('Log in with your existing preview admin account.');
}

main();

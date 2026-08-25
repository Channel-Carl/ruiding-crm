import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildSeedSql } from './seed-data';
import { LOCAL_SEED_PASSWORD } from './password';

const generatedPath = path.join('tests', 'fixtures', '.generated-seed.sql');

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
    'ruiding-crm-local',
    '--local',
    '--json',
    '--command',
    'SELECT COUNT(*) AS count FROM account',
  ]);
  const parsed = JSON.parse(output) as Array<{ results?: Array<{ count: number }> }>;
  const count = parsed[0]?.results?.[0]?.count ?? 0;
  return count > 0;
}

function main(): void {
  if (alreadySeeded()) {
    console.log('Local database already has accounts; skipping seed.');
    return;
  }

  mkdirSync(path.dirname(generatedPath), { recursive: true });
  writeFileSync(generatedPath, buildSeedSql(), 'utf8');
  runWrangler([
    'd1',
    'execute',
    'ruiding-crm-local',
    '--local',
    '--file',
    generatedPath,
  ]);
  console.log('Local seed applied. All names, phones and emails are fictional.');
  console.log(`Admin username: admin / password: ${LOCAL_SEED_PASSWORD}`);
}

main();

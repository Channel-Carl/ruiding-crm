import { spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const persist = path.join('tests', 'e2e', '.persist');
rmSync(persist, { recursive: true, force: true });
mkdirSync(persist, { recursive: true });

const token = process.env.E2E_BOOTSTRAP_TOKEN || 'e2e-bootstrap-token';
const origin = 'http://127.0.0.1:8788';
const env = { ...process.env, BOOTSTRAP_TOKEN: token };

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('pnpm', args, { stdio: 'inherit', env, shell: true });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`command failed: pnpm ${args.join(' ')} (${code})`));
    });
  });
}

await run(['build']);
await run([
  'exec',
  'wrangler',
  'd1',
  'migrations',
  'apply',
  'ruiding-crm-local',
  '--local',
  `--persist-to=${persist}`,
]);

const child = spawn(
  'pnpm',
  [
    'exec',
    'wrangler',
    'dev',
    '--port',
    '8788',
    '--ip',
    '127.0.0.1',
    `--persist-to=${persist}`,
    '--var',
    `BOOTSTRAP_TOKEN:${token}`,
    '--var',
    `APP_ORIGIN:${origin}`,
  ],
  { stdio: 'inherit', env, shell: true },
);

child.on('exit', (code) => {
  process.exit(code ?? 1);
});

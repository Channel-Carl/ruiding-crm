import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

export const origin = 'https://preview.crm.reading.trade';
const directory = join(
  process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
  'RuidingAcquisitionMcp',
);
const file = join(directory, 'preview.dpapi');

function powershell(script, input) {
  if (process.platform !== 'win32') throw new Error('本机凭据存储需要Windows当前用户DPAPI');
  return execFileSync(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    { input, encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['pipe', 'pipe', 'pipe'] },
  ).trim();
}

export function protectCredential(text) {
  return powershell(
    "[void][Reflection.Assembly]::LoadWithPartialName('System.Security'); $bytes=[Text.Encoding]::UTF8.GetBytes([Console]::In.ReadToEnd()); [Console]::Write([Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))",
    text,
  );
}

export function unprotectCredential(text) {
  return powershell(
    "[void][Reflection.Assembly]::LoadWithPartialName('System.Security'); $bytes=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)))",
    text,
  );
}

export function saveCredential(credential) {
  if (
    credential.origin !== origin ||
    !/^rd_acqmcp_[A-Za-z0-9_-]{40,}$/.test(credential.token) ||
    !Number.isFinite(Date.parse(credential.expiresAt)) ||
    Date.parse(credential.expiresAt) <= Date.now()
  )
    throw new Error('授权回执格式或目标环境不正确');
  const encrypted = protectCredential(JSON.stringify(credential));
  mkdirSync(directory, { recursive: true });
  writeFileSync(file, encrypted, { encoding: 'utf8', mode: 0o600 });
}

export function loadCredential() {
  if (!existsSync(file)) throw new Error('尚未连接CRM，请先运行本机授权命令并在CRM确认连接');
  const decoded = unprotectCredential(readFileSync(file, 'utf8'));
  const credential = JSON.parse(decoded);
  if (
    credential.origin !== origin ||
    !Number.isFinite(Date.parse(credential.expiresAt)) ||
    Date.parse(credential.expiresAt) <= Date.now()
  )
    throw new Error('CRM本机授权已过期，请重新连接');
  return credential;
}

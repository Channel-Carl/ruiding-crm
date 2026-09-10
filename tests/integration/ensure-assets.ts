import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export default function ensureAssets(): void {
  const distDir = path.join(process.cwd(), 'web', 'dist');
  mkdirSync(distDir, { recursive: true });
  const indexFile = path.join(distDir, 'index.html');
  if (!existsSync(indexFile)) {
    writeFileSync(
      indexFile,
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><title>CRM</title></head><body><div id="app">CRM</div></body></html>\n',
      { flag: 'w' },
    );
  }
}

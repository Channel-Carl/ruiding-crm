import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { origin, saveCredential } from './vault.mjs';
import { fileURLToPath } from 'node:url';

export function createAuthorizationReceiver(nonce, save = saveCredential) {
  let connected = false;
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && ['/bridge', '/bridge.js'].includes(req.url)) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      );
      if (req.url === '/bridge') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(
          '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>瑞顶本机MCP连接</title><h2>正在连接本机MCP</h2><p id="status">授权信息只在浏览器窗口与本机程序之间传递。</p><script src="/bridge.js"></script></html>',
        );
      } else {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.end(`const origin=${JSON.stringify(origin)},pairingCode=${JSON.stringify(nonce)};
        window.addEventListener('message',async(event)=>{
          if(event.origin!==origin||event.source!==window.opener||event.data?.type!=='credential'||event.data?.pairingCode!==pairingCode)return;
          try{
            const r=await fetch('/connect',{method:'POST',headers:{'Content-Type':'application/json','X-Ruiding-Pairing':pairingCode},body:JSON.stringify(event.data.credential)});
            if(!r.ok)throw new Error('保存失败');const saved=await r.json();
            document.getElementById('status').textContent='连接成功，可以关闭此窗口。';
            window.opener.postMessage({type:'connected',pairingCode,...saved},origin);
          }catch{document.getElementById('status').textContent='连接未完成，请重试。';window.opener.postMessage({type:'connected',pairingCode,error:true},origin);}
        });
        window.opener?.postMessage({type:'ready',pairingCode},origin);`);
      }
      return;
    }
    const localOrigin = `http://127.0.0.1:${server.address().port}`;
    if (req.headers.origin !== localOrigin || req.url !== '/connect') {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST' || req.headers['x-ruiding-pairing'] !== nonce || connected) {
      res.writeHead(403).end();
      return;
    }
    let text = '';
    try {
      for await (const data of req) {
        text += data.toString('utf8');
        if (Buffer.byteLength(text) > 16384) throw new Error('授权回执过大');
      }
      const credential = JSON.parse(text);
      save({ ...credential, origin });
      connected = true;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ connected: true, expiresAt: credential.expiresAt }));
      console.error(
        'CRM本机连接成功；凭据已用Windows当前用户DPAPI加密保存，Codex和Antigravity可共用。',
      );
      setTimeout(() => server.close(), 300);
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: '本机授权保存失败，未返回凭据内容，请重新连接' }));
    }
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const nonce = randomBytes(32).toString('hex');
  const server = createAuthorizationReceiver(nonce);
  const timeout = setTimeout(
    () => {
      console.error('连接等待已超时，请重新运行授权命令');
      server.close();
      process.exitCode = 1;
    },
    10 * 60 * 1000,
  );
  server.on('close', () => clearTimeout(timeout));
  server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    const url = `${origin}/acquisition?mcp_port=${port}#mcp-pairing=${nonce}`;
    // No token or pairing nonce is printed to the agent/terminal.
    console.error('请在已打开的Preview获客页面确认“连接本机MCP”；有效期7天。');
    execFile(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${url}'`],
      { windowsHide: true },
      (error) => {
        if (error) console.error('浏览器打开失败，请重新执行本机授权命令');
      },
    );
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadResult, uploadResult, CrmError } from '../client.mjs';
import { createAuthorizationReceiver } from '../authorize.mjs';
import { protectCredential, unprotectCredential } from '../vault.mjs';

test('Windows native credential protection round-trips without PowerShell module autoload', () => {
  if (process.platform !== 'win32') return;
  const fixture = JSON.stringify({ fixture: 'not-a-real-credential', value: 123 });
  const encrypted = protectCredential(fixture);
  assert.ok(!encrypted.includes(fixture));
  assert.equal(unprotectCredential(encrypted), fixture);
});

test('authorization uses a same-origin popup receiver and rejects foreign origins or wrong nonce', async () => {
  const nonce = 'a'.repeat(64);
  let saved;
  const server = createAuthorizationReceiver(nonce, (credential) => {
    saved = credential;
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const local = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(local + '/bridge');
    assert.equal(page.status, 200);
    assert.ok(page.headers.get('content-security-policy').includes("connect-src 'self'"));
    const script = await (await fetch(local + '/bridge.js')).text();
    assert.ok(script.includes('window.opener'));
    const post = (origin, code) =>
      fetch(local + '/connect', {
        method: 'POST',
        headers: { Origin: origin, 'X-Ruiding-Pairing': code, 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'offline-fixture' }),
      });
    assert.equal((await post('https://foreign.example', nonce)).status, 403);
    assert.equal((await post(local, 'wrong')).status, 403);
    const accepted = await post(local, nonce);
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { connected: true });
    assert.equal(saved.origin, 'https://preview.crm.reading.trade');
    assert.equal((await post(local, nonce)).status, 403);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('file access stays in the allowed root and enforces JSON and size boundaries', () => {
  const folder = mkdtempSync(join(tmpdir(), 'rd-mcp-path-'));
  const allowed = join(folder, 'allowed');
  mkdirSync(allowed);
  const file = join(allowed, 'result.json');
  writeFileSync(file, '{}');
  assert.equal(loadResult(file, allowed).text, '{}');
  writeFileSync(join(folder, 'secret.json'), '{}');
  assert.throws(() => loadResult(join(folder, 'secret.json'), allowed), /只允许/);
  writeFileSync(join(allowed, 'secret.txt'), '{}');
  assert.throws(() => loadResult(join(allowed, 'secret.txt'), allowed), /只允许/);
  writeFileSync(file, ' '.repeat(4 * 1024 * 1024 + 1));
  assert.throws(() => loadResult(file, allowed), /4MiB/);
});

const id = '07af8d86-5670-452b-836f-3121963f47c8';
const validation = {
  requestId: id,
  sha256: 'a'.repeat(64),
  gaps: [{ group: 'test', gaps: ['未复核'] }],
};
const envelope = {
  requestId: 'req-test',
  data: {
    id: 1,
    requestId: id,
    sha256: validation.sha256,
    status: 'partial',
    duplicate: false,
    candidates: 0,
    gaps: [{ group: 'test', items: ['未复核'] }],
  },
};
const file = () => ({
  path: join(mkdtempSync(join(tmpdir(), 'rd-mcp-upload-')), 'result.json'),
  text: '{}',
});

test('partial is committed success with a local receipt', async () => {
  const source = file();
  let calls = 0;
  const result = await uploadResult(source, validation, async () => {
    calls++;
    return envelope;
  });
  assert.equal(calls, 1);
  assert.equal(result.uploadStatus, 'saved');
  assert.equal(result.status, 'partial');
  assert.equal(
    JSON.parse(readFileSync(source.path.replace('.json', '.上传回执.json'), 'utf8')).sha256,
    validation.sha256,
  );
});
test('a lost response queries the same research ID without a second POST', async () => {
  const calls = [];
  const result = await uploadResult(file(), validation, async (path, opts) => {
    calls.push([path, opts?.method]);
    if (calls.length === 1) throw new TypeError('offline');
    return envelope;
  });
  assert.equal(result.uploadStatus, 'saved');
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], `/api/v1/acquisition/uploads/${id}`);
  assert.equal(calls[1][1], undefined);
});
test('unknown is distinct from rejection and does not generate a new study ID', async () => {
  const unknown = await uploadResult(file(), validation, async () => {
    throw new TypeError('offline');
  });
  assert.equal(unknown.uploadStatus, 'unknown');
  assert.equal(unknown.researchRequestId, id);
  let calls = 0;
  await assert.rejects(
    uploadResult(file(), validation, async () => {
      calls++;
      throw new CrmError('invalid', 422);
    }),
    /invalid/,
  );
  assert.equal(calls, 1);
});
test('mismatched receipt content never counts as saved', async () => {
  await assert.rejects(
    uploadResult(file(), validation, async () => ({
      ...envelope,
      data: { ...envelope.data, sha256: 'b'.repeat(64) },
    })),
    /不一致/,
  );
});
test('the stdio MCP exposes the intended tools, marks inventory read-only, and rejects forbidden files', async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../server.mjs', import.meta.url))],
    stderr: 'pipe',
  });
  const client = new Client({ name: 'offline-regression', version: '1.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name).sort(),
      [
        'check_acquisition_file',
        'get_connection_status',
        'get_inventory_focus',
        'validate_acquisition_file',
        'upload_acquisition_file',
        'get_acquisition_upload',
      ].sort(),
    );
    assert.equal(tools.find((t) => t.name === 'get_inventory_focus').annotations.readOnlyHint, true);
    assert.equal(tools.find((t) => t.name === 'check_acquisition_file').annotations.readOnlyHint, true);
    const response = await client.callTool({
      name: 'validate_acquisition_file',
      arguments: { file_path: 'C:/Windows/win.ini' },
    });
    assert.equal(response.isError, true);
    assert.ok(!JSON.stringify(response).includes('rd_acqmcp_'));
  } finally {
    await client.close();
  }
});

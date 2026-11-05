// Acceptance runner: launches the exact commands read from the two client configurations.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const project = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const configs = JSON.parse(
  readFileSync(
    resolve(project, '.context/acquisition-mcp-20261105/client-launch-configs.json'),
    'utf8',
  ),
);
const reports = [];
const data = (response) => {
  if (response.isError) throw new Error(response.content.map((c) => c.text ?? '').join('\n'));
  return response.structuredContent ?? JSON.parse(response.content[0].text);
};
for (const [name, config] of Object.entries(configs)) {
  const transport = new StdioClientTransport({ ...config, stderr: 'pipe' });
  const client = new Client({ name: `${name}-config-acceptance`, version: '1.0.0' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const status = await client.callTool({ name: 'get_connection_status', arguments: {} });
    const report = {
      client: name,
      initialized: true,
      tools: tools.map((t) => t.name),
      authorized: !status.isError,
    };
    if (process.argv[2]) {
      const validation = data(
        await client.callTool({
          name: 'validate_acquisition_file',
          arguments: { file_path: process.argv[2] },
        }),
      );
      const saved = data(
        await client.callTool({
          name: 'upload_acquisition_file',
          arguments: { file_path: process.argv[2] },
        }),
      );
      if (
        !['saved', 'already_saved'].includes(saved.uploadStatus) ||
        saved.sha256 !== validation.sha256
      )
        throw new Error('上传验收未获得匹配回执');
      const receipt = data(
        await client.callTool({
          name: 'get_acquisition_upload',
          arguments: { request_id: validation.requestId },
        }),
      );
      if (receipt.data.sha256 !== validation.sha256) throw new Error('查回回执与文件不一致');
      Object.assign(report, {
        uploadStatus: saved.uploadStatus,
        runId: saved.id,
        requestId: saved.requestId,
        candidates: saved.candidates,
        researchStatus: saved.status,
        sha256: saved.sha256,
        lookupMatched: true,
      });
    }
    reports.push(report);
  } finally {
    await client.close();
  }
}
writeFileSync(
  resolve(project, '.context/acquisition-mcp-20261105/client-acceptance.json'),
  JSON.stringify(reports, null, 2),
);
console.log(JSON.stringify(reports, null, 2));

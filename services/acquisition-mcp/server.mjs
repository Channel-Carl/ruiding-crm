import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { loadCredential, origin } from './vault.mjs';
import { loadResult, validateResult, uploadResult, crmRequest } from './client.mjs';

const server = new McpServer({ name: 'ruiding-acquisition', version: '1.0.0' });
const file = { file_path: z.string().min(1).describe('客户拓展研究目录内成果JSON的绝对路径') };
const result = (data) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
});
const run = (fn) => async (args) => {
  try {
    return result(await fn(args));
  } catch (error) {
    return {
      isError: true,
      content: [{ type: 'text', text: error instanceof Error ? error.message : '工具执行失败' }],
    };
  }
};

server.registerTool(
  'get_connection_status',
  {
    description: '检查本机CRM授权与目标环境；不返回凭据',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  },
  run(async () => {
    const credential = loadCredential();
    await crmRequest('/api/v1/acquisition/research-pack', { credential });
    return {
      ready: true,
      environment: 'preview',
      origin,
      expiresAt: credential.expiresAt,
      note: '已通过CRM管理员接口验证；停用账号、撤销会话或取消管理员身份后无法上传',
    };
  }),
);
server.registerTool(
  'validate_acquisition_file',
  {
    description: '按CRM同一规则离线校验成果，返回实际缺口；不会上传',
    inputSchema: file,
    annotations: { readOnlyHint: true },
  },
  run(({ file_path }) => validateResult(loadResult(file_path))),
);
server.registerTool(
  'upload_acquisition_file',
  {
    description:
      '校验后通过CRM业务接口上传公开获客成果；整批保存后返回回执，超时先查回，partial是已保存且有研究缺口。须有用户本轮上传授权。',
    inputSchema: file,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  run(async ({ file_path }) => {
    const file = loadResult(file_path);
    return uploadResult(file, validateResult(file));
  }),
);
server.registerTool(
  'get_acquisition_upload',
  {
    description: '按研究requestId查回CRM保存回执；无记录或错误时不据此推断原上传一定失败',
    inputSchema: { request_id: z.uuid() },
    annotations: { readOnlyHint: true },
  },
  run(async ({ request_id }) => ({
    environment: 'preview',
    ...(await crmRequest(`/api/v1/acquisition/uploads/${request_id}`)),
  })),
);

await server.connect(new StdioServerTransport());

import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';

async function fetchWorker(path: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`http://example.com${path}`), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

describe('API 404 envelope', () => {
  it('returns a unified JSON 404 for unknown /api routes', async () => {
    const response = await fetchWorker('/api/v1/does-not-exist');
    expect(response.status).toBe(404);
    const body = (await response.json()) as {
      error: { code: string; message: string };
      requestId: string;
    };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.message).toBe('找不到这个页面，请返回首页或刷新后再试');
    expect(body.requestId).toMatch(/^req_/);
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  it('returns JSON 404 for unknown /api prefixes outside v1', async () => {
    const response = await fetchWorker('/api/unknown-root');
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('NOT_FOUND');
  });
});

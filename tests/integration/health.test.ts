import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../../api/src/index';
import { checkDatabase } from '../../api/src/modules/system/health.service';

async function fetchWorker(path: string): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(`http://example.com${path}`), env, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

describe('GET /api/v1/health', () => {
  it('returns reachable database without version or environment identifiers', async () => {
    const response = await fetchWorker('/api/v1/health');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(response.headers.get('x-request-id')).toMatch(/^req_/);

    const body = (await response.json()) as {
      data: Record<string, unknown>;
      requestId: string;
    };
    expect(body.data).toEqual({
      status: 'ok',
      database: 'reachable',
    });
    expect(body.data).not.toHaveProperty('version');
    expect(body.data).not.toHaveProperty('environment');
    expect(JSON.stringify(body)).not.toContain('password');
    expect(JSON.stringify(body)).not.toContain('token');
    expect(JSON.stringify(body)).not.toContain('sqlite');
  });

  it('returns a non-leaking error when the database is unavailable', async () => {
    const fakeDb = {
      prepare() {
        return {
          first: async () => {
            throw new Error('SQLITE_ERROR: file is not a database at /secret/prod.sqlite');
          },
        };
      },
    } as unknown as D1Database;

    await expect(checkDatabase(fakeDb)).resolves.toBe(false);

    const ctx = createExecutionContext();
    const brokenEnv = { ...env, DB: fakeDb };
    const response = await worker.fetch(
      new Request('http://example.com/api/v1/health'),
      brokenEnv,
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(response.status).toBe(503);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('DATABASE_UNAVAILABLE');
    expect(body.error.message).toBe('数据库暂时连不上，请稍后刷新再试');
    expect(JSON.stringify(body)).not.toContain('/secret');
    expect(JSON.stringify(body)).not.toContain('SQLITE');
  });
});

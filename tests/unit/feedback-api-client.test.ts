import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('element-plus', () => ({ ElMessage: vi.fn() }));
import { apiRequest, ApiClientError } from '../../web/src/api/client';
import { setTraceAccount, traceSnapshot } from '../../web/src/lib/feedback-trace';
beforeEach(() => {
  setTraceAccount(null);
  setTraceAccount(1);
});
afterEach(() => {
  vi.unstubAllGlobals();
});
describe('API error diagnostics preserve business errors', () => {
  it('network and non-json failures are recorded without replacing the original exception', async () => {
    const network = new TypeError('PRIVATE_NETWORK_BODY');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(network));
    await expect(apiRequest('/api/v1/contracts?private=123')).rejects.toBe(network);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('PRIVATE_HTML', { status: 502, headers: { 'X-Request-Id': 'req_html' } }),
        ),
    );
    await expect(apiRequest('/api/v1/contracts/777')).rejects.toThrow();
    const raw = JSON.stringify(traceSnapshot());
    expect(raw).not.toMatch(/PRIVATE|777|123/);
    expect(raw).toContain('req_html');
  });
  it('records the existing error code/requestId and does not manufacture IDs or log aborted requests', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: { code: 'STALE_WRITE', message: 'PRIVATE_ERROR_BODY' },
            requestId: 'req_contract',
          }),
          { status: 409 },
        ),
      ),
    );
    await expect(apiRequest('/api/v1/contracts/33')).rejects.toBeInstanceOf(ApiClientError);
    const before = traceSnapshot();
    expect(before.events).toHaveLength(1);
    expect(JSON.stringify(before)).toContain('req_contract');
    expect(JSON.stringify(before)).not.toContain('PRIVATE');
    const abort = new DOMException('aborted', 'AbortError');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(abort));
    await expect(apiRequest('/api/v1/contracts')).rejects.toBe(abort);
    expect(traceSnapshot()).toEqual(before);
  });
});

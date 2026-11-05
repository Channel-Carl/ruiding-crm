import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { AcquisitionUpload } from '@ruiding/shared';
import { acquisitionUpload, connectLocalAcquisitionMcp } from '../../web/src/api/acquisition';
import { apiRequest, ApiClientError } from '../../web/src/api/client';

vi.mock('../../web/src/api/client', () => ({
  apiRequest: vi.fn(),
  buildQuery: vi.fn(),
  ApiClientError: class extends Error {
    constructor(
      public status: number,
      envelope: { error: { message: string } },
    ) {
      super(envelope.error.message);
    }
  },
}));
const request = vi.mocked(apiRequest);
const body = { requestId: 'c56a312c-a702-4262-a9cd-59f2f7702c8c' } as AcquisitionUpload;
const receipt = {
  id: 1,
  requestId: body.requestId,
  status: 'partial',
  candidates: 2,
  gaps: [{ group: 'test', items: ['未读原文'] }],
  duplicate: false,
};
beforeEach(() => {
  request.mockReset();
});
describe('acquisition upload response recovery', () => {
  it('returns saved partial as success without querying Cloudflare or retrying the write', async () => {
    request.mockResolvedValueOnce(receipt);
    expect(await acquisitionUpload(body)).toEqual(receipt);
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('recovers a lost response by the same research ID', async () => {
    request.mockRejectedValueOnce(new TypeError('network lost')).mockResolvedValueOnce(receipt);
    expect(await acquisitionUpload(body)).toEqual(receipt);
    expect(request.mock.calls[1]![0]).toBe(`/api/v1/acquisition/uploads/${body.requestId}`);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('keeps the outcome unknown when both upload and lookup fail', async () => {
    request.mockRejectedValue(new TypeError('offline'));
    const outcome = await acquisitionUpload(body).catch((error: Error) => error);
    expect((outcome as Error).message).toContain('暂时无法确认');
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('preserves a definite validation error without lookup or new request ID', async () => {
    const error = new ApiClientError(422, {
      error: { code: 'VALIDATION_ERROR', message: '无效引用' },
      requestId: 'req_test',
    });
    request.mockRejectedValueOnce(error);
    await expect(acquisitionUpload(body)).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe('local MCP browser handoff', () => {
  it('uses only the CRM API and postMessage, without cross-origin fetch or credentials in URLs', async () => {
    const listeners = new Set<(event: unknown) => void>();
    const code = 'a'.repeat(64);
    const local = 'http://127.0.0.1:43210';
    const credential = { token: 'offline-only', expiresAt: '2099-01-01', accountId: 1 };
    let opened = '';
    let posted: unknown;
    const popup = {
      postMessage: (message: unknown, target: string) => {
        posted = message;
        expect(target).toBe(local);
        for (const fn of listeners)
          fn({
            origin: local,
            source: popup,
            data: {
              type: 'connected',
              pairingCode: code,
              connected: true,
              expiresAt: credential.expiresAt,
            },
          });
      },
    };
    vi.stubGlobal('window', {
      open: (url: string) => {
        opened = url;
        queueMicrotask(() => {
          for (const fn of listeners)
            fn({ origin: local, source: popup, data: { type: 'ready', pairingCode: code } });
        });
        return popup;
      },
      addEventListener: (_type: string, fn: (e: unknown) => void) => listeners.add(fn),
      removeEventListener: (_type: string, fn: (e: unknown) => void) => listeners.delete(fn),
    });
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    request.mockResolvedValueOnce(credential);
    try {
      expect((await connectLocalAcquisitionMcp(43210, code)).connected).toBe(true);
      expect(opened).toBe(local + '/bridge');
      expect(posted).toEqual({ type: 'credential', pairingCode: code, credential });
      expect(request.mock.calls[0]![0]).toBe('/api/v1/acquisition/mcp-credentials');
      expect(fetcher).not.toHaveBeenCalled();
      expect(listeners.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

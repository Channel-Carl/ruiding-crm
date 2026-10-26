import { beforeEach, describe, expect, it } from 'vitest';
import {
  recordTrace,
  setTraceAccount,
  traceApiError,
  traceRequest,
  traceRoute,
  traceSnapshot,
} from '../../web/src/lib/feedback-trace';
import { createFeedbackRequestSchema, feedbackDiagnosticsSchema } from '@ruiding/shared';
beforeEach(() => {
  setTraceAccount(null);
  setTraceAccount(1);
});
describe('safe memory-only feedback trace', () => {
  it('retains last15 and clears on logout, switching account and auth routes', () => {
    for (let i = 0; i < 20; i++)
      recordTrace({ kind: 'page', page: 'contract', at: new Date(i * 1000).toISOString() });
    expect(traceSnapshot().events).toHaveLength(15);
    expect(traceSnapshot().events[0].at).toBe(new Date(5000).toISOString());
    setTraceAccount(2);
    expect(traceSnapshot().events).toEqual([]);
    traceRoute('change-password');
    traceRequest('/api/v1/contracts', 'POST');
    expect(traceSnapshot().events).toEqual([]);
    traceRoute('contracts');
    expect(traceSnapshot().events).toHaveLength(1);
    setTraceAccount(null);
    expect(traceSnapshot().events).toEqual([]);
  });
  it('does not capture URLs, inputs, credentials, raw errors or unknown server codes', () => {
    traceRoute('contract-detail');
    traceRequest('/api/v1/contracts/123/sign?client=PRIVATE_SENTINEL', 'POST');
    traceApiError(
      '/api/v1/contracts/123?secret=PRIVATE_SENTINEL',
      'POST',
      409,
      'PRIVATE_SENTINEL',
      'PRIVATE_SENTINEL?x',
    );
    traceApiError('/api/v1/contracts/123', 'GET', 500, 'INTERNAL_ERROR', 'req_abc');
    traceApiError('/api/v1/auth/login', 'POST', 401, 'INVALID_CREDENTIALS', 'req_def');
    const raw = JSON.stringify(traceSnapshot());
    expect(raw).not.toMatch(/PRIVATE_SENTINEL|123|login|secret|client/);
    expect(raw).toContain('contract.sign');
    expect(raw).toContain('req_abc');
  });
  it('freezes pre-feedback snapshot; subsequent form activity does not displace it', () => {
    traceRoute('contracts');
    traceApiError('/api/v1/contracts', 'POST', 500);
    traceRoute('feedback');
    const before = traceSnapshot();
    for (let i = 0; i < 20; i++) traceApiError('/api/v1/system/feedback', 'POST', 500);
    traceSnapshot().events.length = 0;
    expect(traceSnapshot()).toEqual(before);
  });
  it('strict server schemas reject extra fields, oversized count and malformed diagnostics', () => {
    expect(
      feedbackDiagnosticsSchema.safeParse({
        events: [{ kind: 'runtime_error', at: new Date().toISOString(), message: 'PRIVATE' }],
      }).success,
    ).toBe(false);
    expect(
      feedbackDiagnosticsSchema.safeParse({
        events: Array(16).fill({ kind: 'runtime_error', at: new Date().toISOString() }),
      }).success,
    ).toBe(false);
    expect(
      createFeedbackRequestSchema.safeParse({
        clientRequestId: crypto.randomUUID(),
        type: 'bug',
        title: 'x',
        description: 'y',
        clientBuildId: '1',
        accountId: 99,
      }).success,
    ).toBe(false);
  });
});

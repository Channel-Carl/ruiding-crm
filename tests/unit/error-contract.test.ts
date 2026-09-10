import { describe, expect, it } from 'vitest';
import { ERROR_CODES, ERROR_HTTP_STATUS, type ErrorCode } from '@ruiding/shared';
import { errorEnvelope, publicErrorMessage } from '../../api/src/lib/errors';
import { createRequestId, success } from '../../api/src/lib/envelope';

describe('API error contract', () => {
  it('maps every frozen error code to an HTTP status', () => {
    for (const code of ERROR_CODES) {
      expect(ERROR_HTTP_STATUS[code]).toBeGreaterThanOrEqual(400);
      expect(ERROR_HTTP_STATUS[code]).toBeLessThan(600);
    }
  });

  it('does not leak internal exception text', () => {
    const mapped = publicErrorMessage(new Error('SQLITE_ERROR at /secret/path'));
    expect(mapped.code).toBe('INTERNAL_ERROR');
    expect(mapped.message).not.toContain('SQLITE');
    expect(mapped.message).not.toContain('/secret');
  });

  it('builds a JSON error envelope', () => {
    const body = errorEnvelope('req_test', 'NOT_FOUND', '找不到这个页面，请返回首页或刷新后再试');
    expect(body).toEqual({
      error: { code: 'NOT_FOUND', message: '找不到这个页面，请返回首页或刷新后再试' },
      requestId: 'req_test',
    });
  });

  it('builds a JSON success envelope', () => {
    expect(success({ ok: true }, 'req_ok')).toEqual({ data: { ok: true }, requestId: 'req_ok' });
  });

  it('creates request ids with a stable prefix', () => {
    expect(createRequestId()).toMatch(/^req_[0-9a-f-]{36}$/i);
  });

  it('keeps ErrorCode assignable from the frozen list', () => {
    const code: ErrorCode = 'VALIDATION_ERROR';
    expect(ERROR_CODES).toContain(code);
  });
});

import { describe, expect, it } from 'vitest';
import { sanitizeAuditValue } from '../../api/src/lib/audit-sanitize';
import { assertOrigin } from '../../api/src/lib/origin';
import { AppError } from '../../api/src/lib/errors';

describe('auth primitives', () => {
  it('strips secrets from audit snapshots', () => {
    const sanitized = sanitizeAuditValue({
      username: 'root',
      password: 'secret',
      passwordHash: 'abc',
      token: 'raw',
      phone: '13800001111',
      email: 'demo@example.test',
      wechat: 'wx_demo',
      nested: { cookie: 'x', displayName: '管理员' },
    }) as Record<string, unknown>;
    expect(sanitized).toEqual({ username: 'root', nested: { displayName: '管理员' } });
  });

  it('rejects mutating requests without a matching Origin', () => {
    expect(() =>
      assertOrigin(new Request('http://localhost/api/v1/auth/login', { method: 'POST' }), 'http://localhost:8787'),
    ).toThrow(AppError);
    expect(() =>
      assertOrigin(
        new Request('http://localhost/api/v1/health', { method: 'GET' }),
        'http://localhost:8787',
      ),
    ).not.toThrow();
  });

  it('allows Origin that matches the request URL even if APP_ORIGIN differs', () => {
    expect(() =>
      assertOrigin(
        new Request('http://reading.trade/api/v1/auth/login', {
          method: 'POST',
          headers: { Origin: 'http://reading.trade' },
        }),
        'https://reading.trade',
      ),
    ).not.toThrow();
    expect(() =>
      assertOrigin(
        new Request('https://reading.trade/api/v1/auth/login', {
          method: 'POST',
          headers: { Origin: 'https://evil.example' },
        }),
        'https://reading.trade',
      ),
    ).toThrow(AppError);
  });
});

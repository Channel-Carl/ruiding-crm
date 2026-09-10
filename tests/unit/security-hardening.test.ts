import { describe, expect, it } from 'vitest';
import { passwordSchema } from '@ruiding/shared';
import { requireIpPepper } from '../../api/src/lib/actor';
import { escapeLike } from '../../api/src/lib/query';
import { generateTemporaryPassword } from '../../api/src/lib/temporary-password';
import { AppError } from '../../api/src/lib/errors';

describe('security hardening helpers', () => {
  it('fails fast when IP_HASH_PEPPER is missing outside local', () => {
    expect(requireIpPepper({ ENVIRONMENT: 'local' })).toBe('local-ip-pepper');
    expect(requireIpPepper({ IP_HASH_PEPPER: 'secret', ENVIRONMENT: 'preview' })).toBe('secret');
    expect(() => requireIpPepper({ ENVIRONMENT: 'preview' })).toThrow(AppError);
    expect(() => requireIpPepper({ ENVIRONMENT: 'production' })).toThrow(AppError);
  });

  it('escapes LIKE wildcards', () => {
    expect(escapeLike(`100%_off\\`)).toBe(`100\\%\\_off\\\\`);
  });

  it('rejects common or digit-only passwords', () => {
    expect(passwordSchema.safeParse('LocalDevPassw0rd!').success).toBe(true);
    expect(passwordSchema.safeParse('password123456').success).toBe(false);
    expect(passwordSchema.safeParse('123456789012').success).toBe(false);
    expect(passwordSchema.safeParse('aaaaaaaaaaaa').success).toBe(false);
    expect(passwordSchema.safeParse('ShortPass1').success).toBe(false);
    const short = passwordSchema.safeParse('short-pass');
    expect(short.success).toBe(false);
    if (!short.success) {
      expect(short.error.issues[0]?.message).toBe('密码至少 12 位');
    }
  });

  it('generates temporary passwords from the charset without modulo leftovers', () => {
    const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$';
    for (let i = 0; i < 8; i += 1) {
      const password = generateTemporaryPassword(16);
      expect(password).toHaveLength(16);
      expect([...password].every((char) => charset.includes(char))).toBe(true);
    }
  });
});

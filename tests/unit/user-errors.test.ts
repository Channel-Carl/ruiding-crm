import { describe, expect, it } from 'vitest';
import {
  formatErrorFields,
  formatYuan,
  formatZodIssues,
  humanizeZodIssue,
  passwordSchema,
} from '@ruiding/shared';

describe('user-facing error wording', () => {
  it('shows amounts in yuan instead of cents', () => {
    expect(formatYuan(0)).toBe('0 元');
    expect(formatYuan(500_000)).toBe('5000 元');
    expect(formatYuan(5_010)).toBe('50.1 元');
    expect(formatYuan(5_015)).toBe('50.15 元');
  });

  it('keeps an already Chinese Zod message', () => {
    const parsed = passwordSchema.safeParse('short');
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(humanizeZodIssue(parsed.error.issues[0]!)).toBe('密码至少 12 位');
  });

  it('turns empty required fields into labeled Chinese next steps', () => {
    const formatted = formatZodIssues([
      {
        path: ['username'],
        message: 'Too small: expected string to have >=1 characters',
        code: 'too_small',
        origin: 'string',
        minimum: 1,
      },
    ]);
    expect(formatted.message).toBe('用户名：请填写此项');
    expect(formatted.fields.username).toBe('请填写此项');
  });

  it('does not hide field details that the title omitted', () => {
    expect(
      formatErrorFields('保存失败', {
        username: '请填写此项',
        confirmDuplicate: 'true',
      }),
    ).toBe('保存失败（用户名：请填写此项）');
  });

  it('skips machine-only confirmation flags', () => {
    expect(
      formatErrorFields('同级存在近似名称，请确认后保存', {
        confirmSimilar: 'true',
        similarIds: '1,2',
      }),
    ).toBe('同级存在近似名称，请确认后保存');
  });
});

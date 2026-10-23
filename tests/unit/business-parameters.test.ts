import { describe, expect, it } from 'vitest';
import {
  businessParameterDefinitions,
  parseBusinessParameterValue,
  saveBusinessParametersSchema,
} from '../../shared/src/schemas/business-parameters';

describe('business parameter catalogue', () => {
  it('has unique keys and valid defaults', () => {
    expect(new Set(businessParameterDefinitions.map((d) => d.key)).size).toBe(
      businessParameterDefinitions.length,
    );
    for (const d of businessParameterDefinitions)
      expect(parseBusinessParameterValue(d.key, d.defaultValue)).toEqual(d.defaultValue);
  });
  it('rejects unsafe, fractional, unordered and unsupported values', () => {
    for (const [key, value] of [
      ['notification.warranty_days', -1],
      ['notification.warranty_days', 1.2],
      ['notification.warranty_days', NaN],
      ['payment.overdue_bands', [7, 7]],
      ['payment.overdue_bands', [30, 7]],
      ['payment.overdue_bands', []],
      ['display.decimals', 3],
      ['inventory.product_safety_stock', { '1 OR 1': 3 }],
      ['inventory.product_safety_stock', { '1': -1 }],
      ['security.session_days', 1],
    ]) {
      expect(() => parseBusinessParameterValue(key as string, value)).toThrow();
    }
    expect(parseBusinessParameterValue('inventory.safety_stock', 0)).toBe(0);
    expect(parseBusinessParameterValue('inventory.safety_stock', null)).toBeNull();
  });
  it('requires matching groups and complete exact concurrency tokens', () => {
    const base = {
      group: 'notification',
      changes: { 'notification.task_due_days': 2 },
      expectedTokens: { 'notification.task_due_days': null },
      reason: '调整提醒',
      requestId: crypto.randomUUID(),
    };
    expect(saveBusinessParametersSchema.safeParse(base).success).toBe(true);
    expect(saveBusinessParametersSchema.safeParse({ ...base, group: 'service' }).success).toBe(
      false,
    );
    expect(saveBusinessParametersSchema.safeParse({ ...base, expectedTokens: {} }).success).toBe(
      false,
    );
    expect(
      saveBusinessParametersSchema.safeParse({ ...base, changes: { 'security.session_days': 1 } })
        .success,
    ).toBe(false);
    expect(saveBusinessParametersSchema.safeParse({ ...base, reason: ' ' }).success).toBe(false);
  });
});

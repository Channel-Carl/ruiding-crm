import { describe, expect, it } from 'vitest';
import { createProductRequestSchema, patchProductRequestSchema } from '@ruiding/shared';

describe('product unit validation', () => {
  it('accepts unit names used by inventory quantities', () => {
    for (const unit of ['个', '件', '台', '套', '500克/瓶']) {
      expect(createProductRequestSchema.safeParse({ unit }).success).toBe(true);
    }
    expect(createProductRequestSchema.safeParse({ unit: null }).success).toBe(true);
  });

  it('rejects a quantity mistakenly entered as the unit on create and update', () => {
    expect(createProductRequestSchema.safeParse({ unit: '6' }).success).toBe(false);
    expect(patchProductRequestSchema.safeParse({ unit: '12.5', rowVersion: 1 }).success).toBe(
      false,
    );
  });
});

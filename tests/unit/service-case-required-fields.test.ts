import { describe, expect, it } from 'vitest';
import { createServiceCaseRequestSchema, patchServiceCaseRequestSchema } from '@ruiding/shared';

describe('新建售后必填资料', () => {
  it.each([undefined, null, 0])('已有设备缺少有效联系人 %s 时拒绝', (reportedByContactId) => {
    expect(
      createServiceCaseRequestSchema.safeParse({ assetIds: [1], reportedByContactId }).success,
    ).toBe(false);
  });
  it.each([undefined, null, 0])('无合同缺少有效客户 %s 时拒绝', (customerOrganizationUnitId) => {
    expect(
      createServiceCaseRequestSchema.safeParse({
        newDevice: { productId: 1, customerOrganizationUnitId },
        reportedByContactId: 2,
      }).success,
    ).toBe(false);
  });
  it('无合同同样必须有联系人，完整资料可以创建；历史详情编辑保持兼容', () => {
    const newDevice = { productId: 1, customerOrganizationUnitId: 3 };
    expect(createServiceCaseRequestSchema.safeParse({ newDevice }).success).toBe(false);
    expect(
      createServiceCaseRequestSchema.safeParse({ newDevice, reportedByContactId: 2 }).success,
    ).toBe(true);
    expect(
      createServiceCaseRequestSchema.safeParse({ assetIds: [1], reportedByContactId: 2 }).success,
    ).toBe(true);
    expect(
      patchServiceCaseRequestSchema.safeParse({ subject: '历史单修改', rowVersion: 1 }).success,
    ).toBe(true);
  });
});

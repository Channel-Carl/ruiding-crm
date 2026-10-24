import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { accountPublicSchema, type PermissionModule } from '@ruiding/shared';
import { useAuthStore } from '../../web/src/stores/auth';
import { NAV_ITEMS_MAP } from '../../web/src/stores/navigation-layout';

describe('价格分析菜单与页签共用访问范围', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  function account(modules: PermissionModule[], amount = false, buyer = false, admin = false) {
    const auth = useAuthStore();
    auth.account = accountPublicSchema.parse({
      id: 1,
      username: 'pricing-test',
      displayName: '价格权限测试',
      isAdmin: admin,
      isActive: true,
      mustChangePassword: false,
      lastLoginAt: null,
      rowVersion: 1,
      createdAt: '2026-10-24T00:00:00Z',
      updatedAt: '2026-10-24T00:00:00Z',
      permissions: modules.map((module) => ({
        module,
        canView: true,
        canEdit: false,
        canArchive: false,
      })),
      contractFieldPermissions: {
        canViewAmount: amount,
        canViewActualAmount: false,
        canViewBuyer: buyer,
        canViewPaymentStatus: false,
      },
    });
    return auth;
  }

  it('无权限或只有不含金额的合同查看权时隐藏价格分析', () => {
    const auth = account([]);
    expect(auth.pricingAnalysisAccess.any).toBe(false);
    expect(NAV_ITEMS_MAP.get('pricing-analysis')!.canView(auth)).toBe(false);
    account(['contract']);
    expect(auth.pricingAnalysisAccess.any).toBe(false);
  });

  it('仅采购查看权可进入菜单，只开放采购页签', () => {
    const auth = account(['procurement']);
    expect(auth.pricingAnalysisAccess).toEqual({
      sales: false,
      procurement: true,
      buyer: false,
      any: true,
    });
    expect(NAV_ITEMS_MAP.get('pricing-analysis')!.canView(auth)).toBe(true);
  });

  it('合同金额查看权只开放销售页签，买方另行授权', () => {
    const auth = account(['contract'], true);
    expect(auth.pricingAnalysisAccess).toEqual({
      sales: true,
      procurement: false,
      buyer: false,
      any: true,
    });
    account(['contract'], true, true);
    expect(auth.pricingAnalysisAccess.buyer).toBe(true);
  });

  it('管理员和双模块授权可查看两个页签', () => {
    const auth = account(['contract', 'procurement'], true, true);
    expect(auth.pricingAnalysisAccess).toEqual({
      sales: true,
      procurement: true,
      buyer: true,
      any: true,
    });
    account([], false, false, true);
    expect(auth.pricingAnalysisAccess).toEqual({
      sales: true,
      procurement: true,
      buyer: true,
      any: true,
    });
  });
});

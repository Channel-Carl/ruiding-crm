import type { ContractFieldAccess } from '../../middleware/session';

/**
 * 合同金额口径字段：应收、未收、回款计划合计都等于或派生自合同金额，
 * 必须与合同金额同权限，否则无合同金额权限的角色可用「未收 = 合同金额 − 到款」反推。
 */
const AMOUNT_KEYS = new Set([
  'amountCents',
  'unitPriceCents',
  'itemTotalCents',
  'amountDifferenceCents',
  'plannedTotalCents',
  'outstandingCents',
  'planDifferenceCents',
]);
/** 实际合同额仅为字段本身，保留 `canViewActualAmount` 独立权限。 */
const ACTUAL_AMOUNT_KEYS = new Set(['actualAmountCents']);
/** 实收与到款数据归回款权限。 */
const RECEIVED_KEYS = new Set(['receivedCents', 'receivedTotalCents', 'actualReceivedCents']);
/** 回款期次数量属回款数据。 */
const PAYMENT_KEYS = new Set(['installmentCount']);
/** 回款进度 = 实收 ÷ 合同金额：缺任一权限都会泄露另一个数字。 */
const PROGRESS_KEYS = new Set(['receivedPct']);

function redactValue(value: unknown, access: ContractFieldAccess): unknown {
  if (Array.isArray(value)) {
    return value
      .filter(
        (item) =>
          access.buyer ||
          typeof item !== 'object' ||
          item === null ||
          !('role' in item) ||
          item.role !== 'buyer',
      )
      .map((item) => redactValue(item, access));
  }
  if (typeof value !== 'object' || value === null) return value;

  const source = value as Record<string, unknown>;
  const target: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(source)) {
    if (!access.amount && key === 'monthSignedCents') {
      target[key] = { value: 0, previousValue: 0, deltaPct: null };
    } else if (!access.actualAmount && key === 'yearSignedActualCents') {
      target[key] = 0;
    } else if (!access.paymentStatus && RECEIVED_KEYS.has(key)) {
      target[key] = child === null ? null : 0;
    } else if (!access.amount && AMOUNT_KEYS.has(key)) {
      target[key] = child === null ? null : 0;
    } else if (!access.actualAmount && ACTUAL_AMOUNT_KEYS.has(key)) {
      target[key] = 0;
    } else if (!access.buyer && key === 'buyerName') {
      target[key] = null;
    } else if (!access.paymentStatus && key === 'payment') {
      continue;
    } else if (!access.paymentStatus && PAYMENT_KEYS.has(key)) {
      target[key] = typeof child === 'boolean' ? false : child === null ? null : 0;
    } else if (PROGRESS_KEYS.has(key) && (!access.paymentStatus || !access.amount)) {
      target[key] = typeof child === 'boolean' ? false : child === null ? null : 0;
    } else if (key === 'warnings' && Array.isArray(child)) {
      target[key] = child.filter(
        (warning) =>
          typeof warning !== 'string' ||
          ((access.amount || !warning.includes('合同金额')) &&
            (access.paymentStatus || !/(回款|实收|计划总额)/.test(warning))),
      );
    } else if (key === 'missingItems' && Array.isArray(child)) {
      target[key] = child.filter((item) => {
        if (typeof item !== 'object' || item === null || !('key' in item)) return true;
        return (
          (access.buyer || item.key !== 'buyer') &&
          (access.paymentStatus || item.key !== 'payment_settlement')
        );
      });
    } else {
      target[key] = redactValue(child, access);
    }
  }
  if (Array.isArray(target.missingItems)) {
    target.isComplete = target.missingItems.length === 0;
  }
  return target;
}

export function redactContractData<T>(value: T, access: ContractFieldAccess): T {
  return redactValue(value, access) as T;
}

/**
 * 回款期次金额由合同金额派生（各期合计 = 合同金额），无合同金额权限时隐藏；
 * 实收/到款金额归回款权限，本函数不处理。
 */
export function redactInstallmentAmounts<
  T extends { amountCents: number; outstandingCents: number },
>(item: T, access: ContractFieldAccess): T {
  if (access.amount) return item;
  return { ...item, amountCents: 0, outstandingCents: 0 };
}

export function redactReceivableList<T extends { items: Array<Record<string, unknown>> }>(
  value: T,
  access: ContractFieldAccess,
): T {
  return {
    ...value,
    ...(!access.amount || !access.buyer ? { buyerExposure: [] } : {}),
    items: value.items.map((item) => ({
      ...item,
      ...(!access.amount ? { amountCents: 0, outstandingCents: 0, clues: null } : {}),
      ...(!access.actualAmount ? { actualAmountCents: 0 } : {}),
      ...(access.buyer ? {} : { buyerName: null }),
    })),
  };
}

export function redactReceivableSummary<T extends Record<string, unknown>>(
  value: T,
  access: ContractFieldAccess,
): T {
  const months = Array.isArray(value.months)
    ? value.months.map((month) => {
        if (typeof month !== 'object' || month === null) return month;
        const row = month as Record<string, unknown>;
        return {
          ...row,
          ...(access.amount ? {} : { signedCents: 0 }),
          ...(access.paymentStatus ? {} : { receivedCents: 0, actualReceivedCents: 0 }),
        };
      })
    : value.months;
  const collectionPeriods = Array.isArray(value.collectionPeriods)
    ? value.collectionPeriods.map((period) => {
        if (typeof period !== 'object' || period === null) return period;
        const row = period as Record<string, unknown>;
        return {
          ...row,
          ...(access.amount ? {} : { dueCents: 0 }),
          ...(access.paymentStatus ? {} : { receivedCents: 0, receivedCount: 0, dueCount: 0 }),
        };
      })
    : value.collectionPeriods;
  if (access.amount && access.paymentStatus) {
    return value;
  }
  return {
    ...value,
    ...(access.amount
      ? {}
      : {
          paidContractCount: 0,
          partialContractCount: 0,
          outstandingContractCount: 0,
          contractTotalCents: 0,
          outstandingTotalCents: 0,
        }),
    months,
    collectionPeriods,
  };
}

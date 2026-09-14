import type { ContractFieldAccess } from '../../middleware/session';

const AMOUNT_KEYS = new Set([
  'amountCents',
  'unitPriceCents',
  'itemTotalCents',
  'amountDifferenceCents',
]);
const ACTUAL_AMOUNT_KEYS = new Set([
  'actualAmountCents',
  'plannedTotalCents',
  'outstandingCents',
  'planDifferenceCents',
]);
const PAYMENT_KEYS = new Set(['installmentCount', 'receivedPct']);
// 有效实收归回款权限；应收与未收同时要求回款权限和实际合同额权限。
const RECEIVED_KEYS = new Set(['receivedCents', 'receivedTotalCents']);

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
    } else if (
      (!access.actualAmount || !access.paymentStatus) &&
      ACTUAL_AMOUNT_KEYS.has(key) &&
      key !== 'actualAmountCents'
    ) {
      target[key] = child === null ? null : 0;
    } else if (!access.amount && AMOUNT_KEYS.has(key)) {
      target[key] = child === null ? null : 0;
    } else if (!access.actualAmount && ACTUAL_AMOUNT_KEYS.has(key)) {
      target[key] = 0;
    } else if (!access.buyer && key === 'buyerName') {
      target[key] = null;
    } else if (!access.paymentStatus && key === 'payment') {
      continue;
    } else if (
      (!access.paymentStatus || (key === 'receivedPct' && !access.actualAmount)) &&
      PAYMENT_KEYS.has(key)
    ) {
      target[key] = typeof child === 'boolean' ? false : child === null ? null : 0;
    } else if (key === 'warnings' && Array.isArray(child)) {
      target[key] = child.filter(
        (warning) =>
          typeof warning !== 'string' ||
          ((access.amount || !warning.includes('合同金额')) &&
            (access.actualAmount || !warning.includes('实际合同额')) &&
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
 * 回款期次金额由实际合同额派生（各期合计 = 实际合同额），无实际合同额权限时隐藏；
 * 实收/到款金额归回款权限，本函数不处理。
 */
export function redactInstallmentAmounts<
  T extends { amountCents: number; outstandingCents: number },
>(item: T, access: ContractFieldAccess): T {
  if (access.actualAmount) return item;
  return { ...item, amountCents: 0, outstandingCents: 0 };
}

export function redactReceivableList<T extends { items: Array<Record<string, unknown>> }>(
  value: T,
  access: ContractFieldAccess,
): T {
  return {
    ...value,
    items: value.items.map((item) => ({
      ...item,
      ...(!access.amount ? { amountCents: 0 } : {}),
      ...(!access.actualAmount ? { actualAmountCents: 0, outstandingCents: 0 } : {}),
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
          ...(access.actualAmount ? {} : { signedCents: 0 }),
          ...(access.paymentStatus ? {} : { receivedCents: 0 }),
        };
      })
    : value.months;
  const collectionPeriods = Array.isArray(value.collectionPeriods)
    ? value.collectionPeriods.map((period) => {
        if (typeof period !== 'object' || period === null) return period;
        const row = period as Record<string, unknown>;
        return { ...row, ...(access.actualAmount ? {} : { dueCents: 0 }) };
      })
    : value.collectionPeriods;
  if (access.actualAmount && access.paymentStatus) {
    return value;
  }
  return {
    ...value,
    ...(access.actualAmount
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

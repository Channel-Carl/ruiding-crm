import { describe, expect, it } from 'vitest';
import {
  redactContractData,
  redactInstallmentAmounts,
  redactReceivableSummary,
} from '../../api/src/modules/contract/contract-redaction';

const full = { amount: true, actualAmount: true, buyer: true, paymentStatus: true };
const noAmount = { ...full, amount: false };
const noActualAmount = { ...full, actualAmount: false };
const noPaymentStatus = { ...full, paymentStatus: false };
const paymentStatusOnly = { amount: false, actualAmount: false, buyer: false, paymentStatus: true };

describe('contract redaction: 合同金额口径与实收权限', () => {
  it('hides received totals only when payment status is not viewable', () => {
    const payload = { derived: { receivedTotalCents: 30000, outstandingCents: 70000 } };

    const paymentStatusView = redactContractData(payload, paymentStatusOnly).derived;
    expect(paymentStatusView.receivedTotalCents).toBe(30000);
    // 未收 = 合同金额 − 到款：无合同金额权限时隐藏，避免反推合同金额。
    expect(paymentStatusView.outstandingCents).toBe(0);

    const neither = redactContractData(payload, {
      ...paymentStatusOnly,
      paymentStatus: false,
    }).derived;
    expect(neither.receivedTotalCents).toBe(0);
    expect(neither.outstandingCents).toBe(0);
  });

  it('hides received and actual-received amounts when payment status is not viewable', () => {
    const payload = { receivedCents: 123, actualReceivedCents: 45 };
    const hidden = redactContractData(payload, noPaymentStatus);
    expect(hidden.receivedCents).toBe(0);
    expect(hidden.actualReceivedCents).toBe(0);
    expect(redactContractData(payload, full)).toEqual(payload);
  });

  it('keeps the actual contract amount behind its own permission', () => {
    const payload = { amountCents: 456, actualAmountCents: 123 };
    expect(redactContractData(payload, noActualAmount)).toEqual({
      amountCents: 456,
      actualAmountCents: 0,
    });
    expect(redactContractData(payload, noAmount)).toEqual({
      amountCents: 0,
      actualAmountCents: 123,
    });
  });

  it('hides installment progress unless both contract amount and payment status are viewable', () => {
    const payload = { receivedPct: 42 };
    expect(redactContractData(payload, full).receivedPct).toBe(42);
    expect(redactContractData(payload, noAmount).receivedPct).toBe(0);
    expect(redactContractData(payload, noPaymentStatus).receivedPct).toBe(0);
  });
});

describe('installment redaction', () => {
  it('zeroes installment amounts without contract-amount permission', () => {
    const item = { id: 1, amountCents: 500000, outstandingCents: 500000, receivedCents: 0 };
    expect(redactInstallmentAmounts(item, noAmount)).toEqual({
      id: 1,
      amountCents: 0,
      outstandingCents: 0,
      receivedCents: 0,
    });
    expect(redactInstallmentAmounts(item, noActualAmount)).toEqual(item);
    expect(redactInstallmentAmounts(item, full)).toEqual(item);
  });
});

describe('redactReceivableSummary', () => {
  it('gates 应收 by contract amount and 到款 by payment status independently', () => {
    const value = {
      months: [{ month: '2026-09', signedCents: 100, receivedCents: 40, actualReceivedCents: 30 }],
      collectionPeriods: [{ dueCents: 100, receivedCents: 40, dueCount: 1, receivedCount: 1 }],
      contractTotalCents: 100,
      outstandingTotalCents: 60,
    };

    expect(redactReceivableSummary(value, full)).toBe(value);

    const amountOnly = redactReceivableSummary(value, noPaymentStatus);
    expect(amountOnly.months[0]).toEqual({
      month: '2026-09',
      signedCents: 100,
      receivedCents: 0,
      actualReceivedCents: 0,
    });
    expect(amountOnly.collectionPeriods[0]).toEqual({
      dueCents: 100,
      receivedCents: 0,
      dueCount: 0,
      receivedCount: 0,
    });
    expect(amountOnly.contractTotalCents).toBe(100);

    const neither = redactReceivableSummary(value, paymentStatusOnly);
    expect(neither.months[0]).toEqual({
      month: '2026-09',
      signedCents: 0,
      receivedCents: 40,
      actualReceivedCents: 30,
    });
    expect(neither.collectionPeriods[0]).toEqual({
      dueCents: 0,
      receivedCents: 40,
      dueCount: 1,
      receivedCount: 1,
    });
    expect(neither.contractTotalCents).toBe(0);
    expect(neither.outstandingTotalCents).toBe(0);
  });
});

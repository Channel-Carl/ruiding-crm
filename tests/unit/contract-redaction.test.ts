import { describe, expect, it } from 'vitest';
import {
  redactContractData,
  redactInstallmentAmounts,
  redactReceivableSummary,
} from '../../api/src/modules/contract/contract-redaction';

const full = { amount: true, actualAmount: true, buyer: true, paymentStatus: true };
const noAmount = { ...full, amount: false };
const noActualAmount = { ...full, actualAmount: false };
const paymentStatusOnly = { amount: false, actualAmount: false, buyer: false, paymentStatus: true };

describe('contract redaction: received vs amount permissions', () => {
  it('hides received totals only when payment status is not viewable', () => {
    const payload = { derived: { receivedTotalCents: 30000, outstandingCents: 70000 } };

    const paymentStatusView = redactContractData(payload, paymentStatusOnly).derived;
    expect(paymentStatusView.receivedTotalCents).toBe(30000);
    expect(paymentStatusView.outstandingCents).toBe(0);

    const neither = redactContractData(payload, {
      ...paymentStatusOnly,
      paymentStatus: false,
    }).derived;
    expect(neither.receivedTotalCents).toBe(0);
    expect(neither.outstandingCents).toBe(0);
  });

  it('hides received when payment status is not viewable even for amount viewers', () => {
    const payload = { receivedCents: 123 };
    expect(redactContractData(payload, { ...full, paymentStatus: false }).receivedCents).toBe(0);
  });
});

describe('installment redaction', () => {
  it('zeroes planned and outstanding amounts without actual-contract-amount permission', () => {
    const item = { id: 1, amountCents: 500000, outstandingCents: 500000, receivedCents: 0 };
    expect(redactInstallmentAmounts(item, noActualAmount)).toEqual({
      id: 1,
      amountCents: 0,
      outstandingCents: 0,
      receivedCents: 0,
    });
    expect(redactInstallmentAmounts(item, noAmount)).toEqual(item);
    expect(redactInstallmentAmounts(item, full)).toEqual(item);
  });
});

describe('redactReceivableSummary months', () => {
  it('gates receivables by actual amount and received by payment status independently', () => {
    const value = {
      months: [{ month: '2026-09', signedCents: 100, receivedCents: 40 }],
      collectionPeriods: [{ dueCents: 100 }],
      contractTotalCents: 100,
      outstandingTotalCents: 60,
    };

    const amountOnly = redactReceivableSummary(value, { ...full, paymentStatus: false });
    expect(amountOnly.months[0]).toEqual({
      month: '2026-09',
      signedCents: 100,
      receivedCents: 0,
    });

    const neither = redactReceivableSummary(value, {
      ...full,
      actualAmount: false,
      paymentStatus: false,
    });
    expect(neither.months[0]).toEqual({ month: '2026-09', signedCents: 0, receivedCents: 0 });
    expect(neither.collectionPeriods[0]).toEqual({ dueCents: 0 });
    expect(neither.contractTotalCents).toBe(0);
  });
});

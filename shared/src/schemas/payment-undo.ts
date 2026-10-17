import type { ContractUndoBlocker, ContractUndoCurrent } from './contract-undo';

export type PaymentUndoReceipt = {
  id: number;
  paymentInstallmentId: number;
  receivedDate: string;
  amountCents: number;
  reversalOfReceiptId: number | null;
  voidedAt: string | null;
};
export type PaymentUndoPreview = {
  sourceAuditLogId: number;
  sourceAction: string;
  targetStatus: 'voided';
  contract: ContractUndoCurrent | null;
  receipt: PaymentUndoReceipt | null;
  eligible: boolean;
  processedAuditLogId: number | null;
  blockers: ContractUndoBlocker[];
};
export type PaymentUndoResult = {
  sourceAuditLogId: number;
  undoAuditLogId: number;
  replayed: boolean;
  applied: { status: 'voided'; receiptId: number };
  current: PaymentUndoReceipt;
};

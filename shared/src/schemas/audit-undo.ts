import type { ContractUndoPreview, ContractUndoResult } from './contract-undo';
import type { PaymentUndoPreview, PaymentUndoResult } from './payment-undo';
import type { DeliveryUndoPreview, DeliveryUndoResult } from './delivery-undo';
import type { GoodsReceiptUndoPreview, GoodsReceiptUndoResult } from './procurement-undo';

/** Explicit per-action variants. Each new undoable action adds its own member, never a catch-all. */
export type AuditUndoPreview =
  ContractUndoPreview | PaymentUndoPreview | DeliveryUndoPreview | GoodsReceiptUndoPreview;
export type AuditUndoResult =
  ContractUndoResult | PaymentUndoResult | DeliveryUndoResult | GoodsReceiptUndoResult;

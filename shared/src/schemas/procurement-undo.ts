import type { ContractUndoBlocker } from './contract-undo';

export type GoodsReceiptUndoReceipt = {
  id: number;
  receiptNo: string;
  purchaseOrderId: number;
  purchaseOrderNo: string | null;
  status: string;
  receiptDate: string;
  rowVersion: number;
};
export type GoodsReceiptUndoPreview = {
  sourceAuditLogId: number;
  sourceAction: string;
  targetStatus: 'reversed';
  goodsReceipt: GoodsReceiptUndoReceipt | null;
  eligible: boolean;
  processedAuditLogId: number | null;
  blockers: ContractUndoBlocker[];
};
export type GoodsReceiptUndoResult = {
  sourceAuditLogId: number;
  undoAuditLogId: number;
  replayed: boolean;
  applied: { status: 'reversed'; goodsReceiptId: number };
  current: GoodsReceiptUndoReceipt;
};

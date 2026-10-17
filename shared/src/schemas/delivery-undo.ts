import type { ContractUndoBlocker } from './contract-undo';

export type DeliveryUndoDelivery = {
  id: number;
  deliveryNo: string;
  contractId: number;
  contractNo: string | null;
  contractTitle: string | null;
  status: string;
  shippedDate: string | null;
  rowVersion: number;
};
export type DeliveryUndoPreview = {
  sourceAuditLogId: number;
  sourceAction: string;
  targetStatus: 'reversed';
  delivery: DeliveryUndoDelivery | null;
  eligible: boolean;
  processedAuditLogId: number | null;
  blockers: ContractUndoBlocker[];
};
export type DeliveryUndoResult = {
  sourceAuditLogId: number;
  undoAuditLogId: number;
  replayed: boolean;
  applied: { status: 'reversed'; deliveryId: number };
  current: DeliveryUndoDelivery;
};

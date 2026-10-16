import { z } from 'zod';
import { CONTRACT_STATUSES } from '../enums/contract';

export const contractUndoRequestSchema = z
  .object({
    rowVersion: z.number().int().positive().safe(),
    reason: z.string().trim().min(1, '请填写撤销原因').max(500),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export type ContractUndoRequest = z.infer<typeof contractUndoRequestSchema>;

export const contractUndoCurrentSchema = z.object({
  id: z.number().int().positive(),
  contractNo: z.string(),
  title: z.string(),
  status: z.enum(CONTRACT_STATUSES),
  rowVersion: z.number().int().positive(),
  archivedAt: z.string().nullable(),
});
export type ContractUndoCurrent = z.infer<typeof contractUndoCurrentSchema>;
export type ContractUndoBlocker = { code: string; message: string; auditLogId?: number };
export type ContractUndoPreview = {
  sourceAuditLogId: number;
  sourceAction: string;
  targetStatus: 'performing';
  contract: ContractUndoCurrent | null;
  eligible: boolean;
  processedAuditLogId: number | null;
  blockers: ContractUndoBlocker[];
};
export type ContractUndoResult = {
  sourceAuditLogId: number;
  undoAuditLogId: number;
  replayed: boolean;
  applied: { status: 'performing'; rowVersion: number };
  current: ContractUndoCurrent;
};

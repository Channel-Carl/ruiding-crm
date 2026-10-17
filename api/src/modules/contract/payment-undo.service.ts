import { z } from 'zod';
import {
  auditTraceSchema,
  contractUndoCurrentSchema,
  contractUndoRequestSchema,
  type PaymentUndoPreview,
  type PaymentUndoResult,
} from '@ruiding/shared';
import { AccountRepository } from '../../db/repositories/account.repository';
import { ContractRepository } from '../../db/repositories/contract.repository';
import { PaymentRepository } from '../../db/repositories/payment.repository';
import {
  PaymentUndoRepository,
  type PaymentSourceAuditRow,
} from '../../db/repositories/payment-undo.repository';
import { auditInputDigest } from '../../lib/audit-digest';
import { AppError } from '../../lib/errors';
import { toPublicContract, type ServiceBase } from './contract.service';
import { PaymentService, toPublicReceipt } from './payment.service';

const sourceSnapshot = z.object({
  id: z.number().int().positive(),
  paymentInstallmentId: z.number().int().positive(),
  contractId: z.number().int().positive(),
  receivedDate: z.string(),
  amountCents: z.number().int().positive(),
  method: z.string(),
  referenceNo: z.string().nullable(),
  remark: z.string().nullable(),
  reversalOfReceiptId: z.null(),
  voidedAt: z.null(),
  voidReason: z.null(),
  createdAt: z.string(),
  _audit: auditTraceSchema.extend({
    requestId: z.string().min(1),
    primaryEntity: z.object({
      entityType: z.literal('payment_receipt'),
      entityId: z.number().int().positive(),
    }),
  }),
});

export class PaymentUndoService {
  private readonly repo: PaymentUndoRepository;
  constructor(private readonly db: D1Database) {
    this.repo = new PaymentUndoRepository(db);
  }

  private async admin(actorId: number) {
    const actor = await new AccountRepository(this.db).findById(actorId);
    if (!actor || !actor.is_active || !actor.is_admin)
      throw new AppError('FORBIDDEN', '仅当前有效管理员可撤回误录到款');
  }

  private proof(source: PaymentSourceAuditRow) {
    if (
      source.action !== 'payment_receipt.create' ||
      source.entity_type !== 'payment_receipt' ||
      source.before_json !== null ||
      !source.after_json
    )
      return null;
    const result = sourceSnapshot.safeParse(JSON.parse(source.after_json));
    if (!result.success) return null;
    const a = result.data,
      trace = a._audit;
    return a.id === source.entity_id &&
      trace.outcome === 'success' &&
      trace.primaryEntity?.entityType === 'payment_receipt' &&
      trace.primaryEntity.entityId === a.id &&
      trace.requestId === source.request_id &&
      trace.actor.kind === 'account' &&
      trace.actor.accountId === source.account_id
      ? a
      : null;
  }

  private async inspect(sourceId: number) {
    if (!Number.isSafeInteger(sourceId) || sourceId <= 0)
      throw new AppError('VALIDATION_ERROR', '操作记录编号无效');
    const source = await this.repo.source(sourceId);
    if (!source) throw new AppError('NOT_FOUND', '找不到这条操作记录');
    const preview: PaymentUndoPreview = {
      sourceAuditLogId: sourceId,
      sourceAction: source.action,
      targetStatus: 'voided',
      contract: null,
      receipt: null,
      eligible: false,
      processedAuditLogId: null,
      blockers: [],
    };
    const proof = this.proof(source);
    if (!proof) {
      preview.blockers.push({
        code: 'SOURCE_EVIDENCE_INVALID',
        message: '仅支持来源证据完整的原始到款登记；历史或不支持的记录不可撤回。',
      });
      return { source, proof, preview };
    }
    const state = await new PaymentService(this.db).receiptChangeBlockers(proof.id);
    const contract = await new ContractRepository(this.db).findById(state.contractId);
    if (!contract) throw new AppError('NOT_FOUND', '来源合同不存在');
    preview.receipt = toPublicReceipt(state.receipt);
    preview.contract = contractUndoCurrentSchema.parse(toPublicContract(contract));
    preview.blockers.push(...state.blockers);
    const actual = toPublicReceipt(state.receipt);
    if (
      proof.contractId !== contract.id ||
      [
        'id',
        'paymentInstallmentId',
        'receivedDate',
        'amountCents',
        'method',
        'referenceNo',
        'remark',
        'createdAt',
      ].some((key) => proof[key as keyof typeof proof] !== actual[key as keyof typeof actual])
    )
      preview.blockers.push({
        code: 'SOURCE_EVIDENCE_INVALID',
        message: '到款当前内容与原始登记证据不一致，不能撤回。',
      });
    preview.processedAuditLogId = (await this.repo.processed([sourceId])).get(sourceId) ?? null;
    if (preview.processedAuditLogId)
      preview.blockers.push({
        code: 'ALREADY_PROCESSED',
        message: '这笔原始到款已经作废。',
        auditLogId: preview.processedAuditLogId,
      });
    preview.eligible = preview.blockers.length === 0;
    return { source, proof, preview };
  }

  async preview(sourceId: number, actorId: number): Promise<PaymentUndoPreview> {
    await this.admin(actorId);
    return (await this.inspect(sourceId)).preview;
  }

  private async replay(key: string, digest: string): Promise<PaymentUndoResult | null> {
    const prior = await this.repo.byKey(key);
    if (!prior) return null;
    const saved = z
      .object({
        id: z.number(),
        _audit: z.object({
          sourceAuditLogId: z.number(),
          idempotency: z.object({ inputDigest: z.string() }),
        }),
      })
      .parse(JSON.parse(prior.after_json));
    if (saved._audit.idempotency.inputDigest !== digest)
      throw new AppError(
        'IDEMPOTENCY_KEY_CONFLICT',
        '该请求编号已用于不同的撤回内容，请核对原结果',
      );
    const current = await new PaymentRepository(this.db).findReceipt(saved.id);
    if (!current) throw new AppError('NOT_FOUND', '已撤回的到款记录不存在');
    return {
      sourceAuditLogId: saved._audit.sourceAuditLogId,
      undoAuditLogId: prior.id,
      replayed: true,
      applied: { status: 'voided', receiptId: saved.id },
      current: toPublicReceipt(current),
    };
  }

  async execute(
    sourceId: number,
    input: ServiceBase & { rowVersion: number; reason: string; idempotencyKey: string },
  ): Promise<PaymentUndoResult> {
    await this.admin(input.actor.id);
    const body = contractUndoRequestSchema.parse({
      rowVersion: input.rowVersion,
      reason: input.reason,
      idempotencyKey: input.idempotencyKey,
    });
    const digest = await auditInputDigest({ sourceId, actorId: input.actor.id, ...body });
    const replay = await this.replay(body.idempotencyKey, digest);
    if (replay) return replay;
    try {
      const { source, proof, preview } = await this.inspect(sourceId);
      if (!preview.eligible)
        throw new AppError('VALIDATION_ERROR', preview.blockers.map((b) => b.message).join('；'));
      if (body.rowVersion !== preview.contract!.rowVersion)
        throw new AppError('STALE_WRITE', '合同版本已变化，请重新检查到款撤回');
      await new PaymentService(this.db).voidReceipt({
        ...input,
        reason: body.reason,
        receiptId: proof!.id,
        undo: {
          sourceId,
          sourceOperationId: proof!._audit.operationId,
          sourceBefore: source.before_json,
          sourceAfter: source.after_json!,
          ...body,
          inputDigest: digest,
        },
      });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      const retry = await this.replay(body.idempotencyKey, digest);
      if (retry) return retry;
      throw error;
    }
    const applied = await this.replay(body.idempotencyKey, digest);
    if (!applied) throw new AppError('INTERNAL_ERROR', '撤回成功后找不到关联审计');
    return { ...applied, replayed: false };
  }
}

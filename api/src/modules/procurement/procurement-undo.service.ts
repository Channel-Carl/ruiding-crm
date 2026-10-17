import { z } from 'zod';
import {
  auditTraceSchema,
  contractUndoRequestSchema,
  type GoodsReceiptUndoPreview,
  type GoodsReceiptUndoResult,
} from '@ruiding/shared';
import { AccountRepository } from '../../db/repositories/account.repository';
import { ProcurementService } from './procurement.service';
import {
  GoodsReceiptUndoRepository,
  type GoodsReceiptSourceAuditRow,
} from '../../db/repositories/procurement-undo.repository';
import { auditInputDigest } from '../../lib/audit-digest';
import { AppError } from '../../lib/errors';
import type { ServiceBase } from '../contract/contract.service';

const confirmBeforeSchema = z.object({
  status: z.literal('draft'),
  rowVersion: z.number().int().positive(),
});
const confirmAfterSchema = z.object({
  status: z.literal('confirmed'),
  rowVersion: z.number().int().positive(),
  purchaseOrderId: z.number().int().positive(),
  receiptDate: z.string(),
  _audit: auditTraceSchema.extend({
    requestId: z.string().min(1),
    primaryEntity: z.object({
      entityType: z.literal('goods_receipt'),
      entityId: z.number().int().positive(),
    }),
  }),
});

export class ProcurementUndoService {
  private readonly repo: GoodsReceiptUndoRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new GoodsReceiptUndoRepository(db);
  }

  private async admin(actorId: number) {
    const actor = await new AccountRepository(this.db).findById(actorId);
    if (!actor || !actor.is_active || !actor.is_admin)
      throw new AppError('FORBIDDEN', '仅当前有效管理员可撤回收货确认');
  }

  private proof(source: GoodsReceiptSourceAuditRow) {
    if (
      source.action !== 'goods_receipt.confirm' ||
      source.entity_type !== 'goods_receipt' ||
      !source.before_json ||
      !source.after_json
    )
      return null;
    const before = confirmBeforeSchema.safeParse(JSON.parse(source.before_json));
    const after = confirmAfterSchema.safeParse(JSON.parse(source.after_json));
    if (!before.success || !after.success) return null;
    const b = before.data,
      a = after.data,
      trace = a._audit;
    return a.rowVersion === b.rowVersion + 1 &&
      trace.outcome === 'success' &&
      trace.primaryEntity.entityType === 'goods_receipt' &&
      trace.primaryEntity.entityId === source.entity_id &&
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
    const preview: GoodsReceiptUndoPreview = {
      sourceAuditLogId: sourceId,
      sourceAction: source.action,
      targetStatus: 'reversed',
      goodsReceipt: null,
      eligible: false,
      processedAuditLogId: null,
      blockers: [],
    };
    const block = (code: string, message: string, auditLogId?: number) =>
      preview.blockers.push({ code, message, ...(auditLogId ? { auditLogId } : {}) });
    const proof = this.proof(source);
    if (!proof) {
      block(
        'SOURCE_EVIDENCE_INVALID',
        '仅支持来源证据完整的收货确认记录；历史或不支持的记录不可撤回。',
      );
      return { source, proof, preview };
    }
    const receipt = await this.repo.receipt(source.entity_id!);
    if (!receipt) {
      block('GOODS_RECEIPT_MISSING', '来源收货单不存在');
      return { source, proof, preview };
    }
    preview.goodsReceipt = receipt;
    if (
      receipt.purchaseOrderId !== proof.purchaseOrderId ||
      receipt.receiptDate !== proof.receiptDate
    )
      block('SOURCE_EVIDENCE_INVALID', '收货单当前内容与原始确认证据不一致，不能撤回。');
    for (const blocker of await new ProcurementService(this.db).receiptReverseBlockers(receipt.id))
      preview.blockers.push(blocker);
    preview.processedAuditLogId = (await this.repo.processed([sourceId])).get(sourceId) ?? null;
    if (preview.processedAuditLogId)
      block('ALREADY_PROCESSED', '这次收货确认已经冲销。', preview.processedAuditLogId);
    else if (receipt.status !== 'confirmed')
      block('CURRENT_STATUS_INVALID', '收货单当前不是「已确认入库」，不能撤回。');
    preview.eligible = preview.blockers.length === 0;
    return { source, proof, preview };
  }

  async preview(sourceId: number, actorId: number): Promise<GoodsReceiptUndoPreview> {
    await this.admin(actorId);
    return (await this.inspect(sourceId)).preview;
  }

  private async replay(key: string, digest: string): Promise<GoodsReceiptUndoResult | null> {
    const prior = await this.repo.byKey(key);
    if (!prior) return null;
    const saved = z
      .object({
        status: z.literal('reversed'),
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
    const current = await this.repo.receipt(prior.entity_id);
    if (!current) throw new AppError('NOT_FOUND', '已冲销的收货单不存在');
    return {
      sourceAuditLogId: saved._audit.sourceAuditLogId,
      undoAuditLogId: prior.id,
      replayed: true,
      applied: { status: 'reversed', goodsReceiptId: prior.entity_id },
      current,
    };
  }

  async execute(
    sourceId: number,
    input: ServiceBase & { rowVersion: number; reason: string; idempotencyKey: string },
  ): Promise<GoodsReceiptUndoResult> {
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
      if (body.rowVersion !== preview.goodsReceipt!.rowVersion)
        throw new AppError('STALE_WRITE', '收货单版本已变化，请重新检查撤回资格');
      await new ProcurementService(this.db).reverseGoodsReceipt(
        preview.goodsReceipt!.id,
        {
          reason: body.reason,
          rowVersion: body.rowVersion,
          idempotencyKey: body.idempotencyKey,
        },
        {
          actorAccountId: input.actor.id,
          requestId: input.requestId,
          ipHash: input.ipHash,
          now: input.now,
          operationId: crypto.randomUUID(),
        },
        {
          sourceId,
          sourceOperationId: proof!._audit.operationId,
          sourceBefore: source.before_json,
          sourceAfter: source.after_json!,
          inputDigest: digest,
        },
      );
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

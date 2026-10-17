import { z } from 'zod';
import {
  auditTraceSchema,
  contractUndoRequestSchema,
  type DeliveryUndoPreview,
  type DeliveryUndoResult,
} from '@ruiding/shared';
import { AccountRepository } from '../../db/repositories/account.repository';
import { DeliveryService } from './delivery.service';
import {
  DeliveryUndoRepository,
  type DeliverySourceAuditRow,
} from '../../db/repositories/delivery-undo.repository';
import { auditInputDigest } from '../../lib/audit-digest';
import { AppError } from '../../lib/errors';
import type { ServiceBase } from '../contract/contract.service';

const sourceSnapshot = z.object({
  contractId: z.number().int().positive(),
  rowVersion: z.literal(1),
  deliveryNo: z.string().min(1),
  status: z.literal('shipped'),
  shippedDate: z.string(),
  _audit: auditTraceSchema.extend({
    requestId: z.string().min(1),
    primaryEntity: z.object({
      entityType: z.literal('delivery_order'),
      entityId: z.number().int().positive(),
    }),
  }),
});

export class DeliveryUndoService {
  private readonly repo: DeliveryUndoRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new DeliveryUndoRepository(db);
  }

  private async admin(actorId: number) {
    const actor = await new AccountRepository(this.db).findById(actorId);
    if (!actor || !actor.is_active || !actor.is_admin)
      throw new AppError('FORBIDDEN', '仅当前有效管理员可撤回误录发货');
  }

  private proof(source: DeliverySourceAuditRow) {
    if (
      source.action !== 'delivery_order.created' ||
      source.entity_type !== 'delivery_order' ||
      source.before_json !== null ||
      !source.after_json
    )
      return null;
    const result = sourceSnapshot.safeParse(JSON.parse(source.after_json));
    if (!result.success) return null;
    const a = result.data,
      trace = a._audit;
    return trace.outcome === 'success' &&
      trace.primaryEntity.entityType === 'delivery_order' &&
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
    const preview: DeliveryUndoPreview = {
      sourceAuditLogId: sourceId,
      sourceAction: source.action,
      targetStatus: 'reversed',
      delivery: null,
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
        '仅支持来源证据完整的新建发货记录；历史或不支持的记录不可撤回。',
      );
      return { source, proof, preview };
    }
    const delivery = await this.repo.delivery(source.entity_id!);
    if (!delivery) {
      block('DELIVERY_MISSING', '来源发货记录不存在');
      return { source, proof, preview };
    }
    preview.delivery = delivery;
    if (delivery.deliveryNo !== proof.deliveryNo || delivery.contractId !== proof.contractId)
      block('SOURCE_EVIDENCE_INVALID', '发货记录当前内容与原始登记证据不一致，不能撤回。');
    for (const blocker of await new DeliveryService(this.db).reverseDependencyBlockers(delivery.id))
      preview.blockers.push(blocker);
    preview.processedAuditLogId = (await this.repo.processed([sourceId])).get(sourceId) ?? null;
    if (preview.processedAuditLogId)
      block('ALREADY_PROCESSED', '这笔发货已经冲销。', preview.processedAuditLogId);
    else if (delivery.status !== 'shipped')
      block('CURRENT_STATUS_INVALID', '发货记录当前不是「已发货未签收」，不能撤回。');
    preview.eligible = preview.blockers.length === 0;
    return { source, proof, preview };
  }

  async preview(sourceId: number, actorId: number): Promise<DeliveryUndoPreview> {
    await this.admin(actorId);
    return (await this.inspect(sourceId)).preview;
  }

  private async replay(key: string, digest: string): Promise<DeliveryUndoResult | null> {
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
    const current = await this.repo.delivery(prior.entity_id);
    if (!current) throw new AppError('NOT_FOUND', '已冲销的发货记录不存在');
    return {
      sourceAuditLogId: saved._audit.sourceAuditLogId,
      undoAuditLogId: prior.id,
      replayed: true,
      applied: { status: 'reversed', deliveryId: prior.entity_id },
      current,
    };
  }

  async execute(
    sourceId: number,
    input: ServiceBase & { rowVersion: number; reason: string; idempotencyKey: string },
  ): Promise<DeliveryUndoResult> {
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
      if (body.rowVersion !== preview.delivery!.rowVersion)
        throw new AppError('STALE_WRITE', '发货记录版本已变化，请重新检查撤回资格');
      await new DeliveryService(this.db).reverseDeliveryOrder(
        preview.delivery!.id,
        { reason: body.reason, rowVersion: body.rowVersion },
        {
          actorAccountId: input.actor.id,
          requestId: input.requestId,
          ipHash: input.ipHash ?? '',
          now: input.now,
          operationId: crypto.randomUUID(),
        },
        {
          sourceId,
          sourceOperationId: proof!._audit.operationId,
          sourceBefore: source.before_json,
          sourceAfter: source.after_json!,
          idempotencyKey: body.idempotencyKey,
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

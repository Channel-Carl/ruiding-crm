import { z } from 'zod';
import {
  auditTraceSchema,
  contractUndoCurrentSchema,
  contractUndoRequestSchema,
  type ContractUndoPreview,
  type ContractUndoResult,
} from '@ruiding/shared';
import { AccountRepository } from '../../db/repositories/account.repository';
import { ContractRepository } from '../../db/repositories/contract.repository';
import {
  ContractUndoRepository,
  type CompletionAuditRow,
} from '../../db/repositories/contract-undo.repository';
import {
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
} from '../../db/transaction/guarded-batch';
import { auditInputDigest } from '../../lib/audit-digest';
import { AppError } from '../../lib/errors';
import { toPublicContract, type ServiceBase } from './contract.service';

const boundarySchema = z.object({
  maxContractId: z.number().int().nonnegative().safe(),
  enabledAt: z.string().datetime(),
  initializedBy: z.string().min(1),
});
const snapshotSchema = z.object({
  id: z.number().int().positive().safe(),
  rowVersion: z.number().int().positive().safe(),
  status: z.string(),
  completionNote: z.string().nullable(),
});
const completionAfterSchema = snapshotSchema.extend({
  _audit: auditTraceSchema.extend({
    requestId: z.string().min(1),
    primaryEntity: z.object({
      entityType: z.literal('contract'),
      entityId: z.number().int().positive(),
    }),
  }),
});
const resultSchema = z.object({
  id: z.number().int().positive(),
  status: z.literal('performing'),
  rowVersion: z.number().int().positive(),
  _audit: z.object({
    sourceAuditLogId: z.number().int().positive(),
    idempotency: z.object({ inputDigest: z.string() }),
  }),
});

export class ContractUndoService {
  private readonly repo: ContractUndoRepository;
  constructor(private readonly db: D1Database) {
    this.repo = new ContractUndoRepository(db);
  }

  private async admin(actorId: number) {
    const actor = await new AccountRepository(this.db).findById(actorId);
    if (!actor || actor.is_active !== 1 || actor.is_admin !== 1)
      throw new AppError('FORBIDDEN', '仅当前有效管理员可撤销合同完成');
  }
  private proof(source: CompletionAuditRow) {
    const before = snapshotSchema.safeParse(
      source.before_json ? JSON.parse(source.before_json) : null,
    );
    const after = completionAfterSchema.safeParse(
      source.after_json ? JSON.parse(source.after_json) : null,
    );
    if (!before.success || !after.success) return null;
    const b = before.data,
      a = after.data,
      trace = a._audit;
    if (
      source.entity_type !== 'contract' ||
      !['contract.complete', 'contract.complete_override'].includes(source.action) ||
      b.id !== source.entity_id ||
      a.id !== source.entity_id ||
      b.status !== 'performing' ||
      a.status !== 'completed' ||
      a.rowVersion !== b.rowVersion + 1 ||
      trace.outcome !== 'success' ||
      trace.primaryEntity.entityId !== source.entity_id ||
      trace.requestId !== source.request_id ||
      trace.actor.kind !== 'account' ||
      trace.actor.accountId !== source.account_id
    )
      return null;
    return a;
  }
  private async inspect(sourceId: number) {
    if (!Number.isSafeInteger(sourceId) || sourceId <= 0)
      throw new AppError('VALIDATION_ERROR', '操作记录编号无效');
    const source = await this.repo.source(sourceId);
    if (!source) throw new AppError('NOT_FOUND', '找不到这条操作记录');
    const preview: ContractUndoPreview = {
      sourceAuditLogId: sourceId,
      sourceAction: source.action,
      targetStatus: 'performing',
      contract: null,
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
        '仅支持具有完整来源证据的合同完成记录；历史或不支持的记录不可撤销',
      );
      return { preview, source, proof, boundaryJson: null };
    }
    const row = await new ContractRepository(this.db).findById(source.entity_id!);
    if (!row) {
      block('CONTRACT_MISSING', '来源合同不存在');
      return { preview, source, proof, boundaryJson: null };
    }
    preview.contract = contractUndoCurrentSchema.parse(toPublicContract(row));
    const boundary = await this.repo.boundary();
    const parsed = boundarySchema.safeParse(boundary ? JSON.parse(boundary.value_json) : null);
    if (!parsed.success)
      block('BOUNDARY_UNAVAILABLE', '环境尚未完成合同固定边界初始化，请联系管理员完成迁移');
    else if (row.id <= parsed.data.maxContractId)
      block('HISTORICAL_CONTRACT', '此合同属于启用前的历史合同，永久排除在本功能之外');
    preview.processedAuditLogId = (await this.repo.processed([sourceId])).get(sourceId) ?? null;
    if (preview.processedAuditLogId)
      block('ALREADY_PROCESSED', '此完成操作已经撤销', preview.processedAuditLogId);
    if (row.archived_at) block('CONTRACT_ARCHIVED', '请先恢复归档合同，再重新检查');
    if (row.status !== 'completed') block('CURRENT_STATUS_INVALID', '合同当前不是已完成状态');
    if (row.row_version < proof.rowVersion)
      block('VERSION_EVIDENCE_INVALID', '合同当前版本与完成证据冲突');
    const later = await this.repo.laterTransition(row.id, sourceId);
    if (later)
      block(
        'COMPLETION_CYCLE_ENDED',
        '该完成轮次已被后续状态操作取代，请从当前完成记录检查',
        later.id,
      );
    preview.eligible = preview.blockers.length === 0;
    return { preview, source, proof, boundaryJson: boundary?.value_json ?? null };
  }
  async preview(sourceId: number, actorId: number): Promise<ContractUndoPreview> {
    await this.admin(actorId);
    return (await this.inspect(sourceId)).preview;
  }
  private async replay(key: string, digest: string): Promise<ContractUndoResult | null> {
    const prior = await this.repo.byKey(key);
    if (!prior) return null;
    const saved = resultSchema.parse(JSON.parse(prior.after_json));
    if (saved._audit.idempotency.inputDigest !== digest)
      throw new AppError(
        'IDEMPOTENCY_KEY_CONFLICT',
        '该请求编号已用于不同的撤销内容，请核对原结果',
      );
    const current = await new ContractRepository(this.db).findById(saved.id);
    if (!current) throw new AppError('NOT_FOUND', '已撤销的合同当前不存在');
    return {
      sourceAuditLogId: saved._audit.sourceAuditLogId,
      undoAuditLogId: prior.id,
      replayed: true,
      applied: { status: 'performing', rowVersion: saved.rowVersion },
      current: contractUndoCurrentSchema.parse(toPublicContract(current)),
    };
  }
  async execute(
    sourceId: number,
    input: ServiceBase & { rowVersion: number; reason: string; idempotencyKey: string },
  ): Promise<ContractUndoResult> {
    await this.admin(input.actor.id);
    const body = contractUndoRequestSchema.parse({
      rowVersion: input.rowVersion,
      reason: input.reason,
      idempotencyKey: input.idempotencyKey,
    });
    const digest = await auditInputDigest({ sourceId, actorId: input.actor.id, ...body });
    const replay = await this.replay(body.idempotencyKey, digest);
    if (replay) return replay;
    const state = await this.inspect(sourceId);
    if (!state.preview.eligible)
      throw new AppError(
        'VALIDATION_ERROR',
        state.preview.blockers.map((b) => b.message).join('；'),
      );
    if (body.rowVersion !== state.preview.contract!.rowVersion)
      throw new AppError('STALE_WRITE', '合同版本已变化，请重新检查撤销资格');
    let results: D1Result[];
    try {
      results = await this.db.batch(
        this.repo.statements({
          ...input,
          ...body,
          source: state.source,
          sourceOperationId: state.proof!._audit.operationId,
          boundaryJson: state.boundaryJson!,
          inputDigest: digest,
        }),
      );
    } catch (error) {
      if (
        !isGuardedAuditFailure(error) &&
        !isUniqueConstraintFailure(error, /idx_contract_undo_(source|key)/)
      )
        throw error;
      const retry = await this.replay(body.idempotencyKey, digest);
      if (retry) return retry;
      throw new AppError(
        'STALE_WRITE',
        '来源、权限或合同状态已变化，请重新检查；可能已有管理员完成撤销',
      );
    }
    const current = await new ContractRepository(this.db).findById(state.source.entity_id!);
    if (!current) throw new AppError('INTERNAL_ERROR', '撤销后找不到合同');
    return {
      sourceAuditLogId: sourceId,
      undoAuditLogId: Number(results[1]!.meta.last_row_id),
      replayed: false,
      applied: { status: 'performing', rowVersion: body.rowVersion + 1 },
      current: contractUndoCurrentSchema.parse(toPublicContract(current)),
    };
  }
}

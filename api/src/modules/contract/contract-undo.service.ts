import { z } from 'zod';
import {
  auditTraceSchema,
  contractUndoCurrentSchema,
  contractUndoRequestSchema,
  type ContractUndoPreview,
  type ContractUndoResult,
  type ContractUndoTargetStatus,
  CONTRACT_UNDO_SOURCE_ACTIONS,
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
import { contractUndoEffects } from './contract-undo-effects';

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
  signDate: z.string().nullable(),
  effectiveDate: z.string().nullable(),
  cancelledReason: z.string().nullable(),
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
  status: z.enum(['draft', 'signed', 'performing']),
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
      throw new AppError('FORBIDDEN', '仅当前有效管理员可撤销合同状态操作');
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
      !CONTRACT_UNDO_SOURCE_ACTIONS.includes(source.action) ||
      b.id !== source.entity_id ||
      a.id !== source.entity_id ||
      a.rowVersion !== b.rowVersion + 1 ||
      trace.outcome !== 'success' ||
      trace.primaryEntity.entityId !== source.entity_id ||
      trace.requestId !== source.request_id ||
      trace.actor.kind !== 'account' ||
      trace.actor.accountId !== source.account_id
    )
      return null;
    let targetStatus: ContractUndoTargetStatus;
    let undoAction: string;
    if (
      ['contract.complete', 'contract.complete_override'].includes(source.action) &&
      b.status === 'performing' &&
      a.status === 'completed'
    ) {
      targetStatus = 'performing';
      undoAction = 'contract.undo_complete';
    } else if (
      source.action === 'contract.start_performance' &&
      b.status === 'signed' &&
      a.status === 'performing'
    ) {
      targetStatus = 'signed';
      undoAction = 'contract.undo_start_performance';
    } else if (
      source.action === 'contract.cancel' &&
      ['draft', 'signed', 'performing'].includes(b.status) &&
      a.status === 'cancelled'
    ) {
      targetStatus = b.status as ContractUndoTargetStatus;
      undoAction = 'contract.undo_cancel';
    } else if (
      ['contract.sign', 'contract.sign_with_win'].includes(source.action) &&
      b.status === 'draft' &&
      a.status === 'signed'
    ) {
      targetStatus = 'draft';
      undoAction = 'contract.undo_sign';
    } else return null;
    return { ...a, before: b, targetStatus, undoAction };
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
    const block = (code: string, message: string, auditLogId?: number) => {
      if (!preview.blockers.some((blocker) => blocker.code === code))
        preview.blockers.push({ code, message, ...(auditLogId ? { auditLogId } : {}) });
    };
    const proof = this.proof(source);
    if (!proof) {
      block(
        'SOURCE_EVIDENCE_INVALID',
        '仅支持具有完整来源证据的合同状态操作；历史或不支持的记录不可撤销',
      );
      return { preview, source, proof, boundaryJson: null, effects: null, row: null };
    }
    const row = await new ContractRepository(this.db).findById(source.entity_id!);
    if (!row) {
      block('CONTRACT_MISSING', '来源合同不存在');
      return { preview, source, proof, boundaryJson: null, effects: null, row: null };
    }
    preview.contract = contractUndoCurrentSchema.parse(toPublicContract(row));
    preview.targetStatus = proof.targetStatus;
    const boundary = await this.repo.boundary();
    const parsed = boundarySchema.safeParse(boundary ? JSON.parse(boundary.value_json) : null);
    if (!parsed.success)
      block('BOUNDARY_UNAVAILABLE', '环境尚未完成合同固定边界初始化，请联系管理员完成迁移');
    else if (row.id <= parsed.data.maxContractId)
      block('HISTORICAL_CONTRACT', '此合同属于启用前的历史合同，永久排除在本功能之外');
    preview.processedAuditLogId = (await this.repo.processed([sourceId])).get(sourceId) ?? null;
    if (preview.processedAuditLogId)
      block('ALREADY_PROCESSED', '此合同操作已经撤销', preview.processedAuditLogId);
    if (row.archived_at) block('CONTRACT_ARCHIVED', '请先恢复归档合同，再重新检查');
    if (row.status !== proof.status)
      block('CURRENT_STATUS_INVALID', '合同当前状态已不再是这次操作的结果');
    if (
      proof.undoAction === 'contract.undo_sign' &&
      (row.sign_date !== proof.signDate || row.effective_date !== proof.effectiveDate)
    )
      block('SIGN_FIELDS_CHANGED', '合同签署日期或生效日期已被后续修改，不能覆盖。');
    if (row.row_version < proof.rowVersion)
      block('VERSION_EVIDENCE_INVALID', '合同当前版本与完成证据冲突');
    const later = await this.repo.laterTransition(row.id, sourceId);
    if (later)
      block(
        'COMPLETION_CYCLE_ENDED',
        '该操作之后还有未撤销的合同状态操作，请先撤销后续操作',
        later.id,
      );
    const effects = await contractUndoEffects(this.db, source, proof._audit.operationId);
    for (const predicate of effects.predicates) {
      const result = await this.db
        .prepare(`SELECT (${predicate.sql}) AS blocked`)
        .bind(...predicate.params)
        .first<{ blocked: number }>();
      if (result!.blocked) block(predicate.code, predicate.message);
    }
    preview.eligible = preview.blockers.length === 0;
    return { preview, source, proof, boundaryJson: boundary?.value_json ?? null, effects, row };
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
      applied: { status: saved.status, rowVersion: saved.rowVersion },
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
    const undoOperationId = crypto.randomUUID();
    try {
      results = await this.db.batch([
        ...this.repo.statements({
          ...input,
          ...body,
          source: state.source,
          sourceOperationId: state.proof!._audit.operationId,
          boundaryJson: state.boundaryJson!,
          inputDigest: digest,
          targetStatus: state.proof!.targetStatus,
          undoAction: state.proof!.undoAction,
          undoOperationId,
          beforeContract: toPublicContract(state.row!),
          restoredFields: state.proof!.before,
          predicates: state.effects!.predicates,
        }),
        ...state.effects!.statements(input, undoOperationId),
      ]);
    } catch (error) {
      if (
        !isGuardedAuditFailure(error) &&
        !isUniqueConstraintFailure(error, /idx_contract_(?:status_)?undo_(source|key)/)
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
      applied: { status: state.proof!.targetStatus, rowVersion: body.rowVersion + 1 },
      current: contractUndoCurrentSchema.parse(toPublicContract(current)),
    };
  }
}

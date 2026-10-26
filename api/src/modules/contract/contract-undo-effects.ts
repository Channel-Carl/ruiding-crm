import { auditObjectSql, auditStatement } from '../../db/transaction/audit-and-settings';
import { assetStoredSnapshot } from '../../db/transaction/asset-audit';
import { contractChildSnapshot } from '../../db/transaction/contract-audit';
import { opportunityStoredSnapshot } from '../../db/transaction/opportunity-audit';
import { releaseStockStatements } from '../../lib/allocation-sql';
import { EFFECTIVE_RECEIPT_WHERE_CLAUSE } from '../../lib/payment-sql';
import { EFFECTIVE_DELIVERY_ORDER_WHERE } from '../../lib/delivery-sql';
import type { CompletionAuditRow } from '../../db/repositories/contract-undo.repository';
import type { ServiceBase } from './contract.service';
import { z } from 'zod';
import { auditTraceSchema } from '@ruiding/shared';

export type UndoPredicate = { code: string; message: string; sql: string; params: unknown[] };
type EffectAudit = {
  id: number;
  entity_id: number;
  entity_type: string;
  account_id: number;
  request_id: string;
  action: string;
  before_json: string | null;
  after_json: string;
};
type Snapshot = Record<string, unknown>;
const releasedAllocationSchema = z
  .object({
    id: z.number().int().positive(),
    contractItemId: z.number().int().positive(),
    allocationSourceType: z.enum(['on_hand_item', 'on_hand_batch', 'purchase_item']),
    inventoryItemId: z.number().int().positive().nullable(),
    inventoryBatchId: z.number().int().positive().nullable(),
    purchaseOrderItemId: z.number().int().positive().nullable(),
    allocatedQuantity: z.number().int().positive(),
    status: z.enum(['active', 'released']),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .passthrough();
const CHILDREN = `json_extract(after_json,'$._audit.causedByOperationId')=? OR
 json_extract(after_json,'$._audit.causedByOperationId') IN (
 SELECT json_extract(after_json,'$._audit.operationId') FROM audit_log
 WHERE action IN ('asset.generate_from_contract_item','inventory.batch_auto_allocated')
 AND json_extract(after_json,'$._audit.causedByOperationId')=?)
 OR (action='asset.maintenance_import' AND request_id=?)`;
const allocationSnapshot = auditObjectSql({
  ...Object.fromEntries(
    Object.entries({
      id: 'id',
      contractItemId: 'contract_item_id',
      allocationSourceType: 'allocation_source_type',
      inventoryItemId: 'inventory_item_id',
      inventoryBatchId: 'inventory_batch_id',
      purchaseOrderItemId: 'purchase_order_item_id',
      allocatedQuantity: 'allocated_quantity',
      status: 'status',
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    }).map(([key, column]) => [key, { sql: `sa.${column}` }]),
  ),
  contractId: { sql: '(SELECT contract_id FROM contract_item WHERE id=sa.contract_item_id)' },
});

// Compare business fields without rewinding versions or restoring entire historical rows.
function matches(snapshotSql: string, saved: Snapshot) {
  return {
    sql: `NOT EXISTS(SELECT 1 FROM json_each(?) f
    WHERE f.key NOT IN ('_audit','rowVersion','updatedAt')
    AND json_extract(${snapshotSql},'$.'||f.key) IS NOT f.value)`,
    params: [JSON.stringify(saved)],
  };
}

/** Effects owned by the named contract actions; no recursive business dependency traversal. */
export async function contractUndoEffects(
  db: D1Database,
  source: CompletionAuditRow,
  operationId: string,
) {
  const predicates: UndoPredicate[] = [];
  const writes: Array<
    (input: ServiceBase & { reason: string }, undoId: string) => D1PreparedStatement[]
  > = [];
  const block = (code: string, message: string, sql: string, params: unknown[]) =>
    predicates.push({ code, message, sql, params });
  const contractId = source.entity_id!;
  if (!['contract.sign', 'contract.sign_with_win', 'contract.cancel'].includes(source.action))
    return { predicates, statements: () => [] as D1PreparedStatement[] };
  const children = (
    await db
      .prepare(
        `SELECT id,entity_id,entity_type,account_id,request_id,action,before_json,after_json FROM audit_log
    WHERE ${CHILDREN} ORDER BY id`,
      )
      .bind(operationId, operationId, source.request_id)
      .all<EffectAudit>()
  ).results;
  // Invalid source evidence is a visible business refusal, never a guessed stock restoration.
  for (const row of children) {
    const after = JSON.parse(row.after_json) as Snapshot;
    const trace = auditTraceSchema
      .extend({
        requestId: z.string().min(1),
        primaryEntity: z.object({
          entityType: z.string(),
          entityId: z.number().int().positive().nullable(),
        }),
      })
      .safeParse(after._audit);
    let valid =
      trace.success &&
      trace.data.outcome === 'success' &&
      trace.data.requestId === source.request_id &&
      trace.data.actor.kind === 'account' &&
      trace.data.actor.accountId === source.account_id &&
      trace.data.actor.accountId === row.account_id &&
      trace.data.requestId === row.request_id &&
      trace.data.primaryEntity.entityId === row.entity_id &&
      trace.data.primaryEntity.entityType === row.entity_type;
    if (row.action === 'asset.create')
      valid =
        valid &&
        z
          .object({
            id: z.literal(row.entity_id),
            sourceType: z.literal('our_contract'),
            contractItemId: z.number().int().positive(),
            rowVersion: z.number().int().positive(),
            lifecycleStatus: z.literal('planned'),
            quantity: z.number().int().positive(),
          })
          .safeParse(after).success;
    if (row.action === 'payment_installment.create')
      valid =
        valid &&
        z
          .object({
            id: z.literal(row.entity_id),
            contractId: z.literal(contractId),
            rowVersion: z.number().int().positive(),
            name: z.string(),
            dueDate: z.string(),
            amountCents: z.number().int().nonnegative(),
            cancelledAt: z.null(),
          })
          .safeParse(after).success;
    if (row.action === 'supply_allocation.create')
      valid =
        valid &&
        z
          .object({
            id: z.literal(row.entity_id),
            contractId: z.literal(contractId),
            contractItemId: z.number().int().positive(),
            inventoryBatchId: z.number().int().positive(),
            allocatedQuantity: z.number().int().positive(),
            status: z.literal('active'),
          })
          .safeParse(after).success;
    if (row.action === 'supply_allocation.released') {
      const before = releasedAllocationSchema.safeParse(
        row.before_json ? JSON.parse(row.before_json) : null,
      );
      const released = releasedAllocationSchema.safeParse(after);
      valid = valid && before.success && released.success;
      if (before.success && released.success)
        valid =
          valid &&
          before.data.id === row.entity_id &&
          before.data.status === 'active' &&
          released.data.status === 'released' &&
          Object.keys(before.data)
            .filter((k) => !['_audit', 'status', 'updatedAt'].includes(k))
            .every((k) => before.data[k] === released.data[k]);
    }
    if (row.action === 'opportunity.win') {
      const owned = z.object({
        id: z.number().int().positive(),
        status: z.enum(['open', 'on_hold', 'won']),
        wonDate: z.string().nullable(),
        lostDate: z.string().nullable(),
        lostReason: z.string().nullable(),
        holdReason: z.string().nullable(),
        resumeDate: z.string().nullable(),
        currentBlocker: z.string().nullable(),
        lastMeaningfulActivityAt: z.string().nullable(),
      });
      const before = owned.safeParse(row.before_json ? JSON.parse(row.before_json) : null),
        won = owned.safeParse(after);
      valid = valid && before.success && won.success;
      if (before.success && won.success)
        valid =
          valid &&
          before.data.id === row.entity_id &&
          won.data.id === row.entity_id &&
          before.data.status !== 'won' &&
          won.data.status === 'won';
    }
    if (!valid) {
      block('SOURCE_EVIDENCE_INVALID', '原操作的配套记录证据不完整，不能安全撤销。', '1', []);
      return { predicates, statements: () => [] as D1PreparedStatement[] };
    }
  }
  block(
    'SOURCE_EFFECTS_CHANGED',
    '原操作的关联记录证据发生变化，请重新检查。',
    `(SELECT json_group_array(json_array(id,action,entity_type,entity_id,account_id,request_id,before_json,after_json)) FROM
     (SELECT id,action,entity_type,entity_id,account_id,request_id,before_json,after_json FROM audit_log WHERE ${CHILDREN} ORDER BY id))<>?`,
    [
      operationId,
      operationId,
      source.request_id,
      JSON.stringify(
        children.map((r) => [
          r.id,
          r.action,
          r.entity_type,
          r.entity_id,
          r.account_id,
          r.request_id,
          r.before_json,
          r.after_json,
        ]),
      ),
    ],
  );
  const childAudit = (
    input: ServiceBase & { reason: string },
    undoId: string,
    row: EffectAudit,
    action: string,
    entityType: string,
    before: unknown,
    after: unknown,
    rowSource?: { sql: string; params: unknown[] },
  ) => {
    const audit = auditStatement({
      accountId: input.actor.id,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      reason: input.reason,
      action,
      entityType,
      entityId: row.entity_id,
      before,
      after,
      rowSource,
      metadata: {
        causedByOperationId: undoId,
        sourceAuditLogId: row.id,
        sourceOperationId: operationId,
      },
    });
    return db.prepare(audit.sql).bind(...audit.params);
  };
  if (source.action === 'contract.cancel') {
    const released = children.filter((r) => r.action === 'supply_allocation.released');
    for (const row of released) {
      const before = JSON.parse(row.before_json!) as Snapshot,
        after = JSON.parse(row.after_json) as Snapshot;
      const equal = matches(allocationSnapshot.sql, after);
      block(
        'RELEASED_STOCK_CHANGED',
        '作废时释放的库存占用已被修改，不能恢复原占用。',
        `NOT EXISTS(SELECT 1 FROM supply_allocation sa JOIN contract_item ci ON ci.id=sa.contract_item_id
          WHERE sa.id=? AND ci.contract_id=? AND ${equal.sql})`,
        [row.entity_id, contractId, ...equal.params],
      );
      const itemId = before.inventoryItemId,
        batchId = before.inventoryBatchId;
      if (itemId)
        block(
          'ORIGINAL_ITEM_UNAVAILABLE',
          '原锁定实物已被使用、占用或不再可用，不能撤销作废。',
          `NOT EXISTS(SELECT 1 FROM inventory_item WHERE id=? AND ownership='company'
         AND custody_status='company' AND quality_status='qualified' AND archived_at IS NULL)
         OR EXISTS(SELECT 1 FROM supply_allocation WHERE inventory_item_id=? AND status='active')
         OR EXISTS(SELECT 1 FROM asset_inventory_item_link l JOIN asset a ON a.id=l.asset_id
           WHERE l.inventory_item_id=? AND l.is_active=1 AND a.contract_item_id IS NOT ?)`,
          [itemId, itemId, itemId, before.contractItemId],
        );
      else if (batchId) {
        const total = released.reduce((sum, r) => {
          const b = JSON.parse(r.before_json!) as Snapshot;
          return sum + (b.inventoryBatchId === batchId ? Number(b.allocatedQuantity) : 0);
        }, 0);
        block(
          'ORIGINAL_BATCH_UNAVAILABLE',
          '原锁定批次的可用库存不足，不能撤销作废。',
          `NOT EXISTS(SELECT 1 FROM inventory_batch WHERE id=? AND ownership='company'
            AND custody_status='company' AND quality_status='qualified' AND on_hand_quantity-allocated_quantity>=?)`,
          [batchId, total],
        );
      } else block('ORIGINAL_STOCK_UNSUPPORTED', '该历史占用不是现货，无法安全恢复。', '1', []);
      writes.push((input, undoId) => {
        const statements = [
          childAudit(
            input,
            undoId,
            row,
            'supply_allocation.restore',
            'supply_allocation',
            allocationSnapshot,
            auditObjectSql({
              id: { sql: 'sa.id' },
              status: { sql: "'active'" },
              allocatedQuantity: { sql: 'sa.allocated_quantity' },
              updatedAt: { sql: '?', params: [input.now] },
            }),
            { sql: 'FROM supply_allocation sa WHERE sa.id=?', params: [row.entity_id] },
          ),
        ];
        if (batchId) {
          const audit = auditStatement({
            accountId: input.actor.id,
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
            reason: input.reason,
            action: 'inventory_batch.allocate',
            entityType: 'inventory_batch',
            entityId: Number(batchId),
            before: auditObjectSql({
              allocatedQuantity: { sql: 'b.allocated_quantity' },
              rowVersion: { sql: 'b.row_version' },
            }),
            after: auditObjectSql({
              allocatedQuantity: {
                sql: 'b.allocated_quantity+?',
                params: [before.allocatedQuantity],
              },
              rowVersion: { sql: 'b.row_version+1' },
            }),
            metadata: { causedByOperationId: undoId },
            rowSource: { sql: 'FROM inventory_batch b WHERE b.id=?', params: [batchId] },
          });
          statements.push(
            db.prepare(audit.sql).bind(...audit.params),
            db
              .prepare(
                'UPDATE inventory_batch SET allocated_quantity=allocated_quantity+?,row_version=row_version+1,updated_at=? WHERE id=?',
              )
              .bind(before.allocatedQuantity, input.now, batchId),
          );
        }
        statements.push(
          db
            .prepare("UPDATE supply_allocation SET status='active',updated_at=? WHERE id=?")
            .bind(input.now, row.entity_id),
        );
        return statements;
      });
    }
  } else {
    block(
      'EFFECTIVE_PAYMENT_EXISTS',
      '合同已有有效到款，请先撤回到款再撤销签署。',
      `EXISTS(SELECT 1 FROM payment_receipt r JOIN payment_installment i ON i.id=r.payment_installment_id
        WHERE i.contract_id=? AND ${EFFECTIVE_RECEIPT_WHERE_CLAUSE})`,
      [contractId],
    );
    block(
      'EFFECTIVE_DELIVERY_EXISTS',
      '合同已有有效发货，请先撤回发货再撤销签署。',
      `EXISTS(SELECT 1 FROM delivery_order do WHERE do.contract_id=? AND ${EFFECTIVE_DELIVERY_ORDER_WHERE})`,
      [contractId],
    );
    const assets = children.filter((r) => r.action === 'asset.create');
    block(
      'LATER_ASSET_EXISTS',
      '合同存在签署之后另外生成的设备，请先处理设备。',
      `EXISTS(SELECT 1 FROM asset a JOIN contract_item ci ON ci.id=a.contract_item_id
        WHERE ci.contract_id=? AND a.archived_at IS NULL AND a.id NOT IN(SELECT value FROM json_each(?))
        AND NOT EXISTS(SELECT 1 FROM audit_log l WHERE l.action='asset.create' AND l.entity_type='asset'
          AND l.entity_id=a.id AND l.id<?))`,
      [contractId, JSON.stringify(assets.map((r) => r.entity_id)), source.id],
    );
    for (const row of assets) {
      const equal = matches(assetStoredSnapshot().sql, JSON.parse(row.after_json) as Snapshot);
      block(
        'GENERATED_ASSET_CHANGED',
        '签署生成的设备已有后续修改、绑定、交付或售后，不能撤销签署。',
        `NOT EXISTS(SELECT 1 FROM asset a WHERE a.id=? AND ${equal.sql})
         OR EXISTS(SELECT 1 FROM asset_inventory_item_link WHERE asset_id=? AND is_active=1)
         OR EXISTS(SELECT 1 FROM service_case sc WHERE sc.status<>'cancelled' AND (sc.asset_id=? OR EXISTS(SELECT 1 FROM service_case_asset sa WHERE sa.service_case_id=sc.id AND sa.asset_id=?)))`,
        [row.entity_id, ...equal.params, row.entity_id, row.entity_id, row.entity_id],
      );
      const planIds = children
        .filter((r) => r.action === 'asset.maintenance_import' && r.entity_id === row.entity_id)
        .map((r) => Number((JSON.parse(r.after_json) as Snapshot).planId));
      block(
        'MAINTENANCE_PLAN_CHANGED',
        '签署生成设备的维护计划已有后续处理，不能撤销签署。',
        `EXISTS(SELECT 1 FROM asset_maintenance_plan WHERE asset_id=? AND
          (id NOT IN(SELECT value FROM json_each(?)) OR row_version<>1 OR archived_at IS NOT NULL))`,
        [row.entity_id, JSON.stringify(planIds)],
      );
      writes.push((input, undoId) => [
        childAudit(
          input,
          undoId,
          row,
          'asset.undo_contract_sign',
          'asset',
          assetStoredSnapshot(),
          assetStoredSnapshot({
            archivedAt: { sql: '?', params: [input.now] },
            rowVersion: { sql: 'a.row_version+1' },
            updatedAt: { sql: '?', params: [input.now] },
          }),
          { sql: 'FROM asset a WHERE a.id=?', params: [row.entity_id] },
        ),
        db
          .prepare(
            'UPDATE asset SET archived_at=?,archived_by_account_id=?,updated_at=?,row_version=row_version+1 WHERE id=?',
          )
          .bind(input.now, input.actor.id, input.now, row.entity_id),
        ...planIds.flatMap((planId) => {
          const audit = auditStatement({
            accountId: input.actor.id,
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
            reason: input.reason,
            action: 'asset.maintenance.archive',
            entityType: 'asset',
            entityId: row.entity_id,
            before: { planId, archivedAt: null },
            after: { planId, archivedAt: input.now },
            metadata: { causedByOperationId: undoId },
          });
          return [
            db.prepare(audit.sql).bind(...audit.params),
            db
              .prepare(
                'UPDATE asset_maintenance_plan SET archived_at=?,updated_at=?,row_version=row_version+1 WHERE id=?',
              )
              .bind(input.now, input.now, planId),
          ];
        }),
      ]);
    }
    for (const row of children.filter((r) => r.action === 'payment_installment.create')) {
      const equal = matches(
        contractChildSnapshot('payment_installment').sql,
        JSON.parse(row.after_json) as Snapshot,
      );
      block(
        'GENERATED_PLAN_CHANGED',
        '签署自动创建的回款计划已有后续修改，请先处理回款计划。',
        `NOT EXISTS(SELECT 1 FROM payment_installment r WHERE r.id=? AND ${equal.sql})`,
        [row.entity_id, ...equal.params],
      );
      writes.push((input, undoId) => [
        childAudit(
          input,
          undoId,
          row,
          'payment_installment.undo_contract_sign',
          'payment_installment',
          contractChildSnapshot('payment_installment'),
          contractChildSnapshot('payment_installment', {
            cancelledAt: { sql: '?', params: [input.now] },
            cancelledByAccountId: { sql: '?', params: [input.actor.id] },
            cancelReason: { sql: '?', params: [input.reason] },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [input.now] },
          }),
          { sql: 'FROM payment_installment r WHERE r.id=?', params: [row.entity_id] },
        ),
        db
          .prepare(
            'UPDATE payment_installment SET cancelled_at=?,cancelled_by_account_id=?,cancel_reason=?,updated_at=?,row_version=row_version+1 WHERE id=?',
          )
          .bind(input.now, input.actor.id, input.reason, input.now, row.entity_id),
      ]);
    }
    const ownAllocations = children.filter((r) => r.action === 'supply_allocation.create'),
      ownIds = ownAllocations.map((r) => r.entity_id);
    block(
      'LATER_STOCK_ALLOCATION',
      '签署后另有有效库存占用，请先释放后再撤销签署。',
      `EXISTS(SELECT 1 FROM supply_allocation sa JOIN contract_item ci ON ci.id=sa.contract_item_id
        WHERE ci.contract_id=? AND sa.status='active' AND sa.id NOT IN(SELECT value FROM json_each(?))
        AND NOT EXISTS(SELECT 1 FROM audit_log l WHERE l.entity_type='supply_allocation' AND l.entity_id=sa.id
          AND l.action='supply_allocation.create' AND l.id<?))`,
      [contractId, JSON.stringify(ownIds), source.id],
    );
    for (const row of ownAllocations) {
      const equal = matches(allocationSnapshot.sql, JSON.parse(row.after_json) as Snapshot);
      block(
        'SIGN_STOCK_CHANGED',
        '签署新增的库存占用已被修改，不能撤销签署。',
        `EXISTS(SELECT 1 FROM supply_allocation sa WHERE sa.id=? AND sa.status='active' AND NOT (${equal.sql}))`,
        [row.entity_id, ...equal.params],
      );
    }
    writes.push((input, undoId) =>
      releaseStockStatements(
        db,
        contractId,
        input.now,
        {
          accountId: input.actor.id,
          requestId: input.requestId,
          ipHash: input.ipHash,
          causedByOperationId: undoId,
        },
        false,
        ownIds,
      ),
    );
    const wonFields = {
      status: 'status',
      wonDate: 'won_date',
      lostDate: 'lost_date',
      lostReason: 'lost_reason',
      holdReason: 'hold_reason',
      resumeDate: 'resume_date',
      currentBlocker: 'current_blocker',
      lastMeaningfulActivityAt: 'last_meaningful_activity_at',
    };
    for (const row of children.filter((r) => r.action === 'opportunity.win')) {
      const before = JSON.parse(row.before_json!) as Snapshot,
        after = JSON.parse(row.after_json) as Snapshot;
      const selected = Object.fromEntries(Object.keys(wonFields).map((key) => [key, after[key]]));
      const equal = matches(opportunityStoredSnapshot().sql, selected);
      block(
        'LINKED_OPPORTUNITY_CHANGED',
        '签署推进的商机已有后续变化或被其他合同使用，不能撤销签署。',
        `NOT EXISTS(SELECT 1 FROM opportunity o WHERE o.id=? AND o.archived_at IS NULL AND ${equal.sql})
         OR EXISTS(SELECT 1 FROM contract_opportunity co JOIN contract c ON c.id=co.contract_id
           WHERE co.opportunity_id=? AND c.id<>? AND c.status IN('signed','performing','completed'))
         OR EXISTS(SELECT 1 FROM opportunity WHERE previous_opportunity_id=? AND archived_at IS NULL)`,
        [row.entity_id, ...equal.params, row.entity_id, contractId, row.entity_id],
      );
      writes.push((input, undoId) => {
        const changes = Object.fromEntries(
          Object.keys(wonFields).map((key) => [key, { sql: '?', params: [before[key]] }]),
        );
        return [
          childAudit(
            input,
            undoId,
            row,
            'opportunity.undo_contract_sign',
            'opportunity',
            opportunityStoredSnapshot(),
            opportunityStoredSnapshot({
              ...changes,
              rowVersion: { sql: 'o.row_version+1' },
              updatedAt: { sql: '?', params: [input.now] },
            }),
            { sql: 'FROM opportunity o WHERE o.id=?', params: [row.entity_id] },
          ),
          db
            .prepare(
              `UPDATE opportunity SET ${Object.values(wonFields)
                .map((column) => `${column}=?`)
                .join(',')},updated_at=?,row_version=row_version+1 WHERE id=?`,
            )
            .bind(...Object.keys(wonFields).map((key) => before[key]), input.now, row.entity_id),
        ];
      });
    }
  }
  return {
    predicates,
    statements: (input: ServiceBase & { reason: string }, undoId: string) =>
      writes.flatMap((write) => write(input, undoId)),
  };
}

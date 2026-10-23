import { prepareBusinessFields } from '../../lib/business-field-requirements';
import { stockCreatedAudit, stockUpdateAudit } from '../transaction/stock-audit';
import type { RequestOperationContext } from '../../lib/actor';
import { auditInputDigest } from '../../lib/audit-digest';
import {
  auditObjectSql,
  auditStatement,
  guardedAuditStatement,
  type AuditEntityId,
} from '../transaction/audit-and-settings';
import { runGuardedBatch } from '../transaction/guarded-batch';
import { beijingToday, calculateLandedCosts, normalizeSerialNo } from '@ruiding/shared';
import type {
  AuditMetadata,
  CreateGoodsReceiptInput,
  CreatePurchaseOrderInput,
  PurchaseOrderQuery,
  ReverseGoodsReceiptInput,
  UpdatePurchaseOrderInput,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { escapeLike } from '../../lib/query';
import { autoLockBatchForPendingContracts } from '../../lib/allocation-sql';
import { EFFECTIVE_DELIVERY_ORDER_WHERE } from '../../lib/delivery-sql';
import { isGuardedAuditFailure, isUniqueConstraintFailure } from '../transaction/guarded-batch';

/** Write context for procurement operations; the ip hash is absent for audit-log undo. */
export type ProcurementWriteContext = {
  actorAccountId: number;
  requestId: string;
  ipHash: string | null;
  now: string;
  operationId: string;
};

/** Undo provenance attached to a reversal requested from the operation record. */
export type GoodsReceiptReverseUndo = {
  sourceId: number;
  sourceOperationId: string;
  sourceBefore: string | null;
  sourceAfter: string;
  inputDigest: string;
};

type ReceiptDependencyPredicate = {
  code: string;
  message: string;
  sql: string;
  params: unknown[];
};

export interface PurchaseOrderRow {
  id: number;
  order_no: string;
  supplier_id: number;
  supplier_name?: string;
  product_brands?: string | null;
  currency?: string;
  fx_rate?: number;
  status: string;
  total_amount_cents?: number;
  other_cost_cents?: number;
  owner_account_id: number;
  owner_name?: string;
  order_date: string | null;
  expected_delivery_date: string | null;
  is_direct_ship: number;
  direct_contract_id: number | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
}

export interface PurchaseOrderItemRow {
  id: number;
  purchase_order_id: number;
  product_id: number;
  product_name?: string;
  product_brand?: string;
  product_model?: string;
  inventory_mode?: string;
  ordered_quantity: number;
  cancelled_quantity: number;
  received_quantity?: number;
  unit_price_cents?: number;
  total_price_cents?: number;
  currency?: string;
  fx_rate?: number;
  landed_unit_cost_cents?: number;
  expected_date: string | null;
  remark: string | null;
  serials?: Array<{ id: number; serial_no: string }>;
  batches?: Array<{ id: number; batch_no: string }>;
  created_at: string;
  updated_at: string;
}

type IdempotencyRecord = {
  inputFingerprint?: string;
  _audit?: { operationId?: string; idempotency?: { inputDigest: string } };
  resultNo?: string;
};

function purchaseOrderSnapshot() {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries({
        id: 'id',
        orderNo: 'order_no',
        supplierId: 'supplier_id',
        currency: 'currency',
        fxRate: 'fx_rate',
        status: 'status',
        totalAmountCents: 'total_amount_cents',
        otherCostCents: 'other_cost_cents',
        ownerAccountId: 'owner_account_id',
        orderDate: 'order_date',
        expectedDeliveryDate: 'expected_delivery_date',
        isDirectShip: 'is_direct_ship',
        directContractId: 'direct_contract_id',
        remark: 'remark',
        rowVersion: 'row_version',
      }).map(([key, column]) => [key, { sql: `po.${column}` }]),
    ),
  );
}

function purchaseItemSnapshot(next?: Record<string, unknown>) {
  return auditObjectSql(
    Object.fromEntries(
      Object.entries({
        id: 'id',
        purchaseOrderId: 'purchase_order_id',
        productId: 'product_id',
        orderedQuantity: 'ordered_quantity',
        cancelledQuantity: 'cancelled_quantity',
        unitPriceCents: 'unit_price_cents',
        totalPriceCents: 'total_price_cents',
        currency: 'currency',
        fxRate: 'fx_rate',
        expectedDate: 'expected_date',
        remark: 'remark',
      }).map(([key, column]) => [
        key,
        next && key in next ? { sql: '?', params: [next[key]] } : { sql: `poi.${column}` },
      ]),
    ),
  );
}

/** 采购详情与利润批读共用同一人民币单价和整单杂费分摊。 */
function withLandedUnitCosts(order: PurchaseOrderRow, rawItems: PurchaseOrderItemRow[]) {
  const landedOutputs = calculateLandedCosts(
    rawItems.map((it) => {
      const fxRate = it.fx_rate ?? order.fx_rate ?? 100_000_000;
      const rmbUnitPriceCents =
        it.currency === 'CNY'
          ? (it.unit_price_cents ?? 0)
          : Math.round(((it.unit_price_cents ?? 0) * fxRate) / 100_000_000);
      return {
        id: it.id,
        quantity: it.ordered_quantity,
        rmbUnitPriceCents,
      };
    }),
    order.other_cost_cents ?? 0,
  );
  const landedMap = new Map(landedOutputs.map((lo) => [lo.id, lo.landedUnitPriceCents]));
  return rawItems.map((it) => ({
    ...it,
    landed_unit_cost_cents: landedMap.get(it.id) ?? it.unit_price_cents,
  }));
}

export class ProcurementRepository {
  constructor(private readonly db: D1Database) {}

  private namespacedIdempotencyKey(action: string, key: string): string {
    return `procurement:${action}:${key}`;
  }

  private async findIdempotencyRecord(
    action: string,
    key: string,
  ): Promise<IdempotencyRecord | null> {
    const row = await this.db
      .prepare(
        `SELECT after_json
         FROM audit_log
         WHERE entity_type IN ('goods_receipt', 'purchase_order') AND action = ? AND (json_extract(after_json, '$._audit.idempotency.key') = ? OR (json_extract(after_json, '$._audit.idempotency.key') IS NULL AND request_id = ?))
         ORDER BY id ASC
         LIMIT 1`,
      )
      .bind(action, key, this.namespacedIdempotencyKey(action, key))
      .first<{ after_json: string | null }>();
    if (!row?.after_json) return null;
    try {
      return JSON.parse(row.after_json) as IdempotencyRecord;
    } catch {
      throw new AppError('INTERNAL_ERROR', '幂等记录损坏，请联系管理员');
    }
  }

  private idempotencyGuardStatement(input: {
    action: string;
    key: string;
    fingerprint: string;
    inputDigestOverride?: string;
    resultNo?: string;
    actorId: number;
    entityType: string;
    entityId: AuditEntityId;
    now: string;
    context: ProcurementWriteContext;
    additionalConditionSql?: string;
    additionalConditionParams?: unknown[];
    reason?: string;
    before?: unknown;
    after?: Record<string, unknown>;
    metadataExtra?: Partial<
      Pick<AuditMetadata, 'sourceAuditLogId' | 'sourceOperationId' | 'sourceAction'>
    >;
  }): D1PreparedStatement {
    const audit = guardedAuditStatement({
      accountId: input.context.actorAccountId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before,
      after: { ...input.after, ...(input.resultNo ? { resultNo: input.resultNo } : {}) },
      reason: input.reason,
      requestId: input.context.requestId,
      ipHash: input.context.ipHash,
      createdAt: input.context.now,
      metadata: {
        operationId: input.context.operationId,
        ...(input.metadataExtra ?? {}),
        idempotency: {
          key: input.key,
          scope: input.action,
          inputDigest: input.inputDigestOverride ?? input.fingerprint,
        },
      },
      guards: [],
      requireCondition: {
        sql: `NOT EXISTS (SELECT 1 FROM audit_log WHERE entity_type IN ('goods_receipt', 'purchase_order') AND action = ? AND
          (json_extract(after_json, '$._audit.idempotency.key') = ? OR (json_extract(after_json, '$._audit.idempotency.key') IS NULL AND request_id = ?)))${input.additionalConditionSql ? ` AND (${input.additionalConditionSql})` : ''}`,
        params: [
          input.action,
          input.key,
          this.namespacedIdempotencyKey(input.action, input.key),
          ...(input.additionalConditionParams ?? []),
        ],
      },
    });
    return this.db.prepare(audit.sql).bind(...audit.params);
  }

  private async assertIdempotencyReplay(
    record: IdempotencyRecord,
    fingerprint: string,
  ): Promise<void> {
    const saved =
      record._audit?.idempotency?.inputDigest ??
      (record.inputFingerprint
        ? await auditInputDigest(JSON.parse(record.inputFingerprint))
        : undefined);
    if (saved !== fingerprint)
      throw new AppError('IDEMPOTENCY_KEY_CONFLICT', '同一幂等键已用于不同的采购请求');
  }

  private async findReceiptIdByResultNo(resultNo: string | undefined): Promise<number> {
    if (!resultNo) {
      throw new AppError('INTERNAL_ERROR', '幂等记录缺少收货单号');
    }
    const receipt = await this.db
      .prepare(`SELECT id FROM goods_receipt WHERE receipt_no = ?`)
      .bind(resultNo)
      .first<{ id: number }>();
    if (!receipt) {
      throw new AppError('INTERNAL_ERROR', '幂等记录对应的收货单不存在');
    }
    return receipt.id;
  }

  private async generateOrderNo(): Promise<string> {
    const today = beijingToday().replace(/-/g, '').slice(2);
    const prefix = `PO${today}`;
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM purchase_order WHERE order_no LIKE ?`)
      .bind(`${prefix}%`)
      .first<{ c: number }>();
    const nextSeq = (countRes?.c ?? 0) + 1;
    return `${prefix}${String(nextSeq).padStart(3, '0')}`;
  }

  private async generateReceiptNo(): Promise<string> {
    const today = beijingToday().replace(/-/g, '').slice(2);
    const prefix = `GR${today}`;
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM goods_receipt WHERE receipt_no LIKE ?`)
      .bind(`${prefix}%`)
      .first<{ c: number }>();
    const nextSeq = (countRes?.c ?? 0) + 1;
    return `${prefix}${String(nextSeq).padStart(3, '0')}`;
  }

  async createPurchaseOrder(
    input: CreatePurchaseOrderInput,
    context: RequestOperationContext,
  ): Promise<number> {
    const fieldCheck = await prepareBusinessFields(this.db, 'procurement.create', input);
    context.fieldWarnings = fieldCheck.warnings;
    const ownerAccountId = context.actorAccountId;
    const now = context.now;
    const supplier = await this.db
      .prepare(`SELECT is_active FROM supplier WHERE id = ? AND archived_at IS NULL`)
      .bind(input.supplierId)
      .first<{ is_active: number }>();
    if (!supplier) throw new AppError('NOT_FOUND', '供应商不存在');
    if (supplier.is_active !== 1) throw new AppError('SUPPLIER_INACTIVE', '供应商已停用');

    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const productRows = await this.db
      .prepare(
        `SELECT id, is_active, inventory_mode
         FROM product
         WHERE id IN (${productIds.map(() => '?').join(', ')})`,
      )
      .bind(...productIds)
      .all<{ id: number; is_active: number; inventory_mode: string | null }>();
    const products = new Map((productRows.results ?? []).map((row) => [row.id, row]));
    for (const productId of productIds) {
      const product = products.get(productId);
      if (!product) throw new AppError('NOT_FOUND', `产品 ${productId} 不存在`);
      if (product.is_active !== 1)
        throw new AppError('VALIDATION_ERROR', `产品 ${productId} 已停用`);
      if (!product.inventory_mode) {
        throw new AppError('PRODUCT_SUPPLY_UNCONFIGURED', `产品 ${productId} 尚未配置库存模式`);
      }
    }

    const lineTotals = input.items.map((item) => {
      const total = BigInt(item.orderedQuantity) * BigInt(item.unitPriceCents);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new AppError('VALIDATION_ERROR', '采购明细金额超出安全范围');
      }
      return Number(total);
    });
    const totalAmountBig = lineTotals.reduce((sum, amount) => sum + BigInt(amount), 0n);
    if (totalAmountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError('VALIDATION_ERROR', '采购单总金额超出安全范围');
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const orderNo = await this.generateOrderNo();
      const statements: D1PreparedStatement[] = [
        this.db
          .prepare(
            `INSERT INTO purchase_order (
              order_no, supplier_id, currency, fx_rate, status, total_amount_cents, other_cost_cents,
              owner_account_id, expected_delivery_date, is_direct_ship, direct_contract_id,
              remark, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .bind(
            orderNo,
            input.supplierId,
            input.currency,
            input.fxRate,
            Number(totalAmountBig),
            input.otherCostCents ?? 0,
            ownerAccountId,
            input.expectedDeliveryDate ?? null,
            input.isDirectShip ? 1 : 0,
            input.directContractId ?? null,
            input.remark ?? null,
            now,
            now,
          ),
      ];
      input.items.forEach((item, index) => {
        statements.push(
          this.db
            .prepare(
              `INSERT INTO purchase_order_item (
                purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
                unit_price_cents, total_price_cents, currency, fx_rate,
                expected_date, remark, created_at, updated_at
              ) VALUES ((SELECT id FROM purchase_order WHERE order_no = ?), ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              orderNo,
              item.productId,
              item.orderedQuantity,
              item.unitPriceCents,
              lineTotals[index],
              input.currency,
              input.fxRate,
              item.expectedDate ?? null,
              item.remark ?? null,
              now,
              now,
            ),
        );
      });
      const audit = auditStatement({
        accountId: context.actorAccountId,
        action: 'purchase_order.create',
        entityType: 'purchase_order',
        entityId: { sql: 'po.id', params: [] },
        after: purchaseOrderSnapshot(),
        requestId: context.requestId,
        ipHash: context.ipHash,
        createdAt: now,
        metadata: { operationId: context.operationId },
        rowSource: { sql: 'FROM purchase_order po WHERE po.order_no = ?', params: [orderNo] },
      });
      const itemsAudit = auditStatement({
        accountId: context.actorAccountId,
        action: 'purchase_order_item.create',
        entityType: 'purchase_order_item',
        entityId: { sql: 'poi.id', params: [] },
        after: purchaseItemSnapshot(),
        requestId: context.requestId,
        ipHash: context.ipHash,
        createdAt: now,
        metadata: { causedByOperationId: context.operationId },
        rowSource: {
          sql: 'FROM purchase_order_item poi JOIN purchase_order po ON po.id = poi.purchase_order_id WHERE po.order_no = ?',
          params: [orderNo],
        },
      });
      statements.push(
        this.db.prepare(audit.sql).bind(...audit.params),
        this.db.prepare(itemsAudit.sql).bind(...itemsAudit.params),
      );
      try {
        statements.push(fieldCheck.guard);
        await runGuardedBatch(this.db, statements);
        const created = await this.db
          .prepare(`SELECT id FROM purchase_order WHERE order_no = ?`)
          .bind(orderNo)
          .first<{ id: number }>();
        if (!created) throw new AppError('INTERNAL_ERROR', '创建采购单失败');
        return created.id;
      } catch (error) {
        if (attempt < 2 && isUniqueConstraintFailure(error, 'purchase_order.order_no')) continue;
        throw error;
      }
    }
    throw new AppError('INTERNAL_ERROR', '创建采购单失败');
  }

  async updatePurchaseOrder(
    id: number,
    input: UpdatePurchaseOrderInput,
    context: RequestOperationContext,
  ): Promise<void> {
    const actorId = context.actorAccountId;
    const now = context.now;
    const po = await this.db
      .prepare(
        `SELECT id, order_no, supplier_id, currency, fx_rate, status, total_amount_cents, other_cost_cents,
                row_version, expected_delivery_date, remark
         FROM purchase_order WHERE id = ?`,
      )
      .bind(id)
      .first<{
        id: number;
        order_no: string;
        supplier_id: number;
        currency: string;
        fx_rate: number;
        status: string;
        total_amount_cents: number;
        other_cost_cents: number;
        row_version: number;
        expected_delivery_date: string | null;
        remark: string | null;
      }>();

    if (!po) throw new AppError('NOT_FOUND', '采购单不存在');
    if (po.status === 'cancelled') {
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '已取消的采购单不可修改');
    }
    if (po.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '采购单已被其他人更新，请刷新后重试');
    }

    const fieldCheck = await prepareBusinessFields(this.db, 'procurement.update', input, po);
    context.fieldWarnings = fieldCheck.warnings;
    const existingItems = await this.db
      .prepare(
        `SELECT poi.id, poi.product_id, poi.ordered_quantity, poi.unit_price_cents, poi.total_price_cents,
                poi.currency, poi.fx_rate,
                COALESCE((
                  SELECT SUM(gri.quantity)
                  FROM goods_receipt_item gri
                  JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
                  WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'
                ), 0) AS received_quantity
         FROM purchase_order_item poi
         WHERE poi.purchase_order_id = ?`,
      )
      .bind(id)
      .all<{
        id: number;
        product_id: number;
        ordered_quantity: number;
        unit_price_cents: number;
        total_price_cents: number;
        currency: string;
        fx_rate: number;
        received_quantity: number;
      }>();
    const existingItemsMap = new Map((existingItems.results ?? []).map((item) => [item.id, item]));

    let targetSupplierId = po.supplier_id;
    let targetCurrency = po.currency;

    if (po.status === 'draft') {
      if (input.supplierId !== undefined && input.supplierId !== po.supplier_id) {
        const supplier = await this.db
          .prepare(`SELECT is_active FROM supplier WHERE id = ? AND archived_at IS NULL`)
          .bind(input.supplierId)
          .first<{ is_active: number }>();
        if (!supplier) throw new AppError('NOT_FOUND', '供应商不存在');
        if (supplier.is_active !== 1) throw new AppError('SUPPLIER_INACTIVE', '供应商已停用');
        targetSupplierId = input.supplierId;
      }
      if (input.currency !== undefined) {
        targetCurrency = input.currency;
      }
    }

    const submittedItemIds = new Set(
      input.items.map((it) => it.id).filter((id): id is number => id !== undefined),
    );

    for (const [existingId, item] of existingItemsMap.entries()) {
      if (!submittedItemIds.has(existingId)) {
        if (item.received_quantity > 0) {
          throw new AppError('VALIDATION_ERROR', `已有到货收货记录的产品行不可删除`);
        }
      }
    }

    for (const submitted of input.items) {
      if (submitted.id !== undefined) {
        const existing = existingItemsMap.get(submitted.id);
        if (!existing) {
          throw new AppError('VALIDATION_ERROR', `明细行 ${submitted.id} 不属于当前采购单`);
        }
        if (po.status !== 'draft' && existing.product_id !== submitted.productId) {
          throw new AppError('VALIDATION_ERROR', '已下单或到货的采购明细不可更改产品型号');
        }
        if (submitted.orderedQuantity < existing.received_quantity) {
          throw new AppError(
            'VALIDATION_ERROR',
            `采购数量不能小于已到货收货数量 ${existing.received_quantity}`,
          );
        }
      } else {
        if (po.status === 'closed') {
          throw new AppError('VALIDATION_ERROR', '已完成的采购单不可新增产品明细');
        }
      }
    }

    const productIds = [...new Set(input.items.map((item) => item.productId))];
    const productRows = await this.db
      .prepare(
        `SELECT id, is_active, inventory_mode
         FROM product
         WHERE id IN (${productIds.map(() => '?').join(', ')})`,
      )
      .bind(...productIds)
      .all<{ id: number; is_active: number; inventory_mode: string | null }>();
    const products = new Map((productRows.results ?? []).map((row) => [row.id, row]));
    for (const productId of productIds) {
      const product = products.get(productId);
      if (!product) throw new AppError('NOT_FOUND', `产品 ${productId} 不存在`);
      if (product.is_active !== 1 && po.status === 'draft') {
        throw new AppError('VALIDATION_ERROR', `产品 ${productId} 已停用`);
      }
      if (!product.inventory_mode) {
        throw new AppError('PRODUCT_SUPPLY_UNCONFIGURED', `产品 ${productId} 尚未配置库存模式`);
      }
    }

    const lineTotals = input.items.map((item) => {
      const total = BigInt(item.orderedQuantity) * BigInt(item.unitPriceCents);
      if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new AppError('VALIDATION_ERROR', '采购明细金额超出安全范围');
      }
      return Number(total);
    });
    const totalAmountBig = lineTotals.reduce((sum, amount) => sum + BigInt(amount), 0n);
    if (totalAmountBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError('VALIDATION_ERROR', '采购单总金额超出安全范围');
    }

    let overallFxRate = 100_000_000;
    if (targetCurrency !== 'CNY') {
      let weightedFxSum = 0n;
      input.items.forEach((item, idx) => {
        const itemFx = BigInt(item.fxRate ?? input.fxRate ?? 100_000_000);
        weightedFxSum += BigInt(lineTotals[idx]!) * itemFx;
      });
      if (totalAmountBig > 0n && weightedFxSum > 0n) {
        overallFxRate = Number(weightedFxSum / totalAmountBig);
        if (overallFxRate <= 0) overallFxRate = 100_000_000;
      } else {
        overallFxRate = input.fxRate ?? po.fx_rate ?? 100_000_000;
      }
    }

    const audit = guardedAuditStatement({
      accountId: context.actorAccountId,
      action: 'purchase_order.update',
      entityType: 'purchase_order',
      entityId: id,
      before: {
        supplierId: po.supplier_id,
        currency: po.currency,
        fxRate: po.fx_rate,
        totalAmountCents: po.total_amount_cents,
        otherCostCents: po.other_cost_cents,
        expectedDeliveryDate: po.expected_delivery_date,
        remark: po.remark,
        rowVersion: po.row_version,
      },
      after: {
        supplierId: targetSupplierId,
        currency: targetCurrency,
        fxRate: overallFxRate,
        totalAmountCents: Number(totalAmountBig),
        otherCostCents: input.otherCostCents ?? po.other_cost_cents,
        expectedDeliveryDate: input.expectedDeliveryDate ?? po.expected_delivery_date,
        remark: input.remark !== undefined ? input.remark : po.remark,
        rowVersion: po.row_version + 1,
      },
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: now,
      metadata: { operationId: context.operationId },
      guards: [],
      requireCondition: {
        sql: `EXISTS (SELECT 1 FROM purchase_order WHERE id = ? AND row_version = ? AND status <> 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM json_each(?) expected WHERE
            json_extract(expected.value,'$.receivedQuantity') <> COALESCE((
              SELECT SUM(gri.quantity) FROM goods_receipt_item gri
              JOIN goods_receipt gr ON gr.id=gri.goods_receipt_id
              WHERE gri.purchase_order_item_id=json_extract(expected.value,'$.id') AND gr.status='confirmed'
            ),0))`,
        params: [
          id,
          input.rowVersion,
          JSON.stringify(
            existingItems.results.map((item) => ({
              id: item.id,
              receivedQuantity: item.received_quantity,
            })),
          ),
        ],
      },
    });
    const statements: D1PreparedStatement[] = [this.db.prepare(audit.sql).bind(...audit.params)];

    const deletedIds = [...existingItemsMap.keys()].filter(
      (itemPk) => !submittedItemIds.has(itemPk),
    );
    if (deletedIds.length > 0) {
      const removed = auditStatement({
        accountId: context.actorAccountId,
        action: 'purchase_order_item.remove',
        entityType: 'purchase_order_item',
        entityId: { sql: 'poi.id', params: [] },
        before: purchaseItemSnapshot(),
        requestId: context.requestId,
        ipHash: context.ipHash,
        createdAt: now,
        metadata: { causedByOperationId: context.operationId },
        rowSource: {
          sql: `FROM purchase_order_item poi WHERE poi.purchase_order_id = ? AND poi.id IN (${deletedIds.map(() => '?').join(',')})`,
          params: [id, ...deletedIds],
        },
      });
      statements.push(this.db.prepare(removed.sql).bind(...removed.params));

      statements.push(
        this.db
          .prepare(
            `DELETE FROM purchase_order_item
             WHERE id IN (${deletedIds.map(() => '?').join(', ')}) AND purchase_order_id = ?`,
          )
          .bind(...deletedIds, id),
      );
    }

    input.items.forEach((item, index) => {
      const lineFxRate = targetCurrency === 'CNY' ? 100_000_000 : (item.fxRate ?? overallFxRate);
      if (item.id !== undefined && existingItemsMap.has(item.id)) {
        const changed = auditStatement({
          accountId: context.actorAccountId,
          action: 'purchase_order_item.update',
          entityType: 'purchase_order_item',
          entityId: { sql: 'poi.id', params: [] },
          before: purchaseItemSnapshot(),
          after: purchaseItemSnapshot({
            productId: item.productId,
            orderedQuantity: item.orderedQuantity,
            unitPriceCents: item.unitPriceCents,
            totalPriceCents: lineTotals[index],
            currency: targetCurrency,
            fxRate: lineFxRate,
            expectedDate: item.expectedDate ?? null,
            remark: item.remark ?? null,
          }),
          requestId: context.requestId,
          ipHash: context.ipHash,
          createdAt: now,
          metadata: { causedByOperationId: context.operationId },
          rowSource: {
            sql: 'FROM purchase_order_item poi WHERE poi.id = ? AND poi.purchase_order_id = ?',
            params: [item.id, id],
          },
        });
        statements.push(this.db.prepare(changed.sql).bind(...changed.params));

        statements.push(
          this.db
            .prepare(
              `UPDATE purchase_order_item
               SET product_id = ?, ordered_quantity = ?, unit_price_cents = ?, total_price_cents = ?,
                   currency = ?, fx_rate = ?, expected_date = ?, remark = ?, updated_at = ?
               WHERE id = ? AND purchase_order_id = ?`,
            )
            .bind(
              item.productId,
              item.orderedQuantity,
              item.unitPriceCents,
              lineTotals[index]!,
              targetCurrency,
              lineFxRate,
              item.expectedDate ?? null,
              item.remark ?? null,
              now,
              item.id,
              id,
            ),
        );
      } else {
        statements.push(
          this.db
            .prepare(
              `INSERT INTO purchase_order_item (
                purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
                unit_price_cents, total_price_cents, currency, fx_rate,
                expected_date, remark, created_at, updated_at
              ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              id,
              item.productId,
              item.orderedQuantity,
              item.unitPriceCents,
              lineTotals[index]!,
              targetCurrency,
              lineFxRate,
              item.expectedDate ?? null,
              item.remark ?? null,
              now,
              now,
            ),
        );
        const added = auditStatement({
          accountId: context.actorAccountId,
          action: 'purchase_order_item.create',
          entityType: 'purchase_order_item',
          entityId: { sql: 'poi.id', params: [] },
          after: purchaseItemSnapshot(),
          requestId: context.requestId,
          ipHash: context.ipHash,
          createdAt: now,
          metadata: { causedByOperationId: context.operationId },
          rowSource: {
            sql: 'FROM purchase_order_item poi WHERE poi.id = last_insert_rowid() AND poi.purchase_order_id = ?',
            params: [id],
          },
        });
        statements.push(this.db.prepare(added.sql).bind(...added.params));
      }
    });

    statements.push(
      this.db
        .prepare(
          `UPDATE purchase_order
           SET supplier_id = ?, currency = ?, fx_rate = ?, total_amount_cents = ?, other_cost_cents = ?,
               expected_delivery_date = ?, remark = ?, row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ?`,
        )
        .bind(
          targetSupplierId,
          targetCurrency,
          overallFxRate,
          Number(totalAmountBig),
          input.otherCostCents !== undefined ? input.otherCostCents : (po.other_cost_cents ?? 0),
          input.expectedDeliveryDate ?? po.expected_delivery_date,
          input.remark !== undefined ? input.remark : po.remark,
          now,
          id,
          input.rowVersion,
        ),
    );
    statements.push(fieldCheck.guard);
    await runGuardedBatch(this.db, statements);
  }

  /** 核算只读单头及全部商品明细；不读取收货、序列号或批次展示数据。 */
  async purchaseCostInputs(orderIds: number[]) {
    const result = new Map<number, { order: PurchaseOrderRow; items: PurchaseOrderItemRow[] }>();
    const ids = [...new Set(orderIds)];
    for (let start = 0; start < ids.length; start += 80) {
      const group = ids.slice(start, start + 80);
      const placeholders = group.map(() => '?').join(',');
      const [orders, items] = await Promise.all([
        this.db
          .prepare(
            `SELECT po.* FROM purchase_order po
          JOIN supplier s ON s.id = po.supplier_id JOIN account a ON a.id = po.owner_account_id
          WHERE po.id IN (${placeholders})`,
          )
          .bind(...group)
          .all<PurchaseOrderRow>(),
        this.db
          .prepare(
            `SELECT poi.* FROM purchase_order_item poi
          JOIN product p ON p.id = poi.product_id WHERE poi.purchase_order_id IN (${placeholders})
          ORDER BY poi.purchase_order_id, poi.id`,
          )
          .bind(...group)
          .all<PurchaseOrderItemRow>(),
      ]);
      const byOrder = new Map<number, PurchaseOrderItemRow[]>();
      for (const item of items.results) {
        const rows = byOrder.get(item.purchase_order_id) ?? [];
        rows.push(item);
        byOrder.set(item.purchase_order_id, rows);
      }
      for (const order of orders.results) {
        result.set(order.id, {
          order,
          items: withLandedUnitCosts(order, byOrder.get(order.id) ?? []),
        });
      }
    }
    return result;
  }

  async findPurchaseOrderById(id: number): Promise<{
    order: PurchaseOrderRow | null;
    items: PurchaseOrderItemRow[];
    goodsReceipts: any[];
  }> {
    const order = await this.db
      .prepare(
        `SELECT 
          po.*, 
          s.name AS supplier_name, 
          a.display_name AS owner_name,
          (
            SELECT GROUP_CONCAT(brand, '、')
            FROM (
              SELECT DISTINCT p.brand AS brand
              FROM purchase_order_item poi
              JOIN product p ON p.id = poi.product_id
              WHERE poi.purchase_order_id = po.id
              ORDER BY poi.id ASC
            )
          ) AS product_brands
        FROM purchase_order po
        JOIN supplier s ON s.id = po.supplier_id
        JOIN account a ON a.id = po.owner_account_id
        WHERE po.id = ?`,
      )
      .bind(id)
      .first<PurchaseOrderRow>();

    if (!order) {
      return { order: null, items: [], goodsReceipts: [] };
    }

    const itemsRes = await this.db
      .prepare(
        `SELECT 
          poi.*, 
          p.name AS product_name, 
          p.brand AS product_brand, 
          p.model AS product_model, 
          p.inventory_mode,
          COALESCE((
            SELECT SUM(gri.quantity)
            FROM goods_receipt_item gri
            JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
            WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'
          ), 0) AS received_quantity
        FROM purchase_order_item poi
        JOIN product p ON p.id = poi.product_id
        WHERE poi.purchase_order_id = ?
        ORDER BY poi.id ASC`,
      )
      .bind(id)
      .all<PurchaseOrderItemRow>();

    const receiptsRes = await this.db
      .prepare(
        `SELECT gr.*, a.display_name AS received_by_name
        FROM goods_receipt gr
        JOIN account a ON a.id = gr.received_by_account_id
        WHERE gr.purchase_order_id = ?
        ORDER BY gr.id DESC`,
      )
      .bind(id)
      .all<any>();

    const serialsRes = await this.db
      .prepare(
        `SELECT 
          ii.id, 
          ii.serial_no, 
          gri.purchase_order_item_id, 
          gri.goods_receipt_id
        FROM inventory_item ii
        JOIN goods_receipt_item gri ON gri.id = ii.receipt_item_id
        JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
        WHERE gr.purchase_order_id = ? AND gr.status = 'confirmed' AND ii.archived_at IS NULL
        ORDER BY ii.id ASC`,
      )
      .bind(id)
      .all<{
        id: number;
        serial_no: string;
        purchase_order_item_id: number;
        goods_receipt_id: number;
      }>();

    const batchesRes = await this.db
      .prepare(
        `SELECT 
          ib.id, 
          ib.batch_no, 
          gri.purchase_order_item_id, 
          gri.goods_receipt_id
        FROM inventory_batch ib
        JOIN goods_receipt_item gri ON gri.id = ib.receipt_item_id
        JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
        WHERE gr.purchase_order_id = ? AND gr.status = 'confirmed'
        ORDER BY ib.id ASC`,
      )
      .bind(id)
      .all<{
        id: number;
        batch_no: string;
        purchase_order_item_id: number;
        goods_receipt_id: number;
      }>();

    const serialRows = serialsRes.results ?? [];
    const batchRows = batchesRes.results ?? [];

    const serialsByPoItem = new Map<number, Array<{ id: number; serial_no: string }>>();
    for (const row of serialRows) {
      const list = serialsByPoItem.get(row.purchase_order_item_id) ?? [];
      list.push({ id: row.id, serial_no: row.serial_no });
      serialsByPoItem.set(row.purchase_order_item_id, list);
    }
    const batchesByPoItem = new Map<number, Array<{ id: number; batch_no: string }>>();
    for (const row of batchRows) {
      const list = batchesByPoItem.get(row.purchase_order_item_id) ?? [];
      list.push({ id: row.id, batch_no: row.batch_no });
      batchesByPoItem.set(row.purchase_order_item_id, list);
    }

    const serialsByGr = new Map<number, Array<{ id: number; serial_no: string }>>();
    for (const row of serialRows) {
      const list = serialsByGr.get(row.goods_receipt_id) ?? [];
      list.push({ id: row.id, serial_no: row.serial_no });
      serialsByGr.set(row.goods_receipt_id, list);
    }
    const batchesByGr = new Map<number, Array<{ id: number; batch_no: string }>>();
    for (const row of batchRows) {
      const list = batchesByGr.get(row.goods_receipt_id) ?? [];
      list.push({ id: row.id, batch_no: row.batch_no });
      batchesByGr.set(row.goods_receipt_id, list);
    }

    const rawItems = itemsRes.results ?? [];
    const items = withLandedUnitCosts(order, rawItems).map((it) => ({
      ...it,
      serials: serialsByPoItem.get(it.id) ?? [],
      batches: batchesByPoItem.get(it.id) ?? [],
    }));

    const goodsReceipts = (receiptsRes.results ?? []).map((gr: any) => ({
      ...gr,
      serials: serialsByGr.get(gr.id) ?? [],
      batches: batchesByGr.get(gr.id) ?? [],
    }));

    return {
      order,
      items,
      goodsReceipts,
    };
  }

  async listPurchaseOrders(filters: PurchaseOrderQuery): Promise<{
    items: PurchaseOrderRow[];
    total: number;
  }> {
    const conditions: string[] = [];
    if (!filters.includeArchived) {
      conditions.push('po.archived_at IS NULL');
    }
    const params: any[] = [];

    if (filters.supplierId) {
      conditions.push('po.supplier_id = ?');
      params.push(filters.supplierId);
    }
    if (filters.status) {
      conditions.push('po.status = ?');
      params.push(filters.status);
    }
    if (filters.q) {
      conditions.push(`(po.order_no LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')`);
      const term = `%${escapeLike(filters.q)}%`;
      params.push(term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countSql = `SELECT COUNT(*) AS total FROM purchase_order po JOIN supplier s ON s.id = po.supplier_id ${whereClause}`;
    const countRes = await this.db
      .prepare(countSql)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `
      SELECT 
        po.*, 
        s.name AS supplier_name, 
        a.display_name AS owner_name,
        (
          SELECT GROUP_CONCAT(brand, '、')
          FROM (
            SELECT DISTINCT p.brand AS brand
            FROM purchase_order_item poi
            JOIN product p ON p.id = poi.product_id
            WHERE poi.purchase_order_id = po.id
            ORDER BY poi.id ASC
          )
        ) AS product_brands
      FROM purchase_order po
      JOIN supplier s ON s.id = po.supplier_id
      JOIN account a ON a.id = po.owner_account_id
      ${whereClause}
      ORDER BY po.id DESC
      LIMIT ? OFFSET ?`;

    const res = await this.db
      .prepare(selectSql)
      .bind(...params, filters.pageSize, offset)
      .all<PurchaseOrderRow>();

    return {
      items: res.results ?? [],
      total,
    };
  }

  private async transitionPurchaseOrder(
    id: number,
    rowVersion: number,
    target: 'ordered' | 'cancelled' | 'closed',
    context: RequestOperationContext,
    input?: { orderDate?: string; reason?: string },
  ): Promise<boolean> {
    const current = await this.db
      .prepare('SELECT * FROM purchase_order WHERE id = ?')
      .bind(id)
      .first<PurchaseOrderRow>();
    if (!current) throw new AppError('NOT_FOUND', '采购单不存在');
    const from =
      target === 'ordered' ? ['draft'] : target === 'closed' ? ['ordered'] : ['draft', 'ordered'];
    if (current.row_version !== rowVersion)
      throw new AppError('STALE_WRITE', '采购单已被其他人更新，请刷新后重试');
    if (!from.includes(current.status))
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '采购单当前状态不支持此操作');
    const nextDate =
      target === 'ordered' ? input?.orderDate || context.now.slice(0, 10) : current.order_date;
    const nextRemark =
      target === 'cancelled'
        ? `${current.remark ?? ''} [取消原因: ${input!.reason}]`
        : current.remark;
    const audit = guardedAuditStatement({
      accountId: context.actorAccountId,
      action: `purchase_order.${target === 'ordered' ? 'order' : target === 'closed' ? 'close' : 'cancel'}`,
      entityType: 'purchase_order',
      entityId: id,
      before: {
        status: current.status,
        orderDate: current.order_date,
        remark: current.remark,
        rowVersion,
      },
      after: {
        status: target,
        orderDate: nextDate,
        remark: nextRemark,
        rowVersion: rowVersion + 1,
      },
      reason: input?.reason,
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: context.now,
      metadata: { operationId: context.operationId },
      guards: [],
      requireCondition: {
        sql: `EXISTS (SELECT 1 FROM purchase_order WHERE id = ? AND row_version = ? AND status IN (${from.map(() => '?').join(',')}))${target === 'cancelled' ? " AND NOT EXISTS (SELECT 1 FROM goods_receipt WHERE purchase_order_id = ? AND status = 'confirmed')" : ''}`,
        params: [id, rowVersion, ...from, ...(target === 'cancelled' ? [id] : [])],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          'UPDATE purchase_order SET status = ?, order_date = ?, remark = ?, row_version = row_version + 1, updated_at = ? WHERE id = ? AND row_version = ?',
        )
        .bind(target, nextDate, nextRemark, context.now, id, rowVersion),
    ]);
    return true;
  }

  orderPurchaseOrder(
    id: number,
    orderDate: string,
    rowVersion: number,
    context: RequestOperationContext,
  ): Promise<boolean> {
    return this.transitionPurchaseOrder(id, rowVersion, 'ordered', context, { orderDate });
  }

  cancelPurchaseOrder(
    id: number,
    reason: string,
    rowVersion: number,
    context: RequestOperationContext,
  ): Promise<boolean> {
    return this.transitionPurchaseOrder(id, rowVersion, 'cancelled', context, { reason });
  }

  closePurchaseOrder(
    id: number,
    rowVersion: number,
    context: RequestOperationContext,
  ): Promise<boolean> {
    return this.transitionPurchaseOrder(id, rowVersion, 'closed', context);
  }

  async archivePurchaseOrder(
    id: number,
    context: RequestOperationContext,
    rowVersion: number,
    restore: boolean,
    reason?: string,
  ): Promise<boolean> {
    const actorId = context.actorAccountId;
    const now = context.now;
    const po = await this.db
      .prepare('SELECT id, row_version, archived_at FROM purchase_order WHERE id = ?')
      .bind(id)
      .first<{ id: number; row_version: number; archived_at: string | null }>();

    if (!po) {
      throw new AppError('NOT_FOUND', '找不到该采购单');
    }
    if (po.row_version !== rowVersion) {
      throw new AppError('STALE_WRITE', '采购单数据已被其他人更新，请刷新后重试');
    }

    const audit = guardedAuditStatement({
      accountId: context.actorAccountId,
      action: restore ? 'purchase_order.restore' : 'purchase_order.archive',
      entityType: 'purchase_order',
      entityId: id,
      before: { archivedAt: po.archived_at, rowVersion: po.row_version },
      after: { archivedAt: restore ? null : now, rowVersion: rowVersion + 1 },
      reason,
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: now,
      metadata: { operationId: context.operationId },
      guards: [],
      requireCondition: {
        sql: 'EXISTS (SELECT 1 FROM purchase_order WHERE id = ? AND row_version = ?)',
        params: [id, rowVersion],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          'UPDATE purchase_order SET archived_at = ?, archived_by_account_id = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?',
        )
        .bind(restore ? null : now, restore ? null : actorId, now, id, rowVersion),
    ]);

    return true;
  }

  async createGoodsReceipt(
    input: CreateGoodsReceiptInput,
    context: RequestOperationContext,
  ): Promise<number> {
    const actorId = context.actorAccountId;
    const now = context.now;
    const fingerprint = await auditInputDigest({
      purchaseOrderId: input.purchaseOrderId,
      receiptDate: input.receiptDate,
      remark: input.remark ?? null,
      items: [...input.items]
        .sort((left, right) => left.purchaseOrderItemId - right.purchaseOrderItemId)
        .map((item) => ({
          purchaseOrderItemId: item.purchaseOrderItemId,
          quantity: item.quantity,
          qualityStatus: item.qualityStatus,
          inventoryMode: item.inventoryMode,
        })),
    });
    const existing = await this.findIdempotencyRecord('goods_receipt.create', input.idempotencyKey);
    if (existing) {
      await this.assertIdempotencyReplay(existing, fingerprint);
      return this.findReceiptIdByResultNo(existing.resultNo);
    }

    const po = await this.db
      .prepare(`SELECT status FROM purchase_order WHERE id = ?`)
      .bind(input.purchaseOrderId)
      .first<{ status: string }>();
    if (!po) throw new AppError('NOT_FOUND', '采购单不存在');
    if (po.status !== 'ordered') {
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '采购单未处于已下单状态，无法收货');
    }

    const uniqueItemIds = [...new Set(input.items.map((item) => item.purchaseOrderItemId))];
    if (uniqueItemIds.length !== input.items.length) {
      throw new AppError('VALIDATION_ERROR', '同一采购明细在一张收货单中只能出现一次');
    }
    const itemRows = await this.db
      .prepare(
        `SELECT poi.id, poi.purchase_order_id, poi.ordered_quantity, poi.cancelled_quantity,
                p.inventory_mode,
                COALESCE(SUM(CASE WHEN gr.status = 'confirmed' THEN gri.quantity ELSE 0 END), 0) AS received_quantity
         FROM purchase_order_item poi
         JOIN product p ON p.id = poi.product_id
         LEFT JOIN goods_receipt_item gri ON gri.purchase_order_item_id = poi.id
         LEFT JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
         WHERE poi.id IN (${uniqueItemIds.map(() => '?').join(', ')})
         GROUP BY poi.id`,
      )
      .bind(...uniqueItemIds)
      .all<{
        id: number;
        purchase_order_id: number;
        ordered_quantity: number;
        cancelled_quantity: number;
        inventory_mode: string | null;
        received_quantity: number;
      }>();
    const rowById = new Map((itemRows.results ?? []).map((row) => [row.id, row]));
    for (const item of input.items) {
      const row = rowById.get(item.purchaseOrderItemId);
      if (!row || row.purchase_order_id !== input.purchaseOrderId) {
        throw new AppError(
          'VALIDATION_ERROR',
          `采购明细 ${item.purchaseOrderItemId} 不属于当前采购单`,
        );
      }
      if (!row.inventory_mode || row.inventory_mode === 'none') {
        throw new AppError(
          'PRODUCT_SUPPLY_UNCONFIGURED',
          `采购明细 ${item.purchaseOrderItemId} 的产品不支持库存收货`,
        );
      }
      if (item.inventoryMode !== row.inventory_mode) {
        throw new AppError(
          'VALIDATION_ERROR',
          `采购明细 ${item.purchaseOrderItemId} 的库存模式必须由产品主数据决定`,
        );
      }
      const remaining = row.ordered_quantity - row.cancelled_quantity - row.received_quantity;
      if (item.quantity > remaining) {
        throw new AppError(
          'RECEIPT_QUANTITY_EXCEEDED',
          `明细 ${item.purchaseOrderItemId} 收货数量超出剩余可收数量 ${remaining}`,
        );
      }
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const receiptNo = await this.generateReceiptNo();
      const statements: D1PreparedStatement[] = [
        this.db
          .prepare(
            `INSERT INTO goods_receipt (
              receipt_no, purchase_order_id, receipt_date,
              status, received_by_account_id, remark, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, 'draft', ?, ?, 1, ?, ?)`,
          )
          .bind(
            receiptNo,
            input.purchaseOrderId,
            input.receiptDate,
            actorId,
            input.remark ?? null,
            now,
            now,
          ),
      ];
      statements.push(
        this.idempotencyGuardStatement({
          context,
          action: 'goods_receipt.create',
          key: input.idempotencyKey,
          fingerprint,
          resultNo: receiptNo,
          actorId,
          entityType: 'goods_receipt',
          entityId: {
            sql: '(SELECT id FROM goods_receipt WHERE receipt_no = ?)',
            params: [receiptNo],
          },
          after: {
            purchaseOrderId: input.purchaseOrderId,
            receiptDate: input.receiptDate,
            status: 'draft',
            rowVersion: 1,
            remark: input.remark ?? null,
          },
          now,
          additionalConditionSql: `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'`,
          additionalConditionParams: [input.purchaseOrderId],
        }),
      );
      for (const item of input.items) {
        statements.push(
          this.db
            .prepare(
              `INSERT INTO goods_receipt_item (
                goods_receipt_id, purchase_order_item_id, quantity, quality_status,
                inventory_mode, created_at, updated_at
              ) VALUES ((SELECT id FROM goods_receipt WHERE receipt_no = ?), ?, ?, ?, ?, ?, ?)`,
            )
            .bind(
              receiptNo,
              item.purchaseOrderItemId,
              item.quantity,
              item.qualityStatus,
              rowById.get(item.purchaseOrderItemId)!.inventory_mode,
              now,
              now,
            ),
        );
      }
      const itemsAudit = auditStatement({
        accountId: context.actorAccountId,
        action: 'goods_receipt_item.create',
        entityType: 'goods_receipt_item',
        entityId: { sql: 'gri.id', params: [] },
        after: auditObjectSql({
          id: { sql: 'gri.id' },
          goodsReceiptId: { sql: 'gri.goods_receipt_id' },
          purchaseOrderItemId: { sql: 'gri.purchase_order_item_id' },
          quantity: { sql: 'gri.quantity' },
          qualityStatus: { sql: 'gri.quality_status' },
          inventoryMode: { sql: 'gri.inventory_mode' },
        }),
        requestId: context.requestId,
        ipHash: context.ipHash,
        createdAt: now,
        metadata: { causedByOperationId: context.operationId },
        rowSource: {
          sql: 'FROM goods_receipt_item gri JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id WHERE gr.receipt_no = ?',
          params: [receiptNo],
        },
      });
      statements.push(this.db.prepare(itemsAudit.sql).bind(...itemsAudit.params));
      try {
        await this.db.batch(statements);
        return this.findReceiptIdByResultNo(receiptNo);
      } catch (error) {
        if (isGuardedAuditFailure(error)) {
          const replay = await this.findIdempotencyRecord(
            'goods_receipt.create',
            input.idempotencyKey,
          );
          if (replay) {
            await this.assertIdempotencyReplay(replay, fingerprint);
            return this.findReceiptIdByResultNo(replay.resultNo);
          }
          throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '采购单状态已变更，无法创建收货单');
        }
        if (attempt < 2 && isUniqueConstraintFailure(error, 'goods_receipt.receipt_no')) continue;
        throw error;
      }
    }
    throw new AppError('INTERNAL_ERROR', '创建收货单失败');
  }

  private async finishReceiptAllocation(
    receiptId: number,
    sourceOperationId: string,
    context: RequestOperationContext,
  ) {
    const products = await this.db
      .prepare(
        "SELECT DISTINCT poi.product_id FROM goods_receipt_item gri JOIN purchase_order_item poi ON poi.id=gri.purchase_order_item_id WHERE gri.goods_receipt_id=? AND gri.inventory_mode='batch' ORDER BY poi.product_id",
      )
      .bind(receiptId)
      .all<{ product_id: number }>();
    for (const product of products.results)
      await autoLockBatchForPendingContracts(this.db, product.product_id, context.now, {
        accountId: context.actorAccountId,
        requestId: context.requestId,
        ipHash: context.ipHash,
        causedByOperationId: sourceOperationId,
      });
  }

  async confirmGoodsReceipt(
    receiptId: number,
    itemSerialsOrBatches: Array<{
      goodsReceiptItemId?: number;
      purchaseOrderItemId: number;
      serialNos?: string[];
      batchNo?: string;
    }>,
    context: RequestOperationContext,
  ): Promise<void> {
    const actorId = context.actorAccountId;
    const now = context.now;
    const gr = await this.db
      .prepare(
        `SELECT gr.*, po.supplier_id, po.status AS po_status, po.other_cost_cents, po.currency AS po_currency, po.fx_rate AS po_fx_rate
        FROM goods_receipt gr
        JOIN purchase_order po ON po.id = gr.purchase_order_id
        WHERE gr.id = ?`,
      )
      .bind(receiptId)
      .first<{
        id: number;
        purchase_order_id: number;
        receipt_date: string;
        status: string;
        supplier_id: number;
        po_status: string;
        other_cost_cents: number;
        po_currency: string;
        po_fx_rate: number;
        row_version: number;
      }>();

    if (!gr) throw new AppError('NOT_FOUND', '收货单不存在');

    const allPoItemsRes = await this.db
      .prepare(
        `SELECT id, ordered_quantity, unit_price_cents, currency, fx_rate
         FROM purchase_order_item
         WHERE purchase_order_id = ?`,
      )
      .bind(gr.purchase_order_id)
      .all<{
        id: number;
        ordered_quantity: number;
        unit_price_cents: number;
        currency: string;
        fx_rate: number;
      }>();
    const poItemsList = allPoItemsRes.results ?? [];
    const landedOutputs = calculateLandedCosts(
      poItemsList.map((poi) => {
        const fxRate = poi.fx_rate ?? gr.po_fx_rate ?? 100_000_000;
        const rmbUnitPriceCents =
          poi.currency === 'CNY'
            ? (poi.unit_price_cents ?? 0)
            : Math.round(((poi.unit_price_cents ?? 0) * fxRate) / 100_000_000);
        return {
          id: poi.id,
          quantity: poi.ordered_quantity,
          rmbUnitPriceCents,
        };
      }),
      gr.other_cost_cents ?? 0,
    );
    const landedCostMap = new Map(landedOutputs.map((lo) => [lo.id, lo.landedUnitPriceCents]));

    const items = await this.db
      .prepare(
        `SELECT 
          gri.*, 
          poi.product_id, 
          poi.ordered_quantity, 
          poi.cancelled_quantity,
          p.brand, 
          p.model,
          p.inventory_mode AS prod_inventory_mode
        FROM goods_receipt_item gri
        JOIN purchase_order_item poi ON poi.id = gri.purchase_order_item_id
        JOIN product p ON p.id = poi.product_id
        WHERE gri.goods_receipt_id = ?`,
      )
      .bind(receiptId)
      .all<{
        id: number;
        goods_receipt_id: number;
        purchase_order_item_id: number;
        quantity: number;
        quality_status: string;
        inventory_mode: string;
        product_id: number;
        ordered_quantity: number;
        cancelled_quantity: number;
        brand: string;
        model: string;
        prod_inventory_mode: string | null;
      }>();

    const receiptItems = items.results ?? [];
    if (receiptItems.length === 0) {
      throw new AppError('VALIDATION_ERROR', '收货单没有明细');
    }

    const configByReceiptItemId = new Map<number, (typeof itemSerialsOrBatches)[number]>();
    for (const config of itemSerialsOrBatches) {
      const matched =
        config.goodsReceiptItemId !== undefined
          ? receiptItems.find((item) => item.id === config.goodsReceiptItemId)
          : receiptItems.find((item) => item.purchase_order_item_id === config.purchaseOrderItemId);
      if (!matched || matched.purchase_order_item_id !== config.purchaseOrderItemId) {
        throw new AppError('VALIDATION_ERROR', '确认明细不属于当前收货单');
      }
      if (configByReceiptItemId.has(matched.id)) {
        throw new AppError('VALIDATION_ERROR', '同一收货明细不能重复提交');
      }
      configByReceiptItemId.set(matched.id, config);
    }

    const normalizedConfig = receiptItems.map((item) => {
      const config = configByReceiptItemId.get(item.id);
      return {
        goodsReceiptItemId: item.id,
        purchaseOrderItemId: item.purchase_order_item_id,
        serialNos: (config?.serialNos ?? []).map((serialNo) => serialNo.trim()),
        batchNo: config?.batchNo?.trim() || null,
      };
    });
    const fingerprint = await auditInputDigest(normalizedConfig);
    if (gr.status === 'confirmed') {
      const prior = await this.findIdempotencyRecord('goods_receipt.confirm', String(receiptId));
      if (prior) {
        await this.assertIdempotencyReplay(prior, fingerprint);
        if (prior._audit?.operationId)
          await this.finishReceiptAllocation(receiptId, prior._audit.operationId, context);
      }
      return;
    }
    if (gr.status !== 'draft') {
      throw new AppError('GOODS_RECEIPT_STATUS_INVALID', '收货单已冲销，不能再确认');
    }
    if (gr.po_status !== 'ordered') {
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '采购单不是已下单状态，不能确认收货');
    }

    const poItemIds = receiptItems.map((item) => item.purchase_order_item_id);
    const receivedRows = await this.db
      .prepare(
        `SELECT gri.purchase_order_item_id,
                COALESCE(SUM(CASE WHEN g.status = 'confirmed' THEN gri.quantity ELSE 0 END), 0) AS total_received
         FROM goods_receipt_item gri
         JOIN goods_receipt g ON g.id = gri.goods_receipt_id
         WHERE gri.purchase_order_item_id IN (${poItemIds.map(() => '?').join(', ')})
         GROUP BY gri.purchase_order_item_id`,
      )
      .bind(...poItemIds)
      .all<{ purchase_order_item_id: number; total_received: number }>();
    const receivedByPoItem = new Map(
      (receivedRows.results ?? []).map((row) => [row.purchase_order_item_id, row.total_received]),
    );

    const serialKeys = new Set<string>();
    const requestedBatchNos = new Set<string>();
    for (const item of receiptItems) {
      if (
        item.inventory_mode !== item.prod_inventory_mode ||
        !['serial', 'batch'].includes(item.prod_inventory_mode ?? '')
      ) {
        throw new AppError('VALIDATION_ERROR', `收货明细 ${item.id} 的库存模式与产品主数据不一致`);
      }
      const remaining =
        item.ordered_quantity -
        item.cancelled_quantity -
        (receivedByPoItem.get(item.purchase_order_item_id) ?? 0);
      if (item.quantity > remaining) {
        throw new AppError(
          'RECEIPT_QUANTITY_EXCEEDED',
          `明细 ${item.purchase_order_item_id} 收货数量超出剩余可收数量 ${remaining}`,
        );
      }
      const config = configByReceiptItemId.get(item.id);
      if (item.inventory_mode === 'serial') {
        const serials = config?.serialNos ?? [];
        if (serials.length !== item.quantity) {
          throw new AppError(
            'VALIDATION_ERROR',
            `序列号商品需要提供正好 ${item.quantity} 个序列号`,
          );
        }
        for (const serialNo of serials) {
          const normalized = normalizeSerialNo(serialNo);
          if (!normalized) throw new AppError('VALIDATION_ERROR', '序列号不能为空');
          const key = `${item.brand}\u0000${normalized}`;
          if (serialKeys.has(key))
            throw new AppError('INVENTORY_SERIAL_DUPLICATE', `收货内容存在重复序列号 ${serialNo}`);
          serialKeys.add(key);
        }
      } else {
        const batchNo = config?.batchNo?.trim() || `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
        if (requestedBatchNos.has(batchNo)) {
          throw new AppError('VALIDATION_ERROR', `收货内容存在重复批次号 ${batchNo}`);
        }
        requestedBatchNos.add(batchNo);
      }
    }

    if (serialKeys.size > 0) {
      const serialConditions = [...serialKeys]
        .map(() => '(brand = ? AND normalized_serial_no = ?)')
        .join(' OR ');
      const serialParams = [...serialKeys].flatMap((key) => key.split('\u0000'));
      const duplicate = await this.db
        .prepare(`SELECT brand, serial_no FROM inventory_item WHERE ${serialConditions} LIMIT 1`)
        .bind(...serialParams)
        .first<{ brand: string; serial_no: string }>();
      if (duplicate) {
        throw new AppError(
          'INVENTORY_SERIAL_DUPLICATE',
          `序列号 ${duplicate.serial_no} 在品牌 ${duplicate.brand} 下已存在`,
        );
      }
    }

    type ReceiptBatch = {
      id: number;
      batch_no: string;
      product_id: number;
      supplier_id: number | null;
      receipt_item_id: number | null;
      ownership: string;
      custody_status: string;
      intended_use: string;
      quality_status: string;
      inbound_date: string;
      inbound_cost_cents: number;
      row_version: number;
      source_purchase_order_item_id: number | null;
    };
    const existingBatches =
      requestedBatchNos.size === 0
        ? []
        : ((
            await this.db
              .prepare(
                `SELECT b.*, gri.purchase_order_item_id AS source_purchase_order_item_id FROM inventory_batch b LEFT JOIN goods_receipt_item gri ON gri.id = b.receipt_item_id WHERE b.batch_no IN (${[...requestedBatchNos].map(() => '?').join(', ')})`,
              )
              .bind(...requestedBatchNos)
              .all<ReceiptBatch>()
          ).results ?? []);
    const batchByNo = new Map(existingBatches.map((batch) => [batch.batch_no, batch]));
    for (const item of receiptItems.filter((row) => row.inventory_mode === 'batch')) {
      const batchNo =
        configByReceiptItemId.get(item.id)?.batchNo?.trim() ||
        `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
      const batch = batchByNo.get(batchNo);
      if (
        batch &&
        (batch.product_id !== item.product_id ||
          batch.supplier_id !== gr.supplier_id ||
          batch.ownership !== 'company' ||
          batch.custody_status !== 'company' ||
          batch.intended_use !== 'sale' ||
          batch.quality_status !== item.quality_status ||
          batch.inbound_date !== gr.receipt_date ||
          batch.source_purchase_order_item_id !== item.purchase_order_item_id ||
          batch.inbound_cost_cents !== landedCostMap.get(item.purchase_order_item_id))
      ) {
        throw new AppError(
          'VALIDATION_ERROR',
          `批次号 ${batchNo} 已用于不同产品、库存状态、采购来源、入库日期或成本，请使用独立批次号`,
        );
      }
    }

    const guardParts = [
      `(SELECT status FROM goods_receipt WHERE id = ?) = 'draft'`,
      `(SELECT row_version FROM goods_receipt WHERE id = ?) = ?`,
      `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'`,
    ];
    const guardParams: unknown[] = [receiptId, receiptId, gr.row_version, gr.purchase_order_id];
    guardParts.push(
      `NOT EXISTS(SELECT 1 FROM json_each(?) item WHERE NOT EXISTS(SELECT 1 FROM purchase_order_item poi WHERE poi.id=json_extract(item.value,'$.purchase_order_item_id') AND poi.purchase_order_id=? AND json_extract(item.value,'$.quantity')<=poi.ordered_quantity-poi.cancelled_quantity-COALESCE((SELECT SUM(gri.quantity) FROM goods_receipt_item gri JOIN goods_receipt gr ON gr.id=gri.goods_receipt_id WHERE gri.purchase_order_item_id=poi.id AND gr.status='confirmed'),0)))`,
    );
    guardParams.push(JSON.stringify(receiptItems), gr.purchase_order_id);
    guardParts.push(
      `NOT EXISTS(SELECT 1 FROM json_each(?) expected WHERE NOT EXISTS(SELECT 1 FROM inventory_batch WHERE id=json_extract(expected.value,'$.id') AND row_version=json_extract(expected.value,'$.row_version') AND inbound_date=json_extract(expected.value,'$.inbound_date')))`,
    );
    guardParams.push(JSON.stringify(existingBatches));

    const closeOrderWhere = `id = ? AND status = 'ordered'
           AND NOT EXISTS (
             SELECT 1
             FROM purchase_order_item poi
             WHERE poi.purchase_order_id = r.id
               AND poi.ordered_quantity - poi.cancelled_quantity > COALESCE((
                 SELECT SUM(gri.quantity)
                 FROM goods_receipt_item gri
                 JOIN goods_receipt confirmed_gr ON confirmed_gr.id = gri.goods_receipt_id
                 WHERE gri.purchase_order_item_id = poi.id AND confirmed_gr.status = 'confirmed'
               ), 0)
           )`;
    const statements: D1PreparedStatement[] = [
      this.idempotencyGuardStatement({
        context,
        action: 'goods_receipt.confirm',
        before: { status: gr.status, rowVersion: gr.row_version },
        after: {
          status: 'confirmed',
          rowVersion: gr.row_version + 1,
          purchaseOrderId: gr.purchase_order_id,
          receiptDate: gr.receipt_date,
        },
        key: String(receiptId),
        fingerprint,
        actorId,
        entityType: 'goods_receipt',
        entityId: receiptId,
        now,
        additionalConditionSql: guardParts.join(' AND '),
        additionalConditionParams: guardParams,
      }),
    ];

    for (const item of receiptItems) {
      const config = configByReceiptItemId.get(item.id);
      const itemCost = landedCostMap.get(item.purchase_order_item_id);
      if (itemCost === undefined || itemCost <= 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          `采购明细 ${item.purchase_order_item_id} 的进货成本必须大于 0，请先补录采购单价`,
        );
      }
      if (item.inventory_mode === 'serial') {
        const serials = (config?.serialNos ?? []).map((serialNo) => ({
          raw: serialNo.trim(),
          normalized: normalizeSerialNo(serialNo),
        }));
        for (const serial of serials) {
          statements.push(
            this.db
              .prepare(
                `INSERT INTO inventory_item (
                product_id, brand, model, serial_no, normalized_serial_no,
                supplier_id, receipt_item_id, inbound_date, inbound_cost_cents, ownership, custody_status, intended_use,
                quality_status, row_version, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'company', 'company', 'sale', ?, 1, ?, ?)`,
              )
              .bind(
                item.product_id,
                item.brand,
                item.model,
                serial.raw,
                serial.normalized,
                gr.supplier_id,
                item.id,
                gr.receipt_date,
                itemCost,
                item.quality_status,
                now,
                now,
              ),
            stockCreatedAudit(this.db, context, 'inventory_item'),
            this.db
              .prepare(
                `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('receipt', (SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?),
                1, 'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
              )
              .bind(item.brand, serial.normalized, receiptId, actorId, now),
            stockCreatedAudit(this.db, context, 'inventory_movement'),
          );
        }
      } else {
        const batchNo = config?.batchNo?.trim() || `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
        const existingBatch = batchByNo.get(batchNo);
        if (existingBatch) {
          statements.push(
            stockUpdateAudit(this.db, context, 'inventory_batch', 'r.id=?', [existingBatch.id], {
              onHandQuantity: { sql: 'r.on_hand_quantity+?', params: [item.quantity] },
              rowVersion: { sql: 'r.row_version+1' },
              updatedAt: { sql: '?', params: [now] },
            }),
            this.db
              .prepare(
                `UPDATE inventory_batch
             SET on_hand_quantity = on_hand_quantity + ?,
                 row_version = row_version + 1, updated_at = ?
             WHERE id = ?`,
              )
              .bind(item.quantity, now, existingBatch.id),
          );
        } else {
          statements.push(
            this.db
              .prepare(
                `INSERT INTO inventory_batch (
              batch_no, product_id, supplier_id, receipt_item_id, on_hand_quantity,
              allocated_quantity, inbound_date, inbound_cost_cents, ownership, custody_status, intended_use, quality_status,
              row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'company', 'company', 'sale', ?, 1, ?, ?)`,
              )
              .bind(
                batchNo,
                item.product_id,
                gr.supplier_id,
                item.id,
                item.quantity,
                gr.receipt_date,
                itemCost,
                item.quality_status,
                now,
                now,
              ),
            stockCreatedAudit(this.db, context, 'inventory_batch'),
          );
        }
        statements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status,
            to_custody_status, reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('receipt', (SELECT id FROM inventory_batch WHERE batch_no = ?), ?,
            'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
            )
            .bind(batchNo, item.quantity, receiptId, actorId, now),
          stockCreatedAudit(this.db, context, 'inventory_movement'),
        );
      }
    }

    statements.push(
      this.db
        .prepare(
          `UPDATE goods_receipt
         SET status = 'confirmed', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'draft' AND row_version = ?`,
        )
        .bind(now, receiptId, gr.row_version),
      stockUpdateAudit(
        this.db,
        context,
        'purchase_order',
        closeOrderWhere,
        [gr.purchase_order_id],
        {
          status: { sql: "'closed'" },
          rowVersion: { sql: 'r.row_version+1' },
          updatedAt: { sql: '?', params: [now] },
        },
      ),
      this.db
        .prepare(
          `UPDATE purchase_order AS r
         SET status = 'closed', row_version = row_version + 1, updated_at = ?
         WHERE ${closeOrderWhere}`,
        )
        .bind(now, gr.purchase_order_id),
    );

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isUniqueConstraintFailure(error, /inventory_item.*(?:brand|normalized_serial_no)/i)) {
        throw new AppError('INVENTORY_SERIAL_DUPLICATE', '序列号已存在，本次收货未写入任何数据');
      }
      if (isGuardedAuditFailure(error)) {
        const refreshed = await this.db
          .prepare(`SELECT status FROM goods_receipt WHERE id = ?`)
          .bind(receiptId)
          .first<{ status: string }>();
        if (refreshed?.status === 'confirmed') {
          const prior = await this.findIdempotencyRecord(
            'goods_receipt.confirm',
            String(receiptId),
          );
          if (prior) {
            await this.assertIdempotencyReplay(prior, fingerprint);
            if (prior._audit?.operationId)
              await this.finishReceiptAllocation(receiptId, prior._audit.operationId, context);
          }
          return;
        }
        for (const item of receiptItems) {
          const received = await this.db
            .prepare(
              `SELECT COALESCE(SUM(gri.quantity), 0) AS total_received
             FROM goods_receipt_item gri JOIN goods_receipt g ON g.id = gri.goods_receipt_id
             WHERE gri.purchase_order_item_id = ? AND g.status = 'confirmed'`,
            )
            .bind(item.purchase_order_item_id)
            .first<{ total_received: number }>();
          if (
            item.quantity >
            item.ordered_quantity - item.cancelled_quantity - (received?.total_received ?? 0)
          ) {
            throw new AppError('RECEIPT_QUANTITY_EXCEEDED', '并发收货后累计数量已超出剩余可收数量');
          }
        }
        throw new AppError(
          'GOODS_RECEIPT_STATUS_INVALID',
          '收货单或采购单状态已变更，请刷新后重试',
        );
      }
      throw error;
    }
    await this.finishReceiptAllocation(receiptId, context.operationId, context);
  }

  /** Inventory identities one confirmed receipt created; shared by precheck and batch guard. */
  private async receiptInventoryIdentities(receiptId: number) {
    const serialItems =
      (
        await this.db
          .prepare(
            `SELECT ii.id, ii.row_version
       FROM inventory_item ii
       JOIN goods_receipt_item gri ON gri.id = ii.receipt_item_id
       WHERE gri.goods_receipt_id = ?`,
          )
          .bind(receiptId)
          .all<{ id: number; row_version: number }>()
      ).results ?? [];
    const batchRows =
      (
        await this.db
          .prepare(
            `SELECT ib.id, ib.on_hand_quantity, ib.allocated_quantity, ib.row_version,
              SUM(im.quantity) AS received_quantity
       FROM inventory_movement im
       JOIN inventory_batch ib ON ib.id = im.inventory_batch_id
       WHERE im.reference_type = 'goods_receipt' AND im.reference_id = ?
         AND im.movement_type = 'receipt'
       GROUP BY ib.id`,
          )
          .bind(receiptId)
          .all<{
            id: number;
            on_hand_quantity: number;
            allocated_quantity: number;
            row_version: number;
            received_quantity: number;
          }>()
      ).results ?? [];
    return {
      serialItems,
      batchRows,
      serialIds: serialItems.map((item) => item.id),
      batchIds: batchRows.map((batch) => batch.id),
    };
  }

  /**
   * Direct, still-effective downstream facts of one receipt's inventory. A delivery is only
   * effective when its order is live, so an already-reversed delivery no longer blocks; the
   * receipt's own inbound/reversal movements are excluded for the same reason.
   */
  private receiptDependencyPredicates(input: {
    receiptId: number;
    serialIds: number[];
    batchIds: number[];
  }): ReceiptDependencyPredicate[] {
    const serialJson = JSON.stringify(input.serialIds);
    const batchJson = JSON.stringify(input.batchIds);
    return [
      {
        code: 'RECEIPT_EFFECTIVE_DELIVERY_EXISTS',
        message: '收货已产生有效交付，不能撤回。',
        sql: `EXISTS(SELECT 1 FROM delivery_item di JOIN delivery_order do ON do.id = di.delivery_order_id
          WHERE (di.inventory_item_id IN (SELECT value FROM json_each(?)) OR di.inventory_batch_id IN (SELECT value FROM json_each(?)))
            AND ${EFFECTIVE_DELIVERY_ORDER_WHERE})`,
        params: [serialJson, batchJson],
      },
      {
        code: 'RECEIPT_ASSET_LINK_EXISTS',
        message: '收货实物已绑定设备台账，不能撤回。',
        sql: `EXISTS(SELECT 1 FROM asset_inventory_item_link
          WHERE is_active = 1 AND inventory_item_id IN (SELECT value FROM json_each(?)))`,
        params: [serialJson],
      },
      {
        code: 'RECEIPT_ALLOCATION_EXISTS',
        message: '收货实物或批次仍有有效库存占用，不能撤回。',
        sql: `EXISTS(SELECT 1 FROM supply_allocation WHERE status = 'active'
          AND ((allocation_source_type = 'on_hand_item' AND inventory_item_id IN (SELECT value FROM json_each(?)))
            OR (allocation_source_type = 'on_hand_batch' AND inventory_batch_id IN (SELECT value FROM json_each(?)))))`,
        params: [serialJson, batchJson],
      },
      {
        code: 'RECEIPT_DOWNSTREAM_MOVEMENT_EXISTS',
        message: '收货实物或批次已有其他有效库存变动，不能撤回。',
        sql: `EXISTS(SELECT 1 FROM inventory_movement im
          WHERE (im.inventory_item_id IN (SELECT value FROM json_each(?)) OR im.inventory_batch_id IN (SELECT value FROM json_each(?)))
            AND NOT (im.reference_type = 'goods_receipt' AND im.reference_id = ?)
            AND NOT (im.reference_type = 'delivery_order' AND EXISTS(SELECT 1 FROM delivery_order d
              WHERE d.id = im.reference_id AND (d.status IN ('reversed','cancelled') OR d.archived_at IS NOT NULL))))`,
        params: [serialJson, batchJson, input.receiptId],
      },
    ];
  }

  private async scanReceiptDependencies(predicates: ReceiptDependencyPredicate[]) {
    if (!predicates.length) return [];
    const row = await this.db
      .prepare(
        `SELECT ${predicates.map((_, index) => `(${predicates[index]!.sql}) AS p${index}`).join(', ')}`,
      )
      .bind(...predicates.flatMap((predicate) => predicate.params))
      .first<Record<string, number>>();
    return predicates.filter((_, index) => row?.[`p${index}`] === 1);
  }

  /** Read-only blocker list for the operation-record undo preview. */
  async receiptReverseBlockers(
    receiptId: number,
  ): Promise<Array<{ code: string; message: string }>> {
    const identities = await this.receiptInventoryIdentities(receiptId);
    const blocking = await this.scanReceiptDependencies(
      this.receiptDependencyPredicates({
        receiptId,
        serialIds: identities.serialIds,
        batchIds: identities.batchIds,
      }),
    );
    const blockers = blocking.map(({ code, message }) => ({ code, message }));
    if (
      identities.batchRows.some(
        (batch) =>
          batch.allocated_quantity !== 0 || batch.on_hand_quantity < batch.received_quantity,
      )
    )
      blockers.push({
        code: 'RECEIPT_BATCH_INSUFFICIENT',
        message: '收货批次的当前库存已不足以完整冲销。',
      });
    return blockers;
  }

  async reverseGoodsReceipt(
    receiptId: number,
    input: ReverseGoodsReceiptInput,
    context: ProcurementWriteContext,
    undo?: GoodsReceiptReverseUndo,
  ): Promise<void> {
    const actorId = context.actorAccountId;
    const action = 'goods_receipt.reverse';
    const fingerprint = await auditInputDigest({
      receiptId,
      reason: input.reason,
      rowVersion: input.rowVersion,
    });
    const replay = await this.findIdempotencyRecord(action, input.idempotencyKey);
    if (replay) {
      await this.assertIdempotencyReplay(replay, fingerprint);
      return;
    }
    const receipt = await this.db
      .prepare(
        `SELECT gr.*, po.status AS po_status
       FROM goods_receipt gr JOIN purchase_order po ON po.id = gr.purchase_order_id
       WHERE gr.id = ?`,
      )
      .bind(receiptId)
      .first<any>();
    if (!receipt) throw new AppError('NOT_FOUND', '收货单不存在');
    if (receipt.status !== 'confirmed') {
      throw new AppError('GOODS_RECEIPT_STATUS_INVALID', '只有已确认的收货单可以冲销');
    }
    if (receipt.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '收货单已被其他人修改，请刷新后重试');
    }

    const identities = await this.receiptInventoryIdentities(receiptId);
    const { serialItems, batchRows, serialIds, batchIds } = identities;
    const predicates = this.receiptDependencyPredicates({ receiptId, serialIds, batchIds });
    const blocking = await this.scanReceiptDependencies(predicates);
    if (blocking.length) {
      throw new AppError(
        'REVERSAL_DEPENDENCY_BLOCK',
        blocking.map((predicate) => predicate.message).join('；'),
      );
    }
    for (const batch of batchRows) {
      if (batch.allocated_quantity !== 0 || batch.on_hand_quantity < batch.received_quantity) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '收货批次的当前库存已不足以完整冲销');
      }
    }

    const now = context.now;
    const dependencyGuardSql = [
      `(SELECT status FROM goods_receipt WHERE id = ?) = 'confirmed'`,
      `(SELECT row_version FROM goods_receipt WHERE id = ?) = ?`,
      ...predicates.map((predicate) => `NOT ${predicate.sql}`),
      `NOT EXISTS(SELECT 1 FROM json_each(?) expected WHERE NOT EXISTS(SELECT 1 FROM inventory_item WHERE id=json_extract(expected.value,'$.id') AND row_version=json_extract(expected.value,'$.row_version')))`,
      `NOT EXISTS(SELECT 1 FROM json_each(?) expected WHERE NOT EXISTS(SELECT 1 FROM inventory_batch WHERE id=json_extract(expected.value,'$.id') AND row_version=json_extract(expected.value,'$.row_version') AND allocated_quantity=0 AND on_hand_quantity>=json_extract(expected.value,'$.received_quantity')))`,
      ...(undo
        ? [
            `EXISTS(SELECT 1 FROM account WHERE id = ? AND is_admin = 1 AND is_active = 1)`,
            `EXISTS(SELECT 1 FROM audit_log WHERE id = ? AND action = 'goods_receipt.confirm' AND entity_type = 'goods_receipt' AND entity_id = ? AND before_json IS ? AND after_json = ? AND request_id = json_extract(after_json, '$._audit.requestId'))`,
          ]
        : []),
    ].join('\n      AND ');
    const dependencyGuardParams: unknown[] = [
      receiptId,
      receiptId,
      input.rowVersion,
      ...predicates.flatMap((predicate) => predicate.params),
      JSON.stringify(serialItems),
      JSON.stringify(batchRows),
      ...(undo ? [actorId, undo.sourceId, receiptId, undo.sourceBefore, undo.sourceAfter] : []),
    ];
    const statements: D1PreparedStatement[] = [
      this.idempotencyGuardStatement({
        context,
        action,
        before: { status: receipt.status, rowVersion: receipt.row_version, remark: receipt.remark },
        after: {
          status: 'reversed',
          rowVersion: receipt.row_version + 1,
          remark: `${receipt.remark ? `${receipt.remark}\n` : ''}[冲销原因] ${input.reason}`,
          purchaseOrderId: receipt.purchase_order_id,
        },
        key: input.idempotencyKey,
        fingerprint,
        ...(undo ? { inputDigestOverride: undo.inputDigest } : {}),
        actorId,
        entityType: 'goods_receipt',
        entityId: receiptId,
        reason: input.reason,
        now,
        additionalConditionSql: dependencyGuardSql,
        additionalConditionParams: dependencyGuardParams,
        ...(undo
          ? {
              metadataExtra: {
                sourceAuditLogId: undo.sourceId,
                sourceOperationId: undo.sourceOperationId,
                sourceAction: 'goods_receipt.confirm',
              },
            }
          : {}),
      }),
    ];
    for (const item of serialItems) {
      statements.push(
        stockUpdateAudit(
          this.db,
          context,
          'inventory_item',
          'r.id=? AND r.row_version=?',
          [item.id, item.row_version],
          {
            ownership: { sql: "'supplier'" },
            custodyStatus: { sql: "'supplier'" },
            archivedAt: { sql: '?', params: [now] },
            archivedByAccountId: { sql: '?', params: [actorId] },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [now] },
          },
        ),
        this.db
          .prepare(
            `UPDATE inventory_item
           SET ownership = 'supplier', custody_status = 'supplier', archived_at = ?,
               archived_by_account_id = ?, row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ?`,
          )
          .bind(now, actorId, now, item.id, item.row_version),
        this.db
          .prepare(
            `INSERT INTO inventory_movement (
            movement_type, inventory_item_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('reversal', ?, 1, 'company', 'supplier', 'goods_receipt', ?, ?, ?)`,
          )
          .bind(item.id, receiptId, actorId, now),
        stockCreatedAudit(this.db, context, 'inventory_movement'),
      );
    }
    for (const batch of batchRows) {
      statements.push(
        stockUpdateAudit(
          this.db,
          context,
          'inventory_batch',
          'r.id=? AND r.row_version=? AND r.allocated_quantity=0 AND r.on_hand_quantity>=?',
          [batch.id, batch.row_version, batch.received_quantity],
          {
            onHandQuantity: { sql: 'r.on_hand_quantity-?', params: [batch.received_quantity] },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [now] },
          },
        ),
        this.db
          .prepare(
            `UPDATE inventory_batch
           SET on_hand_quantity = on_hand_quantity - ?, row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ? AND allocated_quantity = 0 AND on_hand_quantity >= ?`,
          )
          .bind(batch.received_quantity, now, batch.id, batch.row_version, batch.received_quantity),
        this.db
          .prepare(
            `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('reversal', ?, ?, 'company', 'supplier', 'goods_receipt', ?, ?, ?)`,
          )
          .bind(batch.id, batch.received_quantity, receiptId, actorId, now),
        stockCreatedAudit(this.db, context, 'inventory_movement'),
      );
    }
    statements.push(
      this.db
        .prepare(
          `UPDATE goods_receipt
         SET status = 'reversed', remark = COALESCE(remark || '\n', '') || '[冲销原因] ' || ?,
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'confirmed' AND row_version = ?`,
        )
        .bind(input.reason, now, receiptId, input.rowVersion),
      stockUpdateAudit(
        this.db,
        context,
        'purchase_order',
        "r.id=? AND r.status='closed'",
        [receipt.purchase_order_id],
        {
          status: { sql: "'ordered'" },
          rowVersion: { sql: 'r.row_version+1' },
          updatedAt: { sql: '?', params: [now] },
        },
      ),
      this.db
        .prepare(
          `UPDATE purchase_order SET status = 'ordered', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'closed'`,
        )
        .bind(now, receipt.purchase_order_id),
    );
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const existing = await this.findIdempotencyRecord(action, input.idempotencyKey);
        if (existing) {
          await this.assertIdempotencyReplay(existing, fingerprint);
          return;
        }
        throw new AppError(
          'REVERSAL_DEPENDENCY_BLOCK',
          '收货单状态或下游依赖已变更，本次冲销已整体回滚',
        );
      }
      throw error;
    }
  }
}

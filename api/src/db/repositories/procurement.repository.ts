import { beijingToday, normalizeSerialNo } from '@ruiding/shared';
import type {
  CancelPurchaseOrderItemQuantityInput,
  ChangePurchaseOrderItemPriceInput,
  CreateGoodsReceiptInput,
  CreateLogisticsBatchInput,
  CreatePurchaseOrderInput,
  PurchaseOrderQuery,
  ReverseGoodsReceiptInput,
  UpdateLogisticsBatchInput,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  isGuardedAuditFailure,
  isUniqueConstraintFailure,
} from '../transaction/guarded-batch';

export interface PurchaseOrderRow {
  id: number;
  order_no: string;
  supplier_id: number;
  supplier_name?: string;
  currency?: string;
  fx_rate?: number;
  status: string;
  total_amount_cents?: number;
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
  expected_date: string | null;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

type IdempotencyRecord = {
  inputFingerprint?: string;
  resultNo?: string;
};

function stableFingerprint(value: unknown): string {
  return JSON.stringify(value, (_key, nested) => {
    if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return nested;
    return Object.fromEntries(Object.entries(nested).sort(([left], [right]) => left.localeCompare(right)));
  });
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
         WHERE action = ? AND request_id = ?
         ORDER BY id ASC
         LIMIT 1`,
      )
      .bind(action, this.namespacedIdempotencyKey(action, key))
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
    resultNo?: string;
    actorId: number;
    entityType: string;
    entityId: number;
    now: string;
    additionalConditionSql?: string;
    additionalConditionParams?: unknown[];
    reason?: string;
  }): D1PreparedStatement {
    const requestId = this.namespacedIdempotencyKey(input.action, input.key);
    const extraCondition = input.additionalConditionSql
      ? ` AND (${input.additionalConditionSql})`
      : '';
    return this.db
      .prepare(
        `INSERT INTO audit_log (
          account_id, action, entity_type, entity_id, before_json, after_json,
          reason, request_id, ip_hash, created_at
        )
        SELECT ?,
          CASE WHEN NOT EXISTS (
            SELECT 1 FROM audit_log WHERE action = ? AND request_id = ?
          )${extraCondition} THEN ? ELSE NULL END,
          ?, ?, NULL, ?, ?, ?, NULL, ?`,
      )
      .bind(
        input.actorId,
        input.action,
        requestId,
        ...(input.additionalConditionParams ?? []),
        input.action,
        input.entityType,
        input.entityId,
        JSON.stringify({
          inputFingerprint: input.fingerprint,
          ...(input.resultNo ? { resultNo: input.resultNo } : {}),
        }),
        input.reason ?? null,
        requestId,
        input.now,
      );
  }

  private assertIdempotencyReplay(record: IdempotencyRecord, fingerprint: string): void {
    if (record.inputFingerprint !== fingerprint) {
      throw new AppError('IDEMPOTENCY_KEY_CONFLICT', '同一幂等键已用于不同的采购请求');
    }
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

  private assertIdempotencyMatch(
    existing: IdempotencyRecord,
    fingerprint: string,
  ): void {
    if (existing.inputFingerprint !== fingerprint) {
      throw new AppError('IDEMPOTENCY_KEY_CONFLICT', '同一幂等键已用于不同的采购请求');
    }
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
    ownerAccountId: number,
  ): Promise<number> {
    const now = new Date().toISOString();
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
      if (product.is_active !== 1) throw new AppError('VALIDATION_ERROR', `产品 ${productId} 已停用`);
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
              order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
              owner_account_id, expected_delivery_date, is_direct_ship, direct_contract_id,
              remark, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .bind(
            orderNo,
            input.supplierId,
            input.currency,
            input.fxRate,
            Number(totalAmountBig),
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
      try {
        await this.db.batch(statements);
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

  async findPurchaseOrderById(id: number, includeCosts = true): Promise<{
    order: PurchaseOrderRow | null;
    items: PurchaseOrderItemRow[];
    logisticsBatches: any[];
    goodsReceipts: any[];
  }> {
    const order = await this.db
      .prepare(
        `SELECT 
          po.*, 
          s.name AS supplier_name, 
          a.display_name AS owner_name
        FROM purchase_order po
        JOIN supplier s ON s.id = po.supplier_id
        JOIN account a ON a.id = po.owner_account_id
        WHERE po.id = ?`,
      )
      .bind(id)
      .first<PurchaseOrderRow>();

    if (!order) {
      return { order: null, items: [], logisticsBatches: [], goodsReceipts: [] };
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

    const logisticsRes = await this.db
      .prepare(
        `SELECT * FROM purchase_logistics_batch WHERE purchase_order_id = ? ORDER BY id ASC`,
      )
      .bind(id)
      .all<any>();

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

    const publicOrder = { ...order };
    const publicItems = (itemsRes.results ?? []).map((item) => ({ ...item }));
    if (!includeCosts) {
      delete publicOrder.currency;
      delete publicOrder.fx_rate;
      delete publicOrder.total_amount_cents;
      for (const item of publicItems) {
        delete item.unit_price_cents;
        delete item.total_price_cents;
        delete item.currency;
        delete item.fx_rate;
      }
    }

    return {
      order: publicOrder,
      items: publicItems,
      logisticsBatches: logisticsRes.results ?? [],
      goodsReceipts: receiptsRes.results ?? [],
    };
  }

  async listPurchaseOrders(filters: PurchaseOrderQuery, includeCosts = true): Promise<{
    items: PurchaseOrderRow[];
    total: number;
  }> {
    const conditions: string[] = ['po.archived_at IS NULL'];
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
      conditions.push('(po.order_no LIKE ? OR s.name LIKE ?)');
      params.push(`%${filters.q}%`, `%${filters.q}%`);
    }

    const whereClause = conditions.join(' AND ');
    const countSql = `SELECT COUNT(*) AS total FROM purchase_order po JOIN supplier s ON s.id = po.supplier_id WHERE ${whereClause}`;
    const countRes = await this.db.prepare(countSql).bind(...params).first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `
      SELECT 
        po.*, 
        s.name AS supplier_name, 
        a.display_name AS owner_name
      FROM purchase_order po
      JOIN supplier s ON s.id = po.supplier_id
      JOIN account a ON a.id = po.owner_account_id
      WHERE ${whereClause}
      ORDER BY po.id DESC
      LIMIT ? OFFSET ?`;

    const res = await this.db
      .prepare(selectSql)
      .bind(...params, filters.pageSize, offset)
      .all<PurchaseOrderRow>();

    const items = (res.results ?? []).map((row) => ({ ...row }));
    if (!includeCosts) {
      for (const row of items) {
        delete row.currency;
        delete row.fx_rate;
        delete row.total_amount_cents;
      }
    }
    return {
      items,
      total,
    };
  }

  async orderPurchaseOrder(id: number, orderDate: string, rowVersion: number): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        `UPDATE purchase_order 
        SET status = 'ordered', order_date = ?, row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND row_version = ? AND status = 'draft'`,
      )
      .bind(orderDate || now.slice(0, 10), now, id, rowVersion)
      .run();

    return (res.meta?.changes ?? 0) > 0;
  }

  async cancelPurchaseOrder(id: number, reason: string, rowVersion: number): Promise<boolean> {
    const now = new Date().toISOString();
    // 检查是否有已确认收货
    const receiptCount = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM goods_receipt WHERE purchase_order_id = ? AND status = 'confirmed'`)
      .bind(id)
      .first<{ c: number }>();

    if ((receiptCount?.c ?? 0) > 0) {
      throw new Error('该采购单已有已确认收货，不能取消');
    }

    const res = await this.db
      .prepare(
        `UPDATE purchase_order
        SET status = 'cancelled', remark = COALESCE(remark, '') || ' [取消原因: ' || ? || ']',
            row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND row_version = ? AND status IN ('draft', 'ordered')`,
      )
      .bind(reason, now, id, rowVersion)
      .run();

    if ((res.meta?.changes ?? 0) > 0) {
      // 释放所有绑定在采购单明细上的供应分配
      await this.db
        .prepare(
          `UPDATE supply_allocation
          SET status = 'released', updated_at = ?
          WHERE purchase_order_item_id IN (
            SELECT id FROM purchase_order_item WHERE purchase_order_id = ?
          ) AND status = 'active'`,
        )
        .bind(now, id)
        .run();
      return true;
    }
    return false;
  }

  async closePurchaseOrder(id: number, rowVersion: number): Promise<boolean> {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        `UPDATE purchase_order
        SET status = 'closed', row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND row_version = ? AND status = 'ordered'`,
      )
      .bind(now, id, rowVersion)
      .run();

    return (res.meta?.changes ?? 0) > 0;
  }

  async createLogisticsBatch(input: CreateLogisticsBatchInput): Promise<number> {
    const now = new Date().toISOString();
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM purchase_logistics_batch WHERE purchase_order_id = ?`)
      .bind(input.purchaseOrderId)
      .first<{ c: number }>();
    const batchNo = `LOG-${input.purchaseOrderId}-${(countRes?.c ?? 0) + 1}`;

    const res = await this.db
      .prepare(
        `INSERT INTO purchase_logistics_batch (
          purchase_order_id, batch_no, carrier_name, tracking_no, is_cross_border,
          shipped_date, estimated_arrival_date, status, remark, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.purchaseOrderId,
        batchNo,
        input.carrierName ?? null,
        input.trackingNo ?? null,
        input.isCrossBorder ? 1 : 0,
        input.shippedDate ?? null,
        input.estimatedArrivalDate ?? null,
        input.status ?? 'pending',
        input.remark ?? null,
        now,
        now,
      )
      .first<{ id: number }>();

    return res!.id;
  }

  async updateLogisticsBatch(id: number, input: UpdateLogisticsBatchInput): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE purchase_logistics_batch
        SET carrier_name = COALESCE(?, carrier_name),
            tracking_no = COALESCE(?, tracking_no),
            is_cross_border = COALESCE(?, is_cross_border),
            shipped_date = COALESCE(?, shipped_date),
            estimated_arrival_date = COALESCE(?, estimated_arrival_date),
            actual_arrival_date = COALESCE(?, actual_arrival_date),
            status = COALESCE(?, status),
            remark = COALESCE(?, remark),
            updated_at = ?
        WHERE id = ?`,
      )
      .bind(
        input.carrierName ?? null,
        input.trackingNo ?? null,
        input.isCrossBorder !== undefined ? (input.isCrossBorder ? 1 : 0) : null,
        input.shippedDate ?? null,
        input.estimatedArrivalDate ?? null,
        input.actualArrivalDate ?? null,
        input.status ?? null,
        input.remark ?? null,
        now,
        id,
      )
      .run();
  }

  async createGoodsReceipt(
    input: CreateGoodsReceiptInput,
    actorId: number,
  ): Promise<number> {
    const now = new Date().toISOString();
    const fingerprint = stableFingerprint({
      purchaseOrderId: input.purchaseOrderId,
      logisticsBatchId: input.logisticsBatchId ?? null,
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
      this.assertIdempotencyReplay(existing, fingerprint);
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

    if (input.logisticsBatchId !== null && input.logisticsBatchId !== undefined) {
      const logistics = await this.db
        .prepare(`SELECT purchase_order_id, status FROM purchase_logistics_batch WHERE id = ?`)
        .bind(input.logisticsBatchId)
        .first<{ purchase_order_id: number; status: string }>();
      if (!logistics || logistics.purchase_order_id !== input.purchaseOrderId) {
        throw new AppError('VALIDATION_ERROR', '物流批次不属于当前采购单');
      }
      if (logistics.status === 'cancelled') {
        throw new AppError('VALIDATION_ERROR', '已取消的物流批次不能用于收货');
      }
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
        throw new AppError('VALIDATION_ERROR', `采购明细 ${item.purchaseOrderItemId} 不属于当前采购单`);
      }
      if (!row.inventory_mode || row.inventory_mode === 'none') {
        throw new AppError('PRODUCT_SUPPLY_UNCONFIGURED', `采购明细 ${item.purchaseOrderItemId} 的产品不支持库存收货`);
      }
      if (item.inventoryMode !== row.inventory_mode) {
        throw new AppError('VALIDATION_ERROR', `采购明细 ${item.purchaseOrderItemId} 的库存模式必须由产品主数据决定`);
      }
      const remaining = row.ordered_quantity - row.cancelled_quantity - row.received_quantity;
      if (item.quantity > remaining) {
        throw new AppError('RECEIPT_QUANTITY_EXCEEDED', `明细 ${item.purchaseOrderItemId} 收货数量超出剩余可收数量 ${remaining}`);
      }
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const receiptNo = await this.generateReceiptNo();
      const statements: D1PreparedStatement[] = [
        this.idempotencyGuardStatement({
          action: 'goods_receipt.create',
          key: input.idempotencyKey,
          fingerprint,
          resultNo: receiptNo,
          actorId,
          entityType: 'purchase_order',
          entityId: input.purchaseOrderId,
          now,
          additionalConditionSql: `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'`,
          additionalConditionParams: [input.purchaseOrderId],
        }),
        this.db
          .prepare(
            `INSERT INTO goods_receipt (
              receipt_no, purchase_order_id, logistics_batch_id, receipt_date,
              status, received_by_account_id, remark, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'draft', ?, ?, 1, ?, ?)`,
          )
          .bind(
            receiptNo,
            input.purchaseOrderId,
            input.logisticsBatchId ?? null,
            input.receiptDate,
            actorId,
            input.remark ?? null,
            now,
            now,
          ),
      ];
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
      try {
        await this.db.batch(statements);
        return this.findReceiptIdByResultNo(receiptNo);
      } catch (error) {
        if (isGuardedAuditFailure(error)) {
          const replay = await this.findIdempotencyRecord('goods_receipt.create', input.idempotencyKey);
          if (replay) {
            this.assertIdempotencyReplay(replay, fingerprint);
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

  async confirmGoodsReceipt(
    receiptId: number,
    itemSerialsOrBatches: Array<{
      goodsReceiptItemId?: number;
      purchaseOrderItemId: number;
      serialNos?: string[];
      batchNo?: string;
    }>,
    actorId: number,
  ): Promise<void> {
    const now = new Date().toISOString();
    const gr = await this.db
      .prepare(
        `SELECT gr.*, po.supplier_id, po.status AS po_status
        FROM goods_receipt gr
        JOIN purchase_order po ON po.id = gr.purchase_order_id
        WHERE gr.id = ?`,
      )
      .bind(receiptId)
      .first<{
        id: number;
        purchase_order_id: number;
        status: string;
        supplier_id: number;
        po_status: string;
        row_version: number;
      }>();

    if (!gr) throw new AppError('NOT_FOUND', '收货单不存在');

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
      const matched = config.goodsReceiptItemId !== undefined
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
    const fingerprint = stableFingerprint(normalizedConfig);
    if (gr.status === 'confirmed') {
      const prior = await this.findIdempotencyRecord('goods_receipt.confirm', String(receiptId));
      if (prior) this.assertIdempotencyReplay(prior, fingerprint);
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
    const receivedByPoItem = new Map((receivedRows.results ?? []).map((row) => [row.purchase_order_item_id, row.total_received]));

    const serialKeys = new Set<string>();
    const requestedBatchNos = new Set<string>();
    for (const item of receiptItems) {
      if (item.inventory_mode !== item.prod_inventory_mode || !['serial', 'batch'].includes(item.prod_inventory_mode ?? '')) {
        throw new AppError('VALIDATION_ERROR', `收货明细 ${item.id} 的库存模式与产品主数据不一致`);
      }
      const remaining = item.ordered_quantity - item.cancelled_quantity - (receivedByPoItem.get(item.purchase_order_item_id) ?? 0);
      if (item.quantity > remaining) {
        throw new AppError('RECEIPT_QUANTITY_EXCEEDED', `明细 ${item.purchase_order_item_id} 收货数量超出剩余可收数量 ${remaining}`);
      }
      const config = configByReceiptItemId.get(item.id);
      if (item.inventory_mode === 'serial') {
        const serials = config?.serialNos ?? [];
        if (serials.length !== item.quantity) {
          throw new AppError('VALIDATION_ERROR', `序列号商品需要提供正好 ${item.quantity} 个序列号`);
        }
        for (const serialNo of serials) {
          const normalized = normalizeSerialNo(serialNo);
          if (!normalized) throw new AppError('VALIDATION_ERROR', '序列号不能为空');
          const key = `${item.brand}\u0000${normalized}`;
          if (serialKeys.has(key)) throw new AppError('INVENTORY_SERIAL_DUPLICATE', `收货内容存在重复序列号 ${serialNo}`);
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
      const serialConditions = [...serialKeys].map(() => '(brand = ? AND normalized_serial_no = ?)').join(' OR ');
      const serialParams = [...serialKeys].flatMap((key) => key.split('\u0000'));
      const duplicate = await this.db
        .prepare(`SELECT brand, serial_no FROM inventory_item WHERE ${serialConditions} LIMIT 1`)
        .bind(...serialParams)
        .first<{ brand: string; serial_no: string }>();
      if (duplicate) {
        throw new AppError('INVENTORY_SERIAL_DUPLICATE', `序列号 ${duplicate.serial_no} 在品牌 ${duplicate.brand} 下已存在`);
      }
    }

    const existingBatches = requestedBatchNos.size === 0
      ? []
      : (await this.db
        .prepare(`SELECT * FROM inventory_batch WHERE batch_no IN (${[...requestedBatchNos].map(() => '?').join(', ')})`)
        .bind(...requestedBatchNos)
        .all<any>()).results ?? [];
    const batchByNo = new Map(existingBatches.map((batch: any) => [batch.batch_no as string, batch]));
    for (const item of receiptItems.filter((row) => row.inventory_mode === 'batch')) {
      const batchNo = configByReceiptItemId.get(item.id)?.batchNo?.trim() || `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
      const batch = batchByNo.get(batchNo);
      if (batch && (
        batch.product_id !== item.product_id
        || batch.supplier_id !== gr.supplier_id
        || batch.ownership !== 'company'
        || batch.custody_status !== 'company'
        || batch.intended_use !== 'sale'
        || batch.quality_status !== item.quality_status
      )) {
        throw new AppError('VALIDATION_ERROR', `批次号 ${batchNo} 已用于不同产品或库存状态`);
      }
    }

    const allocations = await this.db
      .prepare(
        `SELECT id, contract_item_id, purchase_order_item_id, allocated_quantity
         FROM supply_allocation
         WHERE purchase_order_item_id IN (${poItemIds.map(() => '?').join(', ')})
           AND status = 'active' AND allocation_source_type = 'purchase_item'
         ORDER BY id ASC`,
      )
      .bind(...poItemIds)
      .all<{ id: number; contract_item_id: number; purchase_order_item_id: number; allocated_quantity: number }>();
    const allocationsByPoItem = new Map<number, Array<{ id: number; contract_item_id: number; allocated_quantity: number }>>();
    for (const allocation of allocations.results ?? []) {
      const group = allocationsByPoItem.get(allocation.purchase_order_item_id) ?? [];
      group.push({ id: allocation.id, contract_item_id: allocation.contract_item_id, allocated_quantity: allocation.allocated_quantity });
      allocationsByPoItem.set(allocation.purchase_order_item_id, group);
    }

    const guardParts = [
      `(SELECT status FROM goods_receipt WHERE id = ?) = 'draft'`,
      `(SELECT row_version FROM goods_receipt WHERE id = ?) = ?`,
      `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'`,
    ];
    const guardParams: unknown[] = [receiptId, receiptId, gr.row_version, gr.purchase_order_id];
    for (const item of receiptItems) {
      guardParts.push(`? <= (
        SELECT poi.ordered_quantity - poi.cancelled_quantity - COALESCE((
          SELECT SUM(gri2.quantity)
          FROM goods_receipt_item gri2
          JOIN goods_receipt gr2 ON gr2.id = gri2.goods_receipt_id
          WHERE gri2.purchase_order_item_id = poi.id AND gr2.status = 'confirmed'
        ), 0)
        FROM purchase_order_item poi
        WHERE poi.id = ? AND poi.purchase_order_id = ?
      )`);
      guardParams.push(item.quantity, item.purchase_order_item_id, gr.purchase_order_id);
    }

    const statements: D1PreparedStatement[] = [
      this.idempotencyGuardStatement({
        action: 'goods_receipt.confirm',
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
      const sourceAllocations = allocationsByPoItem.get(item.purchase_order_item_id) ?? [];
      if (item.inventory_mode === 'serial') {
        const serials = (config?.serialNos ?? []).map((serialNo) => ({
          raw: serialNo.trim(),
          normalized: normalizeSerialNo(serialNo),
        }));
        for (const serial of serials) {
          statements.push(
            this.db.prepare(
              `INSERT INTO inventory_item (
                product_id, brand, model, serial_no, normalized_serial_no,
                supplier_id, receipt_item_id, ownership, custody_status, intended_use,
                quality_status, row_version, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'company', 'company', 'sale', ?, 1, ?, ?)`,
            ).bind(item.product_id, item.brand, item.model, serial.raw, serial.normalized, gr.supplier_id, item.id, item.quality_status, now, now),
            this.db.prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('receipt', (SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?),
                1, 'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
            ).bind(item.brand, serial.normalized, receiptId, actorId, now),
          );
        }

        let serialIndex = 0;
        for (const allocation of sourceAllocations) {
          const converting = Math.min(allocation.allocated_quantity, serials.length - serialIndex);
          if (converting <= 0) break;
          const assigned = serials.slice(serialIndex, serialIndex + converting);
          serialIndex += converting;
          if (converting === allocation.allocated_quantity) {
            const first = assigned[0]!;
            statements.push(
              this.db.prepare(
                `UPDATE supply_allocation
                 SET allocation_source_type = 'on_hand_item', inventory_item_id = (
                   SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?
                 ), purchase_order_item_id = NULL, allocated_quantity = 1, updated_at = ?
                 WHERE id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'`,
              ).bind(item.brand, first.normalized, now, allocation.id),
              this.db.prepare(
                `INSERT INTO supply_allocation_event (
                  supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                ) VALUES (?, 'converted_to_on_hand', 1, '采购收货自动转现货锁定', ?, ?)`,
              ).bind(allocation.id, actorId, now),
            );
            for (const extra of assigned.slice(1)) {
              statements.push(
                this.db.prepare(
                  `INSERT INTO supply_allocation (
                    contract_item_id, allocation_source_type, inventory_item_id,
                    allocated_quantity, status, created_at, updated_at
                  ) VALUES (?, 'on_hand_item', (
                    SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?
                  ), 1, 'active', ?, ?)`,
                ).bind(allocation.contract_item_id, item.brand, extra.normalized, now, now),
                this.db.prepare(
                  `INSERT INTO supply_allocation_event (
                    supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                  ) VALUES ((SELECT id FROM supply_allocation WHERE inventory_item_id = (
                    SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?
                  ) AND status = 'active' ORDER BY id DESC LIMIT 1),
                    'converted_to_on_hand', 1, '采购收货自动转现货锁定', ?, ?)`,
                ).bind(item.brand, extra.normalized, actorId, now),
              );
            }
          } else {
            statements.push(
              this.db.prepare(
                `UPDATE supply_allocation SET allocated_quantity = allocated_quantity - ?, updated_at = ?
                 WHERE id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'
                   AND allocated_quantity > ?`,
              ).bind(converting, now, allocation.id, converting),
            );
            for (const extra of assigned) {
              statements.push(
                this.db.prepare(
                  `INSERT INTO supply_allocation (
                    contract_item_id, allocation_source_type, inventory_item_id,
                    allocated_quantity, status, created_at, updated_at
                  ) VALUES (?, 'on_hand_item', (
                    SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?
                  ), 1, 'active', ?, ?)`,
                ).bind(allocation.contract_item_id, item.brand, extra.normalized, now, now),
                this.db.prepare(
                  `INSERT INTO supply_allocation_event (
                    supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                  ) VALUES ((SELECT id FROM supply_allocation WHERE inventory_item_id = (
                    SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?
                  ) AND status = 'active' ORDER BY id DESC LIMIT 1),
                    'converted_to_on_hand', 1, '采购收货自动转现货锁定', ?, ?)`,
                ).bind(item.brand, extra.normalized, actorId, now),
              );
            }
          }
        }
      } else {
        const batchNo = config?.batchNo?.trim() || `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
        const existingBatch = batchByNo.get(batchNo);
        if (existingBatch) {
          statements.push(this.db.prepare(
            `UPDATE inventory_batch
             SET on_hand_quantity = on_hand_quantity + ?, row_version = row_version + 1, updated_at = ?
             WHERE id = ?`,
          ).bind(item.quantity, now, existingBatch.id));
        } else {
          statements.push(this.db.prepare(
            `INSERT INTO inventory_batch (
              batch_no, product_id, supplier_id, receipt_item_id, on_hand_quantity,
              allocated_quantity, ownership, custody_status, intended_use, quality_status,
              row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 0, 'company', 'company', 'sale', ?, 1, ?, ?)`,
          ).bind(batchNo, item.product_id, gr.supplier_id, item.id, item.quantity, item.quality_status, now, now));
        }
        statements.push(this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status,
            to_custody_status, reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('receipt', (SELECT id FROM inventory_batch WHERE batch_no = ?), ?,
            'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
        ).bind(batchNo, item.quantity, receiptId, actorId, now));

        let remainingToConvert = item.quantity;
        let convertedTotal = 0;
        for (const allocation of sourceAllocations) {
          const converting = Math.min(allocation.allocated_quantity, remainingToConvert);
          if (converting <= 0) break;
          remainingToConvert -= converting;
          convertedTotal += converting;
          if (converting === allocation.allocated_quantity) {
            statements.push(this.db.prepare(
              `UPDATE supply_allocation
               SET allocation_source_type = 'on_hand_batch', inventory_batch_id = (
                 SELECT id FROM inventory_batch WHERE batch_no = ?
               ), purchase_order_item_id = NULL, updated_at = ?
               WHERE id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'`,
            ).bind(batchNo, now, allocation.id));
            statements.push(this.db.prepare(
              `INSERT INTO supply_allocation_event (
                supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
              ) VALUES (?, 'converted_to_on_hand', ?, '采购收货自动转现货批次锁定', ?, ?)`,
            ).bind(allocation.id, converting, actorId, now));
          } else {
            statements.push(this.db.prepare(
              `UPDATE supply_allocation SET allocated_quantity = allocated_quantity - ?, updated_at = ?
               WHERE id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'
                 AND allocated_quantity > ?`,
            ).bind(converting, now, allocation.id, converting));
            statements.push(this.db.prepare(
              `INSERT INTO supply_allocation (
                contract_item_id, allocation_source_type, inventory_batch_id,
                allocated_quantity, status, created_at, updated_at
              ) VALUES (?, 'on_hand_batch', (SELECT id FROM inventory_batch WHERE batch_no = ?),
                ?, 'active', ?, ?)`,
            ).bind(allocation.contract_item_id, batchNo, converting, now, now));
            statements.push(this.db.prepare(
              `INSERT INTO supply_allocation_event (
                supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
              ) VALUES ((SELECT id FROM supply_allocation
                WHERE inventory_batch_id = (SELECT id FROM inventory_batch WHERE batch_no = ?)
                  AND contract_item_id = ? AND status = 'active'
                ORDER BY id DESC LIMIT 1),
                'converted_to_on_hand', ?, '采购收货自动转现货批次锁定', ?, ?)`,
            ).bind(batchNo, allocation.contract_item_id, converting, actorId, now));
          }
        }
        if (convertedTotal > 0) {
          statements.push(this.db.prepare(
            `UPDATE inventory_batch
             SET allocated_quantity = allocated_quantity + ?, row_version = row_version + 1, updated_at = ?
             WHERE batch_no = ?`,
          ).bind(convertedTotal, now, batchNo));
        }
      }
    }

    statements.push(
      this.db.prepare(
        `UPDATE goods_receipt
         SET status = 'confirmed', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'draft' AND row_version = ?`,
      ).bind(now, receiptId, gr.row_version),
      this.db.prepare(
        `UPDATE purchase_order
         SET status = 'closed', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'ordered'
           AND NOT EXISTS (
             SELECT 1
             FROM purchase_order_item poi
             WHERE poi.purchase_order_id = purchase_order.id
               AND poi.ordered_quantity - poi.cancelled_quantity > COALESCE((
                 SELECT SUM(gri.quantity)
                 FROM goods_receipt_item gri
                 JOIN goods_receipt confirmed_gr ON confirmed_gr.id = gri.goods_receipt_id
                 WHERE gri.purchase_order_item_id = poi.id AND confirmed_gr.status = 'confirmed'
               ), 0)
           )`,
      ).bind(now, gr.purchase_order_id),
    );

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isUniqueConstraintFailure(error, /inventory_item.*(?:brand|normalized_serial_no)/i)) {
        throw new AppError('INVENTORY_SERIAL_DUPLICATE', '序列号已存在，本次收货未写入任何数据');
      }
      if (isGuardedAuditFailure(error)) {
        const refreshed = await this.db.prepare(`SELECT status FROM goods_receipt WHERE id = ?`).bind(receiptId).first<{ status: string }>();
        if (refreshed?.status === 'confirmed') {
          const prior = await this.findIdempotencyRecord('goods_receipt.confirm', String(receiptId));
          if (prior) this.assertIdempotencyReplay(prior, fingerprint);
          return;
        }
        for (const item of receiptItems) {
          const received = await this.db.prepare(
            `SELECT COALESCE(SUM(gri.quantity), 0) AS total_received
             FROM goods_receipt_item gri JOIN goods_receipt g ON g.id = gri.goods_receipt_id
             WHERE gri.purchase_order_item_id = ? AND g.status = 'confirmed'`,
          ).bind(item.purchase_order_item_id).first<{ total_received: number }>();
          if (item.quantity > item.ordered_quantity - item.cancelled_quantity - (received?.total_received ?? 0)) {
            throw new AppError('RECEIPT_QUANTITY_EXCEEDED', '并发收货后累计数量已超出剩余可收数量');
          }
        }
        throw new AppError('GOODS_RECEIPT_STATUS_INVALID', '收货单或采购单状态已变更，请刷新后重试');
      }
      throw error;
    }
  }

  async cancelPurchaseOrderItemQuantity(
    purchaseOrderId: number,
    itemId: number,
    input: CancelPurchaseOrderItemQuantityInput,
    actorId: number,
  ): Promise<void> {
    const action = 'purchase_order_item.cancel_quantity';
    const fingerprint = stableFingerprint({ purchaseOrderId, itemId, ...input, idempotencyKey: undefined });
    const replay = await this.findIdempotencyRecord(action, input.idempotencyKey);
    if (replay) {
      this.assertIdempotencyReplay(replay, fingerprint);
      return;
    }

    const row = await this.db.prepare(
      `SELECT poi.*, po.status AS po_status, po.row_version AS po_row_version,
              COALESCE((
                SELECT SUM(gri.quantity)
                FROM goods_receipt_item gri
                JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
                WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'
              ), 0) AS received_quantity,
              COALESCE((
                SELECT SUM(sa.allocated_quantity)
                FROM supply_allocation sa
                WHERE sa.purchase_order_item_id = poi.id
                  AND sa.status = 'active' AND sa.allocation_source_type = 'purchase_item'
              ), 0) AS allocated_quantity
       FROM purchase_order_item poi
       JOIN purchase_order po ON po.id = poi.purchase_order_id
       WHERE poi.id = ? AND poi.purchase_order_id = ?`,
    ).bind(itemId, purchaseOrderId).first<any>();
    if (!row) throw new AppError('NOT_FOUND', '采购明细不存在');
    if (row.po_status !== 'ordered') {
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '只有已下单的采购单可以撤销剩余数量');
    }
    if (row.po_row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '采购单已被其他人修改，请刷新后重试');
    }
    const maxCancellable = row.ordered_quantity - row.cancelled_quantity
      - row.received_quantity - row.allocated_quantity;
    if (input.cancelQuantity > maxCancellable) {
      throw new AppError('RECEIPT_QUANTITY_EXCEEDED', `最多只能撤销 ${maxCancellable} 个未收货且未分配的数量`);
    }
    const now = new Date().toISOString();
    const newCancelled = row.cancelled_quantity + input.cancelQuantity;
    const previousNet = row.ordered_quantity - row.cancelled_quantity;
    const nextNet = row.ordered_quantity - newCancelled;
    const guardSql = `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'
      AND (SELECT row_version FROM purchase_order WHERE id = ?) = ?
      AND ? <= (
        SELECT poi.ordered_quantity - poi.cancelled_quantity
          - COALESCE((SELECT SUM(gri.quantity) FROM goods_receipt_item gri
            JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id
            WHERE gri.purchase_order_item_id = poi.id AND gr.status = 'confirmed'), 0)
          - COALESCE((SELECT SUM(sa.allocated_quantity) FROM supply_allocation sa
            WHERE sa.purchase_order_item_id = poi.id AND sa.status = 'active'
              AND sa.allocation_source_type = 'purchase_item'), 0)
        FROM purchase_order_item poi WHERE poi.id = ? AND poi.purchase_order_id = ?
      )`;
    const statements = [
      this.idempotencyGuardStatement({
        action,
        key: input.idempotencyKey,
        fingerprint,
        actorId,
        entityType: 'purchase_order_item',
        entityId: itemId,
        reason: input.reason,
        now,
        additionalConditionSql: guardSql,
        additionalConditionParams: [purchaseOrderId, purchaseOrderId, input.rowVersion, input.cancelQuantity, itemId, purchaseOrderId],
      }),
      this.db.prepare(
        `INSERT INTO purchase_item_change (
          purchase_order_item_id, change_type, previous_quantity, new_quantity,
          previous_price_cents, new_price_cents, reason, changed_by_account_id, created_at
        ) VALUES (?, 'quantity_cancel', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(itemId, previousNet, nextNet, row.unit_price_cents, row.unit_price_cents, input.reason, actorId, now),
      this.db.prepare(
        `UPDATE purchase_order_item
         SET cancelled_quantity = ?, total_price_cents = ? * unit_price_cents, updated_at = ?
         WHERE id = ? AND purchase_order_id = ?`,
      ).bind(newCancelled, nextNet, now, itemId, purchaseOrderId),
      this.db.prepare(
        `UPDATE purchase_order
         SET total_amount_cents = (SELECT SUM((ordered_quantity - cancelled_quantity) * unit_price_cents)
                                   FROM purchase_order_item WHERE purchase_order_id = ?),
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND status = 'ordered'`,
      ).bind(purchaseOrderId, now, purchaseOrderId, input.rowVersion),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const existing = await this.findIdempotencyRecord(action, input.idempotencyKey);
        if (existing) {
          this.assertIdempotencyReplay(existing, fingerprint);
          return;
        }
        throw new AppError('STALE_WRITE', '采购数量或分配已变更，请刷新后重试');
      }
      throw error;
    }
  }

  async changePurchaseOrderItemPrice(
    purchaseOrderId: number,
    itemId: number,
    input: ChangePurchaseOrderItemPriceInput,
    actorId: number,
  ): Promise<void> {
    const action = 'purchase_order_item.change_price';
    const fingerprint = stableFingerprint({ purchaseOrderId, itemId, ...input, idempotencyKey: undefined });
    const replay = await this.findIdempotencyRecord(action, input.idempotencyKey);
    if (replay) {
      this.assertIdempotencyReplay(replay, fingerprint);
      return;
    }
    const row = await this.db.prepare(
      `SELECT poi.*, po.status AS po_status, po.row_version AS po_row_version
       FROM purchase_order_item poi JOIN purchase_order po ON po.id = poi.purchase_order_id
       WHERE poi.id = ? AND poi.purchase_order_id = ?`,
    ).bind(itemId, purchaseOrderId).first<any>();
    if (!row) throw new AppError('NOT_FOUND', '采购明细不存在');
    if (row.po_status !== 'ordered') {
      throw new AppError('PURCHASE_ORDER_STATUS_INVALID', '只有已下单的采购单可以变更价格');
    }
    if (row.po_row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '采购单已被其他人修改，请刷新后重试');
    }
    if (row.unit_price_cents === input.unitPriceCents) {
      throw new AppError('VALIDATION_ERROR', '新价格与当前价格相同，无需变更');
    }
    const netQuantity = row.ordered_quantity - row.cancelled_quantity;
    const total = BigInt(netQuantity) * BigInt(input.unitPriceCents);
    if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError('VALIDATION_ERROR', '采购明细金额超出安全范围');
    }
    const now = new Date().toISOString();
    const statements = [
      this.idempotencyGuardStatement({
        action,
        key: input.idempotencyKey,
        fingerprint,
        actorId,
        entityType: 'purchase_order_item',
        entityId: itemId,
        reason: input.reason,
        now,
        additionalConditionSql: `(SELECT status FROM purchase_order WHERE id = ?) = 'ordered'
          AND (SELECT row_version FROM purchase_order WHERE id = ?) = ?`,
        additionalConditionParams: [purchaseOrderId, purchaseOrderId, input.rowVersion],
      }),
      this.db.prepare(
        `INSERT INTO purchase_item_change (
          purchase_order_item_id, change_type, previous_quantity, new_quantity,
          previous_price_cents, new_price_cents, reason, changed_by_account_id, created_at
        ) VALUES (?, 'price_change', ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(itemId, netQuantity, netQuantity, row.unit_price_cents, input.unitPriceCents, input.reason, actorId, now),
      this.db.prepare(
        `UPDATE purchase_order_item
         SET unit_price_cents = ?, total_price_cents = ?, updated_at = ?
         WHERE id = ? AND purchase_order_id = ?`,
      ).bind(input.unitPriceCents, Number(total), now, itemId, purchaseOrderId),
      this.db.prepare(
        `UPDATE purchase_order
         SET total_amount_cents = (SELECT SUM((ordered_quantity - cancelled_quantity) * unit_price_cents)
                                   FROM purchase_order_item WHERE purchase_order_id = ?),
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND status = 'ordered'`,
      ).bind(purchaseOrderId, now, purchaseOrderId, input.rowVersion),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const existing = await this.findIdempotencyRecord(action, input.idempotencyKey);
        if (existing) {
          this.assertIdempotencyReplay(existing, fingerprint);
          return;
        }
        throw new AppError('STALE_WRITE', '采购单已变更，请刷新后重试');
      }
      throw error;
    }
  }

  async reverseGoodsReceipt(
    receiptId: number,
    input: ReverseGoodsReceiptInput,
    actorId: number,
  ): Promise<void> {
    const action = 'goods_receipt.reverse';
    const fingerprint = stableFingerprint({ receiptId, reason: input.reason, rowVersion: input.rowVersion });
    const replay = await this.findIdempotencyRecord(action, input.idempotencyKey);
    if (replay) {
      this.assertIdempotencyReplay(replay, fingerprint);
      return;
    }
    const receipt = await this.db.prepare(
      `SELECT gr.*, po.status AS po_status
       FROM goods_receipt gr JOIN purchase_order po ON po.id = gr.purchase_order_id
       WHERE gr.id = ?`,
    ).bind(receiptId).first<any>();
    if (!receipt) throw new AppError('NOT_FOUND', '收货单不存在');
    if (receipt.status !== 'confirmed') {
      throw new AppError('GOODS_RECEIPT_STATUS_INVALID', '只有已确认的收货单可以冲销');
    }
    if (receipt.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '收货单已被其他人修改，请刷新后重试');
    }

    const serialItems = (await this.db.prepare(
      `SELECT ii.id, ii.row_version
       FROM inventory_item ii
       JOIN goods_receipt_item gri ON gri.id = ii.receipt_item_id
       WHERE gri.goods_receipt_id = ?`,
    ).bind(receiptId).all<{ id: number; row_version: number }>()).results ?? [];
    const batchRows = (await this.db.prepare(
      `SELECT ib.id, ib.on_hand_quantity, ib.allocated_quantity, ib.row_version,
              SUM(im.quantity) AS received_quantity
       FROM inventory_movement im
       JOIN inventory_batch ib ON ib.id = im.inventory_batch_id
       WHERE im.reference_type = 'goods_receipt' AND im.reference_id = ?
         AND im.movement_type = 'receipt'
       GROUP BY ib.id`,
    ).bind(receiptId).all<{
      id: number;
      on_hand_quantity: number;
      allocated_quantity: number;
      row_version: number;
      received_quantity: number;
    }>()).results ?? [];
    const serialIds = serialItems.map((item) => item.id);
    const batchIds = batchRows.map((batch) => batch.id);
    const serialPlaceholders = serialIds.length ? serialIds.map(() => '?').join(', ') : 'NULL';
    const batchPlaceholders = batchIds.length ? batchIds.map(() => '?').join(', ') : 'NULL';
    const dependency = await this.db.prepare(
      `SELECT
        EXISTS(SELECT 1 FROM cost_component WHERE goods_receipt_id = ?) AS has_cost,
        EXISTS(SELECT 1 FROM supply_allocation WHERE status = 'active'
          AND (inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders}))) AS has_allocation,
        EXISTS(SELECT 1 FROM delivery_item
          WHERE inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders})) AS has_delivery,
        EXISTS(SELECT 1 FROM purchase_return_item pri
          JOIN purchase_return pr ON pr.id = pri.purchase_return_id
          WHERE pr.status != 'cancelled'
            AND (pri.inventory_item_id IN (${serialPlaceholders}) OR pri.inventory_batch_id IN (${batchPlaceholders}))) AS has_return,
        EXISTS(SELECT 1 FROM asset_inventory_item_link
          WHERE is_active = 1 AND inventory_item_id IN (${serialPlaceholders})) AS has_asset,
        EXISTS(SELECT 1 FROM inventory_movement
          WHERE (inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders}))
            AND NOT (reference_type = 'goods_receipt' AND reference_id = ? AND movement_type = 'receipt')) AS has_downstream`,
    ).bind(
      receiptId,
      ...serialIds, ...batchIds,
      ...serialIds, ...batchIds,
      ...serialIds, ...batchIds,
      ...serialIds,
      ...serialIds, ...batchIds, receiptId,
    ).first<Record<string, number>>();
    if (dependency && Object.values(dependency).some((value) => value === 1)) {
      throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '收货已产生分配、交付、退货、设备或成本等下游依赖，不能直接冲销');
    }
    for (const batch of batchRows) {
      if (batch.allocated_quantity !== 0 || batch.on_hand_quantity < batch.received_quantity) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '收货批次的当前库存已不足以完整冲销');
      }
    }

    const now = new Date().toISOString();
    const dependencyGuardSql = `(SELECT status FROM goods_receipt WHERE id = ?) = 'confirmed'
      AND (SELECT row_version FROM goods_receipt WHERE id = ?) = ?
      AND NOT EXISTS (SELECT 1 FROM cost_component WHERE goods_receipt_id = ?)
      AND NOT EXISTS (SELECT 1 FROM supply_allocation WHERE status = 'active'
        AND (inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders})))
      AND NOT EXISTS (SELECT 1 FROM delivery_item
        WHERE inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders}))
      AND NOT EXISTS (SELECT 1 FROM purchase_return_item pri JOIN purchase_return pr ON pr.id = pri.purchase_return_id
        WHERE pr.status != 'cancelled'
          AND (pri.inventory_item_id IN (${serialPlaceholders}) OR pri.inventory_batch_id IN (${batchPlaceholders})))
      AND NOT EXISTS (SELECT 1 FROM asset_inventory_item_link
        WHERE is_active = 1 AND inventory_item_id IN (${serialPlaceholders}))
      AND NOT EXISTS (SELECT 1 FROM inventory_movement
        WHERE (inventory_item_id IN (${serialPlaceholders}) OR inventory_batch_id IN (${batchPlaceholders}))
          AND NOT (reference_type = 'goods_receipt' AND reference_id = ? AND movement_type = 'receipt'))`;
    const dependencyGuardParams = [
      receiptId, receiptId, input.rowVersion, receiptId,
      ...serialIds, ...batchIds,
      ...serialIds, ...batchIds,
      ...serialIds, ...batchIds,
      ...serialIds,
      ...serialIds, ...batchIds, receiptId,
    ];
    const statements: D1PreparedStatement[] = [
      this.idempotencyGuardStatement({
        action,
        key: input.idempotencyKey,
        fingerprint,
        actorId,
        entityType: 'goods_receipt',
        entityId: receiptId,
        reason: input.reason,
        now,
        additionalConditionSql: dependencyGuardSql,
        additionalConditionParams: dependencyGuardParams,
      }),
    ];
    for (const item of serialItems) {
      statements.push(
        this.db.prepare(
          `UPDATE inventory_item
           SET ownership = 'supplier', custody_status = 'supplier', archived_at = ?,
               archived_by_account_id = ?, row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ?`,
        ).bind(now, actorId, now, item.id, item.row_version),
        this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_item_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('reversal', ?, 1, 'company', 'supplier', 'goods_receipt', ?, ?, ?)`,
        ).bind(item.id, receiptId, actorId, now),
      );
    }
    for (const batch of batchRows) {
      statements.push(
        this.db.prepare(
          `UPDATE inventory_batch
           SET on_hand_quantity = on_hand_quantity - ?, row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ? AND allocated_quantity = 0 AND on_hand_quantity >= ?`,
        ).bind(batch.received_quantity, now, batch.id, batch.row_version, batch.received_quantity),
        this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('reversal', ?, ?, 'company', 'supplier', 'goods_receipt', ?, ?, ?)`,
        ).bind(batch.id, batch.received_quantity, receiptId, actorId, now),
      );
    }
    statements.push(
      this.db.prepare(
        `UPDATE goods_receipt
         SET status = 'reversed', remark = COALESCE(remark || '\n', '') || '[冲销原因] ' || ?,
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'confirmed' AND row_version = ?`,
      ).bind(input.reason, now, receiptId, input.rowVersion),
      this.db.prepare(
        `UPDATE purchase_order SET status = 'ordered', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND status = 'closed'`,
      ).bind(now, receipt.purchase_order_id),
    );
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        const existing = await this.findIdempotencyRecord(action, input.idempotencyKey);
        if (existing) {
          this.assertIdempotencyReplay(existing, fingerprint);
          return;
        }
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '收货单状态或下游依赖已变更，本次冲销已整体回滚');
      }
      throw error;
    }
  }
}

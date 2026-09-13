import { beijingToday, convertCurrency } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { isGuardedAuditFailure } from '../transaction/guarded-batch';
import type {
  AllocateCostInput,
  CompleteSalesReturnInput,
  ConfirmCostInput,
  CreateCostComponentInput,
  CreateInventoryAdjustmentInput,
  CreateOpeningBalanceInput,
  CreatePurchaseReturnInput,
  CreateSalesReturnInput,
  InspectSalesReturnInput,
  QueryInventoryAdjustmentInput,
  QueryOpeningBalanceInput,
  QueryPurchaseReturnInput,
  QuerySalesReturnInput,
  ShipPurchaseReturnInput,
} from '@ruiding/shared';

export class ReturnsCostsRepository {
  constructor(private readonly db: D1Database) {}

  private async nextId(table: 'sales_return' | 'purchase_return' | 'inventory_adjustment' | 'inventory_batch' | 'cost_allocation_version'): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS id FROM ${table}`)
      .first<{ id: number }>();
    return row?.id ?? 1;
  }

  private invariantAuditStatement(input: {
    conditionSql: string;
    conditionParams: unknown[];
    actorAccountId: number;
    action: string;
    entityType: string;
    entityId: number;
    reason?: string;
    now: string;
  }): D1PreparedStatement {
    return this.db
      .prepare(
        `INSERT INTO audit_log (
          account_id, action, entity_type, entity_id, reason, request_id, created_at
        ) SELECT ?, CASE WHEN (${input.conditionSql}) THEN ? ELSE NULL END, ?, ?, ?, 'system', ?`,
      )
      .bind(
        input.actorAccountId,
        ...input.conditionParams,
        input.action,
        input.entityType,
        input.entityId,
        input.reason ?? null,
        input.now,
      );
  }

  private async generateNo(table: string, col: string, prefixCode: string): Promise<string> {
    const today = beijingToday().replace(/-/g, '').slice(2);
    const prefix = `${prefixCode}${today}`;
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${col} LIKE ?`)
      .bind(`${prefix}%`)
      .first<{ c: number }>();
    const seq = (countRes?.c ?? 0) + 1;
    return `${prefix}${seq.toString().padStart(3, '0')}`;
  }

  // ================= 1. 销售退回 =================
  async listSalesReturns(query: QuerySalesReturnInput) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query.contractId) {
      conditions.push('sr.contract_id = ?');
      params.push(query.contractId);
    }
    if (query.status) {
      conditions.push('sr.status = ?');
      params.push(query.status);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM sales_return sr ${whereClause}`)
      .bind(...params)
      .first<{ total: number }>();

    const rowsRes = await this.db
      .prepare(
        `SELECT 
          sr.*,
          c.contract_no,
          c.title AS contract_title,
          do.delivery_no
        FROM sales_return sr
        JOIN contract c ON c.id = sr.contract_id
        JOIN delivery_order do ON do.id = sr.delivery_order_id
        ${whereClause}
        ORDER BY sr.id DESC
        LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset)
      .all<any>();

    return {
      items: rowsRes.results ?? [],
      total: countRes?.total ?? 0,
      page,
      pageSize,
    };
  }

  async getSalesReturnDetail(id: number) {
    const sr = await this.db
      .prepare(
        `SELECT 
          sr.*,
          c.contract_no,
          c.title AS contract_title,
          do.delivery_no
        FROM sales_return sr
        JOIN contract c ON c.id = sr.contract_id
        JOIN delivery_order do ON do.id = sr.delivery_order_id
        WHERE sr.id = ?`,
      )
      .bind(id)
      .first<any>();

    if (!sr) return null;

    const items = await this.db
      .prepare(
        `SELECT 
          sri.*,
          di.contract_item_id,
          ii.serial_no,
          ii.brand,
          ii.model
        FROM sales_return_item sri
        JOIN delivery_item di ON di.id = sri.delivery_item_id
        LEFT JOIN inventory_item ii ON ii.id = sri.inventory_item_id
        WHERE sri.sales_return_id = ?`,
      )
      .bind(id)
      .all<any>();

    return {
      order: sr,
      items: items.results ?? [],
    };
  }

  async createSalesReturn(input: CreateSalesReturnInput, actorAccountId: number) {
    const returnNo = await this.generateNo('sales_return', 'return_no', 'SR');
    const now = new Date().toISOString();

    const doRow = await this.db
      .prepare(`SELECT id, contract_id, status FROM delivery_order WHERE id = ?`)
      .bind(input.deliveryOrderId)
      .first<{ id: number; contract_id: number; status: string }>();

    if (!doRow) throw new Error('关联交付单不存在');
    if (doRow.contract_id !== input.contractId) {
      throw new AppError('VALIDATION_ERROR', '交付单不属于所选合同');
    }
    if (doRow.status !== 'shipped' && doRow.status !== 'delivered') {
      throw new Error(`交付单状态为 ${doRow.status}，未发货不可申请销售退回`);
    }

    const seenDeliveryItemIds = new Set<number>();
    const validatedItems: Array<{
      deliveryItemId: number;
      inventoryItemId: number | null;
      quantity: number;
      notes: string | null;
    }> = [];
    for (const it of input.items) {
      if (seenDeliveryItemIds.has(it.deliveryItemId)) {
        throw new AppError('VALIDATION_ERROR', '同一交付明细不能重复退回');
      }
      seenDeliveryItemIds.add(it.deliveryItemId);
      const source = await this.db
        .prepare(
          `SELECT di.id, di.quantity, di.inventory_item_id, di.inventory_batch_id,
                  ci.contract_id, ci.product_id,
                  ii.product_id AS item_product_id, ii.custody_status AS item_custody_status,
                  ib.product_id AS batch_product_id
           FROM delivery_item di
           JOIN contract_item ci ON ci.id = di.contract_item_id
           LEFT JOIN inventory_item ii ON ii.id = di.inventory_item_id
           LEFT JOIN inventory_batch ib ON ib.id = di.inventory_batch_id
           WHERE di.id = ? AND di.delivery_order_id = ?`,
        )
        .bind(it.deliveryItemId, input.deliveryOrderId)
        .first<any>();
      if (!source || source.contract_id !== input.contractId) {
        throw new AppError('VALIDATION_ERROR', '退回明细不属于当前交付单或合同');
      }
      const hasItem = source.inventory_item_id != null;
      const hasBatch = source.inventory_batch_id != null;
      if (hasItem === hasBatch) {
        throw new AppError('VALIDATION_ERROR', '交付明细的库存来源必须且只能有一种');
      }
      if (hasItem) {
        if (source.item_product_id !== source.product_id || source.item_custody_status !== 'customer') {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '实物型号或保管状态与原交付事实不一致');
        }
        if (it.inventoryItemId != null && it.inventoryItemId !== source.inventory_item_id) {
          throw new AppError('VALIDATION_ERROR', '退回实物与原交付明细不匹配');
        }
        if (it.quantity !== 1 || source.quantity !== 1) {
          throw new AppError('VALIDATION_ERROR', '序列号实物每条退回数量必须为 1');
        }
      } else if (source.batch_product_id !== source.product_id) {
        throw new AppError('VALIDATION_ERROR', '退回批次与合同产品不匹配');
      }
      const returned = await this.db
        .prepare(
          `SELECT COALESCE(SUM(sri.quantity), 0) AS quantity
           FROM sales_return_item sri
           JOIN sales_return sr ON sr.id = sri.sales_return_id
           WHERE sri.delivery_item_id = ? AND sr.status != 'cancelled'`,
        )
        .bind(it.deliveryItemId)
        .first<{ quantity: number }>();
      if ((returned?.quantity ?? 0) + it.quantity > source.quantity) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '累计退回数量不能超过原交付数量');
      }
      validatedItems.push({
        deliveryItemId: it.deliveryItemId,
        inventoryItemId: source.inventory_item_id ?? null,
        quantity: it.quantity,
        notes: it.notes ?? null,
      });
    }

    const returnId = await this.nextId('sales_return');
    const statements: D1PreparedStatement[] = [
      this.db
        .prepare(
          `INSERT INTO sales_return (
            id, return_no, contract_id, delivery_order_id, status, return_date, reason,
            action_after_inspection, row_version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, 1, ?, ?)`,
        )
        .bind(returnId, returnNo, input.contractId, input.deliveryOrderId, input.returnDate,
          input.reason, input.actionAfterInspection ?? 'refulfill', now, now),
    ];
    for (const item of validatedItems) {
      statements.push(
        this.db.prepare(
          `INSERT INTO sales_return_item (
            sales_return_id, delivery_item_id, inventory_item_id, quantity, quality_status, notes, created_at
          ) VALUES (?, ?, ?, ?, 'pending_inspection', ?, ?)`,
        ).bind(returnId, item.deliveryItemId, item.inventoryItemId, item.quantity, item.notes, now),
      );
    }
    statements.push(this.invariantAuditStatement({
      conditionSql: `NOT EXISTS (
        SELECT 1 FROM sales_return_item pending
        JOIN sales_return existing ON existing.id = pending.sales_return_id
        JOIN delivery_item source ON source.id = pending.delivery_item_id
        WHERE existing.id = ? AND (
          existing.contract_id != ? OR existing.delivery_order_id != source.delivery_order_id OR
          (SELECT COALESCE(SUM(other.quantity), 0) FROM sales_return_item other
             JOIN sales_return other_return ON other_return.id = other.sales_return_id
           WHERE other.delivery_item_id = source.id AND other_return.status != 'cancelled') > source.quantity
        )
      )`,
      conditionParams: [returnId, input.contractId],
      actorAccountId,
      action: 'sales_return.created',
      entityType: 'sales_return',
      entityId: returnId,
      reason: input.reason,
      now,
    }));
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '退回数量或单据关系已变化，请刷新后重试');
      }
      throw error;
    }

    return { id: returnId, returnNo };
  }

  async receiveSalesReturn(id: number, actorAccountId: number) {
    const sr = await this.db
      .prepare(`SELECT * FROM sales_return WHERE id = ?`)
      .bind(id)
      .first<any>();

    if (!sr) throw new Error('销售退回单不存在');
    if (sr.status !== 'draft') {
      throw new Error(`销售退回单当前状态为 ${sr.status}，仅草稿可确认退回入库`);
    }

    const items = await this.db
      .prepare(
        `SELECT sri.*, di.inventory_batch_id, di.target_asset_id
         FROM sales_return_item sri
         JOIN delivery_item di ON di.id = sri.delivery_item_id
         WHERE sri.sales_return_id = ?`,
      )
      .bind(id)
      .all<any>();

    const now = new Date().toISOString();
    const batchStatements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        conditionSql: `(SELECT status FROM sales_return WHERE id = ?) = 'draft'
          AND NOT EXISTS (
            SELECT 1 FROM sales_return_item sri
            JOIN delivery_item di ON di.id = sri.delivery_item_id
            LEFT JOIN inventory_item ii ON ii.id = sri.inventory_item_id
            LEFT JOIN inventory_batch ib ON ib.id = di.inventory_batch_id
            WHERE sri.sales_return_id = ?
              AND ((sri.inventory_item_id IS NOT NULL AND (ii.id IS NULL OR ii.custody_status != 'customer'))
                OR (sri.inventory_item_id IS NULL AND ib.id IS NULL))
          )`,
        conditionParams: [id, id],
        actorAccountId,
        action: 'sales_return.received',
        entityType: 'sales_return',
        entityId: id,
        reason: sr.reason,
        now,
      }),
    ];

    for (const it of items.results ?? []) {
      if (it.inventory_item_id) {
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'company',
                  quality_status = 'pending_inspection',
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ? AND custody_status = 'customer'`,
            )
            .bind(now, it.inventory_item_id),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('sales_return', ?, 1, 'customer', 'company', 'sales_return', ?, ?, ?)`,
            )
            .bind(it.inventory_item_id, id, actorAccountId, now),
        );
        if (it.target_asset_id) {
          batchStatements.push(
            this.db.prepare(
              `UPDATE asset_inventory_item_link
               SET is_active = 0, unlinked_at = ?
               WHERE asset_id = ? AND inventory_item_id = ? AND is_active = 1`,
            ).bind(now, it.target_asset_id, it.inventory_item_id),
            this.db.prepare(
              `UPDATE asset
               SET serial_no = NULL, lifecycle_status = 'planned', updated_at = ?, row_version = row_version + 1
               WHERE id = ? AND lifecycle_status != 'retired'`,
            ).bind(now, it.target_asset_id),
            this.db.prepare(
              `INSERT INTO asset_history (
                 asset_id, event_type, event_date, from_status, to_status, description,
                 created_by_account_id, created_at
               ) VALUES (?, 'status_change', ?, 'active', 'planned', '销售退回入库，等待重新履约', ?, ?)`,
            ).bind(it.target_asset_id, sr.return_date, actorAccountId, now),
          );
        }
      } else if (it.inventory_batch_id) {
        batchStatements.push(
          this.db.prepare(
            `UPDATE inventory_batch
             SET on_hand_quantity = on_hand_quantity + ?, quality_status = 'pending_inspection',
                 row_version = row_version + 1, updated_at = ?
             WHERE id = ?`,
          ).bind(it.quantity, now, it.inventory_batch_id),
          this.db.prepare(
            `INSERT INTO inventory_movement (
               movement_type, inventory_batch_id, quantity, from_custody_status,
               to_custody_status, reference_type, reference_id, created_by_account_id, created_at
             ) VALUES ('sales_return', ?, ?, 'customer', 'company', 'sales_return', ?, ?, ?)`,
          ).bind(it.inventory_batch_id, it.quantity, id, actorAccountId, now),
        );
      }
    }

    batchStatements.push(
      this.db
        .prepare(
          `UPDATE sales_return
          SET status = 'received', row_version = row_version + 1, updated_at = ?
          WHERE id = ? AND status = 'draft'`,
        )
        .bind(now, id),
    );

    try {
      await this.db.batch(batchStatements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '销售退回状态或库存保管事实已变化，请刷新后重试');
      }
      throw error;
    }
    return true;
  }

  async inspectSalesReturn(id: number, input: InspectSalesReturnInput, actorAccountId: number) {
    const sr = await this.db
      .prepare(`SELECT status, row_version FROM sales_return WHERE id = ?`)
      .bind(id)
      .first<{ status: string; row_version: number }>();

    if (!sr) throw new Error('销售退回单不存在');
    if (sr.status !== 'received' && sr.status !== 'inspected') {
      throw new Error(`销售退回单当前状态为 ${sr.status}，未接收不可质检`);
    }
    if (sr.row_version !== input.rowVersion) {
      throw new Error('数据已被修改，请刷新后重试');
    }

    const returnItems = await this.db
      .prepare(`SELECT id FROM sales_return_item WHERE sales_return_id = ?`)
      .bind(id)
      .all<{ id: number }>();
    const validItemIds = new Set(returnItems.results.map((item) => item.id));
    if (new Set(input.items.map((item) => item.id)).size !== input.items.length
      || input.items.some((item) => !validItemIds.has(item.id))) {
      throw new AppError('VALIDATION_ERROR', '质检明细必须唯一且属于当前销售退回单');
    }

    const now = new Date().toISOString();
    const batchStatements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        conditionSql: `(SELECT row_version FROM sales_return WHERE id = ?) = ?
          AND (SELECT status FROM sales_return WHERE id = ?) IN ('received', 'inspected')`,
        conditionParams: [id, input.rowVersion, id],
        actorAccountId,
        action: 'sales_return.inspected',
        entityType: 'sales_return',
        entityId: id,
        now,
      }),
    ];

    for (const it of input.items) {
      batchStatements.push(
        this.db
          .prepare(
            `UPDATE sales_return_item
            SET quality_status = ?, notes = COALESCE(?, notes)
            WHERE id = ? AND sales_return_id = ?`,
          )
          .bind(it.qualityStatus, it.notes ?? null, it.id, id),
      );

      // 同步实物质量状态
      batchStatements.push(
        this.db
          .prepare(
            `UPDATE inventory_item
            SET quality_status = ?, row_version = row_version + 1, updated_at = ?
            WHERE id = (SELECT inventory_item_id FROM sales_return_item WHERE id = ?)`,
          )
          .bind(it.qualityStatus, now, it.id),
      );
      batchStatements.push(
        this.db
          .prepare(
            `UPDATE inventory_batch
             SET quality_status = ?, row_version = row_version + 1, updated_at = ?
             WHERE id = (
               SELECT di.inventory_batch_id
               FROM sales_return_item sri
               JOIN delivery_item di ON di.id = sri.delivery_item_id
               WHERE sri.id = ? AND sri.sales_return_id = ?
             )`,
          )
          .bind(it.qualityStatus, now, it.id, id),
      );
    }

    batchStatements.push(
      this.db
        .prepare(
          `UPDATE sales_return
          SET status = 'inspected',
              action_after_inspection = ?,
              row_version = row_version + 1,
              updated_at = ?
          WHERE id = ? AND row_version = ?`,
        )
        .bind(input.actionAfterInspection, now, id, input.rowVersion),
    );

    try {
      await this.db.batch(batchStatements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '销售退回单已被其他人修改，请刷新后重试');
      }
      throw error;
    }
    return true;
  }

  async completeSalesReturn(id: number, input: CompleteSalesReturnInput, actorAccountId: number) {
    const sr = await this.db
      .prepare(`SELECT status, row_version FROM sales_return WHERE id = ?`)
      .bind(id)
      .first<{ status: string; row_version: number }>();

    if (!sr) throw new Error('销售退回单不存在');
    if (sr.status !== 'inspected') {
      throw new Error(`销售退回单当前状态为 ${sr.status}，仅已质检单据可结案`);
    }
    if (sr.row_version !== input.rowVersion) {
      throw new Error('数据已被修改，请刷新后重试');
    }

    const now = new Date().toISOString();
    try {
      await this.db.batch([
        this.invariantAuditStatement({
          conditionSql: `(SELECT status FROM sales_return WHERE id = ?) = 'inspected'
            AND (SELECT row_version FROM sales_return WHERE id = ?) = ?`,
          conditionParams: [id, id, input.rowVersion],
          actorAccountId,
          action: 'sales_return.completed',
          entityType: 'sales_return',
          entityId: id,
          now,
        }),
        this.db
          .prepare(
            `UPDATE sales_return
             SET status = 'completed', row_version = row_version + 1, updated_at = ?
             WHERE id = ? AND row_version = ? AND status = 'inspected'`,
          )
          .bind(now, id, input.rowVersion),
      ]);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '销售退回单已被其他人修改，请刷新后重试');
      }
      throw error;
    }

    return true;
  }

  // ================= 2. 采购退货 =================
  async listPurchaseReturns(query: QueryPurchaseReturnInput) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query.supplierId) {
      conditions.push('pr.supplier_id = ?');
      params.push(query.supplierId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM purchase_return pr ${whereClause}`)
      .bind(...params)
      .first<{ total: number }>();

    const rowsRes = await this.db
      .prepare(
        `SELECT 
          pr.*,
          s.name AS supplier_name,
          gr.receipt_no
        FROM purchase_return pr
        JOIN supplier s ON s.id = pr.supplier_id
        JOIN goods_receipt gr ON gr.id = pr.goods_receipt_id
        ${whereClause}
        ORDER BY pr.id DESC
        LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset)
      .all<any>();

    return {
      items: rowsRes.results ?? [],
      total: countRes?.total ?? 0,
      page,
      pageSize,
    };
  }

  async getPurchaseReturnDetail(id: number, includeCosts: boolean) {
    const pr = await this.db
      .prepare(
        `SELECT 
          pr.*,
          s.name AS supplier_name,
          gr.receipt_no
        FROM purchase_return pr
        JOIN supplier s ON s.id = pr.supplier_id
        JOIN goods_receipt gr ON gr.id = pr.goods_receipt_id
        WHERE pr.id = ?`,
      )
      .bind(id)
      .first<any>();

    if (!pr) return null;

    const items = await this.db
      .prepare(
        `SELECT 
          pri.*,
          ii.serial_no,
          ii.brand,
          ii.model,
          ib.batch_no
        FROM purchase_return_item pri
        LEFT JOIN inventory_item ii ON ii.id = pri.inventory_item_id
        LEFT JOIN inventory_batch ib ON ib.id = pri.inventory_batch_id
        WHERE pri.purchase_return_id = ?`,
      )
      .bind(id)
      .all<any>();

    const detailItems = (items.results ?? []).map((item) => ({ ...item }));
    if (!includeCosts) {
      for (const item of detailItems) {
        delete item.refund_amount_cents;
      }
    }

    return {
      order: pr,
      items: detailItems,
    };
  }

  async createPurchaseReturn(input: CreatePurchaseReturnInput, actorAccountId: number) {
    const returnNo = await this.generateNo('purchase_return', 'return_no', 'PR');
    const now = new Date().toISOString();

    const gr = await this.db
      .prepare(
        `SELECT gr.id, gr.status, po.supplier_id
         FROM goods_receipt gr
         JOIN purchase_order po ON po.id = gr.purchase_order_id
         WHERE gr.id = ?`,
      )
      .bind(input.goodsReceiptId)
      .first<{ id: number; status: string; supplier_id: number }>();

    if (!gr) throw new Error('收货单不存在');
    if (gr.status !== 'confirmed') {
      throw new Error(`收货单当前状态为 ${gr.status}，未确认收货不可申请采购退货`);
    }
    if (gr.supplier_id !== input.supplierId) {
      throw new AppError('VALIDATION_ERROR', '退货供应商与原采购单不一致');
    }

    const seenSources = new Set<string>();
    const validatedItems: Array<CreatePurchaseReturnInput['items'][number]> = [];
    for (const it of input.items) {
      const receiptItem = await this.db
        .prepare(
          `SELECT gri.id, gri.quantity, gri.inventory_mode, poi.product_id
           FROM goods_receipt_item gri
           JOIN purchase_order_item poi ON poi.id = gri.purchase_order_item_id
           WHERE gri.id = ? AND gri.goods_receipt_id = ?`,
        )
        .bind(it.goodsReceiptItemId, input.goodsReceiptId)
        .first<{ id: number; quantity: number; inventory_mode: string; product_id: number }>();
      if (!receiptItem) {
        throw new AppError('VALIDATION_ERROR', '采购退货明细不属于当前收货单');
      }
      const hasItem = it.inventoryItemId != null;
      const hasBatch = it.inventoryBatchId != null;
      if (hasItem === hasBatch) {
        throw new AppError('VALIDATION_ERROR', '采购退货必须且只能选择一种库存来源');
      }
      if ((receiptItem.inventory_mode === 'serial') !== hasItem) {
        throw new AppError('VALIDATION_ERROR', '退货库存来源与原收货管理模式不一致');
      }
      const sourceKey = hasItem ? `item:${it.inventoryItemId}` : `batch:${it.inventoryBatchId}`;
      if (seenSources.has(sourceKey)) {
        throw new AppError('VALIDATION_ERROR', '同一库存来源不能在退货单中重复');
      }
      seenSources.add(sourceKey);
      if (it.inventoryItemId) {
        const item = await this.db
          .prepare(`SELECT custody_status, receipt_item_id, product_id FROM inventory_item WHERE id = ?`)
          .bind(it.inventoryItemId)
          .first<{ custody_status: string; receipt_item_id: number | null; product_id: number }>();

        if (!item || item.custody_status !== 'company'
          || item.receipt_item_id !== it.goodsReceiptItemId
          || item.product_id !== receiptItem.product_id
          || it.quantity !== 1) {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', 'UPSTREAM_REVERSAL_BLOCKED: 设备已不在公司库房或已发给客户，禁止采购退货');
        }

        const alloc = await this.db
          .prepare(`SELECT id FROM supply_allocation WHERE inventory_item_id = ? AND status = 'active'`)
          .bind(it.inventoryItemId)
          .first<{ id: number }>();
        if (alloc) {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', 'UPSTREAM_REVERSAL_BLOCKED: 设备已被销售合同锁定占用，必须先解除锁定再退货');
        }
      } else if (it.inventoryBatchId) {
        const batch = await this.db
          .prepare(`SELECT on_hand_quantity, allocated_quantity, receipt_item_id, product_id FROM inventory_batch WHERE id = ?`)
          .bind(it.inventoryBatchId)
          .first<{ on_hand_quantity: number; allocated_quantity: number; receipt_item_id: number | null; product_id: number }>();
        if (!batch || batch.receipt_item_id !== it.goodsReceiptItemId
          || batch.product_id !== receiptItem.product_id
          || batch.on_hand_quantity - batch.allocated_quantity < it.quantity) {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', 'UPSTREAM_REVERSAL_BLOCKED: 批次可用在库量不足，禁止采购退货');
        }
      }
      const returned = await this.db
        .prepare(
          `SELECT COALESCE(SUM(pri.quantity), 0) AS quantity
           FROM purchase_return_item pri
           JOIN purchase_return pr ON pr.id = pri.purchase_return_id
           WHERE pri.goods_receipt_item_id = ? AND pr.status != 'cancelled'`,
        )
        .bind(it.goodsReceiptItemId)
        .first<{ quantity: number }>();
      if ((returned?.quantity ?? 0) + it.quantity > receiptItem.quantity) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '累计退货数量不能超过原收货数量');
      }
      validatedItems.push(it);
    }

    const prId = await this.nextId('purchase_return');
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        `INSERT INTO purchase_return (
          id, return_no, supplier_id, goods_receipt_id, return_date, status, reason,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'draft', ?, 1, ?, ?)`,
      ).bind(prId, returnNo, input.supplierId, input.goodsReceiptId, input.returnDate, input.reason, now, now),
    ];
    for (const it of validatedItems) {
      statements.push(
        this.db.prepare(
          `INSERT INTO purchase_return_item (
            purchase_return_id, goods_receipt_item_id, inventory_item_id, inventory_batch_id,
            quantity, refund_amount_cents, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).bind(prId, it.goodsReceiptItemId, it.inventoryItemId ?? null, it.inventoryBatchId ?? null,
          it.quantity, it.refundAmountCents ?? 0, now),
      );
    }
    statements.push(this.invariantAuditStatement({
      conditionSql: `(SELECT status FROM goods_receipt WHERE id = ?) = 'confirmed'
        AND NOT EXISTS (
          SELECT 1
          FROM purchase_return_item pri
          JOIN purchase_return pr ON pr.id = pri.purchase_return_id
          JOIN goods_receipt_item gri ON gri.id = pri.goods_receipt_item_id
          LEFT JOIN inventory_item ii ON ii.id = pri.inventory_item_id
          LEFT JOIN inventory_batch ib ON ib.id = pri.inventory_batch_id
          WHERE pri.purchase_return_id = ? AND (
            gri.goods_receipt_id != pr.goods_receipt_id
            OR (pri.inventory_item_id IS NULL) = (pri.inventory_batch_id IS NULL)
            OR (pri.inventory_item_id IS NOT NULL AND (
              ii.id IS NULL OR pri.quantity != 1 OR ii.receipt_item_id != gri.id OR ii.custody_status != 'company'
              OR EXISTS (SELECT 1 FROM supply_allocation sa WHERE sa.inventory_item_id = ii.id AND sa.status = 'active')
            ))
            OR (pri.inventory_batch_id IS NOT NULL AND (
              ib.id IS NULL OR ib.receipt_item_id != gri.id OR ib.on_hand_quantity - ib.allocated_quantity < pri.quantity
            ))
            OR (SELECT COALESCE(SUM(other.quantity), 0)
                FROM purchase_return_item other
                JOIN purchase_return other_pr ON other_pr.id = other.purchase_return_id
                WHERE other.goods_receipt_item_id = gri.id AND other_pr.status != 'cancelled') > gri.quantity
          )
        )`,
      conditionParams: [input.goodsReceiptId, prId],
      actorAccountId,
      action: 'purchase_return.created',
      entityType: 'purchase_return',
      entityId: prId,
      reason: input.reason,
      now,
    }));
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '收货、库存或可退数量已变化，请刷新后重试');
      }
      throw error;
    }

    return { id: prId, returnNo };
  }

  async shipPurchaseReturn(id: number, input: ShipPurchaseReturnInput, actorAccountId: number) {
    const pr = await this.db
      .prepare(`SELECT * FROM purchase_return WHERE id = ?`)
      .bind(id)
      .first<any>();

    if (!pr) throw new Error('采购退货单不存在');
    if (pr.status !== 'draft') {
      throw new Error(`采购退货单当前状态为 ${pr.status}，仅草稿可执行退货出库`);
    }
    if (pr.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '采购退货单已被其他人修改，请刷新后重试');
    }

    const items = await this.db
      .prepare(`SELECT * FROM purchase_return_item WHERE purchase_return_id = ?`)
      .bind(id)
      .all<any>();

    const now = new Date().toISOString();
    const batchStatements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        conditionSql: `(SELECT row_version FROM purchase_return WHERE id = ?) = ?
          AND (SELECT status FROM purchase_return WHERE id = ?) = 'draft'
          AND NOT EXISTS (
            SELECT 1 FROM purchase_return_item pri
            LEFT JOIN inventory_item ii ON ii.id = pri.inventory_item_id
            LEFT JOIN inventory_batch ib ON ib.id = pri.inventory_batch_id
            WHERE pri.purchase_return_id = ?
              AND ((pri.inventory_item_id IS NOT NULL AND (
                    ii.id IS NULL OR ii.custody_status != 'company'
                    OR EXISTS (SELECT 1 FROM supply_allocation sa
                               WHERE sa.inventory_item_id = ii.id AND sa.status = 'active')
                  ))
                OR (pri.inventory_batch_id IS NOT NULL
                    AND (ib.id IS NULL OR ib.on_hand_quantity - ib.allocated_quantity < pri.quantity)))
          )`,
        conditionParams: [id, input.rowVersion, id, id],
        actorAccountId,
        action: 'purchase_return.shipped',
        entityType: 'purchase_return',
        entityId: id,
        reason: pr.reason,
        now,
      }),
    ];

    for (const it of items.results ?? []) {
      if (it.inventory_item_id) {
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'supplier',
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ? AND custody_status = 'company'`,
            )
            .bind(now, it.inventory_item_id),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('purchase_return', ?, 1, 'company', 'supplier', 'purchase_return', ?, ?, ?)`,
            )
            .bind(it.inventory_item_id, id, actorAccountId, now),
        );
      } else if (it.inventory_batch_id) {
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_batch
              SET on_hand_quantity = on_hand_quantity - ?,
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ? AND on_hand_quantity - allocated_quantity >= ?`,
            )
            .bind(it.quantity, now, it.inventory_batch_id, it.quantity),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_batch_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('purchase_return', ?, ?, 'company', 'supplier', 'purchase_return', ?, ?, ?)`,
            )
            .bind(it.inventory_batch_id, it.quantity, id, actorAccountId, now),
        );
      }
    }

    batchStatements.push(
      this.db
        .prepare(
          `UPDATE purchase_return
          SET status = 'shipped', row_version = row_version + 1, updated_at = ?
          WHERE id = ? AND row_version = ?`,
        )
        .bind(now, id, input.rowVersion),
    );

    try {
      await this.db.batch(batchStatements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '退货单状态或可退库存已变化，请刷新后重试');
      }
      throw error;
    }
    return true;
  }

  // ================= 3. 库存调整（管理员专用） =================
  async listInventoryAdjustments(query: QueryInventoryAdjustmentInput) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query.adjustmentType) {
      conditions.push('adj.adjustment_type = ?');
      params.push(query.adjustmentType);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM inventory_adjustment adj ${whereClause}`)
      .bind(...params)
      .first<{ total: number }>();

    const rowsRes = await this.db
      .prepare(
        `SELECT 
          adj.*,
          a.display_name AS approved_by_account_name,
          ii.serial_no,
          ib.batch_no
        FROM inventory_adjustment adj
        JOIN account a ON a.id = adj.approved_by_account_id
        LEFT JOIN inventory_item ii ON ii.id = adj.inventory_item_id
        LEFT JOIN inventory_batch ib ON ib.id = adj.inventory_batch_id
        ${whereClause}
        ORDER BY adj.id DESC
        LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset)
      .all<any>();

    return {
      items: rowsRes.results ?? [],
      total: countRes?.total ?? 0,
      page,
      pageSize,
    };
  }

  async createInventoryAdjustment(input: CreateInventoryAdjustmentInput, actorAccountId: number) {
    const adjNo = await this.generateNo('inventory_adjustment', 'adjustment_no', 'ADJ');
    const now = new Date().toISOString();
    const hasItem = input.inventoryItemId != null;
    const hasBatch = input.inventoryBatchId != null;
    if (hasItem === hasBatch) {
      throw new AppError('VALIDATION_ERROR', '库存调整必须且只能选择一项库存实物或数量批次');
    }
    if (hasItem && Math.abs(input.quantityDelta) !== 1) {
      throw new AppError('VALIDATION_ERROR', '序列号实物的调整数量只能为 1 或 -1');
    }
    const adjId = await this.nextId('inventory_adjustment');
    const batchStatements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        conditionSql: hasItem
          ? `EXISTS (SELECT 1 FROM inventory_item WHERE id = ?)`
          : `EXISTS (
               SELECT 1 FROM inventory_batch
               WHERE id = ? AND on_hand_quantity + ? >= allocated_quantity
             )`,
        conditionParams: hasItem
          ? [input.inventoryItemId!]
          : [input.inventoryBatchId!, input.quantityDelta],
        actorAccountId,
        action: 'inventory.adjusted',
        entityType: 'inventory_adjustment',
        entityId: adjId,
        reason: input.reason,
        now,
      }),
      this.db.prepare(
        `INSERT INTO inventory_adjustment (
          id, adjustment_no, adjustment_type, inventory_item_id, inventory_batch_id,
          quantity_delta, reason, evidence_notes, approved_by_account_id,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      ).bind(
        adjId,
        adjNo,
        input.adjustmentType,
        input.inventoryItemId ?? null,
        input.inventoryBatchId ?? null,
        input.quantityDelta,
        input.reason,
        input.evidenceNotes,
        actorAccountId,
        now,
        now,
      ),
    ];

    if (input.inventoryItemId) {
      if (input.quantityDelta < 0) {
        const newCustodyStatus = input.adjustmentType === 'stock_out_scrap' ? 'company' : 'unknown';
        const newQualityStatus = input.adjustmentType === 'stock_out_scrap' ? 'scrapped' : 'unqualified';
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = ?,
                  quality_status = ?,
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
            )
            .bind(
              newCustodyStatus,
              newQualityStatus,
              now,
              input.inventoryItemId,
            ),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('adjustment', ?, ?, 'company', ?, 'inventory_adjustment', ?, ?, ?)`,
            )
            .bind(input.inventoryItemId, Math.abs(input.quantityDelta), newCustodyStatus, adjId, actorAccountId, now),
        );
      } else {
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'company',
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
            )
            .bind(now, input.inventoryItemId),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('adjustment', ?, ?, 'unknown', 'company', 'inventory_adjustment', ?, ?, ?)`,
            )
            .bind(input.inventoryItemId, Math.abs(input.quantityDelta), adjId, actorAccountId, now),
        );
      }
    } else if (input.inventoryBatchId) {
      batchStatements.push(
        this.db
          .prepare(
            `UPDATE inventory_batch
            SET on_hand_quantity = on_hand_quantity + ?,
                row_version = row_version + 1,
                updated_at = ?
            WHERE id = ? AND on_hand_quantity + ? >= allocated_quantity`,
          )
          .bind(input.quantityDelta, now, input.inventoryBatchId, input.quantityDelta),
      );

      batchStatements.push(
        this.db
          .prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_batch_id, quantity, from_custody_status,
              to_custody_status, reference_type, reference_id, created_by_account_id, created_at
            ) VALUES ('adjustment', ?, ?, 'company', 'company', 'inventory_adjustment', ?, ?, ?)`,
          )
          .bind(input.inventoryBatchId, Math.abs(input.quantityDelta), adjId, actorAccountId, now),
      );
    }

    try {
      await this.db.batch(batchStatements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '库存不存在或调整后会侵占已分配数量');
      }
      throw error;
    }
    return { id: adjId, adjustmentNo: adjNo };
  }

  // ================= 4. 期初库存登记 =================
  async listOpeningBalances(query: QueryOpeningBalanceInput, includeCosts: boolean) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (query.productId) {
      conditions.push('iob.product_id = ?');
      params.push(query.productId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM inventory_opening_balance iob ${whereClause}`)
      .bind(...params)
      .first<{ total: number }>();

    const rowsRes = await this.db
      .prepare(
        `SELECT 
          iob.*,
          p.brand,
          p.model,
          p.name AS product_name,
          a.display_name AS confirmed_by_account_name
        FROM inventory_opening_balance iob
        JOIN product p ON p.id = iob.product_id
        LEFT JOIN account a ON a.id = iob.confirmed_by_account_id
        ${whereClause}
        ORDER BY iob.id DESC
        LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset)
      .all<any>();

    const items = (rowsRes.results ?? []).map((row) => ({ ...row }));
    if (!includeCosts) {
      for (const item of items) {
        delete item.unit_cost_cents;
        delete item.currency;
      }
    }
    return {
      items,
      total: countRes?.total ?? 0,
      page,
      pageSize,
    };
  }

  async createOpeningBalance(input: CreateOpeningBalanceInput, actorAccountId: number) {
    const now = new Date().toISOString();
    const product = await this.db
      .prepare(`SELECT inventory_mode, is_active FROM product WHERE id = ?`)
      .bind(input.productId)
      .first<{ inventory_mode: string | null; is_active: number }>();
    if (!product || product.is_active !== 1) {
      throw new AppError('VALIDATION_ERROR', '产品不存在或已停用');
    }
    if (product.inventory_mode !== input.inventoryMode) {
      throw new AppError('VALIDATION_ERROR', '期初库存管理模式必须与产品主数据一致');
    }
    if (input.inventoryMode === 'serial') {
      throw new AppError('VALIDATION_ERROR', '序列号期初库存必须逐台登记真实序列号，不能用汇总数量确认');
    }
    if (input.currency !== 'CNY') {
      throw new AppError('VALIDATION_ERROR', '期初库存模型未记录历史汇率，当前只能登记人民币成本');
    }
    const res = await this.db
      .prepare(
        `INSERT INTO inventory_opening_balance (
          product_id, inventory_mode, quantity, unit_cost_cents, currency, status, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.productId,
        input.inventoryMode,
        input.quantity,
        input.unitCostCents,
        input.currency ?? 'CNY',
        input.notes ?? null,
        now,
        now,
      )
      .first<{ id: number }>();

    return res!;
  }

  async confirmOpeningBalance(id: number, actorAccountId: number) {
    const row = await this.db
      .prepare(`SELECT * FROM inventory_opening_balance WHERE id = ?`)
      .bind(id)
      .first<any>();

    if (!row) throw new Error('期初记录不存在');
    if (row.status !== 'draft') {
      throw new Error(`期初记录状态为 ${row.status}，已确认过`);
    }
    if (row.inventory_mode !== 'batch') {
      throw new AppError('VALIDATION_ERROR', '序列号期初库存缺少逐台序列号，不能确认');
    }
    if (row.currency !== 'CNY') {
      throw new AppError('VALIDATION_ERROR', '期初库存缺少历史汇率，不能按人民币成本确认');
    }

    const now = new Date().toISOString();
    const today = beijingToday().replace(/-/g, '').slice(2);
    const batchNo = `OB-${today}-${row.id}`;
    const batchId = await this.nextId('inventory_batch');
    const statements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        conditionSql: `(SELECT status FROM inventory_opening_balance WHERE id = ?) = 'draft'
          AND NOT EXISTS (SELECT 1 FROM inventory_batch WHERE batch_no = ?)`,
        conditionParams: [id, batchNo],
        actorAccountId,
        action: 'inventory.opening_balance_confirmed',
        entityType: 'inventory_opening_balance',
        entityId: id,
        now,
      }),
      this.db.prepare(
          `INSERT INTO inventory_batch (
            id, product_id, batch_no, on_hand_quantity, quality_status, row_version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'qualified', 1, ?, ?)`,
      ).bind(batchId, row.product_id, batchNo, row.quantity, now, now),
      this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status,
            to_custody_status, reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('adjustment', ?, ?, 'none', 'company', 'initial_import', ?, ?, ?)`,
      ).bind(batchId, row.quantity, id, actorAccountId, now),
      this.db.prepare(
          `INSERT INTO cost_confirmation_event (
            target_type, target_id, confirmation_status, total_cost_cny_cents, notes, confirmed_by_account_id, created_at
          ) VALUES ('inventory_batch', ?, 'confirmed', ?, '期初导入成本确认', ?, ?)`,
      ).bind(batchId, row.unit_cost_cents * row.quantity, actorAccountId, now),
      this.db.prepare(
        `UPDATE inventory_opening_balance
        SET status = 'confirmed', confirmed_by_account_id = ?, updated_at = ?
        WHERE id = ? AND status = 'draft'`,
      ).bind(actorAccountId, now, id),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '期初库存已确认或批次号冲突，请刷新后重试');
      }
      throw error;
    }

    return true;
  }

  // ================= 5. 成本管理与多版本分摊 =================
  async listCostComponents(poId?: number, grId?: number, doId?: number) {
    const conditions: string[] = [];
    const params: any[] = [];

    if (poId) {
      conditions.push('cc.purchase_order_id = ?');
      params.push(poId);
    }
    if (grId) {
      conditions.push('cc.goods_receipt_id = ?');
      params.push(grId);
    }
    if (doId) {
      conditions.push('cc.delivery_order_id = ?');
      params.push(doId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const res = await this.db
      .prepare(
        `SELECT 
          cc.*,
          po.order_no AS po_no,
          gr.receipt_no,
          do.delivery_no
        FROM cost_component cc
        LEFT JOIN purchase_order po ON po.id = cc.purchase_order_id
        LEFT JOIN goods_receipt gr ON gr.id = cc.goods_receipt_id
        LEFT JOIN delivery_order do ON do.id = cc.delivery_order_id
        ${whereClause}
        ORDER BY cc.id DESC`,
      )
      .bind(...params)
      .all<any>();

    return res.results ?? [];
  }

  async createCostComponent(input: CreateCostComponentInput, actorAccountId: number) {
    const now = new Date().toISOString();
    const fxRate = input.currency === 'CNY' ? 100_000_000 : input.fxRate;
    const derivedCnyAmount = convertCurrency(input.amountCents, fxRate);
    if (derivedCnyAmount > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new AppError('VALIDATION_ERROR', '折算后的人民币金额超出安全范围');
    }
    const cnyAmountCents = Number(derivedCnyAmount);
    const res = await this.db
      .prepare(
        `INSERT INTO cost_component (
          component_type, purchase_order_id, goods_receipt_id, delivery_order_id,
          amount_cents, currency, fx_rate, cny_amount_cents, is_estimated,
          evidence_notes, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.componentType,
        input.purchaseOrderId ?? null,
        input.goodsReceiptId ?? null,
        input.deliveryOrderId ?? null,
        input.amountCents,
        input.currency ?? 'CNY',
        fxRate,
        cnyAmountCents,
        input.isEstimated ? 1 : 0,
        input.evidenceNotes ?? null,
        now,
        now,
      )
      .first<{ id: number }>();

    return res!;
  }

  async createCostAllocation(input: AllocateCostInput, actorAccountId: number) {
    const cc = await this.db
      .prepare(`SELECT * FROM cost_component WHERE id = ?`)
      .bind(input.costComponentId)
      .first<any>();

    if (!cc) throw new Error('成本组件不存在');

    // 检查总额一致性
    const totalAllocated = input.entries.reduce((sum, e) => sum + e.allocatedCnyCents, 0);
    if (totalAllocated !== cc.cny_amount_cents) {
      throw new Error(`COST_ALLOCATION_TOTAL_MISMATCH: 分摊总额 (${totalAllocated}分) 必须严格等于费用总额 (${cc.cny_amount_cents}分)`);
    }

    const maxVer = await this.db
      .prepare(
        `SELECT MAX(version_number) AS mv FROM cost_allocation_version WHERE cost_component_id = ?`,
      )
      .bind(input.costComponentId)
      .first<{ mv: number | null }>();
    const nextVer = (maxVer?.mv ?? 0) + 1;

    const now = new Date().toISOString();

    const versionId = await this.nextId('cost_allocation_version');
    const statements: D1PreparedStatement[] = [
      this.db.prepare(
        `INSERT INTO cost_allocation_version (
          id, cost_component_id, version_number, allocation_method, status,
          total_allocated_cny_cents, confirmed_by_account_id, confirmed_at, created_at
        ) VALUES (?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)`,
      ).bind(
        versionId,
        input.costComponentId,
        nextVer,
        input.allocationMethod,
        totalAllocated,
        actorAccountId,
        now,
        now,
      ),
    ];

    for (const e of input.entries) {
      const hasItem = e.inventoryItemId != null;
      const hasBatch = e.inventoryBatchId != null;
      if (hasItem === hasBatch
        || (e.targetType === 'inventory_item') !== hasItem) {
        throw new AppError('VALIDATION_ERROR', '成本分摊目标类型与库存来源必须一一对应');
      }
      statements.push(
        this.db.prepare(
          `INSERT INTO cost_allocation_entry (
            cost_allocation_version_id, target_type, inventory_item_id,
            inventory_batch_id, allocated_cny_cents, created_at
          ) VALUES (?, ?, ?, ?, ?, ?)`,
        ).bind(
          versionId,
          e.targetType,
          e.inventoryItemId ?? null,
          e.inventoryBatchId ?? null,
          e.allocatedCnyCents,
          now,
        ),
      );
    }
    statements.push(
      this.db.prepare(
        `UPDATE cost_allocation_version
         SET status = 'superseded'
         WHERE cost_component_id = ? AND status = 'confirmed' AND id != ?`,
      ).bind(input.costComponentId, versionId),
      this.invariantAuditStatement({
        conditionSql: `(SELECT cny_amount_cents FROM cost_component WHERE id = ?)
            = (SELECT total_allocated_cny_cents FROM cost_allocation_version WHERE id = ?)
          AND NOT EXISTS (
            SELECT 1 FROM cost_allocation_entry cae
            LEFT JOIN inventory_item ii ON ii.id = cae.inventory_item_id
            LEFT JOIN inventory_batch ib ON ib.id = cae.inventory_batch_id
            WHERE cae.cost_allocation_version_id = ?
              AND ((cae.target_type = 'inventory_item' AND (cae.inventory_item_id IS NULL OR ii.id IS NULL OR cae.inventory_batch_id IS NOT NULL))
                OR (cae.target_type = 'inventory_batch' AND (cae.inventory_batch_id IS NULL OR ib.id IS NULL OR cae.inventory_item_id IS NOT NULL)))
          )`,
        conditionParams: [input.costComponentId, versionId, versionId],
        actorAccountId,
        action: 'supply_cost.allocated',
        entityType: 'cost_allocation_version',
        entityId: versionId,
        now,
      }),
    );
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('VALIDATION_ERROR', '成本分摊目标或金额在保存时发生变化');
      }
      throw error;
    }

    return { id: versionId, versionNumber: nextVer };
  }

  async listCostAllocations(costComponentId: number) {
    const versions = await this.db
      .prepare(
        `SELECT * FROM cost_allocation_version
        WHERE cost_component_id = ?
        ORDER BY version_number DESC`,
      )
      .bind(costComponentId)
      .all<any>();

    const result: any[] = [];
    for (const v of versions.results ?? []) {
      const entries = await this.db
        .prepare(
          `SELECT 
            cae.*,
            ii.serial_no,
            ib.batch_no
          FROM cost_allocation_entry cae
          LEFT JOIN inventory_item ii ON ii.id = cae.inventory_item_id
          LEFT JOIN inventory_batch ib ON ib.id = cae.inventory_batch_id
          WHERE cae.cost_allocation_version_id = ?`,
        )
        .bind(v.id)
        .all<any>();

      result.push({
        ...v,
        entries: entries.results ?? [],
      });
    }

    return result;
  }

  async recordCostConfirmation(input: ConfirmCostInput, actorAccountId: number) {
    const now = new Date().toISOString();
    const res = await this.db
      .prepare(
        `INSERT INTO cost_confirmation_event (
          target_type, target_id, confirmation_status, total_cost_cny_cents, notes, confirmed_by_account_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.targetType,
        input.targetId,
        input.confirmationStatus,
        input.totalCostCnyCents,
        input.notes ?? null,
        actorAccountId,
        now,
      )
      .first<{ id: number }>();

    return res!;
  }
}

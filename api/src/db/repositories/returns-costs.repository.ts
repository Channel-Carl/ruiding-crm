import { beijingToday } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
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
      .prepare(`SELECT id, status FROM delivery_order WHERE id = ?`)
      .bind(input.deliveryOrderId)
      .first<{ id: number; status: string }>();

    if (!doRow) throw new Error('关联交付单不存在');
    if (doRow.status !== 'shipped' && doRow.status !== 'delivered') {
      throw new Error(`交付单状态为 ${doRow.status}，未发货不可申请销售退回`);
    }

    const res = await this.db
      .prepare(
        `INSERT INTO sales_return (
          return_no, contract_id, delivery_order_id, status, return_date, reason,
          action_after_inspection, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, 'draft', ?, ?, ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
        returnNo,
        input.contractId,
        input.deliveryOrderId,
        input.returnDate,
        input.reason,
        input.actionAfterInspection ?? 'refulfill',
        now,
        now,
      )
      .first<{ id: number }>();

    const returnId = res!.id;

    for (const it of input.items) {
      await this.db
        .prepare(
          `INSERT INTO sales_return_item (
            sales_return_id, delivery_item_id, inventory_item_id, quantity, quality_status, notes, created_at
          ) VALUES (?, ?, ?, ?, 'pending_inspection', ?, ?)`,
        )
        .bind(
          returnId,
          it.deliveryItemId,
          it.inventoryItemId ?? null,
          it.quantity,
          it.notes ?? null,
          now,
        )
        .run();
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
      .prepare(`SELECT * FROM sales_return_item WHERE sales_return_id = ?`)
      .bind(id)
      .all<any>();

    const now = new Date().toISOString();
    const batchStatements: any[] = [];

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
              WHERE id = ?`,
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
      }
    }

    batchStatements.push(
      this.db
        .prepare(
          `UPDATE sales_return
          SET status = 'received', row_version = row_version + 1, updated_at = ?
          WHERE id = ?`,
        )
        .bind(now, id),
    );

    await this.db.batch(batchStatements);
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

    const now = new Date().toISOString();
    const batchStatements: any[] = [];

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

    await this.db.batch(batchStatements);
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
    await this.db
      .prepare(
        `UPDATE sales_return
        SET status = 'completed', row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND row_version = ?`,
      )
      .bind(now, id, input.rowVersion)
      .run();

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

  async getPurchaseReturnDetail(id: number) {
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

    return {
      order: pr,
      items: items.results ?? [],
    };
  }

  async createPurchaseReturn(input: CreatePurchaseReturnInput, actorAccountId: number) {
    const returnNo = await this.generateNo('purchase_return', 'return_no', 'PR');
    const now = new Date().toISOString();

    const gr = await this.db
      .prepare(`SELECT id, status FROM goods_receipt WHERE id = ?`)
      .bind(input.goodsReceiptId)
      .first<{ id: number; status: string }>();

    if (!gr) throw new Error('收货单不存在');
    if (gr.status !== 'confirmed') {
      throw new Error(`收货单当前状态为 ${gr.status}，未确认收货不可申请采购退货`);
    }

    // 上游冲销受阻检查：退回的物料必须仍在公司库房且未被销售占用
    for (const it of input.items) {
      if (it.inventoryItemId) {
        const item = await this.db
          .prepare(`SELECT custody_status FROM inventory_item WHERE id = ?`)
          .bind(it.inventoryItemId)
          .first<{ custody_status: string }>();

        if (!item || item.custody_status !== 'company') {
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
          .prepare(`SELECT on_hand_quantity FROM inventory_batch WHERE id = ?`)
          .bind(it.inventoryBatchId)
          .first<{ on_hand_quantity: number }>();
        if (!batch || batch.on_hand_quantity < it.quantity) {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', 'UPSTREAM_REVERSAL_BLOCKED: 批次可用在库量不足，禁止采购退货');
        }
      }
    }

    const prRes = await this.db
      .prepare(
        `INSERT INTO purchase_return (
          return_no, supplier_id, goods_receipt_id, return_date, status, reason,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'draft', ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
        returnNo,
        input.supplierId,
        input.goodsReceiptId,
        input.returnDate,
        input.reason,
        now,
        now,
      )
      .first<{ id: number }>();

    const prId = prRes!.id;

    for (const it of input.items) {
      await this.db
        .prepare(
          `INSERT INTO purchase_return_item (
            purchase_return_id, goods_receipt_item_id, inventory_item_id, inventory_batch_id,
            quantity, refund_amount_cents, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          prId,
          it.goodsReceiptItemId,
          it.inventoryItemId ?? null,
          it.inventoryBatchId ?? null,
          it.quantity,
          it.refundAmountCents ?? 0,
          now,
        )
        .run();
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

    const items = await this.db
      .prepare(`SELECT * FROM purchase_return_item WHERE purchase_return_id = ?`)
      .bind(id)
      .all<any>();

    const now = new Date().toISOString();
    const batchStatements: any[] = [];

    for (const it of items.results ?? []) {
      if (it.inventory_item_id) {
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'supplier',
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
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
              WHERE id = ? AND on_hand_quantity >= ?`,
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

    await this.db.batch(batchStatements);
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
          a.name AS approved_by_account_name,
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

    const batchStatements: any[] = [];

    const res = await this.db
      .prepare(
        `INSERT INTO inventory_adjustment (
          adjustment_no, adjustment_type, inventory_item_id, inventory_batch_id,
          quantity_delta, reason, evidence_notes, approved_by_account_id,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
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
      )
      .first<{ id: number }>();

    const adjId = res!.id;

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
            WHERE id = ? AND on_hand_quantity + ? >= 0`,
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

    // 审计
    batchStatements.push(
      this.db
        .prepare(
          `INSERT INTO audit_log (
            account_id, action, entity_type, entity_id, reason, request_id, created_at
          ) VALUES (?, 'inventory.adjusted', 'inventory_adjustment', ?, ?, 'system', ?)`,
        )
        .bind(actorAccountId, adjId, input.reason, now),
    );

    await this.db.batch(batchStatements);
    return { id: adjId, adjustmentNo: adjNo };
  }

  // ================= 4. 期初库存登记 =================
  async listOpeningBalances(query: QueryOpeningBalanceInput) {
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
          a.name AS confirmed_by_account_name
        FROM inventory_opening_balance iob
        JOIN product p ON p.id = iob.product_id
        LEFT JOIN account a ON a.id = iob.confirmed_by_account_id
        ${whereClause}
        ORDER BY iob.id DESC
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

  async createOpeningBalance(input: CreateOpeningBalanceInput, actorAccountId: number) {
    const now = new Date().toISOString();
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

    const now = new Date().toISOString();
    const today = beijingToday().replace(/-/g, '').slice(2);

    if (row.inventory_mode === 'batch') {
      const batchNo = `OB-${today}-${row.id}`;
      const bRes = await this.db
        .prepare(
          `INSERT INTO inventory_batch (
            product_id, batch_no, on_hand_quantity, quality_status, row_version, created_at, updated_at
          ) VALUES (?, ?, ?, 'qualified', 1, ?, ?)
          RETURNING id`,
        )
        .bind(
          row.product_id,
          batchNo,
          row.quantity,
          now,
          now,
        )
        .first<{ id: number }>();

      await this.db
        .prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status,
            to_custody_status, reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('adjustment', ?, ?, 'none', 'company', 'initial_import', ?, ?, ?)`,
        )
        .bind(bRes!.id, row.quantity, id, actorAccountId, now)
        .run();

      await this.db
        .prepare(
          `INSERT INTO cost_confirmation_event (
            target_type, target_id, confirmation_status, total_cost_cny_cents, notes, confirmed_by_account_id, created_at
          ) VALUES ('inventory_batch', ?, 'confirmed', ?, '期初导入成本确认', ?, ?)`,
        )
        .bind(bRes!.id, (row.unit_cost_cents ?? 0) * row.quantity, actorAccountId, now)
        .run();
    }

    await this.db
      .prepare(
        `UPDATE inventory_opening_balance
        SET status = 'confirmed', confirmed_by_account_id = ?, updated_at = ?
        WHERE id = ?`,
      )
      .bind(actorAccountId, now, id)
      .run();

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
          po.po_no,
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
        input.fxRate ?? 100000000,
        input.cnyAmountCents,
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

    // 先将历史已确认版本置为 superseded
    await this.db
      .prepare(
        `UPDATE cost_allocation_version
        SET status = 'superseded'
        WHERE cost_component_id = ? AND status = 'confirmed'`,
      )
      .bind(input.costComponentId)
      .run();

    const verRes = await this.db
      .prepare(
        `INSERT INTO cost_allocation_version (
          cost_component_id, version_number, allocation_method, status,
          total_allocated_cny_cents, confirmed_by_account_id, confirmed_at, created_at
        ) VALUES (?, ?, ?, 'confirmed', ?, ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.costComponentId,
        nextVer,
        input.allocationMethod,
        totalAllocated,
        actorAccountId,
        now,
        now,
      )
      .first<{ id: number }>();

    const versionId = verRes!.id;

    for (const e of input.entries) {
      await this.db
        .prepare(
          `INSERT INTO cost_allocation_entry (
            cost_allocation_version_id, target_type, inventory_item_id,
            inventory_batch_id, allocated_cny_cents, created_at
          ) VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          versionId,
          e.targetType,
          e.inventoryItemId ?? null,
          e.inventoryBatchId ?? null,
          e.allocatedCnyCents,
          now,
        )
        .run();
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

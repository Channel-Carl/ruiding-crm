import { beijingToday, normalizeSerialNo } from '@ruiding/shared';
import type {
  CreateGoodsReceiptInput,
  CreateLogisticsBatchInput,
  CreatePurchaseOrderInput,
  PurchaseOrderQuery,
  UpdateLogisticsBatchInput,
  UpdatePurchaseOrderInput,
} from '@ruiding/shared';

export interface PurchaseOrderRow {
  id: number;
  order_no: string;
  supplier_id: number;
  supplier_name?: string;
  currency: string;
  fx_rate: number;
  status: string;
  total_amount_cents: number;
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
  unit_price_cents: number;
  total_price_cents: number;
  currency: string;
  fx_rate: number;
  expected_date: string | null;
  remark: string | null;
  created_at: string;
  updated_at: string;
}

export class ProcurementRepository {
  constructor(private readonly db: D1Database) {}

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
    const orderNo = await this.generateOrderNo();

    let totalAmount = 0;
    for (const item of input.items) {
      totalAmount += item.orderedQuantity * item.unitPriceCents;
    }

    const poRes = await this.db
      .prepare(
        `INSERT INTO purchase_order (
          order_no, supplier_id, currency, fx_rate, status, total_amount_cents,
          owner_account_id, expected_delivery_date, is_direct_ship, direct_contract_id,
          remark, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?, ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
        orderNo,
        input.supplierId,
        input.currency ?? 'CNY',
        input.fxRate ?? 100_000_000,
        totalAmount,
        ownerAccountId,
        input.expectedDeliveryDate ?? null,
        input.isDirectShip ? 1 : 0,
        input.directContractId ?? null,
        input.remark ?? null,
        now,
        now,
      )
      .first<{ id: number }>();

    if (!poRes) throw new Error('创建采购单失败');
    const poId = poRes.id;

    for (const item of input.items) {
      const lineTotal = item.orderedQuantity * item.unitPriceCents;
      await this.db
        .prepare(
          `INSERT INTO purchase_order_item (
            purchase_order_id, product_id, ordered_quantity, cancelled_quantity,
            unit_price_cents, total_price_cents, currency, fx_rate,
            expected_date, remark, created_at, updated_at
          ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          poId,
          item.productId,
          item.orderedQuantity,
          item.unitPriceCents,
          lineTotal,
          item.currency ?? input.currency ?? 'CNY',
          item.fxRate ?? input.fxRate ?? 100_000_000,
          item.expectedDate ?? null,
          item.remark ?? null,
          now,
          now,
        )
        .run();
    }

    return poId;
  }

  async findPurchaseOrderById(id: number): Promise<{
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

    return {
      order,
      items: itemsRes.results ?? [],
      logisticsBatches: logisticsRes.results ?? [],
      goodsReceipts: receiptsRes.results ?? [],
    };
  }

  async listPurchaseOrders(filters: PurchaseOrderQuery): Promise<{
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

    return {
      items: res.results ?? [],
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
    const receiptNo = await this.generateReceiptNo();

    const po = await this.db
      .prepare(`SELECT status FROM purchase_order WHERE id = ?`)
      .bind(input.purchaseOrderId)
      .first<{ status: string }>();
    if (!po || po.status !== 'ordered') {
      throw new Error('采购单未处于已下单状态，无法收货');
    }

    const grRes = await this.db
      .prepare(
        `INSERT INTO goods_receipt (
          receipt_no, purchase_order_id, logistics_batch_id, receipt_date,
          status, received_by_account_id, remark, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'draft', ?, ?, 1, ?, ?)
        RETURNING id`,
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
      )
      .first<{ id: number }>();

    const grId = grRes!.id;

    for (const item of input.items) {
      await this.db
        .prepare(
          `INSERT INTO goods_receipt_item (
            goods_receipt_id, purchase_order_item_id, quantity, quality_status,
            inventory_mode, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          grId,
          item.purchaseOrderItemId,
          item.quantity,
          item.qualityStatus,
          item.inventoryMode,
          now,
          now,
        )
        .run();
    }

    return grId;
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

    if (!gr) throw new Error('收货单不存在');
    if (gr.status !== 'draft') throw new Error('收货单不是草稿状态，不可重复确认');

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
      .all<any>();

    const receiptItems = items.results ?? [];

    for (const item of receiptItems) {
      // 校验剩余未收数量
      const receivedAgg = await this.db
        .prepare(
          `SELECT COALESCE(SUM(gri.quantity), 0) AS total_received
          FROM goods_receipt_item gri
          JOIN goods_receipt g ON g.id = gri.goods_receipt_id
          WHERE gri.purchase_order_item_id = ? AND g.status = 'confirmed'`,
        )
        .bind(item.purchase_order_item_id)
        .first<{ total_received: number }>();

      const maxReceivable = item.ordered_quantity - item.cancelled_quantity - (receivedAgg?.total_received ?? 0);
      if (item.quantity > maxReceivable) {
        throw new Error(`明细 ${item.purchase_order_item_id} 收货数量 ${item.quantity} 超出剩余可收数量 ${maxReceivable}`);
      }

      const itemConfig = itemSerialsOrBatches.find(
        (b) => b.purchaseOrderItemId === item.purchase_order_item_id,
      );

      if (item.inventory_mode === 'serial') {
        const serials = itemConfig?.serialNos ?? [];
        if (serials.length !== item.quantity) {
          throw new Error(`序列号商品需要提供正好 ${item.quantity} 个序列号`);
        }

        for (const sn of serials) {
          const normSn = normalizeSerialNo(sn);
          // 检查重复
          const dup = await this.db
            .prepare(`SELECT id FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?`)
            .bind(item.brand, normSn)
            .first();
          if (dup) {
            throw new Error(`序列号 ${sn} 在品牌 ${item.brand} 下已存在`);
          }

          const itemRes = await this.db
            .prepare(
              `INSERT INTO inventory_item (
                product_id, brand, model, serial_no, normalized_serial_no,
                supplier_id, receipt_item_id, ownership, custody_status, intended_use,
                quality_status, row_version, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'company', 'company', 'sale', ?, 1, ?, ?)
              RETURNING id`,
            )
            .bind(
              item.product_id,
              item.brand,
              item.model,
              sn.trim(),
              normSn,
              gr.supplier_id,
              item.id,
              item.quality_status,
              now,
              now,
            )
            .first<{ id: number }>();

          const invItemId = itemRes!.id;

          // 记录库存流水
          await this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('receipt', ?, 1, 'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
            )
            .bind(invItemId, receiptId, actorId, now)
            .run();

          // 检查是否有在途采购分配，若有，转换一条为现货锁定
          const alloc = await this.db
            .prepare(
              `SELECT * FROM supply_allocation 
              WHERE purchase_order_item_id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'
              LIMIT 1`,
            )
            .bind(item.purchase_order_item_id)
            .first<any>();

          if (alloc && alloc.allocated_quantity >= 1) {
            if (alloc.allocated_quantity === 1) {
              await this.db
                .prepare(
                  `UPDATE supply_allocation 
                  SET allocation_source_type = 'on_hand_item', inventory_item_id = ?, purchase_order_item_id = NULL, updated_at = ?
                  WHERE id = ?`,
                )
                .bind(invItemId, now, alloc.id)
                .run();

              await this.db
                .prepare(
                  `INSERT INTO supply_allocation_event (
                    supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                  ) VALUES (?, 'converted_to_on_hand', 1, '采购收货自动转现货锁定', ?, ?)`,
                )
                .bind(alloc.id, actorId, now)
                .run();
            } else {
              // 拆分
              await this.db
                .prepare(`UPDATE supply_allocation SET allocated_quantity = allocated_quantity - 1, updated_at = ? WHERE id = ?`)
                .bind(now, alloc.id)
                .run();

              const newAllocRes = await this.db
                .prepare(
                  `INSERT INTO supply_allocation (
                    contract_item_id, allocation_source_type, inventory_item_id, allocated_quantity, status, created_at, updated_at
                  ) VALUES (?, 'on_hand_item', ?, 1, 'active', ?, ?)
                  RETURNING id`,
                )
                .bind(alloc.contract_item_id, invItemId, now, now)
                .first<{ id: number }>();

              await this.db
                .prepare(
                  `INSERT INTO supply_allocation_event (
                    supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                  ) VALUES (?, 'converted_to_on_hand', 1, '采购收货自动转现货锁定', ?, ?)`,
                )
                .bind(newAllocRes!.id, actorId, now)
                .run();
            }
          }
        }
      } else {
        // batch 模式
        const batchNo = itemConfig?.batchNo?.trim() || `BATCH-PO-${gr.purchase_order_id}-${item.id}`;
        let batch = await this.db
          .prepare(`SELECT * FROM inventory_batch WHERE batch_no = ?`)
          .bind(batchNo)
          .first<any>();

        let batchId: number;
        if (batch) {
          batchId = batch.id;
          await this.db
            .prepare(
              `UPDATE inventory_batch 
              SET on_hand_quantity = on_hand_quantity + ?, updated_at = ?, row_version = row_version + 1
              WHERE id = ?`,
            )
            .bind(item.quantity, now, batchId)
            .run();
        } else {
          const batchRes = await this.db
            .prepare(
              `INSERT INTO inventory_batch (
                batch_no, product_id, supplier_id, receipt_item_id, on_hand_quantity,
                allocated_quantity, ownership, custody_status, intended_use, quality_status,
                row_version, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, 0, 'company', 'company', 'sale', ?, 1, ?, ?)
              RETURNING id`,
            )
            .bind(batchNo, item.product_id, gr.supplier_id, item.id, item.quantity, item.quality_status, now, now)
            .first<{ id: number }>();
          batchId = batchRes!.id;
        }

        // 记录流水
        await this.db
          .prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_batch_id, quantity, from_custody_status,
              to_custody_status, reference_type, reference_id, created_by_account_id, created_at
            ) VALUES ('receipt', ?, ?, 'supplier', 'company', 'goods_receipt', ?, ?, ?)`,
          )
          .bind(batchId, item.quantity, receiptId, actorId, now)
          .run();

        // 采购分配转批次现货分配
        const alloc = await this.db
          .prepare(
            `SELECT * FROM supply_allocation 
            WHERE purchase_order_item_id = ? AND status = 'active' AND allocation_source_type = 'purchase_item'
            LIMIT 1`,
          )
          .bind(item.purchase_order_item_id)
          .first<any>();

        if (alloc) {
          const qtyToConvert = Math.min(alloc.allocated_quantity, item.quantity);
          if (qtyToConvert === alloc.allocated_quantity) {
            await this.db
              .prepare(
                `UPDATE supply_allocation 
                SET allocation_source_type = 'on_hand_batch', inventory_batch_id = ?, purchase_order_item_id = NULL, updated_at = ?
                WHERE id = ?`,
              )
              .bind(batchId, now, alloc.id)
              .run();

            // 增加批次 allocated_quantity
            await this.db
              .prepare(`UPDATE inventory_batch SET allocated_quantity = allocated_quantity + ? WHERE id = ?`)
              .bind(qtyToConvert, batchId)
              .run();

            await this.db
              .prepare(
                `INSERT INTO supply_allocation_event (
                  supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
                ) VALUES (?, 'converted_to_on_hand', ?, '采购收货自动转现货批次锁定', ?, ?)`,
              )
              .bind(alloc.id, qtyToConvert, actorId, now)
              .run();
          }
        }
      }
    }

    // 更新收货单状态为 confirmed
    await this.db
      .prepare(
        `UPDATE goods_receipt 
        SET status = 'confirmed', row_version = row_version + 1, updated_at = ?
        WHERE id = ?`,
      )
      .bind(now, receiptId)
      .run();

    // 检查采购单是否已全部收齐
    const unfulfilledItems = await this.db
      .prepare(
        `SELECT 
          poi.id, 
          (poi.ordered_quantity - poi.cancelled_quantity) AS net_ordered,
          COALESCE(SUM(gri.quantity), 0) AS total_received
        FROM purchase_order_item poi
        LEFT JOIN goods_receipt_item gri ON gri.purchase_order_item_id = poi.id
        LEFT JOIN goods_receipt gr ON gr.id = gri.goods_receipt_id AND gr.status = 'confirmed'
        WHERE poi.purchase_order_id = ?
        GROUP BY poi.id
        HAVING net_ordered > total_received`,
      )
      .bind(gr.purchase_order_id)
      .all();

    if ((unfulfilledItems.results ?? []).length === 0) {
      await this.db
        .prepare(`UPDATE purchase_order SET status = 'closed', updated_at = ? WHERE id = ?`)
        .bind(now, gr.purchase_order_id)
        .run();
    }
  }
}

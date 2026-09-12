import { beijingToday } from '@ruiding/shared';
import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryOrderQuery,
  ReceiveDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  ShipDeliveryOrderInput,
  UpdateDeliveryOrderInput,
} from '@ruiding/shared';

export interface DeliveryOrderRow {
  id: number;
  delivery_no: string;
  contract_id: number;
  contract_no?: string;
  contract_title?: string;
  status: string;
  shipped_date: string | null;
  carrier_name: string | null;
  tracking_no: string | null;
  recipient_name: string | null;
  recipient_phone: string | null;
  shipping_address: string | null;
  is_direct_ship: number;
  direct_purchase_order_id: number | null;
  remark: string | null;
  legacy_shipment_id: number | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface DeliveryItemDetailRow {
  id: number;
  delivery_order_id: number;
  contract_item_id: number;
  contract_item_seq?: number;
  brand_snapshot?: string;
  model_snapshot?: string;
  description?: string;
  inventory_item_id: number | null;
  serial_no?: string | null;
  inventory_batch_id: number | null;
  batch_no?: string | null;
  target_asset_id: number | null;
  quantity: number;
  received_quantity: number;
  created_at: string;
  updated_at: string;
}

export class DeliveryRepository {
  constructor(private readonly db: D1Database) {}

  private async generateDeliveryNo(): Promise<string> {
    const today = beijingToday().replace(/-/g, '').slice(2);
    const prefix = `DO${today}`;
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM delivery_order WHERE delivery_no LIKE ?`)
      .bind(`${prefix}%`)
      .first<{ c: number }>();
    const nextSeq = (countRes?.c ?? 0) + 1;
    return `${prefix}${String(nextSeq).padStart(3, '0')}`;
  }

  async listDeliveryOrders(
    query: DeliveryOrderQuery,
  ): Promise<{ items: DeliveryOrderRow[]; total: number }> {
    let whereClause = 'WHERE do.archived_at IS NULL';
    const binds: any[] = [];

    if (query.contractId) {
      whereClause += ' AND do.contract_id = ?';
      binds.push(query.contractId);
    }
    if (query.status) {
      whereClause += ' AND do.status = ?';
      binds.push(query.status);
    }
    if (query.q) {
      whereClause += ' AND (do.delivery_no LIKE ? OR do.tracking_no LIKE ? OR do.recipient_name LIKE ?)';
      const term = `%${query.q}%`;
      binds.push(term, term, term);
    }

    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM delivery_order do ${whereClause}`)
      .bind(...binds)
      .first<{ c: number }>();
    const total = countRes?.c ?? 0;

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const offset = (page - 1) * pageSize;

    const listSql = `
      SELECT 
        do.*,
        c.contract_no,
        c.title AS contract_title
      FROM delivery_order do
      LEFT JOIN contract c ON c.id = do.contract_id
      ${whereClause}
      ORDER BY do.id DESC
      LIMIT ? OFFSET ?
    `;

    const items = await this.db
      .prepare(listSql)
      .bind(...binds, pageSize, offset)
      .all<DeliveryOrderRow>();

    return { items: items.results ?? [], total };
  }

  async getDeliveryOrder(id: number): Promise<{
    order: DeliveryOrderRow;
    items: DeliveryItemDetailRow[];
    receipts: Array<{
      id: number;
      receipt_date: string;
      recipient_sign_name: string | null;
      notes: string | null;
      created_by_account_name?: string;
      created_at: string;
      items: Array<{ delivery_item_id: number; received_quantity: number }>;
    }>;
    reversal: { reason: string; reversed_by_account_name?: string; created_at: string } | null;
  } | null> {
    const orderRes = await this.db
      .prepare(
        `SELECT 
          do.*,
          c.contract_no,
          c.title AS contract_title
        FROM delivery_order do
        LEFT JOIN contract c ON c.id = do.contract_id
        WHERE do.id = ? AND do.archived_at IS NULL`,
      )
      .bind(id)
      .first<DeliveryOrderRow>();

    if (!orderRes) return null;

    const itemsRes = await this.db
      .prepare(
        `SELECT 
          di.*,
          ci.seq_no AS contract_item_seq,
          ci.brand_snapshot,
          ci.model_snapshot,
          ci.description,
          ii.serial_no,
          ib.batch_no,
          COALESCE((
            SELECT SUM(dri.received_quantity)
            FROM delivery_receipt_item dri
            WHERE dri.delivery_item_id = di.id
          ), 0) AS received_quantity
        FROM delivery_item di
        LEFT JOIN contract_item ci ON ci.id = di.contract_item_id
        LEFT JOIN inventory_item ii ON ii.id = di.inventory_item_id
        LEFT JOIN inventory_batch ib ON ib.id = di.inventory_batch_id
        WHERE di.delivery_order_id = ?
        ORDER BY di.id ASC`,
      )
      .bind(id)
      .all<DeliveryItemDetailRow>();

    const receiptsRes = await this.db
      .prepare(
        `SELECT 
          dr.id,
          dr.receipt_date,
          dr.recipient_sign_name,
          dr.notes,
          dr.created_at,
          a.name AS created_by_account_name
        FROM delivery_receipt dr
        LEFT JOIN account a ON a.id = dr.created_by_account_id
        WHERE dr.delivery_order_id = ?
        ORDER BY dr.id ASC`,
      )
      .bind(id)
      .all<any>();

    const receipts = [];
    for (const r of receiptsRes.results ?? []) {
      const rItems = await this.db
        .prepare(
          `SELECT delivery_item_id, received_quantity
          FROM delivery_receipt_item
          WHERE delivery_receipt_id = ?`,
        )
        .bind(r.id)
        .all<{ delivery_item_id: number; received_quantity: number }>();
      receipts.push({
        ...r,
        items: rItems.results ?? [],
      });
    }

    const reversalRes = await this.db
      .prepare(
        `SELECT 
          dr.reason,
          dr.created_at,
          a.name AS reversed_by_account_name
        FROM delivery_reversal dr
        LEFT JOIN account a ON a.id = dr.reversed_by_account_id
        WHERE dr.delivery_order_id = ?`,
      )
      .bind(id)
      .first<any>();

    return {
      order: orderRes,
      items: itemsRes.results ?? [],
      receipts,
      reversal: reversalRes ?? null,
    };
  }

  async createDeliveryOrder(
    input: CreateDeliveryOrderInput,
    creatorAccountId: number,
  ): Promise<{ id: number; deliveryNo: string }> {
    const now = new Date().toISOString();
    const deliveryNo = await this.generateDeliveryNo();

    const doRes = await this.db
      .prepare(
        `INSERT INTO delivery_order (
          delivery_no, contract_id, status, carrier_name, tracking_no,
          recipient_name, recipient_phone, shipping_address, is_direct_ship,
          direct_purchase_order_id, remark, row_version, created_at, updated_at
        ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        RETURNING id`,
      )
      .bind(
        deliveryNo,
        input.contractId,
        input.carrierName ?? null,
        input.trackingNo ?? null,
        input.recipientName ?? null,
        input.recipientPhone ?? null,
        input.shippingAddress ?? null,
        input.isDirectShip ? 1 : 0,
        input.directPurchaseOrderId ?? null,
        input.remark ?? null,
        now,
        now,
      )
      .first<{ id: number }>();

    if (!doRes) throw new Error('创建交付单失败');
    const deliveryOrderId = doRes.id;

    for (const item of input.items) {
      await this.db
        .prepare(
          `INSERT INTO delivery_item (
            delivery_order_id, contract_item_id, inventory_item_id,
            inventory_batch_id, target_asset_id, quantity, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          deliveryOrderId,
          item.contractItemId,
          item.inventoryItemId ?? null,
          item.inventoryBatchId ?? null,
          item.targetAssetId ?? null,
          item.quantity,
          now,
          now,
        )
        .run();
    }

    return { id: deliveryOrderId, deliveryNo };
  }

  async updateDeliveryOrder(
    id: number,
    input: UpdateDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<boolean> {
    const existing = await this.db
      .prepare(`SELECT status, row_version FROM delivery_order WHERE id = ?`)
      .bind(id)
      .first<{ status: string; row_version: number }>();

    if (!existing) throw new Error('交付单不存在');
    if (existing.status !== 'draft' && existing.status !== 'ready') {
      throw new Error(`交付单当前状态为 ${existing.status}，不可修改`);
    }
    if (existing.row_version !== input.rowVersion) {
      throw new Error('数据已被他人修改，请刷新后重试');
    }

    const now = new Date().toISOString();
    const updateRes = await this.db
      .prepare(
        `UPDATE delivery_order
        SET carrier_name = COALESCE(?, carrier_name),
            tracking_no = COALESCE(?, tracking_no),
            recipient_name = COALESCE(?, recipient_name),
            recipient_phone = COALESCE(?, recipient_phone),
            shipping_address = COALESCE(?, shipping_address),
            remark = COALESCE(?, remark),
            row_version = row_version + 1,
            updated_at = ?
        WHERE id = ? AND row_version = ?`,
      )
      .bind(
        input.carrierName ?? null,
        input.trackingNo ?? null,
        input.recipientName ?? null,
        input.recipientPhone ?? null,
        input.shippingAddress ?? null,
        input.remark ?? null,
        now,
        id,
        input.rowVersion,
      )
      .run();

    if (updateRes.meta.changes === 0) {
      throw new Error('更新交付单冲突，请刷新后重试');
    }

    if (input.items && input.items.length > 0) {
      // 重新设置明细
      await this.db.prepare(`DELETE FROM delivery_item WHERE delivery_order_id = ?`).bind(id).run();
      for (const item of input.items) {
        await this.db
          .prepare(
            `INSERT INTO delivery_item (
              delivery_order_id, contract_item_id, inventory_item_id,
              inventory_batch_id, target_asset_id, quantity, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            item.contractItemId,
            item.inventoryItemId ?? null,
            item.inventoryBatchId ?? null,
            item.targetAssetId ?? null,
            item.quantity,
            now,
            now,
          )
          .run();
      }
    }

    return true;
  }

  async shipDeliveryOrder(
    id: number,
    input: ShipDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<boolean> {
    const doRow = await this.db
      .prepare(
        `SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`,
      )
      .bind(id)
      .first<DeliveryOrderRow>();

    if (!doRow) throw new Error('交付单不存在');
    if (doRow.status !== 'draft' && doRow.status !== 'ready') {
      throw new Error(`交付单当前状态为 ${doRow.status}，不可发货`);
    }
    if (doRow.row_version !== input.rowVersion) {
      throw new Error('数据已被他人修改，请刷新后重试');
    }

    const items = await this.db
      .prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ?`)
      .bind(id)
      .all<any>();

    const itemsList = items.results ?? [];
    if (itemsList.length === 0) {
      throw new Error('交付单无明细，无法发货');
    }

    const now = new Date().toISOString();
    const batchStatements: any[] = [];

    for (const it of itemsList) {
      if (it.inventory_item_id) {
        // 序列号实物发货
        const invItem = await this.db
          .prepare(`SELECT * FROM inventory_item WHERE id = ?`)
          .bind(it.inventory_item_id)
          .first<any>();

        if (!invItem) {
          throw new Error(`设备实物 #${it.inventory_item_id} 不存在`);
        }
        if (invItem.quality_status !== 'qualified') {
          throw new Error(`设备 [${invItem.serial_no}] 品质为 ${invItem.quality_status}，不可发货出库`);
        }
        if (invItem.custody_status !== 'company' && !doRow.is_direct_ship) {
          throw new Error(`设备 [${invItem.serial_no}] 不在公司库存(${invItem.custody_status})，不可出库`);
        }

        // 1. 更新库存状态
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'customer',
                  intended_use = 'sale',
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
            )
            .bind(now, it.inventory_item_id),
        );

        // 2. 消耗/核销 supply_allocation
        const alloc = await this.db
          .prepare(
            `SELECT id FROM supply_allocation
            WHERE inventory_item_id = ? AND contract_item_id = ? AND status = 'active'`,
          )
          .bind(it.inventory_item_id, it.contract_item_id)
          .first<{ id: number }>();

        if (alloc) {
          batchStatements.push(
            this.db
              .prepare(
                `UPDATE supply_allocation
                SET status = 'consumed', updated_at = ?
                WHERE id = ?`,
              )
              .bind(now, alloc.id),
          );
          batchStatements.push(
            this.db
              .prepare(
                `INSERT INTO supply_allocation_event (
                  supply_allocation_id, event_type, quantity_delta, notes, created_by_account_id, created_at
                ) VALUES (?, 'consumed', 1, '交付发货出库消耗', ?, ?)`,
              )
              .bind(alloc.id, actorAccountId, now),
          );
        }

        // 3. 写入出库库存流水
        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('issue', ?, 1, ?, 'customer', 'delivery_order', ?, ?, ?)`,
            )
            .bind(it.inventory_item_id, invItem.custody_status, id, actorAccountId, now),
        );

        // 4. 绑定 asset 占位并记录生命周期
        let targetAssetId = it.target_asset_id;
        if (!targetAssetId) {
          // 查找该合同明细对应的空序列号 planned asset
          const plannedAsset = await this.db
            .prepare(
              `SELECT id FROM asset
              WHERE contract_item_id = ? AND (serial_no IS NULL OR serial_no = '') AND lifecycle_status = 'planned'
              ORDER BY id ASC LIMIT 1`,
            )
            .bind(it.contract_item_id)
            .first<{ id: number }>();
          if (plannedAsset) {
            targetAssetId = plannedAsset.id;
          }
        }

        if (targetAssetId) {
          batchStatements.push(
            this.db
              .prepare(
                `UPDATE asset
                SET serial_no = ?,
                    serial_no_normalized = ?,
                    lifecycle_status = 'active',
                    delivery_date = ?,
                    row_version = row_version + 1,
                    updated_at = ?
                WHERE id = ?`,
              )
              .bind(invItem.serial_no, invItem.normalized_serial_no, input.shippedDate, now, targetAssetId),
          );
          batchStatements.push(
            this.db
              .prepare(
                `INSERT INTO asset_history (
                  asset_id, event_type, event_date, from_status, to_status, description, created_by_account_id, created_at
                ) VALUES (?, 'delivery', ?, 'planned', 'active', '销售发货出库绑定序列号', ?, ?)`,
              )
              .bind(targetAssetId, input.shippedDate, actorAccountId, now),
          );
          batchStatements.push(
            this.db
              .prepare(
                `INSERT INTO asset_inventory_item_link (
                  asset_id, inventory_item_id, is_active, linked_at, created_at
                ) VALUES (?, ?, 1, ?, ?)`,
              )
              .bind(targetAssetId, it.inventory_item_id, now, now),
          );
          batchStatements.push(
            this.db
              .prepare(`UPDATE delivery_item SET target_asset_id = ?, updated_at = ? WHERE id = ?`)
              .bind(targetAssetId, now, it.id),
          );
        }
      } else if (it.inventory_batch_id) {
        // 批次库存发货
        const invBatch = await this.db
          .prepare(`SELECT * FROM inventory_batch WHERE id = ?`)
          .bind(it.inventory_batch_id)
          .first<any>();

        if (!invBatch) {
          throw new Error(`批次 #${it.inventory_batch_id} 不存在`);
        }
        if (invBatch.quantity_on_hand < it.quantity) {
          throw new Error(`批次 [${invBatch.batch_no}] 可用库存不足（剩余 ${invBatch.quantity_on_hand}，需要 ${it.quantity}）`);
        }

        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_batch
              SET quantity_on_hand = quantity_on_hand - ?,
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ? AND quantity_on_hand >= ?`,
            )
            .bind(it.quantity, now, it.inventory_batch_id, it.quantity),
        );

        // 消耗 allocation
        const alloc = await this.db
          .prepare(
            `SELECT id, allocated_quantity FROM supply_allocation
            WHERE inventory_batch_id = ? AND contract_item_id = ? AND status = 'active'`,
          )
          .bind(it.inventory_batch_id, it.contract_item_id)
          .first<{ id: number; allocated_quantity: number }>();

        if (alloc) {
          if (alloc.allocated_quantity <= it.quantity) {
            batchStatements.push(
              this.db
                .prepare(`UPDATE supply_allocation SET status = 'consumed', updated_at = ? WHERE id = ?`)
                .bind(now, alloc.id),
            );
          } else {
            batchStatements.push(
              this.db
                .prepare(`UPDATE supply_allocation SET allocated_quantity = allocated_quantity - ?, updated_at = ? WHERE id = ?`)
                .bind(it.quantity, now, alloc.id),
            );
          }
          batchStatements.push(
            this.db
              .prepare(
                `INSERT INTO supply_allocation_event (
                  supply_allocation_id, event_type, quantity_delta, notes, created_by_account_id, created_at
                ) VALUES (?, 'consumed', ?, '交付发货出库消耗', ?, ?)`,
              )
              .bind(alloc.id, it.quantity, actorAccountId, now),
          );
        }

        // 写入库存流水
        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_batch_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('issue', ?, ?, 'company', 'customer', 'delivery_order', ?, ?, ?)`,
            )
            .bind(it.inventory_batch_id, it.quantity, id, actorAccountId, now),
        );
      }
    }

    // 5. 更新交付单自身
    batchStatements.push(
      this.db
        .prepare(
          `UPDATE delivery_order
          SET status = 'shipped',
              shipped_date = ?,
              carrier_name = COALESCE(?, carrier_name),
              tracking_no = COALESCE(?, tracking_no),
              row_version = row_version + 1,
              updated_at = ?
          WHERE id = ? AND row_version = ?`,
        )
        .bind(
          input.shippedDate,
          input.carrierName ?? null,
          input.trackingNo ?? null,
          now,
          id,
          input.rowVersion,
        ),
    );

    // 6. 审计日志
    batchStatements.push(
      this.db
        .prepare(
          `INSERT INTO audit_log (
            account_id, action, entity_type, entity_id, after_json, request_id, created_at
          ) VALUES (?, 'delivery_order.shipped', 'delivery_order', ?, ?, 'system', ?)`,
        )
        .bind(
          actorAccountId,
          id,
          JSON.stringify({ deliveryOrderId: id, deliveryNo: doRow.delivery_no, shippedDate: input.shippedDate }),
          now,
        ),
    );

    await this.db.batch(batchStatements);
    return true;
  }

  async receiveDeliveryOrder(
    id: number,
    input: ReceiveDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<boolean> {
    const doRow = await this.db
      .prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id)
      .first<DeliveryOrderRow>();

    if (!doRow) throw new Error('交付单不存在');
    if (doRow.status !== 'shipped' && doRow.status !== 'delivered') {
      throw new Error(`交付单当前状态为 ${doRow.status}，未发货不可签收`);
    }

    const now = new Date().toISOString();
    const rcptRes = await this.db
      .prepare(
        `INSERT INTO delivery_receipt (
          delivery_order_id, receipt_date, recipient_sign_name, notes, created_by_account_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        id,
        input.receiptDate,
        input.recipientSignName ?? null,
        input.notes ?? null,
        actorAccountId,
        now,
      )
      .first<{ id: number }>();

    if (!rcptRes) throw new Error('创建签收记录失败');
    const receiptId = rcptRes.id;

    for (const it of input.items) {
      await this.db
        .prepare(
          `INSERT INTO delivery_receipt_item (
            delivery_receipt_id, delivery_item_id, received_quantity, created_at
          ) VALUES (?, ?, ?, ?)`,
        )
        .bind(receiptId, it.deliveryItemId, it.receivedQuantity, now)
        .run();

      // 联动验收与保修
      const delItem = await this.db
        .prepare(`SELECT target_asset_id FROM delivery_item WHERE id = ?`)
        .bind(it.deliveryItemId)
        .first<{ target_asset_id: number | null }>();

      if (delItem?.target_asset_id) {
        await this.db
          .prepare(
            `UPDATE asset
            SET acceptance_date = COALESCE(acceptance_date, ?),
                updated_at = ?
            WHERE id = ?`,
          )
          .bind(input.receiptDate, now, delItem.target_asset_id)
          .run();

        await this.db
          .prepare(
            `INSERT INTO asset_history (
              asset_id, event_type, event_date, from_status, to_status, description, created_by_account_id, created_at
            ) VALUES (?, 'acceptance', ?, 'active', 'active', '客户签收验收', ?, ?)`,
          )
          .bind(delItem.target_asset_id, input.receiptDate, actorAccountId, now)
          .run();
      }
    }

    // 检查是否所有明细均已签收满额
    const allItems = await this.db
      .prepare(
        `SELECT 
          di.id,
          di.quantity,
          COALESCE(SUM(dri.received_quantity), 0) AS total_received
        FROM delivery_item di
        LEFT JOIN delivery_receipt_item dri ON dri.delivery_item_id = di.id
        WHERE di.delivery_order_id = ?
        GROUP BY di.id`,
      )
      .bind(id)
      .all<{ id: number; quantity: number; total_received: number }>();

    const allFulfilled = (allItems.results ?? []).every((it) => it.total_received >= it.quantity);
    if (allFulfilled && doRow.status !== 'delivered') {
      await this.db
        .prepare(
          `UPDATE delivery_order
          SET status = 'delivered', row_version = row_version + 1, updated_at = ?
          WHERE id = ?`,
        )
        .bind(now, id)
        .run();
    }

    // 审计
    await this.db
      .prepare(
        `INSERT INTO audit_log (
          account_id, action, entity_type, entity_id, after_json, request_id, created_at
        ) VALUES (?, 'delivery_order.received', 'delivery_order', ?, ?, 'system', ?)`,
      )
      .bind(
        actorAccountId,
        id,
        JSON.stringify({ deliveryOrderId: id, receiptId, receiptDate: input.receiptDate }),
        now,
      )
      .run();

    return true;
  }

  async cancelDeliveryOrder(
    id: number,
    input: CancelDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<boolean> {
    const doRow = await this.db
      .prepare(`SELECT status, row_version FROM delivery_order WHERE id = ?`)
      .bind(id)
      .first<{ status: string; row_version: number }>();

    if (!doRow) throw new Error('交付单不存在');
    if (doRow.status !== 'draft' && doRow.status !== 'ready') {
      throw new Error(`交付单状态为 ${doRow.status}，仅草稿或待发货可取消`);
    }
    if (doRow.row_version !== input.rowVersion) {
      throw new Error('数据已被修改，请刷新后重试');
    }

    const now = new Date().toISOString();
    await this.db
      .prepare(
        `UPDATE delivery_order
        SET status = 'cancelled',
            remark = COALESCE(remark || '; ' || ?, ?),
            row_version = row_version + 1,
            updated_at = ?
        WHERE id = ? AND row_version = ?`,
      )
      .bind(input.reason, input.reason, now, id, input.rowVersion)
      .run();

    await this.db
      .prepare(
        `INSERT INTO audit_log (
          account_id, action, entity_type, entity_id, reason, request_id, created_at
        ) VALUES (?, 'delivery_order.cancelled', 'delivery_order', ?, ?, 'system', ?)`,
      )
      .bind(actorAccountId, id, input.reason, now)
      .run();

    return true;
  }

  async reverseDeliveryOrder(
    id: number,
    input: ReverseDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<boolean> {
    const doRow = await this.db
      .prepare(`SELECT * FROM delivery_order WHERE id = ?`)
      .bind(id)
      .first<DeliveryOrderRow>();

    if (!doRow) throw new Error('交付单不存在');
    if (doRow.status !== 'shipped') {
      throw new Error(`交付单当前状态为 ${doRow.status}，仅已发货单据可执行误录冲销`);
    }
    if (doRow.row_version !== input.rowVersion) {
      throw new Error('数据已被修改，请刷新后重试');
    }

    // 检查是否有签收记录
    const rcptCount = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM delivery_receipt WHERE delivery_order_id = ?`)
      .bind(id)
      .first<{ c: number }>();
    if ((rcptCount?.c ?? 0) > 0) {
      throw new Error('该发货单已有签收记录，不可直接冲销，请走销售退回流程');
    }

    const items = await this.db
      .prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ?`)
      .bind(id)
      .all<any>();

    const now = new Date().toISOString();
    const batchStatements: any[] = [];

    for (const it of items.results ?? []) {
      if (it.inventory_item_id) {
        // 还原实物库存
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = 'company',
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
              ) VALUES ('reversal', ?, 1, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
            )
            .bind(it.inventory_item_id, id, actorAccountId, now),
        );

        if (it.target_asset_id) {
          batchStatements.push(
            this.db
              .prepare(
                `UPDATE asset
                SET serial_no = NULL,
                    serial_no_normalized = NULL,
                    lifecycle_status = 'planned',
                    delivery_date = NULL,
                    row_version = row_version + 1,
                    updated_at = ?
                WHERE id = ?`,
              )
              .bind(now, it.target_asset_id),
          );
          batchStatements.push(
            this.db
              .prepare(
                `INSERT INTO asset_history (
                  asset_id, event_type, event_date, from_status, to_status, description, created_by_account_id, created_at
                ) VALUES (?, 'correction', ?, 'active', 'planned', '发货冲销解绑序列号', ?, ?)`,
              )
              .bind(it.target_asset_id, now.slice(0, 10), actorAccountId, now),
          );
          batchStatements.push(
            this.db
              .prepare(
                `UPDATE asset_inventory_item_link
                SET is_active = 0, unlinked_at = ?
                WHERE asset_id = ? AND inventory_item_id = ? AND is_active = 1`,
              )
              .bind(now, it.target_asset_id, it.inventory_item_id),
          );
        }
      } else if (it.inventory_batch_id) {
        // 还原批次库存
        batchStatements.push(
          this.db
            .prepare(
              `UPDATE inventory_batch
              SET quantity_on_hand = quantity_on_hand + ?,
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
            )
            .bind(it.quantity, now, it.inventory_batch_id),
        );
        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_batch_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('reversal', ?, ?, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
            )
            .bind(it.inventory_batch_id, it.quantity, id, actorAccountId, now),
        );
      }
    }

    // 记录冲销表
    batchStatements.push(
      this.db
        .prepare(
          `INSERT INTO delivery_reversal (delivery_order_id, reason, reversed_by_account_id, created_at)
          VALUES (?, ?, ?, ?)`,
        )
        .bind(id, input.reason, actorAccountId, now),
    );

    // 更新交付单状态
    batchStatements.push(
      this.db
        .prepare(
          `UPDATE delivery_order
          SET status = 'reversed', row_version = row_version + 1, updated_at = ?
          WHERE id = ? AND row_version = ?`,
        )
        .bind(now, id, input.rowVersion),
    );

    // 审计
    batchStatements.push(
      this.db
        .prepare(
          `INSERT INTO audit_log (
            account_id, action, entity_type, entity_id, reason, request_id, created_at
          ) VALUES (?, 'delivery_order.reversed', 'delivery_order', ?, ?, 'system', ?)`,
        )
        .bind(actorAccountId, id, input.reason, now),
    );

    await this.db.batch(batchStatements);
    return true;
  }
}

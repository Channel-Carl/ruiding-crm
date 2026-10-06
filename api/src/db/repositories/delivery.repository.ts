import { escapeLike } from '../../lib/query';
import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryContractOption,
  DeliveryItemInput,
  DeliveryOrderQuery,
  ReceiveDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  UpdateDeliveryOrderInput,
} from '@ruiding/shared';
import { beijingToday } from '@ruiding/shared';
import { normalizeSerial } from '../../lib/asset-normalize';
import { autoLockStockForContract } from '../../lib/allocation-sql';
import { AppError } from '../../lib/errors';
import { fulfillmentMode } from '../../lib/fulfillment-mode';
import {
  CONTRACT_ITEM_REMAINING_QTY_SQL,
  CONTRACT_ITEM_SHIPPED_QTY_SQL,
} from '../../lib/delivery-sql';
import { isUniqueConstraintFailure, runGuardedBatch } from '../transaction/guarded-batch';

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
  cost_cents?: number;
  created_at: string;
  updated_at: string;
}

type ContractRow = { id: number; status: string; row_version: number; archived_at: string | null };
type ContractItemRow = {
  id: number;
  contract_id: number;
  product_id: number | null;
  brand_snapshot: string;
  model_snapshot: string;
  description: string;
  quantity: number;
  remaining_quantity: number;
  creates_customer_asset: number | null;
  inventory_mode: string | null;
};
type ActionReplay = { entityId: number; payload: unknown };

/** 数量批次出库计划：单个批次要扣减的在手量与锁定占用，以及需要按量核销的分配行。 */
interface BatchDeduction {
  batchId: number;
  quantity: number;
  lockedQuantity: number;
  allocations: Array<{ id: number; quantity: number }>;
}

export class DeliveryRepository {
  constructor(private readonly db: D1Database) {}

  private async generateDeliveryNo(): Promise<string> {
    const prefix = `DO${beijingToday().replace(/-/g, '').slice(2)}`;
    const row = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM delivery_order WHERE delivery_no LIKE ?`)
      .bind(`${prefix}%`)
      .first<{ c: number }>();
    return `${prefix}${String((row?.c ?? 0) + 1).padStart(3, '0')}`;
  }

  private actionGuard(input: {
    actorAccountId: number;
    action: string;
    entityIdSql?: string;
    entityIdParams?: unknown[];
    conditions: string[];
    conditionParams: unknown[];
    requestId: string;
    after: unknown;
    reason?: string | null;
    now: string;
  }): D1PreparedStatement {
    const entityIdSql = input.entityIdSql ?? '?';
    return this.db
      .prepare(
        `INSERT INTO audit_log (
          account_id, action, entity_type, entity_id, before_json, after_json,
          reason, request_id, ip_hash, created_at
        ) SELECT ?, CASE WHEN ${input.conditions.map((condition) => `(${condition})`).join(' AND ')}
          THEN ? ELSE NULL END, 'delivery_order', ${entityIdSql}, NULL, ?, ?, ?, NULL, ?`,
      )
      .bind(
        input.actorAccountId,
        ...input.conditionParams,
        input.action,
        ...(input.entityIdParams ?? []),
        JSON.stringify(input.after),
        input.reason ?? null,
        input.requestId,
        input.now,
      );
  }

  private async findReplay(action: string, idempotencyKey: string): Promise<ActionReplay | null> {
    const row = await this.db
      .prepare(
        `SELECT entity_id, after_json FROM audit_log
         WHERE action = ? AND request_id = ? ORDER BY id DESC LIMIT 1`,
      )
      .bind(action, idempotencyKey)
      .first<{ entity_id: number | null; after_json: string | null }>();
    if (!row?.entity_id) return null;
    let payload: unknown = null;
    try {
      payload = row.after_json ? JSON.parse(row.after_json) : null;
    } catch {
      payload = null;
    }
    return { entityId: row.entity_id, payload };
  }

  private assertReplay(replay: ActionReplay, entityId: number | null, signature: string): void {
    const stored = replay.payload as { signature?: string } | null;
    if ((entityId === null || replay.entityId === entityId) && stored?.signature === signature) return;
    throw new AppError(
      'DELIVERY_DISPATCH_CONFLICT',
      '该幂等键已用于另一笔或不同内容的交付操作，请刷新后重试',
    );
  }

  private async loadContract(contractId: number): Promise<ContractRow> {
    const contract = await this.db
      .prepare(`SELECT id, status, row_version, archived_at FROM contract WHERE id = ?`)
      .bind(contractId)
      .first<ContractRow>();
    if (!contract || contract.archived_at) throw new AppError('NOT_FOUND', '关联合同不存在或已归档');
    if (!['signed', 'performing'].includes(contract.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有已签署或执行中的合同可以新增发货记录');
    }
    return contract;
  }

  private async assertDirectPurchaseOrder(order: {
    contract_id: number;
    is_direct_ship: number;
    direct_purchase_order_id: number | null;
  }): Promise<void> {
    if (!order.is_direct_ship) {
      if (order.direct_purchase_order_id !== null) {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '非厂家直发记录不能关联直发采购单');
      }
      return;
    }
    if (!order.direct_purchase_order_id) {
      throw new AppError('DELIVERY_ITEM_MISMATCH', '厂家直发记录必须关联直发采购单');
    }
    const purchaseOrder = await this.db
      .prepare(
        `SELECT id FROM purchase_order
         WHERE id = ? AND is_direct_ship = 1 AND direct_contract_id = ?
           AND status IN ('ordered', 'closed') AND archived_at IS NULL`,
      )
      .bind(order.direct_purchase_order_id, order.contract_id)
      .first<{ id: number }>();
    if (!purchaseOrder) throw new AppError('DELIVERY_ITEM_MISMATCH', '直发采购单不属于当前合同或尚未下单');
  }

  async listDeliveryOrders(query: DeliveryOrderQuery): Promise<{ items: DeliveryOrderRow[]; total: number }> {
    let whereClause = 'WHERE do.archived_at IS NULL';
    const binds: unknown[] = [];
    if (query.contractId) { whereClause += ' AND do.contract_id = ?'; binds.push(query.contractId); }
    if (query.status) { whereClause += ' AND do.status = ?'; binds.push(query.status); }
    if (query.q) {
      whereClause += ` AND (do.delivery_no LIKE ? ESCAPE '\\' OR do.tracking_no LIKE ? ESCAPE '\\' OR do.recipient_name LIKE ? ESCAPE '\\')`;
      const term = `%${escapeLike(query.q)}%`;
      binds.push(term, term, term);
    }
    const totalRow = await this.db
      .prepare(`SELECT COUNT(*) AS c FROM delivery_order do ${whereClause}`)
      .bind(...binds)
      .first<{ c: number }>();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const result = await this.db
      .prepare(
        `SELECT do.*, c.contract_no, c.title AS contract_title
         FROM delivery_order do LEFT JOIN contract c ON c.id = do.contract_id
         ${whereClause} ORDER BY do.id DESC LIMIT ? OFFSET ?`,
      )
      .bind(...binds, pageSize, (page - 1) * pageSize)
      .all<DeliveryOrderRow>();
    return { items: result.results ?? [], total: totalRow?.c ?? 0 };
  }

  async getDeliveryOrder(id: number): Promise<{
    order: DeliveryOrderRow;
    items: DeliveryItemDetailRow[];
    receipts: Array<{
      id: number; receipt_date: string; recipient_sign_name: string | null; notes: string | null;
      created_by_account_name?: string; created_at: string;
      items: Array<{ delivery_item_id: number; received_quantity: number }>;
    }>;
    reversal: { reason: string; reversed_by_account_name?: string; created_at: string } | null;
  } | null> {
    const order = await this.db
      .prepare(
        `SELECT do.*, c.contract_no, c.title AS contract_title FROM delivery_order do
         LEFT JOIN contract c ON c.id = do.contract_id
         WHERE do.id = ? AND do.archived_at IS NULL`,
      )
      .bind(id)
      .first<DeliveryOrderRow>();
    if (!order) return null;
    const itemsResult = await this.db
      .prepare(
        `SELECT di.*,
                ci.seq_no AS contract_item_seq,
                ci.brand_snapshot,
                ci.model_snapshot,
                ci.description,
                COALESCE(ii.serial_no, a.serial_no) AS serial_no,
                ib.batch_no,
                COALESCE((SELECT SUM(dri.received_quantity) FROM delivery_receipt_item dri
                          WHERE dri.delivery_item_id = di.id), 0) AS received_quantity
         FROM delivery_item di
         LEFT JOIN contract_item ci ON ci.id = di.contract_item_id
         LEFT JOIN inventory_item ii ON ii.id = di.inventory_item_id
         LEFT JOIN asset a ON a.id = di.target_asset_id
         LEFT JOIN inventory_batch ib ON ib.id = di.inventory_batch_id
         WHERE di.delivery_order_id = ? ORDER BY di.id ASC`,
      )
      .bind(id)
      .all<DeliveryItemDetailRow>();
    const receiptRows = await this.db
      .prepare(
        `SELECT dr.id, dr.receipt_date, dr.recipient_sign_name, dr.notes, dr.created_at,
                a.display_name AS created_by_account_name
         FROM delivery_receipt dr LEFT JOIN account a ON a.id = dr.created_by_account_id
         WHERE dr.delivery_order_id = ? ORDER BY dr.id ASC`,
      )
      .bind(id)
      .all<{ id: number; receipt_date: string; recipient_sign_name: string | null; notes: string | null; created_at: string; created_by_account_name?: string }>();
    const receipts = [];
    for (const receipt of receiptRows.results ?? []) {
      const receiptItems = await this.db
        .prepare(`SELECT delivery_item_id, received_quantity FROM delivery_receipt_item WHERE delivery_receipt_id = ?`)
        .bind(receipt.id)
        .all<{ delivery_item_id: number; received_quantity: number }>();
      receipts.push({ ...receipt, items: receiptItems.results ?? [] });
    }
    const reversal = await this.db
      .prepare(
        `SELECT dr.reason, dr.created_at, a.display_name AS reversed_by_account_name
         FROM delivery_reversal dr LEFT JOIN account a ON a.id = dr.reversed_by_account_id
         WHERE dr.delivery_order_id = ?`,
      )
      .bind(id)
      .first<{ reason: string; reversed_by_account_name?: string; created_at: string }>();
    return { order, items: itemsResult.results ?? [], receipts, reversal: reversal ?? null };
  }

  async getDeliveryOptions(contractId: number): Promise<DeliveryContractOption[]> {
    await this.loadContract(contractId);
    const itemRows = await this.db
      .prepare(
        `SELECT
          ci.id AS contract_item_id,
          ci.seq_no,
          ci.product_id,
          ci.brand_snapshot,
          ci.model_snapshot,
          ci.description,
          ci.quantity AS contract_quantity,
          (${CONTRACT_ITEM_SHIPPED_QTY_SQL}) AS shipped_quantity,
          (${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remaining_quantity,
          COALESCE((
            SELECT SUM(sa.allocated_quantity)
            FROM supply_allocation sa
            WHERE sa.contract_item_id = ci.id AND sa.status = 'active'
          ), 0) AS locked_quantity,
          p.creates_customer_asset,
          p.inventory_mode
        FROM contract_item ci
        LEFT JOIN product p ON p.id = ci.product_id
        WHERE ci.contract_id = ?
        ORDER BY ci.seq_no ASC, ci.id ASC`,
      )
      .bind(contractId)
      .all<{
        contract_item_id: number;
        seq_no: number;
        product_id: number | null;
        brand_snapshot: string;
        model_snapshot: string;
        description: string;
        contract_quantity: number;
        shipped_quantity: number;
        remaining_quantity: number;
        locked_quantity: number;
        creates_customer_asset: number | null;
        inventory_mode: string | null;
      }>();

    const options: DeliveryContractOption[] = [];
    for (const item of itemRows.results ?? []) {
      // 数量批次（batch）与非库存品（none）按数量流转，不需要绑定序列号。
      const createsCustomerAsset =
        fulfillmentMode(item.inventory_mode, item.creates_customer_asset) === 'serial';
      let assets: Array<{
        id: number;
        serialNo: string;
        assetId?: number | null;
        inventoryItemId?: number | null;
        source?: 'asset' | 'inventory' | 'both';
        isLocked?: boolean;
        inboundDate?: string | null;
      }> = [];
      if (createsCustomerAsset) {
        // 1. 合同明细已有的未发货设备占位（已录入序列号）
        const assetRows = await this.db
          .prepare(
            `SELECT id, serial_no
             FROM asset
             WHERE contract_item_id = ?
               AND delivery_date IS NULL
               AND serial_no IS NOT NULL
               AND trim(serial_no) != ''
               AND archived_at IS NULL
             ORDER BY id ASC`,
          )
          .bind(item.contract_item_id)
          .all<{ id: number; serial_no: string }>();

        // 2. 库存台账中在库可用的实物设备（优先本合同已锁定的，以及未被任何有效分配或有效资产链接占用的）
        const invRows = item.product_id
          ? await this.db
              .prepare(
                `SELECT ii.id, ii.serial_no, ii.inbound_date,
                        CASE WHEN sa.id IS NOT NULL THEN 1 ELSE 0 END AS is_locked
                 FROM inventory_item ii
                 LEFT JOIN supply_allocation sa
                   ON sa.inventory_item_id = ii.id AND sa.status = 'active' AND sa.contract_item_id = ?
                 WHERE ii.product_id = ?
                   AND ii.custody_status = 'company'
                   AND ii.ownership = 'company'
                   AND ii.quality_status = 'qualified'
                   AND ii.archived_at IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM asset_inventory_item_link
                     WHERE inventory_item_id = ii.id AND is_active = 1
                   )
                   AND NOT EXISTS (
                     SELECT 1 FROM supply_allocation sa_other
                     WHERE sa_other.inventory_item_id = ii.id AND sa_other.status = 'active'
                       AND sa_other.contract_item_id != ?
                   )
                 ORDER BY (CASE WHEN sa.id IS NOT NULL THEN 0 ELSE 1 END) ASC,
                          COALESCE(ii.inbound_date, '9999-12-31') ASC,
                          ii.id ASC`,
              )
              .bind(item.contract_item_id, item.product_id, item.contract_item_id)
              .all<{ id: number; serial_no: string; inbound_date: string | null; is_locked: number }>()
          : await this.db
              .prepare(
                `SELECT ii.id, ii.serial_no, ii.inbound_date,
                        CASE WHEN sa.id IS NOT NULL THEN 1 ELSE 0 END AS is_locked
                 FROM inventory_item ii
                 LEFT JOIN supply_allocation sa
                   ON sa.inventory_item_id = ii.id AND sa.status = 'active' AND sa.contract_item_id = ?
                 WHERE ii.brand = ? AND ii.model = ?
                   AND ii.custody_status = 'company'
                   AND ii.ownership = 'company'
                   AND ii.quality_status = 'qualified'
                   AND ii.archived_at IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM asset_inventory_item_link
                     WHERE inventory_item_id = ii.id AND is_active = 1
                   )
                   AND NOT EXISTS (
                     SELECT 1 FROM supply_allocation sa_other
                     WHERE sa_other.inventory_item_id = ii.id AND sa_other.status = 'active'
                       AND sa_other.contract_item_id != ?
                   )
                 ORDER BY (CASE WHEN sa.id IS NOT NULL THEN 0 ELSE 1 END) ASC,
                          COALESCE(ii.inbound_date, '9999-12-31') ASC,
                          ii.id ASC`,
              )
              .bind(item.contract_item_id, item.brand_snapshot, item.model_snapshot, item.contract_item_id)
              .all<{ id: number; serial_no: string; inbound_date: string | null; is_locked: number }>();

        const map = new Map<
          string,
          {
            id: number;
            serialNo: string;
            assetId?: number | null;
            inventoryItemId?: number | null;
            source: 'asset' | 'inventory' | 'both';
            isLocked?: boolean;
            inboundDate?: string | null;
          }
        >();

        for (const a of assetRows.results ?? []) {
          const sn = a.serial_no.trim();
          map.set(sn, {
            id: a.id,
            serialNo: sn,
            assetId: a.id,
            inventoryItemId: null,
            source: 'asset',
            isLocked: false,
            inboundDate: null,
          });
        }

        for (const inv of invRows.results ?? []) {
          const sn = inv.serial_no.trim();
          if (map.has(sn)) {
            const existing = map.get(sn)!;
            existing.inventoryItemId = inv.id;
            existing.source = 'both';
            existing.isLocked = Boolean(inv.is_locked);
            existing.inboundDate = inv.inbound_date ?? null;
          } else {
            map.set(sn, {
              id: inv.id,
              serialNo: sn,
              assetId: null,
              inventoryItemId: inv.id,
              source: 'inventory',
              isLocked: Boolean(inv.is_locked),
              inboundDate: inv.inbound_date ?? null,
            });
          }
        }

        assets = Array.from(map.values()).sort((a, b) => {
          const aHasAsset = a.assetId ? 0 : 1;
          const bHasAsset = b.assetId ? 0 : 1;
          if (aHasAsset !== bHasAsset) return aHasAsset - bHasAsset;

          const aLocked = a.isLocked ? 0 : 1;
          const bLocked = b.isLocked ? 0 : 1;
          if (aLocked !== bLocked) return aLocked - bLocked;

          const aDate = a.inboundDate || '9999-12-31';
          const bDate = b.inboundDate || '9999-12-31';
          if (aDate !== bDate) return aDate.localeCompare(bDate);

          return a.id - b.id;
        });
      }

      const contractAssetCount = assets.filter((a) => a.assetId !== null && a.assetId !== undefined).length;
      const isContractSerialFixed = createsCustomerAsset && contractAssetCount > 0;

      const recommendedAssetIds = createsCustomerAsset
        ? assets.slice(0, item.remaining_quantity).map((a) => a.id)
        : [];

      options.push({
        contractItemId: item.contract_item_id,
        seqNo: item.seq_no,
        brandSnapshot: item.brand_snapshot,
        modelSnapshot: item.model_snapshot,
        description: item.description,
        contractQuantity: item.contract_quantity,
        shippedQuantity: item.shipped_quantity,
        remainingQuantity: item.remaining_quantity,
        lockedQuantity: Number(item.locked_quantity ?? 0),
        createsCustomerAsset,
        recommendedAssetIds,
        isContractSerialFixed,
        assets,
      });
    }

    return options;
  }

  /**
   * 数量批次出库计划：先按 FIFO 核销本合同明细的有效锁定，不足部分按 FIFO 用合格在库余额补足。
   * 现货仍不足时只扣减已存在的部分，不阻断发货。
   */
  private async planBatchDeduction(
    productId: number,
    contractItemId: number,
    quantity: number,
  ): Promise<BatchDeduction[]> {
    const allocations = await this.db
      .prepare(
        `SELECT id, inventory_batch_id, allocated_quantity
         FROM supply_allocation
         WHERE contract_item_id = ? AND status = 'active'
           AND allocation_source_type = 'on_hand_batch' AND inventory_batch_id IS NOT NULL
         ORDER BY id ASC`,
      )
      .bind(contractItemId)
      .all<{ id: number; inventory_batch_id: number; allocated_quantity: number }>();

    const availableBatches = await this.db
      .prepare(
        `SELECT id, (on_hand_quantity - allocated_quantity) AS available_quantity
         FROM inventory_batch
         WHERE product_id = ?
           AND custody_status = 'company'
           AND ownership = 'company'
           AND quality_status = 'qualified'
           AND (on_hand_quantity - allocated_quantity) > 0
         ORDER BY id ASC`,
      )
      .bind(productId)
      .all<{ id: number; available_quantity: number }>();

    const plan = new Map<number, BatchDeduction>();
    const pick = (batchId: number): BatchDeduction => {
      let entry = plan.get(batchId);
      if (!entry) {
        entry = { batchId, quantity: 0, lockedQuantity: 0, allocations: [] };
        plan.set(batchId, entry);
      }
      return entry;
    };

    let remaining = quantity;
    for (const allocation of allocations.results ?? []) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, allocation.allocated_quantity);
      if (take <= 0) continue;
      const entry = pick(allocation.inventory_batch_id);
      entry.quantity += take;
      entry.lockedQuantity += take;
      entry.allocations.push({ id: allocation.id, quantity: take });
      remaining -= take;
    }
    for (const batch of availableBatches.results ?? []) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, batch.available_quantity);
      if (take <= 0) continue;
      pick(batch.id).quantity += take;
      remaining -= take;
    }
    return [...plan.values()];
  }

  async createDeliveryOrder(
    input: CreateDeliveryOrderInput,
    creatorAccountId: number,
  ): Promise<{ id: number; deliveryNo: string }> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.created', input.idempotencyKey);
    if (replay) {
      this.assertReplay(replay, null, signature);
      const existing = await this.db
        .prepare(`SELECT id, delivery_no FROM delivery_order WHERE id = ?`)
        .bind(replay.entityId)
        .first<{ id: number; delivery_no: string }>();
      if (existing) return { id: existing.id, deliveryNo: existing.delivery_no };
    }

    const contract = await this.loadContract(input.contractId);
    await this.assertDirectPurchaseOrder({
      contract_id: input.contractId,
      is_direct_ship: input.isDirectShip ? 1 : 0,
      direct_purchase_order_id: input.directPurchaseOrderId ?? null,
    });

    // Validate items
    const contractItemMap = new Map<number, ContractItemRow>();
    const contractItemRequestedQty = new Map<number, number>();
    const usedAssetIds = new Set<number>();
    const usedInventoryItemIds = new Set<number>();
    const usedSerialNos = new Set<string>();

    type ResolvedItem = {
      contractItemId: number;
      quantity: number;
      targetAssetId?: number;
      inventoryItemId?: number;
      inventoryBatchId?: number;
      batchPlan?: BatchDeduction[];
      serialNo?: string;
    };
    const resolvedItems: ResolvedItem[] = [];

    for (const item of input.items) {
      if (!contractItemMap.has(item.contractItemId)) {
        const row = await this.db
          .prepare(
            `SELECT ci.id, ci.contract_id, ci.product_id, ci.brand_snapshot, ci.model_snapshot, ci.description,
                    ci.quantity, (${CONTRACT_ITEM_REMAINING_QTY_SQL}) AS remaining_quantity,
                    p.creates_customer_asset,
                    p.inventory_mode
              FROM contract_item ci
              LEFT JOIN product p ON p.id = ci.product_id
              WHERE ci.id = ?`,
          )
          .bind(item.contractItemId)
          .first<ContractItemRow>();
        if (!row) throw new AppError('DELIVERY_ITEM_MISMATCH', '合同明细不存在');
        if (row.contract_id !== input.contractId) {
          throw new AppError('DELIVERY_ITEM_MISMATCH', '交付明细不属于当前合同');
        }
        contractItemMap.set(item.contractItemId, row);
      }

      const ci = contractItemMap.get(item.contractItemId)!;
      const isSerialItem =
        fulfillmentMode(ci.inventory_mode, ci.creates_customer_asset) === 'serial';

      if (isSerialItem) {
        let serialNo = item.serialNo?.trim() || '';
        let targetAssetId = item.targetAssetId;
        let inventoryItemId = item.inventoryItemId;

        // 1. 若显式指定 targetAssetId，校验对应 asset 归属及可用性
        if (targetAssetId !== undefined) {
          const asset = await this.db
            .prepare(
              `SELECT id, contract_item_id, serial_no, lifecycle_status, delivery_date
               FROM asset WHERE id = ? AND archived_at IS NULL`,
            )
            .bind(targetAssetId)
            .first<{
              id: number;
              contract_item_id: number;
              serial_no: string | null;
              lifecycle_status: string;
              delivery_date: string | null;
            }>();
          if (!asset || asset.contract_item_id !== item.contractItemId) {
            throw new AppError('DELIVERY_ITEM_MISMATCH', '所选设备不属于当前合同明细或已归档');
          }
          if (asset.delivery_date !== null) {
            throw new AppError(
              'DELIVERY_ITEM_MISMATCH',
              `设备 ${asset.serial_no || asset.id} 已经发货，不能重复发货`,
            );
          }
          if (!serialNo && asset.serial_no) {
            serialNo = asset.serial_no.trim();
          }
        }

        // 2. 若显式指定 inventoryItemId，校验对应库存实物及可用性
        if (inventoryItemId !== undefined) {
          const inv = await this.db
            .prepare(
              `SELECT id, product_id, brand, model, serial_no, custody_status, ownership
               FROM inventory_item WHERE id = ? AND archived_at IS NULL`,
            )
            .bind(inventoryItemId)
            .first<{
              id: number;
              product_id: number;
              brand: string;
              model: string;
              serial_no: string;
              custody_status: string;
              ownership: string;
            }>();
          if (!inv) {
            throw new AppError('DELIVERY_ITEM_MISMATCH', '所选库存实物不存在或已归档');
          }
          if (inv.custody_status !== 'company' || inv.ownership !== 'company') {
            throw new AppError(
              'DELIVERY_ITEM_MISMATCH',
              `库存设备 ${inv.serial_no} 不在公司在库状态，无法发货`,
            );
          }
          if (!serialNo && inv.serial_no) {
            serialNo = inv.serial_no.trim();
          }
        }

        if (!serialNo) {
          throw new AppError(
            'DELIVERY_ITEM_MISMATCH',
            `合同明细 ${ci.model_snapshot || ci.description} 属于设备类商品，必须选择具体设备序列号发货`,
          );
        }

        if (usedSerialNos.has(serialNo)) {
          throw new AppError(
            'DELIVERY_ITEM_MISMATCH',
            `同一设备序列号 ${serialNo} 不能在同一发货记录中重复发货`,
          );
        }
        usedSerialNos.add(serialNo);

        // 3. 解析并绑定未发货的 targetAssetId
        if (targetAssetId === undefined) {
          // 先尝试匹配当前合同明细下已有该序列号的未发货资产
          const existingAssetWithSerial = await this.db
            .prepare(
              `SELECT id FROM asset
               WHERE contract_item_id = ? AND serial_no = ? AND delivery_date IS NULL AND archived_at IS NULL
               ORDER BY id ASC`,
            )
            .bind(item.contractItemId, serialNo)
            .all<{ id: number }>();
          const availableAsset = (existingAssetWithSerial.results ?? []).find(
            (a) => !usedAssetIds.has(a.id),
          );
          if (availableAsset) {
            targetAssetId = availableAsset.id;
          } else {
            // 匹配尚未填写序列号的空占位资产
            const placeholderAssets = await this.db
              .prepare(
                `SELECT id FROM asset
                 WHERE contract_item_id = ? AND (serial_no IS NULL OR trim(serial_no) = '') AND delivery_date IS NULL AND archived_at IS NULL
                 ORDER BY id ASC`,
              )
              .bind(item.contractItemId)
              .all<{ id: number }>();
            const availablePlaceholder = (placeholderAssets.results ?? []).find(
              (a) => !usedAssetIds.has(a.id),
            );
            if (availablePlaceholder) {
              targetAssetId = availablePlaceholder.id;
            } else {
              throw new AppError(
                'DELIVERY_ITEM_MISMATCH',
                `合同明细已无可用的设备占位，无法为序列号 ${serialNo} 办理发货`,
              );
            }
          }
        }

        if (usedAssetIds.has(targetAssetId)) {
          throw new AppError('DELIVERY_ITEM_MISMATCH', '同一设备资产不能在同一发货记录中重复选择');
        }
        usedAssetIds.add(targetAssetId);

        // 4. 若未指定 inventoryItemId，自动尝试匹配在库实物设备
        if (inventoryItemId === undefined) {
          const invRows = ci.product_id
            ? await this.db
                .prepare(
                  `SELECT id FROM inventory_item
                   WHERE product_id = ? AND serial_no = ?
                     AND custody_status = 'company' AND ownership = 'company' AND quality_status = 'qualified'
                     AND archived_at IS NULL ORDER BY id ASC`,
                )
                .bind(ci.product_id, serialNo)
                .all<{ id: number }>()
            : await this.db
                .prepare(
                  `SELECT id FROM inventory_item
                   WHERE brand = ? AND model = ? AND serial_no = ?
                     AND custody_status = 'company' AND ownership = 'company' AND quality_status = 'qualified'
                     AND archived_at IS NULL ORDER BY id ASC`,
                )
                .bind(ci.brand_snapshot, ci.model_snapshot, serialNo)
                .all<{ id: number }>();
          const availableInv = (invRows.results ?? []).find(
            (inv) => !usedInventoryItemIds.has(inv.id),
          );
          if (availableInv) {
            inventoryItemId = availableInv.id;
          }
        }

        if (inventoryItemId !== undefined) {
          if (usedInventoryItemIds.has(inventoryItemId)) {
            throw new AppError('DELIVERY_ITEM_MISMATCH', '同一库存实物不能在同一发货记录中重复选择');
          }
          usedInventoryItemIds.add(inventoryItemId);
        }

        resolvedItems.push({
          contractItemId: item.contractItemId,
          quantity: 1,
          targetAssetId,
          inventoryItemId,
          serialNo,
        });
      } else {
        // 数量批次产品：按 FIFO 生成出库扣减计划（可跨批次分摊）
        const batchPlan =
          fulfillmentMode(ci.inventory_mode, ci.creates_customer_asset) === 'batch' && ci.product_id
            ? await this.planBatchDeduction(ci.product_id, item.contractItemId, item.quantity)
            : [];
        resolvedItems.push({
          contractItemId: item.contractItemId,
          quantity: item.quantity,
          inventoryBatchId: batchPlan[0]?.batchId,
          batchPlan,
        });
      }

      contractItemRequestedQty.set(
        item.contractItemId,
        (contractItemRequestedQty.get(item.contractItemId) ?? 0) + item.quantity,
      );
    }

    // Check remaining quantities
    for (const [contractItemId, requestedQty] of contractItemRequestedQty.entries()) {
      const ci = contractItemMap.get(contractItemId)!;
      if (requestedQty > ci.remaining_quantity) {
        throw new AppError(
          'DELIVERY_ITEM_MISMATCH',
          `合同明细 ${ci.model_snapshot || ci.description} 交付数量 (${requestedQty}) 超过待发数量 (${ci.remaining_quantity})`,
        );
      }
    }

    const now = new Date().toISOString();

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const deliveryNo = await this.generateDeliveryNo();
      const statements: D1PreparedStatement[] = [
        this.db.prepare(
          `INSERT INTO delivery_order (
            delivery_no, contract_id, status, shipped_date, carrier_name, tracking_no,
            recipient_name, recipient_phone, shipping_address, is_direct_ship,
            direct_purchase_order_id, remark, row_version,
            created_at, updated_at
          ) VALUES (?, ?, 'shipped', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        ).bind(
          deliveryNo, input.contractId, input.shippedDate, input.carrierName ?? null,
          input.trackingNo ?? null, input.recipientName ?? null, input.recipientPhone ?? null,
          input.shippingAddress ?? null, input.isDirectShip ? 1 : 0,
          input.directPurchaseOrderId ?? null, input.remark ?? null,
          now, now,
        ),
      ];

      // Guard conditions
      const conditions: string[] = [
        `NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delivery_order.created' AND request_id = ?)`,
        `EXISTS (SELECT 1 FROM contract WHERE id = ? AND row_version = ? AND status IN ('signed', 'performing') AND archived_at IS NULL)`,
      ];
      const conditionParams: unknown[] = [input.idempotencyKey, contract.id, contract.row_version];

      for (const [contractItemId, requestedQty] of contractItemRequestedQty.entries()) {
        conditions.push(
          `(SELECT ci.quantity FROM contract_item ci WHERE ci.id = ?) >=
             COALESCE((SELECT SUM(di.quantity) FROM delivery_item di
                       JOIN delivery_order d ON d.id = di.delivery_order_id
                       WHERE di.contract_item_id = ? AND d.archived_at IS NULL AND d.status IN ('shipped', 'delivered')), 0) + ?`,
        );
        conditionParams.push(contractItemId, contractItemId, requestedQty);
      }

      for (const assetId of usedAssetIds) {
        conditions.push(
          `EXISTS (SELECT 1 FROM asset WHERE id = ? AND delivery_date IS NULL AND archived_at IS NULL)`,
        );
        conditionParams.push(assetId);
      }

      for (const invId of usedInventoryItemIds) {
        conditions.push(
          `EXISTS (SELECT 1 FROM inventory_item WHERE id = ? AND custody_status = 'company' AND ownership = 'company' AND archived_at IS NULL)`,
        );
        conditionParams.push(invId);
      }

      const batchTakes = new Map<number, number>();
      const allocationTakes = new Map<number, number>();
      for (const item of resolvedItems) {
        for (const deduction of item.batchPlan ?? []) {
          batchTakes.set(deduction.batchId, (batchTakes.get(deduction.batchId) ?? 0) + deduction.quantity);
          for (const allocation of deduction.allocations) {
            allocationTakes.set(allocation.id, allocation.quantity);
          }
        }
      }
      for (const [batchId, take] of batchTakes) {
        conditions.push(
          `EXISTS (SELECT 1 FROM inventory_batch WHERE id = ? AND custody_status = 'company' AND ownership = 'company' AND quality_status = 'qualified' AND on_hand_quantity >= ?)`,
        );
        conditionParams.push(batchId, take);
      }
      for (const [allocationId, take] of allocationTakes) {
        conditions.push(
          `EXISTS (SELECT 1 FROM supply_allocation WHERE id = ? AND status = 'active' AND allocated_quantity >= ?)`,
        );
        conditionParams.push(allocationId, take);
      }

      statements.push(
        this.actionGuard({
          actorAccountId: creatorAccountId,
          action: 'delivery_order.created',
          entityIdSql: `(SELECT id FROM delivery_order WHERE delivery_no = ?)`,
          entityIdParams: [deliveryNo],
          conditions,
          conditionParams,
          requestId: input.idempotencyKey,
          after: { signature, deliveryNo, status: 'shipped', shippedDate: input.shippedDate },
          now,
        }),
      );

      for (const item of resolvedItems) {
        statements.push(
          this.db.prepare(
            `INSERT INTO delivery_item (
              delivery_order_id, contract_item_id, target_asset_id, inventory_item_id, inventory_batch_id, quantity, cost_cents, created_at, updated_at
            ) SELECT id, ?, ?, ?, ?, ?,
              CASE
                WHEN ? IS NOT NULL THEN COALESCE((SELECT inbound_cost_cents FROM inventory_item WHERE id = ?), 0)
                WHEN ? IS NOT NULL THEN COALESCE((SELECT inbound_cost_cents * ? FROM inventory_batch WHERE id = ?), 0)
                ELSE 0
              END,
              ?, ? FROM delivery_order WHERE delivery_no = ?`,
          ).bind(
            item.contractItemId,
            item.targetAssetId ?? null,
            item.inventoryItemId ?? null,
            item.inventoryBatchId ?? null,
            item.quantity,
            item.inventoryItemId ?? null,
            item.inventoryItemId ?? null,
            item.inventoryBatchId ?? null,
            item.quantity,
            item.inventoryBatchId ?? null,
            now,
            now,
            deliveryNo,
          ),
        );

        if (item.targetAssetId !== undefined) {
          const serialNo = item.serialNo ?? null;
          const serialNorm = serialNo ? normalizeSerial(serialNo) : null;
          statements.push(
            this.db.prepare(
              `UPDATE asset SET serial_no = COALESCE(?, serial_no),
                   serial_no_normalized = COALESCE(?, serial_no_normalized),
                   delivery_date = ?, lifecycle_status = 'active',
                   row_version = row_version + 1, updated_at = ?
               WHERE id = ? AND contract_item_id = ? AND delivery_date IS NULL`,
            ).bind(serialNo, serialNorm, input.shippedDate, now, item.targetAssetId, item.contractItemId),
            this.db.prepare(
              `INSERT INTO asset_history (
                asset_id, event_type, event_date, from_status, to_status, description,
                created_by_account_id, created_at
              ) VALUES (?, 'delivery', ?, 'planned', 'active', ?, ?, ?)`,
            ).bind(
              item.targetAssetId, input.shippedDate, `发货出库 (${deliveryNo})`, creatorAccountId, now,
            ),
          );

          if (item.inventoryItemId !== undefined) {
            statements.push(
              this.db.prepare(
                `UPDATE inventory_item SET custody_status = 'customer', ownership = 'customer',
                     row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND custody_status = 'company' AND ownership = 'company'`,
              ).bind(now, item.inventoryItemId),
              this.db.prepare(
                `INSERT INTO asset_inventory_item_link (
                  asset_id, inventory_item_id, is_active, linked_at, created_at
                ) VALUES (?, ?, 1, ?, ?)`,
              ).bind(item.targetAssetId, item.inventoryItemId, now, now),
              this.db.prepare(
                `INSERT INTO inventory_movement (
                  movement_type, inventory_item_id, quantity,
                  from_custody_status, to_custody_status,
                  reference_type, reference_id,
                  created_by_account_id, created_at
                ) VALUES (
                  'issue', ?, 1,
                  'company', 'customer',
                  'delivery_order', (SELECT id FROM delivery_order WHERE delivery_no = ?),
                  ?, ?
                )`,
              ).bind(item.inventoryItemId, deliveryNo, creatorAccountId, now),
              this.db.prepare(
                `UPDATE supply_allocation
                 SET status = CASE WHEN inventory_item_id = ? THEN 'consumed' ELSE 'released' END,
                     updated_at = ?
                 WHERE id = (
                   SELECT id FROM supply_allocation
                   WHERE (inventory_item_id = ? OR (contract_item_id = ? AND inventory_item_id IS NOT NULL))
                     AND status = 'active'
                   ORDER BY (CASE WHEN inventory_item_id = ? THEN 0 ELSE 1 END) ASC, id ASC
                   LIMIT 1
                 )`,
              ).bind(item.inventoryItemId, now, item.inventoryItemId, item.contractItemId, item.inventoryItemId),
            );
          }
        } else {
          // 数量批次：按 FIFO 扣减批次在手量、按量核销锁定分配并记录出库流水
          for (const deduction of item.batchPlan ?? []) {
            statements.push(
              this.db.prepare(
                `UPDATE inventory_batch
                 SET on_hand_quantity = on_hand_quantity - ?,
                     allocated_quantity = MAX(0, allocated_quantity - ?),
                     row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND on_hand_quantity >= ?`,
              ).bind(deduction.quantity, deduction.lockedQuantity, now, deduction.batchId, deduction.quantity),
              this.db.prepare(
                `INSERT INTO inventory_movement (
                  movement_type, inventory_batch_id, quantity,
                  from_custody_status, to_custody_status,
                  reference_type, reference_id,
                  created_by_account_id, created_at
                ) VALUES (
                  'issue', ?, ?,
                  'company', 'customer',
                  'delivery_order', (SELECT id FROM delivery_order WHERE delivery_no = ?),
                  ?, ?
                )`,
              ).bind(deduction.batchId, deduction.quantity, deliveryNo, creatorAccountId, now),
            );
            for (const allocation of deduction.allocations) {
              // 分配行不允许出现 0 数量：整行核销时保留数量并置为 consumed，部分核销才扣减数量
              statements.push(
                this.db.prepare(
                  `UPDATE supply_allocation
                   SET allocated_quantity = CASE WHEN allocated_quantity > ? THEN allocated_quantity - ? ELSE allocated_quantity END,
                       status = CASE WHEN allocated_quantity > ? THEN status ELSE 'consumed' END,
                       updated_at = ?
                   WHERE id = ? AND status = 'active' AND allocated_quantity >= ?`,
                ).bind(
                  allocation.quantity,
                  allocation.quantity,
                  allocation.quantity,
                  now,
                  allocation.id,
                  allocation.quantity,
                ),
              );
            }
          }
        }
      }

      try {
        await runGuardedBatch(this.db, statements, '发货记录创建条件已变化，请刷新后重试');
        const created = await this.db
          .prepare(`SELECT id FROM delivery_order WHERE delivery_no = ?`)
          .bind(deliveryNo)
          .first<{ id: number }>();
        if (!created) throw new AppError('INTERNAL_ERROR', '发货记录没有创建成功');
        return { id: created.id, deliveryNo };
      } catch (error) {
        const concurrentReplay = await this.findReplay('delivery_order.created', input.idempotencyKey);
        if (concurrentReplay) {
          this.assertReplay(concurrentReplay, null, signature);
          const existing = await this.db
            .prepare(`SELECT id, delivery_no FROM delivery_order WHERE id = ?`)
            .bind(concurrentReplay.entityId)
            .first<{ id: number; delivery_no: string }>();
          if (existing) return { id: existing.id, deliveryNo: existing.delivery_no };
        }
        if (isUniqueConstraintFailure(error, /delivery_order\.delivery_no|uq_delivery_order_no/i)) continue;
        throw error;
      }
    }

    throw new AppError('DELIVERY_DISPATCH_CONFLICT', '发货记录编号并发占用，请重试');
  }

  async receiveDeliveryOrder(id: number, input: ReceiveDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.received', input.idempotencyKey);
    if (replay) { this.assertReplay(replay, id, signature); return true; }
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '发货记录不存在');
    if (!['shipped', 'delivered'].includes(order.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '发货记录尚未发货，不能登记签收');
    }
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '发货记录已被他人修改，请刷新后重试');

    const receiptItems: Array<{
      deliveryItemId: number; receivedQuantity: number; quantity: number;
      received: number; targetAssetId: number | null;
    }> = [];
    for (const requested of input.items) {
      const item = await this.db.prepare(
        `SELECT di.id, di.quantity, di.target_asset_id,
                COALESCE(SUM(dri.received_quantity), 0) AS received
         FROM delivery_item di LEFT JOIN delivery_receipt_item dri ON dri.delivery_item_id = di.id
         WHERE di.id = ? AND di.delivery_order_id = ? GROUP BY di.id`,
      ).bind(requested.deliveryItemId, id)
        .first<{ id: number; quantity: number; target_asset_id: number | null; received: number }>();
      if (!item) throw new AppError('DELIVERY_ITEM_MISMATCH', '签收明细不属于当前发货记录');
      if (item.received + requested.receivedQuantity > item.quantity) {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '累计签收数量不能超过发货数量');
      }
      receiptItems.push({
        deliveryItemId: item.id, receivedQuantity: requested.receivedQuantity,
        quantity: item.quantity, received: item.received, targetAssetId: item.target_asset_id,
      });
    }
    const allItems = await this.db.prepare(
      `SELECT di.id, di.quantity, COALESCE(SUM(dri.received_quantity), 0) AS received
       FROM delivery_item di LEFT JOIN delivery_receipt_item dri ON dri.delivery_item_id = di.id
       WHERE di.delivery_order_id = ? GROUP BY di.id`,
    ).bind(id).all<{ id: number; quantity: number; received: number }>();
    const additions = new Map(input.items.map((item) => [item.deliveryItemId, item.receivedQuantity]));
    const becomesDelivered = (allItems.results ?? []).every(
      (item) => item.received + (additions.get(item.id) ?? 0) === item.quantity,
    );
    const now = new Date().toISOString();
    const guardConditions = [
      `NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delivery_order.received' AND request_id = ?)`,
      `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status IN ('shipped', 'delivered') AND archived_at IS NULL)`,
    ];
    const guardParams: unknown[] = [input.idempotencyKey, id, input.rowVersion];
    for (const item of receiptItems) {
      guardConditions.push(
        `EXISTS (SELECT 1 FROM delivery_item di WHERE di.id = ? AND di.delivery_order_id = ?
          AND COALESCE((SELECT SUM(dri.received_quantity) FROM delivery_receipt_item dri
                        WHERE dri.delivery_item_id = di.id), 0) + ? <= di.quantity)`,
      );
      guardParams.push(item.deliveryItemId, id, item.receivedQuantity);
    }
    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId, action: 'delivery_order.received', conditions: guardConditions,
        conditionParams: guardParams, requestId: input.idempotencyKey, entityIdParams: [id],
        after: { signature, receiptDate: input.receiptDate }, now,
      }),
      this.db.prepare(
        `INSERT INTO delivery_receipt (
          delivery_order_id, receipt_date, recipient_sign_name, notes, created_by_account_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(id, input.receiptDate, input.recipientSignName ?? null, input.notes ?? null, actorAccountId, now),
    ];
    for (const item of receiptItems) {
      statements.push(this.db.prepare(
        `INSERT INTO delivery_receipt_item (
          delivery_receipt_id, delivery_item_id, received_quantity, created_at
        ) SELECT MAX(id), ?, ?, ? FROM delivery_receipt
          WHERE delivery_order_id = ? AND created_by_account_id = ? AND created_at = ?`,
      ).bind(item.deliveryItemId, item.receivedQuantity, now, id, actorAccountId, now));
      if (item.targetAssetId && item.received + item.receivedQuantity === item.quantity) {
        statements.push(
          this.db.prepare(
            `UPDATE asset SET acceptance_date = COALESCE(acceptance_date, ?),
                 row_version = row_version + 1, updated_at = ? WHERE id = ?`,
          ).bind(input.receiptDate, now, item.targetAssetId),
          this.db.prepare(
            `INSERT INTO asset_history (
              asset_id, event_type, event_date, from_status, to_status, description,
              created_by_account_id, created_at
            ) VALUES (?, 'acceptance', ?, 'active', 'active', '客户签收验收', ?, ?)`,
          ).bind(item.targetAssetId, input.receiptDate, actorAccountId, now),
        );
      }
    }
    statements.push(this.db.prepare(
      `UPDATE delivery_order SET status = ?, row_version = row_version + 1, updated_at = ?
       WHERE id = ? AND row_version = ? AND status IN ('shipped', 'delivered')`,
    ).bind(becomesDelivered ? 'delivered' : 'shipped', now, id, input.rowVersion));
    try {
      await runGuardedBatch(this.db, statements, '签收数量或发货记录版本已变化，请刷新后重试');
      return true;
    } catch (error) {
      const concurrentReplay = await this.findReplay('delivery_order.received', input.idempotencyKey);
      if (concurrentReplay) { this.assertReplay(concurrentReplay, id, signature); return true; }
      throw error;
    }
  }

  async updateDeliveryOrder(
    id: number,
    input: UpdateDeliveryOrderInput,
    actorAccountId: number,
  ): Promise<{ ok: boolean; rowVersion: number }> {
    const order = await this.db
      .prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id)
      .first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '发货记录不存在');
    if (['cancelled', 'reversed'].includes(order.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '已作废或已冲销的发货记录不可修改');
    }
    if (order.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '发货记录已被他人修改，请刷新后重试');
    }

    const now = new Date().toISOString();
    const newShippedDate = input.shippedDate !== undefined ? input.shippedDate : order.shipped_date;
    const newCarrierName = input.carrierName !== undefined ? (input.carrierName || null) : order.carrier_name;
    const newTrackingNo = input.trackingNo !== undefined ? (input.trackingNo || null) : order.tracking_no;
    const newRecipientName = input.recipientName !== undefined ? (input.recipientName || null) : order.recipient_name;
    const newRecipientPhone = input.recipientPhone !== undefined ? (input.recipientPhone || null) : order.recipient_phone;
    const newShippingAddress = input.shippingAddress !== undefined ? (input.shippingAddress || null) : order.shipping_address;
    const newRemark = input.remark !== undefined ? (input.remark || null) : order.remark;

    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId,
        action: 'delivery_order.update',
        conditions: [
          `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status NOT IN ('cancelled', 'reversed'))`,
        ],
        conditionParams: [id, input.rowVersion],
        requestId: `delivery:update:${id}:${input.rowVersion}:${Date.now()}`,
        entityIdParams: [id],
        after: {
          shippedDate: newShippedDate,
          carrierName: newCarrierName,
          trackingNo: newTrackingNo,
          recipientName: newRecipientName,
          recipientPhone: newRecipientPhone,
          shippingAddress: newShippingAddress,
          remark: newRemark,
        },
        now,
      }),
      this.db.prepare(
        `UPDATE delivery_order
         SET shipped_date = ?,
             carrier_name = ?,
             tracking_no = ?,
             recipient_name = ?,
             recipient_phone = ?,
             shipping_address = ?,
             remark = ?,
             row_version = row_version + 1,
             updated_at = ?
         WHERE id = ? AND row_version = ? AND status NOT IN ('cancelled', 'reversed')`,
      ).bind(
        newShippedDate,
        newCarrierName,
        newTrackingNo,
        newRecipientName,
        newRecipientPhone,
        newShippingAddress,
        newRemark,
        now,
        id,
        input.rowVersion,
      ),
    ];

    if (newShippedDate && newShippedDate !== order.shipped_date) {
      statements.push(
        this.db.prepare(
          `UPDATE asset
           SET delivery_date = ?, updated_at = ?
           WHERE id IN (
             SELECT target_asset_id FROM delivery_item
             WHERE delivery_order_id = ? AND target_asset_id IS NOT NULL
           ) AND archived_at IS NULL`,
        ).bind(newShippedDate, now, id),
      );
    }

    await runGuardedBatch(this.db, statements);
    return { ok: true, rowVersion: order.row_version + 1 };
  }

  async cancelDeliveryOrder(id: number, input: CancelDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const order = await this.db
      .prepare(`SELECT status, row_version FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<{ status: string; row_version: number }>();
    if (!order) throw new AppError('NOT_FOUND', '发货记录不存在');
    if (!['draft', 'ready'].includes(order.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有草稿或待发货的发货记录可以取消');
    }
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '发货记录已被他人修改，请刷新后重试');
    const now = new Date().toISOString();
    await runGuardedBatch(this.db, [
      this.actionGuard({
        actorAccountId, action: 'delivery_order.cancelled',
        conditions: [`EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status IN ('draft', 'ready'))`],
        conditionParams: [id, input.rowVersion], requestId: `delivery:cancel:${id}:${input.rowVersion}`,
        entityIdParams: [id], after: { status: 'cancelled' }, reason: input.reason, now,
      }),
      this.db.prepare(
        `UPDATE delivery_order SET status = 'cancelled', remark = COALESCE(remark || '; ' || ?, ?),
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND status IN ('draft', 'ready')`,
      ).bind(input.reason, input.reason, now, id, input.rowVersion),
    ]);
    return true;
  }

  async reverseDeliveryOrder(id: number, input: ReverseDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const order = await this.db
      .prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id)
      .first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '发货记录不存在');
    if (order.status !== 'shipped') {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有未签收的已发货记录可以冲销');
    }
    if (order.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '发货记录已被他人修改，请刷新后重试');
    }

    const receipt = await this.db
      .prepare(`SELECT id FROM delivery_receipt WHERE delivery_order_id = ? LIMIT 1`)
      .bind(id)
      .first<{ id: number }>();
    if (receipt) {
      throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '该发货记录已有签收信息，不能冲销');
    }

    const itemResult = await this.db
      .prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ? ORDER BY id`)
      .bind(id)
      .all<{
        id: number;
        contract_item_id: number;
        inventory_item_id: number | null;
        inventory_batch_id: number | null;
        target_asset_id: number | null;
        quantity: number;
      }>();
    const items = itemResult.results ?? [];
    const now = new Date().toISOString();

    // 批次出库实际上账依据不可变流水：一个发货单可能跨多个批次分摊
    const batchIssueRows = await this.db
      .prepare(
        `SELECT inventory_batch_id, SUM(quantity) AS quantity
         FROM inventory_movement
         WHERE reference_type = 'delivery_order' AND reference_id = ?
           AND movement_type = 'issue' AND inventory_batch_id IS NOT NULL
         GROUP BY inventory_batch_id`,
      )
      .bind(id)
      .all<{ inventory_batch_id: number; quantity: number }>();

    const conditions = [
      `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status = 'shipped' AND archived_at IS NULL)`,
      `NOT EXISTS (SELECT 1 FROM delivery_receipt WHERE delivery_order_id = ?)`,
      `NOT EXISTS (SELECT 1 FROM delivery_reversal WHERE delivery_order_id = ?)`,
    ];
    const conditionParams: unknown[] = [id, input.rowVersion, id, id];

    for (const item of items) {
      if (item.inventory_item_id) {
        conditions.push(
          `EXISTS (SELECT 1 FROM inventory_item WHERE id = ? AND ownership = 'customer' AND custody_status = 'customer')`,
        );
        conditionParams.push(item.inventory_item_id);
      }
      if (item.target_asset_id && item.inventory_item_id) {
        conditions.push(
          `EXISTS (SELECT 1 FROM asset a JOIN asset_inventory_item_link l ON l.asset_id = a.id AND l.is_active = 1
            WHERE a.id = ? AND a.contract_item_id = ? AND l.inventory_item_id = ? AND a.lifecycle_status = 'active')`,
        );
        conditionParams.push(item.target_asset_id, item.contract_item_id, item.inventory_item_id);
      } else if (item.target_asset_id) {
        conditions.push(
          `EXISTS (SELECT 1 FROM asset WHERE id = ? AND contract_item_id = ? AND delivery_date IS NOT NULL)`,
        );
        conditionParams.push(item.target_asset_id, item.contract_item_id);
      }
    }

    for (const row of batchIssueRows.results ?? []) {
      conditions.push(`EXISTS (SELECT 1 FROM inventory_batch WHERE id = ?)`);
      conditionParams.push(row.inventory_batch_id);
    }

    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId,
        action: 'delivery_order.reversed',
        conditions,
        conditionParams,
        requestId: `delivery:reverse:${id}:${input.rowVersion}`,
        entityIdParams: [id],
        after: { status: 'reversed' },
        reason: input.reason,
        now,
      }),
      this.db
        .prepare(
          `INSERT INTO delivery_reversal (delivery_order_id, reason, reversed_by_account_id, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(id, input.reason, actorAccountId, now),
      this.db
        .prepare(
          `UPDATE delivery_order SET status = 'reversed', row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ? AND status = 'shipped'`,
        )
        .bind(now, id, input.rowVersion),
    ];

    const batchTotals = new Map<number, number>();
    for (const row of batchIssueRows.results ?? []) {
      batchTotals.set(row.inventory_batch_id, row.quantity);
      statements.push(
        this.db
          .prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_batch_id, quantity, from_custody_status, to_custody_status,
              reference_type, reference_id, created_by_account_id, created_at
            ) VALUES ('reversal', ?, ?, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
          )
          .bind(row.inventory_batch_id, row.quantity, id, actorAccountId, now),
      );
    }

    for (const item of items) {
      if (item.inventory_item_id) {
        statements.push(
          this.db
            .prepare(
              `UPDATE inventory_item SET ownership = 'company', custody_status = 'company',
                   row_version = row_version + 1, updated_at = ?
               WHERE id = ? AND ownership = 'customer' AND custody_status = 'customer'`,
            )
            .bind(now, item.inventory_item_id),
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status, to_custody_status,
                reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('reversal', ?, 1, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
            )
            .bind(item.inventory_item_id, id, actorAccountId, now),
        );
        if (item.target_asset_id) {
          statements.push(
            this.db
              .prepare(
                `UPDATE asset SET serial_no = NULL, serial_no_normalized = NULL, lifecycle_status = 'planned',
                     delivery_date = NULL, row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND contract_item_id = ? AND lifecycle_status = 'active'`,
              )
              .bind(now, item.target_asset_id, item.contract_item_id),
            this.db
              .prepare(
                `INSERT INTO asset_history (
                  asset_id, event_type, event_date, from_status, to_status, description,
                  created_by_account_id, created_at
                ) VALUES (?, 'correction', ?, 'active', 'planned', '发货冲销解绑序列号', ?, ?)`,
              )
              .bind(item.target_asset_id, now.slice(0, 10), actorAccountId, now),
            this.db
              .prepare(
                `UPDATE asset_inventory_item_link SET is_active = 0, unlinked_at = ?
                 WHERE asset_id = ? AND inventory_item_id = ? AND is_active = 1`,
              )
              .bind(now, item.target_asset_id, item.inventory_item_id),
          );
        }
      } else {
        // New-style delivery line: item.target_asset_id does NOT clear serial_no!
        if (item.target_asset_id) {
          statements.push(
            this.db
              .prepare(
                `UPDATE asset SET delivery_date = NULL,
                     lifecycle_status = CASE WHEN lifecycle_status = 'active' THEN 'planned' ELSE lifecycle_status END,
                     row_version = row_version + 1, updated_at = ?
                 WHERE id = ? AND contract_item_id = ?`,
              )
              .bind(now, item.target_asset_id, item.contract_item_id),
            this.db
              .prepare(
                `INSERT INTO asset_history (
                  asset_id, event_type, event_date, from_status, to_status, description,
                  created_by_account_id, created_at
                ) VALUES (?, 'correction', ?, 'active', 'planned', ?, ?, ?)`,
              )
              .bind(
                item.target_asset_id,
                now.slice(0, 10),
                `发货冲销 (${order.delivery_no})`,
                actorAccountId,
                now,
              ),
          );
        }
      }
    }

    for (const [batchId, quantity] of batchTotals) {
      statements.push(
        this.db
          .prepare(
            `UPDATE inventory_batch SET on_hand_quantity = on_hand_quantity + ?,
                 row_version = row_version + 1, updated_at = ? WHERE id = ?`,
          )
          .bind(quantity, now, batchId),
      );
    }

    await runGuardedBatch(this.db, statements, '发货记录或下游事实已变化，请刷新后重试');

    // 冲销后待发数量恢复，为仍在履约的合同重新锁定批次现货
    const contract = await this.db
      .prepare(`SELECT status FROM contract WHERE id = ?`)
      .bind(order.contract_id)
      .first<{ status: string }>();
    if (contract && ['signed', 'performing'].includes(contract.status)) {
      await autoLockStockForContract(this.db, order.contract_id, now);
    }
    return true;
  }
}

import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryItemInput,
  DeliveryOrderQuery,
  ReadyDeliveryOrderInput,
  ReceiveDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  ShipDeliveryOrderInput,
  UpdateDeliveryOrderInput,
} from '@ruiding/shared';
import { beijingToday } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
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
  created_at: string;
  updated_at: string;
}

type ContractRow = { id: number; status: string; row_version: number; archived_at: string | null };
type ContractItemRow = {
  id: number;
  contract_id: number;
  product_id: number | null;
  quantity: number;
  inventory_mode: string | null;
  creates_customer_asset: number | null;
  product_is_active: number | null;
  historical_fulfilled_quantity: number | null;
};
type InventoryItemRow = {
  id: number;
  product_id: number;
  serial_no: string;
  normalized_serial_no: string;
  ownership: string;
  custody_status: string;
  intended_use: string;
  quality_status: string;
  row_version: number;
  archived_at: string | null;
};
type InventoryBatchRow = {
  id: number;
  product_id: number;
  batch_no: string;
  on_hand_quantity: number;
  allocated_quantity: number;
  ownership: string;
  custody_status: string;
  intended_use: string;
  quality_status: string;
  row_version: number;
};
type AllocationRow = {
  id: number;
  allocation_source_type: string;
  allocated_quantity: number;
  status: string;
};
type AssetRow = {
  id: number;
  contract_item_id: number | null;
  source_type: string;
  serial_no: string | null;
  lifecycle_status: string;
  quantity: number;
  row_version: number;
};
type ValidatedDeliveryItem = DeliveryItemInput & {
  id?: number;
  contractItem: ContractItemRow;
  inventoryItem: InventoryItemRow | null;
  inventoryBatch: InventoryBatchRow | null;
  allocations: AllocationRow[];
  resolvedTargetAsset: AssetRow | null;
};
type ActionReplay = { entityId: number; payload: unknown };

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
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有已签署或执行中的合同可以创建和备货交付单');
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
        throw new AppError('DELIVERY_ITEM_MISMATCH', '非厂家直发交付单不能关联直发采购单');
      }
      return;
    }
    if (!order.direct_purchase_order_id) {
      throw new AppError('DELIVERY_ITEM_MISMATCH', '厂家直发交付单必须关联直发采购单');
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

  private async loadContractItem(contractItemId: number): Promise<ContractItemRow> {
    const row = await this.db
      .prepare(
        `SELECT ci.id, ci.contract_id, ci.product_id, ci.quantity,
                p.inventory_mode, p.creates_customer_asset, p.is_active AS product_is_active,
                b.historical_fulfilled_quantity
         FROM contract_item ci
         LEFT JOIN product p ON p.id = ci.product_id
         LEFT JOIN contract_item_fulfillment_baseline b ON b.contract_item_id = ci.id
         WHERE ci.id = ?`,
      )
      .bind(contractItemId)
      .first<ContractItemRow>();
    if (!row) throw new AppError('DELIVERY_ITEM_MISMATCH', '合同明细不存在');
    if (!row.product_id || row.product_is_active !== 1 || !['serial', 'batch'].includes(row.inventory_mode ?? '')) {
      throw new AppError('PRODUCT_SUPPLY_UNCONFIGURED', '合同明细产品未配置可用库存模式，不能交付');
    }
    if (row.historical_fulfilled_quantity === null) {
      throw new AppError('FULFILLMENT_BASELINE_REQUIRED', '合同明细历史履约基线尚未核对，不能交付');
    }
    return row;
  }

  private async loadAllocations(item: DeliveryItemInput): Promise<AllocationRow[]> {
    const sourceColumn = item.inventoryItemId ? 'inventory_item_id' : 'inventory_batch_id';
    const sourceId = item.inventoryItemId ?? item.inventoryBatchId;
    const sourceType = item.inventoryItemId ? 'on_hand_item' : 'on_hand_batch';
    const rows = await this.db
      .prepare(
        `SELECT id, allocation_source_type, allocated_quantity, status
         FROM supply_allocation
         WHERE contract_item_id = ? AND ${sourceColumn} = ?
           AND allocation_source_type = ? AND status = 'active' ORDER BY id ASC`,
      )
      .bind(item.contractItemId, sourceId, sourceType)
      .all<AllocationRow>();
    return rows.results ?? [];
  }

  private async resolveTargetAsset(
    contractItem: ContractItemRow,
    requestedAssetId: number | undefined,
    reservedAssetIds: Set<number>,
  ): Promise<AssetRow | null> {
    if (contractItem.creates_customer_asset !== 1) {
      if (requestedAssetId) throw new AppError('DELIVERY_ITEM_MISMATCH', '该产品不生成客户设备，不能绑定设备占位');
      return null;
    }
    if (contractItem.inventory_mode !== 'serial') {
      throw new AppError('DELIVERY_ITEM_MISMATCH', '生成客户设备的批次商品无法安全逐台绑定，请拆分为序列号库存');
    }
    const candidates = requestedAssetId
      ? await this.db
          .prepare(
            `SELECT id, contract_item_id, source_type, serial_no, lifecycle_status, quantity, row_version
             FROM asset WHERE id = ?`,
          )
          .bind(requestedAssetId)
          .all<AssetRow>()
      : await this.db
          .prepare(
            `SELECT a.id, a.contract_item_id, a.source_type, a.serial_no,
                    a.lifecycle_status, a.quantity, a.row_version
             FROM asset a
             WHERE a.contract_item_id = ? AND a.source_type = 'our_contract'
               AND a.lifecycle_status = 'planned' AND (a.serial_no IS NULL OR a.serial_no = '')
               AND NOT EXISTS (
                 SELECT 1 FROM asset_inventory_item_link l WHERE l.asset_id = a.id AND l.is_active = 1
               ) ORDER BY a.id ASC`,
          )
          .bind(contractItem.id)
          .all<AssetRow>();
    const asset = (candidates.results ?? []).find((candidate) => !reservedAssetIds.has(candidate.id));
    if (
      !asset || asset.contract_item_id !== contractItem.id || asset.source_type !== 'our_contract' ||
      asset.lifecycle_status !== 'planned' || Boolean(asset.serial_no) || asset.quantity !== 1
    ) {
      throw new AppError('DELIVERY_ITEM_MISMATCH', '没有可用于当前合同明细的设备占位，或所选设备归属不匹配');
    }
    reservedAssetIds.add(asset.id);
    return asset;
  }

  private async validateItems(
    order: Pick<DeliveryOrderRow, 'id' | 'contract_id' | 'is_direct_ship' | 'direct_purchase_order_id'>,
    items: Array<DeliveryItemInput & { id?: number }>,
  ): Promise<ValidatedDeliveryItem[]> {
    await this.loadContract(order.contract_id);
    await this.assertDirectPurchaseOrder(order);
    const usedSerialSources = new Set<number>();
    const usedLineSources = new Set<string>();
    const reservedAssetIds = new Set<number>();
    const validated: ValidatedDeliveryItem[] = [];

    for (const item of items) {
      const contractItem = await this.loadContractItem(item.contractItemId);
      if (contractItem.contract_id !== order.contract_id) {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '交付明细不属于当前合同');
      }
      const sourceKey = item.inventoryItemId
        ? `item:${item.inventoryItemId}`
        : `batch:${item.contractItemId}:${item.inventoryBatchId}`;
      if (usedLineSources.has(sourceKey)) {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '同一库存来源不能在交付单中重复填写');
      }
      usedLineSources.add(sourceKey);

      let inventoryItem: InventoryItemRow | null = null;
      let inventoryBatch: InventoryBatchRow | null = null;
      if (item.inventoryItemId) {
        if (contractItem.inventory_mode !== 'serial' || item.quantity !== 1) {
          throw new AppError('DELIVERY_ITEM_MISMATCH', '序列号库存只能按单台、数量 1 交付');
        }
        if (usedSerialSources.has(item.inventoryItemId)) {
          throw new AppError('DELIVERY_ITEM_MISMATCH', '同一序列号实物不能重复交付');
        }
        usedSerialSources.add(item.inventoryItemId);
        inventoryItem = await this.db
          .prepare(`SELECT * FROM inventory_item WHERE id = ?`)
          .bind(item.inventoryItemId)
          .first<InventoryItemRow>();
        if (!inventoryItem || inventoryItem.archived_at) {
          throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '所选序列号实物不存在或已归档');
        }
        if (
          inventoryItem.product_id !== contractItem.product_id || inventoryItem.ownership !== 'company' ||
          inventoryItem.intended_use !== 'sale' || inventoryItem.quality_status !== 'qualified' ||
          (!order.is_direct_ship && inventoryItem.custody_status !== 'company') ||
          (order.is_direct_ship && !['company', 'supplier', 'in_transit'].includes(inventoryItem.custody_status))
        ) {
          throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '序列号实物的产品、归属、用途、品质或保管状态不满足交付条件');
        }
      } else if (item.inventoryBatchId) {
        if (contractItem.inventory_mode !== 'batch') {
          throw new AppError('DELIVERY_ITEM_MISMATCH', '批次库存与合同产品库存模式不匹配');
        }
        inventoryBatch = await this.db
          .prepare(`SELECT * FROM inventory_batch WHERE id = ?`)
          .bind(item.inventoryBatchId)
          .first<InventoryBatchRow>();
        if (!inventoryBatch) throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '所选库存批次不存在');
        if (
          inventoryBatch.product_id !== contractItem.product_id || inventoryBatch.ownership !== 'company' ||
          inventoryBatch.intended_use !== 'sale' || inventoryBatch.quality_status !== 'qualified' ||
          (!order.is_direct_ship && inventoryBatch.custody_status !== 'company') ||
          (order.is_direct_ship && !['company', 'supplier', 'in_transit'].includes(inventoryBatch.custody_status))
        ) {
          throw new AppError('INVENTORY_ITEM_UNAVAILABLE', '批次库存的产品、归属、用途、品质或保管状态不满足交付条件');
        }
        if (inventoryBatch.on_hand_quantity < item.quantity || inventoryBatch.allocated_quantity < item.quantity) {
          throw new AppError('INSUFFICIENT_INVENTORY', '库存批次在手量或已占用量不足');
        }
      } else {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '交付明细必须选择一个库存来源');
      }

      const allocations = await this.loadAllocations(item);
      if (allocations.reduce((sum, allocation) => sum + allocation.allocated_quantity, 0) < item.quantity) {
        throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '交付明细没有足额且匹配的有效供应占用');
      }
      const resolvedTargetAsset = await this.resolveTargetAsset(contractItem, item.targetAssetId, reservedAssetIds);
      validated.push({ ...item, contractItem, inventoryItem, inventoryBatch, allocations, resolvedTargetAsset });
    }

    const batchTotals = new Map<number, number>();
    const contractItemTotals = new Map<number, number>();
    for (const item of validated) {
      if (item.inventoryBatchId) {
        batchTotals.set(item.inventoryBatchId, (batchTotals.get(item.inventoryBatchId) ?? 0) + item.quantity);
      }
      contractItemTotals.set(item.contractItemId, (contractItemTotals.get(item.contractItemId) ?? 0) + item.quantity);
    }
    for (const [batchId, quantity] of batchTotals) {
      const batch = validated.find((item) => item.inventoryBatchId === batchId)?.inventoryBatch;
      if (!batch || batch.on_hand_quantity < quantity || batch.allocated_quantity < quantity) {
        throw new AppError('INSUFFICIENT_INVENTORY', '同一库存批次的交付总量超过在手量或已占用量');
      }
    }
    for (const [contractItemId, orderQuantity] of contractItemTotals) {
      const contractItem = validated.find((item) => item.contractItemId === contractItemId)!.contractItem;
      const committed = await this.db
        .prepare(
          `SELECT COALESCE(SUM(di.quantity), 0) AS quantity
           FROM delivery_item di JOIN delivery_order delivery ON delivery.id = di.delivery_order_id
           WHERE di.contract_item_id = ? AND delivery.id <> ?
             AND delivery.status IN ('ready', 'shipped', 'delivered')`,
        )
        .bind(contractItemId, order.id)
        .first<{ quantity: number }>();
      if ((contractItem.historical_fulfilled_quantity ?? 0) + (committed?.quantity ?? 0) + orderQuantity > contractItem.quantity) {
        throw new AppError('DELIVERY_ITEM_MISMATCH', '交付数量超过合同明细剩余可履约数量');
      }
    }
    return validated;
  }

  private sourceGuardConditions(
    items: ValidatedDeliveryItem[],
    excludeOrderId: number,
    preventOtherReady: boolean,
  ): { conditions: string[]; params: unknown[] } {
    const conditions: string[] = [];
    const params: unknown[] = [];
    const contractItemTotals = new Map<number, number>();
    for (const item of items) {
      contractItemTotals.set(item.contractItemId, (contractItemTotals.get(item.contractItemId) ?? 0) + item.quantity);
      if (item.inventoryItem) {
        conditions.push(
          `EXISTS (SELECT 1 FROM inventory_item ii
            WHERE ii.id = ? AND ii.row_version = ? AND ii.product_id = ?
              AND ii.ownership = 'company' AND ii.intended_use = 'sale'
              AND ii.quality_status = 'qualified' AND ii.archived_at IS NULL
              AND ii.custody_status = ?)`,
        );
        params.push(item.inventoryItem.id, item.inventoryItem.row_version, item.contractItem.product_id, item.inventoryItem.custody_status);
      }
      if (item.inventoryBatch) {
        conditions.push(
          `EXISTS (SELECT 1 FROM inventory_batch ib
            WHERE ib.id = ? AND ib.row_version = ? AND ib.product_id = ?
              AND ib.ownership = 'company' AND ib.intended_use = 'sale'
              AND ib.quality_status = 'qualified' AND ib.custody_status = ?
              AND ib.on_hand_quantity >= ? AND ib.allocated_quantity >= ?)`,
        );
        params.push(
          item.inventoryBatch.id, item.inventoryBatch.row_version, item.contractItem.product_id,
          item.inventoryBatch.custody_status, item.quantity, item.quantity,
        );
      }
      conditions.push(
        `COALESCE((SELECT SUM(sa.allocated_quantity) FROM supply_allocation sa
          WHERE sa.contract_item_id = ? AND sa.status = 'active' AND sa.allocation_source_type = ?
            AND ${item.inventoryItemId ? 'sa.inventory_item_id' : 'sa.inventory_batch_id'} = ?), 0) >= ?`,
      );
      params.push(
        item.contractItemId, item.inventoryItemId ? 'on_hand_item' : 'on_hand_batch',
        item.inventoryItemId ?? item.inventoryBatchId, item.quantity,
      );
      if (item.resolvedTargetAsset) {
        conditions.push(
          `EXISTS (SELECT 1 FROM asset a WHERE a.id = ? AND a.row_version = ?
            AND a.contract_item_id = ? AND a.source_type = 'our_contract'
            AND a.lifecycle_status = 'planned' AND (a.serial_no IS NULL OR a.serial_no = '')
            AND a.quantity = 1 AND NOT EXISTS (
              SELECT 1 FROM asset_inventory_item_link l WHERE l.asset_id = a.id AND l.is_active = 1
            ))`,
        );
        params.push(item.resolvedTargetAsset.id, item.resolvedTargetAsset.row_version, item.contractItemId);
      }
      if (preventOtherReady) {
        conditions.push(
          `NOT EXISTS (SELECT 1 FROM delivery_item other_item
            JOIN delivery_order other_order ON other_order.id = other_item.delivery_order_id
            WHERE other_order.id <> ? AND other_order.status = 'ready'
              AND ${item.inventoryItemId ? 'other_item.inventory_item_id' : 'other_item.inventory_batch_id'} = ?)`,
        );
        params.push(excludeOrderId, item.inventoryItemId ?? item.inventoryBatchId);
      }
    }
    for (const [contractItemId, orderQuantity] of contractItemTotals) {
      conditions.push(
        `(SELECT ci.quantity FROM contract_item ci WHERE ci.id = ?) >=
          COALESCE((SELECT b.historical_fulfilled_quantity FROM contract_item_fulfillment_baseline b
                    WHERE b.contract_item_id = ?), -1)
          + COALESCE((SELECT SUM(di.quantity) FROM delivery_item di
              JOIN delivery_order delivery ON delivery.id = di.delivery_order_id
              WHERE di.contract_item_id = ? AND delivery.id <> ?
                AND delivery.status IN ('ready', 'shipped', 'delivered')), 0) + ?`,
      );
      params.push(contractItemId, contractItemId, contractItemId, excludeOrderId, orderQuantity);
    }
    return { conditions, params };
  }

  async listDeliveryOrders(query: DeliveryOrderQuery): Promise<{ items: DeliveryOrderRow[]; total: number }> {
    let whereClause = 'WHERE do.archived_at IS NULL';
    const binds: unknown[] = [];
    if (query.contractId) { whereClause += ' AND do.contract_id = ?'; binds.push(query.contractId); }
    if (query.status) { whereClause += ' AND do.status = ?'; binds.push(query.status); }
    if (query.q) {
      whereClause += ' AND (do.delivery_no LIKE ? OR do.tracking_no LIKE ? OR do.recipient_name LIKE ?)';
      const term = `%${query.q}%`;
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
        `SELECT di.*, ci.seq_no AS contract_item_seq, ci.brand_snapshot, ci.model_snapshot,
                ci.description, ii.serial_no, ib.batch_no,
                COALESCE((SELECT SUM(dri.received_quantity) FROM delivery_receipt_item dri
                          WHERE dri.delivery_item_id = di.id), 0) AS received_quantity
         FROM delivery_item di LEFT JOIN contract_item ci ON ci.id = di.contract_item_id
         LEFT JOIN inventory_item ii ON ii.id = di.inventory_item_id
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

  async createDeliveryOrder(
    input: CreateDeliveryOrderInput,
    creatorAccountId: number,
  ): Promise<{ id: number; deliveryNo: string }> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.created', input.idempotencyKey);
    if (replay) {
      this.assertReplay(replay, null, signature);
      const existing = await this.db.prepare(`SELECT id, delivery_no FROM delivery_order WHERE id = ?`)
        .bind(replay.entityId).first<{ id: number; delivery_no: string }>();
      if (existing) return { id: existing.id, deliveryNo: existing.delivery_no };
    }
    const contract = await this.loadContract(input.contractId);
    const orderShape = {
      id: 0, contract_id: input.contractId, is_direct_ship: input.isDirectShip ? 1 : 0,
      direct_purchase_order_id: input.directPurchaseOrderId ?? null,
    };
    const items = await this.validateItems(orderShape, input.items);
    const now = new Date().toISOString();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const deliveryNo = await this.generateDeliveryNo();
      const statements: D1PreparedStatement[] = [
        this.db.prepare(
          `INSERT INTO delivery_order (
            delivery_no, contract_id, status, carrier_name, tracking_no, recipient_name,
            recipient_phone, shipping_address, is_direct_ship, direct_purchase_order_id,
            remark, row_version, created_at, updated_at
          ) VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        ).bind(
          deliveryNo, input.contractId, input.carrierName ?? null, input.trackingNo ?? null,
          input.recipientName ?? null, input.recipientPhone ?? null, input.shippingAddress ?? null,
          input.isDirectShip ? 1 : 0, input.directPurchaseOrderId ?? null, input.remark ?? null, now, now,
        ),
      ];
      for (const item of items) {
        statements.push(this.db.prepare(
          `INSERT INTO delivery_item (
            delivery_order_id, contract_item_id, inventory_item_id, inventory_batch_id,
            target_asset_id, quantity, created_at, updated_at
          ) SELECT id, ?, ?, ?, ?, ?, ?, ? FROM delivery_order WHERE delivery_no = ?`,
        ).bind(
          item.contractItemId, item.inventoryItemId ?? null, item.inventoryBatchId ?? null,
          item.targetAssetId ?? null, item.quantity, now, now, deliveryNo,
        ));
      }
      const sourceGuards = this.sourceGuardConditions(items, 0, false);
      statements.push(this.actionGuard({
        actorAccountId: creatorAccountId,
        action: 'delivery_order.created',
        entityIdSql: `(SELECT id FROM delivery_order WHERE delivery_no = ?)`,
        entityIdParams: [deliveryNo],
        conditions: [
          `NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delivery_order.created' AND request_id = ?)`,
          `EXISTS (SELECT 1 FROM contract WHERE id = ? AND row_version = ? AND status IN ('signed', 'performing') AND archived_at IS NULL)`,
          ...sourceGuards.conditions,
        ],
        conditionParams: [input.idempotencyKey, contract.id, contract.row_version, ...sourceGuards.params],
        requestId: input.idempotencyKey,
        after: { signature, deliveryNo },
        now,
      }));
      try {
        await runGuardedBatch(this.db, statements, '交付单创建条件已变化，请刷新后重试');
        const created = await this.db.prepare(`SELECT id FROM delivery_order WHERE delivery_no = ?`)
          .bind(deliveryNo).first<{ id: number }>();
        if (!created) throw new AppError('INTERNAL_ERROR', '交付单没有创建成功');
        return { id: created.id, deliveryNo };
      } catch (error) {
        const concurrentReplay = await this.findReplay('delivery_order.created', input.idempotencyKey);
        if (concurrentReplay) {
          this.assertReplay(concurrentReplay, null, signature);
          const existing = await this.db.prepare(`SELECT id, delivery_no FROM delivery_order WHERE id = ?`)
            .bind(concurrentReplay.entityId).first<{ id: number; delivery_no: string }>();
          if (existing) return { id: existing.id, deliveryNo: existing.delivery_no };
        }
        if (isUniqueConstraintFailure(error, /delivery_order\.delivery_no|uq_delivery_order_no/i)) continue;
        throw error;
      }
    }
    throw new AppError('DELIVERY_DISPATCH_CONFLICT', '交付单号并发占用，请重试');
  }

  async updateDeliveryOrder(id: number, input: UpdateDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (order.status !== 'draft') {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有草稿交付单可以修改，待发货单请先取消后重建');
    }
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '数据已被他人修改，请刷新后重试');
    const items = input.items ? await this.validateItems(order, input.items) : null;
    const now = new Date().toISOString();
    const conditions = [
      `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status = 'draft' AND archived_at IS NULL)`,
    ];
    const conditionParams: unknown[] = [id, input.rowVersion];
    if (items) {
      const guards = this.sourceGuardConditions(items, id, false);
      conditions.push(...guards.conditions);
      conditionParams.push(...guards.params);
    }
    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId, action: 'delivery_order.updated', conditions, conditionParams,
        requestId: `delivery:update:${id}:${input.rowVersion}`, after: { id }, entityIdParams: [id], now,
      }),
      this.db.prepare(
        `UPDATE delivery_order
         SET carrier_name = CASE WHEN ? THEN ? ELSE carrier_name END,
             tracking_no = CASE WHEN ? THEN ? ELSE tracking_no END,
             recipient_name = CASE WHEN ? THEN ? ELSE recipient_name END,
             recipient_phone = CASE WHEN ? THEN ? ELSE recipient_phone END,
             shipping_address = CASE WHEN ? THEN ? ELSE shipping_address END,
             remark = CASE WHEN ? THEN ? ELSE remark END,
             row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND status = 'draft'`,
      ).bind(
        input.carrierName !== undefined ? 1 : 0, input.carrierName ?? null,
        input.trackingNo !== undefined ? 1 : 0, input.trackingNo ?? null,
        input.recipientName !== undefined ? 1 : 0, input.recipientName ?? null,
        input.recipientPhone !== undefined ? 1 : 0, input.recipientPhone ?? null,
        input.shippingAddress !== undefined ? 1 : 0, input.shippingAddress ?? null,
        input.remark !== undefined ? 1 : 0, inputStatementValue(input.remark),
        now, id, input.rowVersion,
      ),
    ];
    if (items) {
      statements.push(this.db.prepare(`DELETE FROM delivery_item WHERE delivery_order_id = ?`).bind(id));
      for (const item of items) {
        statements.push(this.db.prepare(
          `INSERT INTO delivery_item (
            delivery_order_id, contract_item_id, inventory_item_id, inventory_batch_id,
            target_asset_id, quantity, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          id, item.contractItemId, item.inventoryItemId ?? null, item.inventoryBatchId ?? null,
          item.targetAssetId ?? null, item.quantity, now, now,
        ));
      }
    }
    await runGuardedBatch(this.db, statements, '交付单已变化，请刷新后重试');
    return true;
  }

  async readyDeliveryOrder(id: number, input: ReadyDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.ready', input.idempotencyKey);
    if (replay) { this.assertReplay(replay, id, signature); return true; }
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (order.status !== 'draft') throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有草稿交付单可以进入待发货');
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '数据已被他人修改，请刷新后重试');
    const rows = await this.db.prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ? ORDER BY id`)
      .bind(id).all<{ id: number; contract_item_id: number; inventory_item_id: number | null; inventory_batch_id: number | null; target_asset_id: number | null; quantity: number }>();
    const rawItems = (rows.results ?? []).map((row) => ({
      id: row.id, contractItemId: row.contract_item_id, inventoryItemId: row.inventory_item_id ?? undefined,
      inventoryBatchId: row.inventory_batch_id ?? undefined, targetAssetId: row.target_asset_id ?? undefined,
      quantity: row.quantity,
    }));
    if (rawItems.length === 0) throw new AppError('DELIVERY_ITEM_MISMATCH', '交付单无明细，不能备货');
    const items = await this.validateItems(order, rawItems);
    const sourceGuards = this.sourceGuardConditions(items, id, true);
    const now = new Date().toISOString();
    try {
      await runGuardedBatch(this.db, [
        this.actionGuard({
          actorAccountId, action: 'delivery_order.ready',
          conditions: [
            `NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delivery_order.ready' AND request_id = ?)`,
            `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status = 'draft' AND archived_at IS NULL)`,
            ...sourceGuards.conditions,
          ],
          conditionParams: [input.idempotencyKey, id, input.rowVersion, ...sourceGuards.params],
          requestId: input.idempotencyKey, entityIdParams: [id], after: { signature }, now,
        }),
        this.db.prepare(
          `UPDATE delivery_order SET status = 'ready', row_version = row_version + 1, updated_at = ?
           WHERE id = ? AND row_version = ? AND status = 'draft'`,
        ).bind(now, id, input.rowVersion),
      ], '备货条件已变化，请刷新后重试');
      return true;
    } catch (error) {
      const concurrentReplay = await this.findReplay('delivery_order.ready', input.idempotencyKey);
      if (concurrentReplay) { this.assertReplay(concurrentReplay, id, signature); return true; }
      throw error;
    }
  }

  private consumeAllocationStatements(
    item: ValidatedDeliveryItem,
    deliveryOrderId: number,
    actorAccountId: number,
    now: string,
  ): D1PreparedStatement[] {
    let remaining = item.quantity;
    const statements: D1PreparedStatement[] = [];
    for (const allocation of item.allocations) {
      if (remaining === 0) break;
      const consumed = Math.min(remaining, allocation.allocated_quantity);
      statements.push(
        consumed === allocation.allocated_quantity
          ? this.db.prepare(
              `UPDATE supply_allocation SET status = 'consumed', updated_at = ?
               WHERE id = ? AND status = 'active' AND allocated_quantity = ?`,
            ).bind(now, allocation.id, allocation.allocated_quantity)
          : this.db.prepare(
              `UPDATE supply_allocation SET allocated_quantity = allocated_quantity - ?, updated_at = ?
               WHERE id = ? AND status = 'active' AND allocated_quantity = ?`,
            ).bind(consumed, now, allocation.id, allocation.allocated_quantity),
        this.db.prepare(
          `INSERT INTO supply_allocation_event (
            supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
          ) VALUES (?, 'consumed', ?, ?, ?, ?)`,
        ).bind(
          allocation.id, consumed, `交付单#${deliveryOrderId}/明细#${item.id}发货消耗`, actorAccountId, now,
        ),
      );
      remaining -= consumed;
    }
    if (remaining !== 0) throw new AppError('SUPPLY_ALLOCATION_CONFLICT', '交付明细的有效供应占用不足');
    return statements;
  }

  async shipDeliveryOrder(id: number, input: ShipDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.shipped', input.idempotencyKey);
    if (replay) { this.assertReplay(replay, id, signature); return true; }
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (order.status !== 'ready') throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '交付单必须先完成备货，才能确认发货');
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '数据已被他人修改，请刷新后重试');
    const rows = await this.db.prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ? ORDER BY id`)
      .bind(id).all<{ id: number; contract_item_id: number; inventory_item_id: number | null; inventory_batch_id: number | null; target_asset_id: number | null; quantity: number }>();
    const rawItems = (rows.results ?? []).map((row) => ({
      id: row.id, contractItemId: row.contract_item_id, inventoryItemId: row.inventory_item_id ?? undefined,
      inventoryBatchId: row.inventory_batch_id ?? undefined, targetAssetId: row.target_asset_id ?? undefined,
      quantity: row.quantity,
    }));
    if (rawItems.length === 0) throw new AppError('DELIVERY_ITEM_MISMATCH', '交付单无明细，不能发货');
    const items = await this.validateItems(order, rawItems);
    const sourceGuards = this.sourceGuardConditions(items, id, false);
    const now = new Date().toISOString();
    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId, action: 'delivery_order.shipped',
        conditions: [
          `NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'delivery_order.shipped' AND request_id = ?)`,
          `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status = 'ready' AND archived_at IS NULL)`,
          ...sourceGuards.conditions,
        ],
        conditionParams: [input.idempotencyKey, id, input.rowVersion, ...sourceGuards.params],
        requestId: input.idempotencyKey, entityIdParams: [id],
        after: { signature, shippedDate: input.shippedDate }, now,
      }),
    ];
    const batchTotals = new Map<number, { quantity: number; row: InventoryBatchRow }>();
    for (const item of items) {
      statements.push(...this.consumeAllocationStatements(item, id, actorAccountId, now));
      if (item.inventoryItem) {
        statements.push(
          this.db.prepare(
            `UPDATE inventory_item SET ownership = 'customer', custody_status = 'customer', intended_use = 'sale',
                 row_version = row_version + 1, updated_at = ?
             WHERE id = ? AND row_version = ? AND ownership = 'company' AND quality_status = 'qualified'`,
          ).bind(now, item.inventoryItem.id, item.inventoryItem.row_version),
          this.db.prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_item_id, quantity, from_custody_status, to_custody_status,
              reference_type, reference_id, created_by_account_id, created_at
            ) VALUES ('issue', ?, 1, ?, 'customer', 'delivery_order', ?, ?, ?)`,
          ).bind(item.inventoryItem.id, item.inventoryItem.custody_status, id, actorAccountId, now),
        );
        if (item.resolvedTargetAsset) {
          statements.push(
            this.db.prepare(
              `UPDATE asset SET serial_no = ?, serial_no_normalized = ?, lifecycle_status = 'active',
                   delivery_date = ?, row_version = row_version + 1, updated_at = ?
               WHERE id = ? AND row_version = ? AND contract_item_id = ?
                 AND lifecycle_status = 'planned' AND (serial_no IS NULL OR serial_no = '')`,
            ).bind(
              item.inventoryItem.serial_no, item.inventoryItem.normalized_serial_no, input.shippedDate,
              now, item.resolvedTargetAsset.id, item.resolvedTargetAsset.row_version, item.contractItemId,
            ),
            this.db.prepare(
              `INSERT INTO asset_history (
                asset_id, event_type, event_date, from_status, to_status, description,
                created_by_account_id, created_at
              ) VALUES (?, 'delivery', ?, 'planned', 'active', '销售发货出库绑定序列号', ?, ?)`,
            ).bind(item.resolvedTargetAsset.id, input.shippedDate, actorAccountId, now),
            this.db.prepare(
              `INSERT INTO asset_inventory_item_link (asset_id, inventory_item_id, is_active, linked_at, created_at)
               VALUES (?, ?, 1, ?, ?)`,
            ).bind(item.resolvedTargetAsset.id, item.inventoryItem.id, now, now),
            this.db.prepare(`UPDATE delivery_item SET target_asset_id = ?, updated_at = ? WHERE id = ? AND delivery_order_id = ?`)
              .bind(item.resolvedTargetAsset.id, now, item.id, id),
          );
        }
      } else if (item.inventoryBatch) {
        const current = batchTotals.get(item.inventoryBatch.id);
        batchTotals.set(item.inventoryBatch.id, { quantity: (current?.quantity ?? 0) + item.quantity, row: item.inventoryBatch });
        statements.push(this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('issue', ?, ?, ?, 'customer', 'delivery_order', ?, ?, ?)`,
        ).bind(item.inventoryBatch.id, item.quantity, item.inventoryBatch.custody_status, id, actorAccountId, now));
      }
    }
    for (const [batchId, aggregate] of batchTotals) {
      statements.push(this.db.prepare(
        `UPDATE inventory_batch SET on_hand_quantity = on_hand_quantity - ?,
             allocated_quantity = allocated_quantity - ?, row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND on_hand_quantity >= ? AND allocated_quantity >= ?`,
      ).bind(
        aggregate.quantity, aggregate.quantity, now, batchId, aggregate.row.row_version,
        aggregate.quantity, aggregate.quantity,
      ));
    }
    statements.push(this.db.prepare(
      `UPDATE delivery_order SET status = 'shipped', shipped_date = ?,
           carrier_name = CASE WHEN ? THEN ? ELSE carrier_name END,
           tracking_no = CASE WHEN ? THEN ? ELSE tracking_no END,
           row_version = row_version + 1, updated_at = ?
       WHERE id = ? AND row_version = ? AND status = 'ready'`,
    ).bind(
      input.shippedDate, input.carrierName !== undefined ? 1 : 0, input.carrierName ?? null,
      input.trackingNo !== undefined ? 1 : 0, input.trackingNo ?? null, now, id, input.rowVersion,
    ));
    try {
      await runGuardedBatch(this.db, statements, '发货条件已变化，请刷新后重试');
      return true;
    } catch (error) {
      const concurrentReplay = await this.findReplay('delivery_order.shipped', input.idempotencyKey);
      if (concurrentReplay) { this.assertReplay(concurrentReplay, id, signature); return true; }
      throw error;
    }
  }

  async receiveDeliveryOrder(id: number, input: ReceiveDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const signature = JSON.stringify(input);
    const replay = await this.findReplay('delivery_order.received', input.idempotencyKey);
    if (replay) { this.assertReplay(replay, id, signature); return true; }
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (!['shipped', 'delivered'].includes(order.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '交付单尚未发货，不能登记签收');
    }
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '交付单已被他人修改，请刷新后重试');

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
      if (!item) throw new AppError('DELIVERY_ITEM_MISMATCH', '签收明细不属于当前交付单');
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
      await runGuardedBatch(this.db, statements, '签收数量或交付单版本已变化，请刷新后重试');
      return true;
    } catch (error) {
      const concurrentReplay = await this.findReplay('delivery_order.received', input.idempotencyKey);
      if (concurrentReplay) { this.assertReplay(concurrentReplay, id, signature); return true; }
      throw error;
    }
  }

  async cancelDeliveryOrder(id: number, input: CancelDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const order = await this.db
      .prepare(`SELECT status, row_version FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<{ status: string; row_version: number }>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (!['draft', 'ready'].includes(order.status)) {
      throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有草稿或待发货交付单可以取消');
    }
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '交付单已被他人修改，请刷新后重试');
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

  private async loadReversalAllocationEvents(
    deliveryOrderId: number,
    item: { id: number; contract_item_id: number; inventory_item_id: number | null; inventory_batch_id: number | null; quantity: number },
  ): Promise<Array<{ allocation_id: number; quantity: number; allocation_status: string; allocated_quantity: number }>> {
    const rows = await this.db.prepare(
      `SELECT sae.supply_allocation_id AS allocation_id, sae.quantity,
              sa.status AS allocation_status, sa.allocated_quantity
       FROM supply_allocation_event sae JOIN supply_allocation sa ON sa.id = sae.supply_allocation_id
       WHERE sae.event_type = 'consumed' AND sae.reason = ? AND sa.contract_item_id = ?
         AND ${item.inventory_item_id ? 'sa.inventory_item_id' : 'sa.inventory_batch_id'} = ? ORDER BY sae.id`,
    ).bind(
      `交付单#${deliveryOrderId}/明细#${item.id}发货消耗`, item.contract_item_id,
      item.inventory_item_id ?? item.inventory_batch_id,
    ).all<{ allocation_id: number; quantity: number; allocation_status: string; allocated_quantity: number }>();
    const events = rows.results ?? [];
    if (events.reduce((sum, event) => sum + event.quantity, 0) !== item.quantity) {
      throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '无法准确还原原发货占用，已阻止冲销以避免账实不一致');
    }
    return events;
  }

  async reverseDeliveryOrder(id: number, input: ReverseDeliveryOrderInput, actorAccountId: number): Promise<boolean> {
    const order = await this.db.prepare(`SELECT * FROM delivery_order WHERE id = ? AND archived_at IS NULL`)
      .bind(id).first<DeliveryOrderRow>();
    if (!order) throw new AppError('NOT_FOUND', '交付单不存在');
    if (order.status !== 'shipped') throw new AppError('DELIVERY_ORDER_STATUS_INVALID', '只有未签收的已发货交付单可以冲销');
    if (order.row_version !== input.rowVersion) throw new AppError('STALE_WRITE', '交付单已被他人修改，请刷新后重试');
    const receipt = await this.db.prepare(`SELECT id FROM delivery_receipt WHERE delivery_order_id = ? LIMIT 1`)
      .bind(id).first<{ id: number }>();
    if (receipt) throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '该交付单已有签收记录，请走销售退回流程');
    const itemResult = await this.db.prepare(`SELECT * FROM delivery_item WHERE delivery_order_id = ? ORDER BY id`)
      .bind(id).all<{ id: number; contract_item_id: number; inventory_item_id: number | null; inventory_batch_id: number | null; target_asset_id: number | null; quantity: number }>();
    const items = itemResult.results ?? [];
    const eventsByItem = new Map<number, Array<{ allocation_id: number; quantity: number; allocation_status: string; allocated_quantity: number }>>();
    for (const item of items) eventsByItem.set(item.id, await this.loadReversalAllocationEvents(id, item));
    const now = new Date().toISOString();
    const conditions = [
      `EXISTS (SELECT 1 FROM delivery_order WHERE id = ? AND row_version = ? AND status = 'shipped' AND archived_at IS NULL)`,
      `NOT EXISTS (SELECT 1 FROM delivery_receipt WHERE delivery_order_id = ?)`,
      `NOT EXISTS (SELECT 1 FROM delivery_reversal WHERE delivery_order_id = ?)`,
    ];
    const conditionParams: unknown[] = [id, input.rowVersion, id, id];
    for (const item of items) {
      if (item.inventory_item_id) {
        conditions.push(`EXISTS (SELECT 1 FROM inventory_item WHERE id = ? AND ownership = 'customer' AND custody_status = 'customer')`);
        conditionParams.push(item.inventory_item_id);
      }
      if (item.target_asset_id) {
        conditions.push(
          `EXISTS (SELECT 1 FROM asset a JOIN asset_inventory_item_link l ON l.asset_id = a.id AND l.is_active = 1
            WHERE a.id = ? AND a.contract_item_id = ? AND l.inventory_item_id = ? AND a.lifecycle_status = 'active')`,
        );
        conditionParams.push(item.target_asset_id, item.contract_item_id, item.inventory_item_id);
      }
    }
    const statements: D1PreparedStatement[] = [
      this.actionGuard({
        actorAccountId, action: 'delivery_order.reversed', conditions, conditionParams,
        requestId: `delivery:reverse:${id}:${input.rowVersion}`, entityIdParams: [id],
        after: { status: 'reversed' }, reason: input.reason, now,
      }),
    ];
    const batchTotals = new Map<number, number>();
    for (const item of items) {
      for (const event of eventsByItem.get(item.id) ?? []) {
        if (event.allocation_status === 'consumed') {
          statements.push(this.db.prepare(
            `UPDATE supply_allocation SET status = 'active', updated_at = ? WHERE id = ? AND status = 'consumed'`,
          ).bind(now, event.allocation_id));
        } else if (event.allocation_status === 'active') {
          statements.push(this.db.prepare(
            `UPDATE supply_allocation SET allocated_quantity = allocated_quantity + ?, updated_at = ?
             WHERE id = ? AND status = 'active' AND allocated_quantity = ?`,
          ).bind(event.quantity, now, event.allocation_id, event.allocated_quantity));
        } else {
          throw new AppError('REVERSAL_DEPENDENCY_BLOCK', '原供应占用已释放或改变，不能安全冲销');
        }
        statements.push(this.db.prepare(
          `INSERT INTO supply_allocation_event (
            supply_allocation_id, event_type, quantity, reason, created_by_account_id, created_at
          ) VALUES (?, 'reassigned', ?, ?, ?, ?)`,
        ).bind(event.allocation_id, event.quantity, `交付单#${id}冲销恢复占用`, actorAccountId, now));
      }
      if (item.inventory_item_id) {
        statements.push(
          this.db.prepare(
            `UPDATE inventory_item SET ownership = 'company', custody_status = 'company',
                 row_version = row_version + 1, updated_at = ?
             WHERE id = ? AND ownership = 'customer' AND custody_status = 'customer'`,
          ).bind(now, item.inventory_item_id),
          this.db.prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_item_id, quantity, from_custody_status, to_custody_status,
              reference_type, reference_id, created_by_account_id, created_at
            ) VALUES ('reversal', ?, 1, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
          ).bind(item.inventory_item_id, id, actorAccountId, now),
        );
        if (item.target_asset_id) {
          statements.push(
            this.db.prepare(
              `UPDATE asset SET serial_no = NULL, serial_no_normalized = NULL, lifecycle_status = 'planned',
                   delivery_date = NULL, row_version = row_version + 1, updated_at = ?
               WHERE id = ? AND contract_item_id = ? AND lifecycle_status = 'active'`,
            ).bind(now, item.target_asset_id, item.contract_item_id),
            this.db.prepare(
              `INSERT INTO asset_history (
                asset_id, event_type, event_date, from_status, to_status, description,
                created_by_account_id, created_at
              ) VALUES (?, 'correction', ?, 'active', 'planned', '发货冲销解绑序列号', ?, ?)`,
            ).bind(item.target_asset_id, now.slice(0, 10), actorAccountId, now),
            this.db.prepare(
              `UPDATE asset_inventory_item_link SET is_active = 0, unlinked_at = ?
               WHERE asset_id = ? AND inventory_item_id = ? AND is_active = 1`,
            ).bind(now, item.target_asset_id, item.inventory_item_id),
          );
        }
      } else if (item.inventory_batch_id) {
        batchTotals.set(item.inventory_batch_id, (batchTotals.get(item.inventory_batch_id) ?? 0) + item.quantity);
        statements.push(this.db.prepare(
          `INSERT INTO inventory_movement (
            movement_type, inventory_batch_id, quantity, from_custody_status, to_custody_status,
            reference_type, reference_id, created_by_account_id, created_at
          ) VALUES ('reversal', ?, ?, 'customer', 'company', 'delivery_order', ?, ?, ?)`,
        ).bind(item.inventory_batch_id, item.quantity, id, actorAccountId, now));
      }
    }
    for (const [batchId, quantity] of batchTotals) {
      statements.push(this.db.prepare(
        `UPDATE inventory_batch SET on_hand_quantity = on_hand_quantity + ?,
             allocated_quantity = allocated_quantity + ?, row_version = row_version + 1, updated_at = ? WHERE id = ?`,
      ).bind(quantity, quantity, now, batchId));
    }
    statements.push(
      this.db.prepare(
        `INSERT INTO delivery_reversal (delivery_order_id, reason, reversed_by_account_id, created_at)
         VALUES (?, ?, ?, ?)`,
      ).bind(id, input.reason, actorAccountId, now),
      this.db.prepare(
        `UPDATE delivery_order SET status = 'reversed', row_version = row_version + 1, updated_at = ?
         WHERE id = ? AND row_version = ? AND status = 'shipped'`,
      ).bind(now, id, input.rowVersion),
    );
    await runGuardedBatch(this.db, statements, '交付单或下游事实已变化，请刷新后重试');
    return true;
  }
}

function inputStatementValue(value: string | null | undefined): string | null {
  return value ?? null;
}

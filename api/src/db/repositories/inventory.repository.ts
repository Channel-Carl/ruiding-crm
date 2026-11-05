import { stockCreatedAudit, stockUpdateAudit } from '../transaction/stock-audit';
import type { RequestOperationContext } from '../../lib/actor';
import {
  auditStatement,
  guardedAuditStatement,
  auditObjectSql,
} from '../transaction/audit-and-settings';
import { escapeLike } from '../../lib/query';
import { beijingToday, normalizeSerialNo } from '@ruiding/shared';
import type {
  CreateInventoryAdjustmentInput,
  CreateOpeningBalanceInput,
  InventoryBatchListQuery,
  InventoryCustodyStatus,
  InventoryItemListQuery,
  InventoryMovementListQuery,
  InventoryOwnership,
  InventoryQualityStatus,
  InventoryProductAvailability,
  QueryInventoryAdjustmentInput,
  QueryOpeningBalanceInput,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { autoLockBatchForPendingContracts } from '../../lib/allocation-sql';
import { BATCH_FIFO_ORDER_SQL } from '../../lib/batch-fifo';
import { isGuardedAuditFailure, isUniqueConstraintFailure } from '../transaction/guarded-batch';

function buildBatchFilter(filters: InventoryBatchListQuery) {
  const conditions: string[] = ['1=1'];
  const params: unknown[] = [];

  if (filters.sellableOnly) {
    conditions.push(SELLABLE_BATCH_SQL);
  }
  if (filters.productId) {
    conditions.push('b.product_id = ?');
    params.push(filters.productId);
  }
  if (filters.supplierId) {
    conditions.push('b.supplier_id = ?');
    params.push(filters.supplierId);
  }
  if (filters.ownership) {
    conditions.push('b.ownership = ?');
    params.push(filters.ownership);
  }
  if (filters.custodyStatus) {
    if (filters.custodyStatus !== 'all') {
      conditions.push('b.custody_status = ?');
      params.push(filters.custodyStatus);
    }
  }
  if (filters.qualityStatus) {
    conditions.push('b.quality_status = ?');
    params.push(filters.qualityStatus);
  }
  if (filters.q?.trim()) {
    const escaped = escapeLike(filters.q.trim());
    conditions.push(
      `(b.batch_no LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR p.brand LIKE ? ESCAPE '\\' OR p.model LIKE ? ESCAPE '\\')`,
    );
    params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
  }

  const whereClause = conditions.join(' AND ');
  return { whereClause, params };
}

const BATCH_LIST_SELECT_SQL = `
  SELECT
    b.*,
    p.name AS product_name, p.specification AS product_specification,
    p.brand AS product_brand,
    p.model AS product_model,
    p.category AS product_category,
    p.unit AS product_unit,
    s.name AS supplier_name
  FROM inventory_batch b
  JOIN product p ON p.id = b.product_id
  LEFT JOIN supplier s ON s.id = b.supplier_id`;

export const ACTIVE_ITEM_ALLOCATION_SQL = `EXISTS (
  SELECT 1 FROM supply_allocation active_allocation
  WHERE active_allocation.inventory_item_id = i.id
    AND active_allocation.status = 'active'
    AND active_allocation.allocation_source_type = 'on_hand_item'
)`;

// Shared by the ledger filters and the product availability summary.
export const SELLABLE_ITEM_BASE_SQL = `i.ownership = 'company' AND i.custody_status = 'company'
  AND i.intended_use = 'sale' AND i.quality_status = 'qualified'
  AND i.archived_at IS NULL`;
export const SELLABLE_ITEM_SQL = `${SELLABLE_ITEM_BASE_SQL} AND NOT ${ACTIVE_ITEM_ALLOCATION_SQL}`;
export const SELLABLE_BATCH_BASE_SQL = `b.ownership = 'company' AND b.custody_status = 'company'
  AND b.intended_use = 'sale' AND b.quality_status = 'qualified'`;
export const SELLABLE_BATCH_SQL = `${SELLABLE_BATCH_BASE_SQL}
  AND (b.on_hand_quantity - b.allocated_quantity) > 0`;

const ALLOCATED_CONTRACT_INFO_SQL = `
  (SELECT c.id FROM supply_allocation sa
   JOIN contract_item ci ON ci.id = sa.contract_item_id
   JOIN contract c ON c.id = ci.contract_id
   WHERE sa.inventory_item_id = i.id AND sa.status = 'active'
   LIMIT 1) AS allocated_contract_id,
  (SELECT c.contract_no FROM supply_allocation sa
   JOIN contract_item ci ON ci.id = sa.contract_item_id
   JOIN contract c ON c.id = ci.contract_id
   WHERE sa.inventory_item_id = i.id AND sa.status = 'active'
   LIMIT 1) AS allocated_contract_no,
  (SELECT c.title FROM supply_allocation sa
   JOIN contract_item ci ON ci.id = sa.contract_item_id
   JOIN contract c ON c.id = ci.contract_id
   WHERE sa.inventory_item_id = i.id AND sa.status = 'active'
   LIMIT 1) AS allocated_contract_title
`;

const ACTIVE_ASSET_INFO_SQL = `
  COALESCE(
    link.asset_id,
    (SELECT a2.id FROM supply_allocation sa2
     JOIN asset a2 ON a2.contract_item_id = sa2.contract_item_id
     WHERE sa2.inventory_item_id = i.id AND sa2.status = 'active'
       AND (a2.serial_no_normalized = i.normalized_serial_no OR a2.serial_no = i.serial_no)
       AND a2.archived_at IS NULL
     LIMIT 1)
  ) AS active_asset_id,
  COALESCE(
    ou.name,
    (SELECT ou2.name FROM supply_allocation sa2
     JOIN asset a2 ON a2.contract_item_id = sa2.contract_item_id
     JOIN organization_unit ou2 ON ou2.id = a2.installed_organization_unit_id
     WHERE sa2.inventory_item_id = i.id AND sa2.status = 'active'
       AND (a2.serial_no_normalized = i.normalized_serial_no OR a2.serial_no = i.serial_no)
       AND a2.archived_at IS NULL
     LIMIT 1)
  ) AS active_asset_customer_name
`;

export type OpeningBalanceRow = {
  id: number;
  product_id: number;
  inventory_mode: string;
  quantity: number;
  unit_cost_cents: number;
  currency: string;
  status: string;
  confirmed_by_account_id: number | null;
  confirmed_by_account_name?: string | null;
  inbound_date: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  brand: string;
  model: string;
  product_specification?: string;
  product_name: string;
};

export type InventoryItemRow = {
  id: number;
  brand: string;
  model: string;
  serial_no: string;
  normalized_serial_no: string;
  product_id: number;
  product_specification?: string;
  product_name?: string;
  product_category?: string;
  supplier_id: number | null;
  supplier_name?: string | null;
  ownership: InventoryOwnership;
  custody_status: InventoryCustodyStatus;
  intended_use: string;
  quality_status: InventoryQualityStatus;
  receipt_item_id: number | null;
  inbound_date: string;
  inbound_cost_cents?: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
  is_allocated: number;
  active_asset_id?: number | null;
  active_asset_customer_name?: string | null;
  allocated_contract_id?: number | null;
  allocated_contract_no?: string | null;
  allocated_contract_title?: string | null;
};

export type InventoryBatchRow = {
  id: number;
  batch_no: string;
  product_id: number;
  product_specification?: string;
  product_name?: string;
  product_brand?: string;
  product_model?: string;
  product_category?: string;
  product_unit?: string | null;
  supplier_id: number | null;
  supplier_name?: string | null;
  receipt_item_id: number | null;
  inbound_date: string;
  on_hand_quantity: number;
  allocated_quantity: number;
  inbound_cost_cents?: number;
  ownership: InventoryOwnership;
  custody_status: InventoryCustodyStatus;
  intended_use: string;
  quality_status: InventoryQualityStatus;
  row_version: number;
  created_at: string;
  updated_at: string;
};

export type InventoryBatchContractAllocationRow = {
  contract_id: number;
  contract_no: string;
  contract_title: string;
  allocated_quantity: number;
};

export type InventoryMovementRow = {
  id: number;
  movement_type: string;
  inventory_item_id: number | null;
  inventory_batch_id: number | null;
  item_serial_no?: string | null;
  item_brand?: string | null;
  item_model?: string | null;
  batch_no?: string | null;
  product_name?: string | null;
  quantity: number;
  from_custody_status: string;
  to_custody_status: string;
  reference_type: string;
  reference_id: number;
  created_by_account_id: number;
  created_by_account_name?: string;
  created_at: string;
};

export type SerialHistoryRow = {
  id: number;
  inventory_item_id: number;
  previous_serial_no: string;
  new_serial_no: string;
  reason: string;
  changed_by_account_id: number;
  changed_by_account_name?: string;
  created_at: string;
};

export class InventoryRepository {
  constructor(private readonly db: D1Database) {}

  async productAvailability(): Promise<InventoryProductAvailability[]> {
    const result = await this.db
      .prepare(
        `
      WITH stock AS (
        SELECT i.product_id, 'serial' AS inventory_mode, COUNT(*) AS available_quantity
        FROM inventory_item i WHERE ${SELLABLE_ITEM_SQL} GROUP BY i.product_id
        UNION ALL
        SELECT b.product_id, 'batch', SUM(b.on_hand_quantity - b.allocated_quantity)
        FROM inventory_batch b WHERE ${SELLABLE_BATCH_SQL} GROUP BY b.product_id
      )
      SELECT p.id AS productId, p.brand, p.model, p.name AS productName,
        p.specification, p.unit, stock.inventory_mode AS inventoryMode,
        stock.available_quantity AS availableQuantity
      FROM stock JOIN product p ON p.id = stock.product_id
      ORDER BY p.brand, p.model, p.id, stock.inventory_mode
    `,
      )
      .all<InventoryProductAvailability>();
    return result.results;
  }

  async findItemById(id: number): Promise<InventoryItemRow | null> {
    return this.db
      .prepare(
        `SELECT 
          i.*, 
          p.name AS product_name, p.specification AS product_specification, 
          p.category AS product_category,
          s.name AS supplier_name,
          ${ACTIVE_ITEM_ALLOCATION_SQL} AS is_allocated,
          ${ALLOCATED_CONTRACT_INFO_SQL},
          ${ACTIVE_ASSET_INFO_SQL}
        FROM inventory_item i
        JOIN product p ON p.id = i.product_id
        LEFT JOIN supplier s ON s.id = i.supplier_id
        LEFT JOIN asset_inventory_item_link link ON link.inventory_item_id = i.id AND link.is_active = 1
        LEFT JOIN asset a ON a.id = link.asset_id
        LEFT JOIN organization_unit ou ON ou.id = a.installed_organization_unit_id
        WHERE i.id = ?`,
      )
      .bind(id)
      .first<InventoryItemRow>();
  }

  async findItemByBrandAndNormalizedSerial(
    brand: string,
    normalizedSerial: string,
  ): Promise<InventoryItemRow | null> {
    return this.db
      .prepare(
        `SELECT i.*, p.name AS product_name, p.specification AS product_specification,
          ${ACTIVE_ITEM_ALLOCATION_SQL} AS is_allocated
        FROM inventory_item i
        JOIN product p ON p.id = i.product_id
        WHERE i.brand = ? AND i.normalized_serial_no = ?`,
      )
      .bind(brand, normalizedSerial)
      .first<InventoryItemRow>();
  }

  async listItems(filters: {
    page: number;
    pageSize: number;
    q?: string;
    productId?: number;
    supplierId?: number;
    ownership?: string;
    custodyStatus?: string;
    intendedUse?: string;
    qualityStatus?: string;
    sellableOnly?: boolean;
    includeArchived?: boolean;
    sort?: 'inbound_asc';
  }): Promise<{ items: InventoryItemRow[]; total: number }> {
    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!filters.includeArchived) {
      conditions.push('i.archived_at IS NULL');
    }
    if (filters.sellableOnly) {
      conditions.push(SELLABLE_ITEM_SQL);
    }
    if (filters.productId) {
      conditions.push('i.product_id = ?');
      params.push(filters.productId);
    }
    if (filters.supplierId) {
      conditions.push('i.supplier_id = ?');
      params.push(filters.supplierId);
    }
    if (filters.ownership) {
      conditions.push('i.ownership = ?');
      params.push(filters.ownership);
    }
    if (filters.custodyStatus) {
      if (filters.custodyStatus !== 'all') {
        conditions.push('i.custody_status = ?');
        params.push(filters.custodyStatus);
      }
    } else if (!filters.sellableOnly) {
      // 默认视图仅展示公司在库与在途实物，已交付客户现场等实物默认隐藏（仅在特意筛选保管位置“客户现场”或查流水时可见）
      conditions.push("i.custody_status IN ('company', 'in_transit')");
    }
    if (filters.intendedUse) {
      conditions.push('i.intended_use = ?');
      params.push(filters.intendedUse);
    }
    if (filters.qualityStatus) {
      conditions.push('i.quality_status = ?');
      params.push(filters.qualityStatus);
    }
    if (filters.q?.trim()) {
      const escaped = escapeLike(filters.q.trim());
      conditions.push(
        `(i.serial_no LIKE ? ESCAPE '\\' OR i.model LIKE ? ESCAPE '\\' OR i.brand LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\')`,
      );
      params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
    }

    const whereClause = conditions.join(' AND ');
    const countSql = `SELECT COUNT(*) AS total FROM inventory_item i JOIN product p ON p.id = i.product_id WHERE ${whereClause}`;
    const countRes = await this.db
      .prepare(countSql)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const orderBy = filters.sort === 'inbound_asc' ? 'i.inbound_date ASC, i.id ASC' : 'i.id DESC';
    const selectSql = `
      SELECT
        i.*,
        p.name AS product_name, p.specification AS product_specification,
        p.category AS product_category,
        s.name AS supplier_name,
        ${ACTIVE_ITEM_ALLOCATION_SQL} AS is_allocated,
        ${ALLOCATED_CONTRACT_INFO_SQL},
        ${ACTIVE_ASSET_INFO_SQL}
      FROM inventory_item i
      JOIN product p ON p.id = i.product_id
      LEFT JOIN supplier s ON s.id = i.supplier_id
      LEFT JOIN asset_inventory_item_link link ON link.inventory_item_id = i.id AND link.is_active = 1
      LEFT JOIN asset a ON a.id = link.asset_id
      LEFT JOIN organization_unit ou ON ou.id = a.installed_organization_unit_id
      WHERE ${whereClause}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?`;

    const itemsRes = await this.db
      .prepare(selectSql)
      .bind(...params, filters.pageSize, offset)
      .all<InventoryItemRow>();

    return {
      items: itemsRes.results ?? [],
      total,
    };
  }

  async listSerialHistory(itemId: number): Promise<SerialHistoryRow[]> {
    const res = await this.db
      .prepare(
        `SELECT h.*, a.display_name AS changed_by_account_name
        FROM inventory_item_serial_history h
        JOIN account a ON a.id = h.changed_by_account_id
        WHERE h.inventory_item_id = ?
        ORDER BY h.id DESC`,
      )
      .bind(itemId)
      .all<SerialHistoryRow>();

    return res.results ?? [];
  }

  // --- Batches ---
  async findBatchById(id: number): Promise<InventoryBatchRow | null> {
    return this.db
      .prepare(
        `SELECT 
          b.*, 
          p.name AS product_name, p.specification AS product_specification, 
          p.brand AS product_brand,
          p.model AS product_model,
          p.category AS product_category,
          p.unit AS product_unit,
          s.name AS supplier_name
        FROM inventory_batch b
        JOIN product p ON p.id = b.product_id
        LEFT JOIN supplier s ON s.id = b.supplier_id
        WHERE b.id = ?`,
      )
      .bind(id)
      .first<InventoryBatchRow>();
  }

  async listBatchContractAllocations(
    batchId: number,
  ): Promise<InventoryBatchContractAllocationRow[]> {
    const result = await this.db
      .prepare(
        `SELECT c.id AS contract_id, c.contract_no, c.title AS contract_title,
                SUM(sa.allocated_quantity) AS allocated_quantity
         FROM supply_allocation sa
         JOIN contract_item ci ON ci.id = sa.contract_item_id
         JOIN contract c ON c.id = ci.contract_id
         WHERE sa.inventory_batch_id = ?
           AND sa.allocation_source_type = 'on_hand_batch'
           AND sa.status = 'active'
         GROUP BY c.id, c.contract_no, c.title
         ORDER BY c.contract_no ASC, c.id ASC`,
      )
      .bind(batchId)
      .all<InventoryBatchContractAllocationRow>();
    return result.results;
  }

  async findBatchByNo(batchNo: string): Promise<InventoryBatchRow | null> {
    return this.db
      .prepare(
        `SELECT 
          b.*, 
          p.name AS product_name, p.specification AS product_specification, 
          p.brand AS product_brand,
          p.model AS product_model,
          p.category AS product_category, 
          p.unit AS product_unit
        FROM inventory_batch b
        JOIN product p ON p.id = b.product_id
        WHERE b.batch_no = ?`,
      )
      .bind(batchNo)
      .first<InventoryBatchRow>();
  }

  async listBatches(
    filters: InventoryBatchListQuery,
  ): Promise<{ items: InventoryBatchRow[]; total: number }> {
    const { whereClause, params } = buildBatchFilter(filters);
    const countSql = `SELECT COUNT(*) AS total FROM inventory_batch b JOIN product p ON p.id = b.product_id WHERE ${whereClause}`;
    const countRes = await this.db
      .prepare(countSql)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `${BATCH_LIST_SELECT_SQL}
      WHERE ${whereClause}
      ORDER BY ${BATCH_FIFO_ORDER_SQL}
      LIMIT ? OFFSET ?`;

    const itemsRes = await this.db
      .prepare(selectSql)
      .bind(...params, filters.pageSize, offset)
      .all<InventoryBatchRow>();

    return {
      items: itemsRes.results ?? [],
      total,
    };
  }

  async listBatchGroupRows(
    filters: InventoryBatchListQuery,
  ): Promise<{ items: InventoryBatchRow[]; total: number }> {
    const { whereClause, params } = buildBatchFilter(filters);
    // Page product identities before selecting their batches; a product cannot straddle pages.
    const [countResult, itemsResult] = await this.db.batch([
      this.db
        .prepare(
          `
        SELECT COUNT(DISTINCT b.product_id) AS total
        FROM inventory_batch b JOIN product p ON p.id = b.product_id
        WHERE ${whereClause}
      `,
        )
        .bind(...params),
      this.db
        .prepare(
          `${BATCH_LIST_SELECT_SQL}
        WHERE ${whereClause} AND b.product_id IN (
          SELECT b.product_id
          FROM inventory_batch b JOIN product p ON p.id = b.product_id
          WHERE ${whereClause}
          GROUP BY b.product_id
          ORDER BY MAX(b.id) DESC
          LIMIT ? OFFSET ?
        )
        ORDER BY MAX(b.id) OVER (PARTITION BY b.product_id) DESC, ${BATCH_FIFO_ORDER_SQL}
      `,
        )
        .bind(...params, ...params, filters.pageSize, (filters.page - 1) * filters.pageSize),
    ]);
    return {
      items: itemsResult!.results as InventoryBatchRow[],
      total: (countResult!.results[0] as { total: number }).total,
    };
  }

  async listMovements(filters: {
    page: number;
    pageSize: number;
    inventoryItemId?: number;
    inventoryBatchId?: number;
    movementType?: string;
    referenceType?: string;
  }): Promise<{ items: InventoryMovementRow[]; total: number }> {
    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filters.inventoryItemId) {
      conditions.push('m.inventory_item_id = ?');
      params.push(filters.inventoryItemId);
    }
    if (filters.inventoryBatchId) {
      conditions.push('m.inventory_batch_id = ?');
      params.push(filters.inventoryBatchId);
    }
    if (filters.movementType) {
      conditions.push('m.movement_type = ?');
      params.push(filters.movementType);
    }
    if (filters.referenceType) {
      conditions.push('m.reference_type = ?');
      params.push(filters.referenceType);
    }

    const whereClause = conditions.join(' AND ');
    const countRes = await this.db
      .prepare(`SELECT COUNT(*) AS total FROM inventory_movement m WHERE ${whereClause}`)
      .bind(...params)
      .first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `
      SELECT 
        m.*,
        i.serial_no AS item_serial_no,
        i.brand AS item_brand,
        i.model AS item_model,
        b.batch_no AS batch_no,
        COALESCE(pi.name, pb.name) AS product_name,
        a.display_name AS created_by_account_name
      FROM inventory_movement m
      LEFT JOIN inventory_item i ON i.id = m.inventory_item_id
      LEFT JOIN product pi ON pi.id = i.product_id
      LEFT JOIN inventory_batch b ON b.id = m.inventory_batch_id
      LEFT JOIN product pb ON pb.id = b.product_id
      JOIN account a ON a.id = m.created_by_account_id
      WHERE ${whereClause}
      ORDER BY m.id DESC
      LIMIT ? OFFSET ?`;

    const itemsRes = await this.db
      .prepare(selectSql)
      .bind(...params, filters.pageSize, offset)
      .all<InventoryMovementRow>();

    return {
      items: itemsRes.results ?? [],
      total,
    };
  }

  /**
   * 余额重建函数（单一规则源）：
   * 从 inventory_movement 不可变流水累加/累减当前在库余额
   */
  async reconstructBatchBalance(batchId: number): Promise<number> {
    const res = await this.db
      .prepare(
        `SELECT 
          SUM(
            CASE 
              WHEN to_custody_status = 'company' AND from_custody_status != 'company' THEN quantity
              WHEN from_custody_status = 'company' AND to_custody_status != 'company' THEN -quantity
              ELSE 0
            END
          ) AS net_balance
        FROM inventory_movement
        WHERE inventory_batch_id = ?`,
      )
      .bind(batchId)
      .first<{ net_balance: number | null }>();

    return res?.net_balance ?? 0;
  }

  // --- Asset link ---
  async findActiveAssetLinkByItemId(itemId: number): Promise<{ asset_id: number } | null> {
    return this.db
      .prepare(
        'SELECT asset_id FROM asset_inventory_item_link WHERE inventory_item_id = ? AND is_active = 1',
      )
      .bind(itemId)
      .first<{ asset_id: number }>();
  }

  async findActiveAssetLinkByAssetId(
    assetId: number,
  ): Promise<{ inventory_item_id: number } | null> {
    return this.db
      .prepare(
        'SELECT inventory_item_id FROM asset_inventory_item_link WHERE asset_id = ? AND is_active = 1',
      )
      .bind(assetId)
      .first<{ inventory_item_id: number }>();
  }

  private async nextId(table: 'inventory_adjustment' | 'inventory_batch'): Promise<number> {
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
    context: RequestOperationContext;
    before?: unknown;
    after?: unknown;
  }): D1PreparedStatement {
    const audit = guardedAuditStatement({
      accountId: input.context.actorAccountId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      reason: input.reason,
      requestId: input.context.requestId,
      ipHash: input.context.ipHash,
      createdAt: input.context.now,
      metadata: { operationId: input.context.operationId },
      guards: [],
      requireCondition: { sql: input.conditionSql, params: input.conditionParams },
    });
    return this.db.prepare(audit.sql).bind(...audit.params);
  }

  private async generateNo(table: string, col: string, prefixCode: string): Promise<string> {
    const today = beijingToday().replace(/-/g, '').slice(2);
    const prefix = `${prefixCode}${today}`;
    const row = await this.db
      .prepare(`SELECT ${col} FROM ${table} WHERE ${col} LIKE ? ORDER BY ${col} DESC LIMIT 1`)
      .bind(`${prefix}%`)
      .first<Record<string, string>>();
    if (!row || !row[col]) {
      return `${prefix}001`;
    }
    const lastSeq = parseInt(row[col].slice(prefix.length), 10);
    const nextSeq = String(lastSeq + 1).padStart(3, '0');
    return `${prefix}${nextSeq}`;
  }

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

  async createInventoryAdjustment(
    input: CreateInventoryAdjustmentInput,
    context: RequestOperationContext,
  ) {
    const actorAccountId = context.actorAccountId;
    const adjNo = await this.generateNo('inventory_adjustment', 'adjustment_no', 'ADJ');
    const now = context.now;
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
        context,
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
        after: {
          adjustmentId: adjId,
          adjustmentNo: adjNo,
          inventoryItemId: input.inventoryItemId ?? null,
          inventoryBatchId: input.inventoryBatchId ?? null,
          quantityDelta: input.quantityDelta,
          adjustmentType: input.adjustmentType,
          evidenceNotes: input.evidenceNotes,
          rowVersion: 1,
        },
        entityType: 'inventory_adjustment',
        entityId: adjId,
        reason: input.reason,
        now,
      }),
      this.db
        .prepare(
          `INSERT INTO inventory_adjustment (
          id, adjustment_no, adjustment_type, inventory_item_id, inventory_batch_id,
          quantity_delta, reason, evidence_notes, approved_by_account_id,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        )
        .bind(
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
        const newQualityStatus =
          input.adjustmentType === 'stock_out_scrap' ? 'scrapped' : 'unqualified';
        batchStatements.push(
          stockUpdateAudit(this.db, context, 'inventory_item', 'r.id=?', [input.inventoryItemId], {
            custodyStatus: { sql: '?', params: [newCustodyStatus] },
            qualityStatus: { sql: '?', params: [newQualityStatus] },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [now] },
          }),
          this.db
            .prepare(
              `UPDATE inventory_item
              SET custody_status = ?,
                  quality_status = ?,
                  row_version = row_version + 1,
                  updated_at = ?
              WHERE id = ?`,
            )
            .bind(newCustodyStatus, newQualityStatus, now, input.inventoryItemId),
        );

        batchStatements.push(
          this.db
            .prepare(
              `INSERT INTO inventory_movement (
                movement_type, inventory_item_id, quantity, from_custody_status,
                to_custody_status, reference_type, reference_id, created_by_account_id, created_at
              ) VALUES ('adjustment', ?, ?, 'company', ?, 'inventory_adjustment', ?, ?, ?)`,
            )
            .bind(
              input.inventoryItemId,
              Math.abs(input.quantityDelta),
              newCustodyStatus,
              adjId,
              actorAccountId,
              now,
            ),
          stockCreatedAudit(this.db, context, 'inventory_movement'),
        );
      } else {
        batchStatements.push(
          stockUpdateAudit(this.db, context, 'inventory_item', 'r.id=?', [input.inventoryItemId], {
            custodyStatus: { sql: "'company'" },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [now] },
          }),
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
          stockCreatedAudit(this.db, context, 'inventory_movement'),
        );
      }
    } else if (input.inventoryBatchId) {
      batchStatements.push(
        stockUpdateAudit(
          this.db,
          context,
          'inventory_batch',
          'r.id=? AND r.on_hand_quantity+?>=r.allocated_quantity',
          [input.inventoryBatchId, input.quantityDelta],
          {
            onHandQuantity: { sql: 'r.on_hand_quantity+?', params: [input.quantityDelta] },
            rowVersion: { sql: 'r.row_version+1' },
            updatedAt: { sql: '?', params: [now] },
          },
        ),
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
        stockCreatedAudit(this.db, context, 'inventory_movement'),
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
          p.name AS product_name, p.specification AS product_specification,
          a.display_name AS confirmed_by_account_name
        FROM inventory_opening_balance iob
        JOIN product p ON p.id = iob.product_id
        LEFT JOIN account a ON a.id = iob.confirmed_by_account_id
        ${whereClause}
        ORDER BY iob.id DESC
        LIMIT ? OFFSET ?`,
      )
      .bind(...params, pageSize, offset)
      .all<OpeningBalanceRow>();

    return {
      items: rowsRes.results ?? [],
      total: countRes?.total ?? 0,
      page,
      pageSize,
    };
  }

  async createOpeningBalance(input: CreateOpeningBalanceInput, context: RequestOperationContext) {
    const actorAccountId = context.actorAccountId;
    const now = context.now;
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
    if (input.currency !== 'CNY') {
      throw new AppError('VALIDATION_ERROR', '期初库存模型未记录历史汇率，当前只能登记人民币成本');
    }
    const insert = this.db
      .prepare(
        `INSERT INTO inventory_opening_balance (
          product_id, inventory_mode, quantity, unit_cost_cents, currency, status, inbound_date, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)
        RETURNING id`,
      )
      .bind(
        input.productId,
        input.inventoryMode,
        input.quantity,
        input.unitCostCents,
        input.currency ?? 'CNY',
        input.inboundDate,
        input.notes ?? null,
        now,
        now,
      );
    const audit = auditStatement({
      accountId: context.actorAccountId,
      action: 'inventory.opening_balance_created',
      entityType: 'inventory_opening_balance',
      entityId: { sql: 'ob.id', params: [] },
      after: auditObjectSql({
        id: { sql: 'ob.id' },
        productId: { sql: 'ob.product_id' },
        inventoryMode: { sql: 'ob.inventory_mode' },
        quantity: { sql: 'ob.quantity' },
        unitCostCents: { sql: 'ob.unit_cost_cents' },
        currency: { sql: 'ob.currency' },
        status: { sql: 'ob.status' },
        inboundDate: { sql: 'ob.inbound_date' },
        notes: { sql: 'ob.notes' },
      }),
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: now,
      metadata: { operationId: context.operationId },
      rowSource: {
        sql: 'FROM inventory_opening_balance ob WHERE ob.id = last_insert_rowid()',
        params: [],
      },
    });
    const results = await this.db.batch([insert, this.db.prepare(audit.sql).bind(...audit.params)]);
    return { id: Number(results[0]!.meta.last_row_id) };
  }

  async confirmOpeningBalance(id: number, context: RequestOperationContext, serialNos?: string[]) {
    const actorAccountId = context.actorAccountId;
    const row = await this.db
      .prepare(`SELECT * FROM inventory_opening_balance WHERE id = ?`)
      .bind(id)
      .first<any>();

    if (!row) throw new AppError('NOT_FOUND', '期初记录不存在');
    if (row.status === 'confirmed' && row.inventory_mode === 'batch') {
      const root = await this.db
        .prepare(
          `SELECT json_extract(after_json,'$._audit.operationId') AS operation_id FROM audit_log WHERE entity_type='inventory_opening_balance' AND entity_id=? AND action='inventory.opening_balance_confirmed' AND json_valid(after_json) AND json_extract(after_json,'$._audit.schemaVersion')=1`,
        )
        .bind(id)
        .first<{ operation_id: string }>();
      if (root) {
        await autoLockBatchForPendingContracts(this.db, row.product_id, context.now, {
          accountId: context.actorAccountId,
          requestId: context.requestId,
          ipHash: context.ipHash,
          causedByOperationId: root.operation_id,
        });
        return true;
      }
    }
    if (row.status !== 'draft') throw new AppError('STALE_WRITE', '期初记录已确认，请刷新后重试');
    if (row.currency !== 'CNY') {
      throw new AppError('VALIDATION_ERROR', '期初库存缺少历史汇率，不能按人民币成本确认');
    }

    if (row.inventory_mode === 'serial') {
      return this.confirmSerialOpeningBalance(row, serialNos ?? [], context);
    }

    const now = context.now;
    const today = beijingToday().replace(/-/g, '').slice(2);
    const batchNo = `OB-${today}-${row.id}`;
    const batchId = await this.nextId('inventory_batch');
    const statements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        context,
        conditionSql: `(SELECT status FROM inventory_opening_balance WHERE id = ?) = 'draft'
          AND NOT EXISTS (SELECT 1 FROM inventory_batch WHERE batch_no = ?)`,
        conditionParams: [id, batchNo],
        actorAccountId,
        action: 'inventory.opening_balance_confirmed',
        before: { status: row.status, confirmedByAccountId: row.confirmed_by_account_id ?? null },
        after: {
          status: 'confirmed',
          confirmedByAccountId: context.actorAccountId,
          productId: row.product_id,
          inventoryBatchId: batchId,
          quantity: row.quantity,
          unitCostCents: row.unit_cost_cents,
          inboundDate: row.inbound_date,
        },
        entityType: 'inventory_opening_balance',
        entityId: id,
        now,
      }),
      this.db
        .prepare(
          `INSERT INTO inventory_batch (
          id, product_id, batch_no, on_hand_quantity, quality_status, inbound_date, inbound_cost_cents, row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'qualified', ?, ?, 1, ?, ?)`,
        )
        .bind(
          batchId,
          row.product_id,
          batchNo,
          row.quantity,
          row.inbound_date,
          row.unit_cost_cents ?? 0,
          now,
          now,
        ),
      stockCreatedAudit(this.db, context, 'inventory_batch'),
      this.db
        .prepare(
          `INSERT INTO inventory_movement (
          movement_type, inventory_batch_id, quantity, from_custody_status,
          to_custody_status, reference_type, reference_id, created_by_account_id, created_at
        ) VALUES ('adjustment', ?, ?, 'none', 'company', 'initial_import', ?, ?, ?)`,
        )
        .bind(batchId, row.quantity, id, actorAccountId, now),
      stockCreatedAudit(this.db, context, 'inventory_movement'),
      this.db
        .prepare(
          `UPDATE inventory_opening_balance
        SET status = 'confirmed', confirmed_by_account_id = ?, updated_at = ?
        WHERE id = ? AND status = 'draft'`,
        )
        .bind(actorAccountId, now, id),
    ];
    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '期初库存已确认或批次号冲突，请刷新后重试');
      }
      throw error;
    }
    // 批次入库后，自动为等待该产品的生效合同补充批次锁定
    await autoLockBatchForPendingContracts(this.db, row.product_id, now, {
      accountId: context.actorAccountId,
      requestId: context.requestId,
      ipHash: context.ipHash,
      causedByOperationId: context.operationId,
    });
    return true;
  }

  /**
   * 序列号型期初：确认时必须逐台提供真实序列号，本次调用内原子落库存实物与不可变流水。
   */
  private async confirmSerialOpeningBalance(
    row: {
      id: number;
      product_id: number;
      quantity: number;
      unit_cost_cents?: number;
      inbound_date?: string;
    },
    serialNos: string[],
    context: RequestOperationContext,
  ): Promise<boolean> {
    const actorAccountId = context.actorAccountId;
    const now = context.now;
    if (serialNos.length !== row.quantity) {
      throw new AppError(
        'VALIDATION_ERROR',
        `期初数量为 ${row.quantity}，需逐台登记 ${row.quantity} 个序列号，实际提交 ${serialNos.length} 个`,
      );
    }

    const entries = serialNos.map((serialNo) => ({
      serialNo: serialNo.trim(),
      normalizedSerialNo: normalizeSerialNo(serialNo),
    }));
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!entry.normalizedSerialNo) {
        throw new AppError('VALIDATION_ERROR', '序列号不能为空');
      }
      if (seen.has(entry.normalizedSerialNo)) {
        throw new AppError('INVENTORY_SERIAL_DUPLICATE', `期初清单内序列号重复：${entry.serialNo}`);
      }
      seen.add(entry.normalizedSerialNo);
    }

    const product = await this.db
      .prepare(`SELECT brand, model FROM product WHERE id = ?`)
      .bind(row.product_id)
      .first<{ brand: string; model: string }>();
    if (!product) {
      throw new AppError('VALIDATION_ERROR', '产品不存在');
    }

    const placeholders = entries.map(() => '?').join(', ');
    const conflict = await this.db
      .prepare(
        `SELECT serial_no FROM inventory_item
        WHERE brand = ? AND normalized_serial_no IN (${placeholders})`,
      )
      .bind(product.brand, ...entries.map((entry) => entry.normalizedSerialNo))
      .first<{ serial_no: string }>();
    if (conflict) {
      throw new AppError(
        'INVENTORY_SERIAL_DUPLICATE',
        `品牌 ${product.brand} 下已存在序列号为 ${conflict.serial_no} 的设备`,
      );
    }

    const statements: D1PreparedStatement[] = [
      this.invariantAuditStatement({
        context,
        conditionSql: `(SELECT status FROM inventory_opening_balance WHERE id = ?) = 'draft'`,
        conditionParams: [row.id],
        actorAccountId,
        action: 'inventory.opening_balance_confirmed',
        before: { status: 'draft', confirmedByAccountId: null },
        after: {
          status: 'confirmed',
          confirmedByAccountId: context.actorAccountId,
          productId: row.product_id,
          quantity: row.quantity,
          unitCostCents: row.unit_cost_cents,
          inboundDate: row.inbound_date,
        },
        entityType: 'inventory_opening_balance',
        entityId: row.id,
        now,
      }),
    ];

    for (const entry of entries) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO inventory_item (
              brand, model, serial_no, normalized_serial_no, product_id,
              ownership, custody_status, intended_use, quality_status,
              inbound_date, inbound_cost_cents, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'company', 'company', 'sale', 'qualified', ?, ?, 1, ?, ?)`,
          )
          .bind(
            product.brand,
            product.model,
            entry.serialNo,
            entry.normalizedSerialNo,
            row.product_id,
            row.inbound_date || beijingToday(now),
            row.unit_cost_cents ?? 0,
            now,
            now,
          ),
        stockCreatedAudit(this.db, context, 'inventory_item'),
      );
      statements.push(
        this.db
          .prepare(
            `INSERT INTO inventory_movement (
              movement_type, inventory_item_id, quantity, from_custody_status,
              to_custody_status, reference_type, reference_id, created_by_account_id, created_at
            ) SELECT 'adjustment', id, 1, 'none', 'company', 'initial_import', ?, ?, ?
              FROM inventory_item WHERE brand = ? AND normalized_serial_no = ?`,
          )
          .bind(row.id, actorAccountId, now, product.brand, entry.normalizedSerialNo),
        stockCreatedAudit(this.db, context, 'inventory_movement'),
      );
    }

    statements.push(
      this.db
        .prepare(
          `UPDATE inventory_opening_balance
          SET status = 'confirmed', confirmed_by_account_id = ?, updated_at = ?
          WHERE id = ? AND status = 'draft'`,
        )
        .bind(actorAccountId, now, row.id),
    );

    try {
      await this.db.batch(statements);
    } catch (error) {
      if (isUniqueConstraintFailure(error, /inventory_item/)) {
        throw new AppError('INVENTORY_SERIAL_DUPLICATE', '序列号已被其他设备占用，请核对后重试');
      }
      if (isGuardedAuditFailure(error)) {
        throw new AppError('STALE_WRITE', '期初库存已确认，请刷新后重试');
      }
      throw error;
    }
    return true;
  }
}

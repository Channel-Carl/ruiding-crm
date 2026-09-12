import { escapeLike } from '../../lib/query';
import type {
  InventoryBatchListQuery,
  InventoryCustodyStatus,
  InventoryItemListQuery,
  InventoryMovementListQuery,
  InventoryOwnership,
  InventoryQualityStatus,
} from '@ruiding/shared';

export type InventoryItemRow = {
  id: number;
  brand: string;
  model: string;
  serial_no: string;
  normalized_serial_no: string;
  product_id: number;
  product_name?: string;
  product_category?: string;
  supplier_id: number | null;
  supplier_name?: string | null;
  ownership: InventoryOwnership;
  custody_status: InventoryCustodyStatus;
  intended_use: string;
  quality_status: InventoryQualityStatus;
  receipt_item_id: number | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
  active_asset_id?: number | null;
  active_asset_customer_name?: string | null;
};

export type InventoryBatchRow = {
  id: number;
  batch_no: string;
  product_id: number;
  product_name?: string;
  product_category?: string;
  product_unit?: string | null;
  supplier_id: number | null;
  supplier_name?: string | null;
  receipt_item_id: number | null;
  on_hand_quantity: number;
  allocated_quantity: number;
  ownership: InventoryOwnership;
  custody_status: InventoryCustodyStatus;
  intended_use: string;
  quality_status: InventoryQualityStatus;
  row_version: number;
  created_at: string;
  updated_at: string;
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

  async findItemById(id: number): Promise<InventoryItemRow | null> {
    return this.db
      .prepare(
        `SELECT 
          i.*, 
          p.name AS product_name, 
          p.category AS product_category,
          s.name AS supplier_name,
          link.asset_id AS active_asset_id,
          ou.name AS active_asset_customer_name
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
        `SELECT i.*, p.name AS product_name 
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
  }): Promise<{ items: InventoryItemRow[]; total: number }> {
    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];

    if (!filters.includeArchived) {
      conditions.push('i.archived_at IS NULL');
    }
    if (filters.sellableOnly) {
      conditions.push(
        "i.ownership = 'company' AND i.custody_status = 'company' AND i.intended_use = 'sale' AND i.quality_status = 'qualified' AND i.archived_at IS NULL",
      );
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
      conditions.push('i.custody_status = ?');
      params.push(filters.custodyStatus);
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
      conditions.push('(i.serial_no LIKE ? OR i.model LIKE ? OR i.brand LIKE ? OR p.name LIKE ?)');
      params.push(`%${escaped}%`, `%${escaped}%`, `%${escaped}%`, `%${escaped}%`);
    }

    const whereClause = conditions.join(' AND ');
    const countSql = `SELECT COUNT(*) AS total FROM inventory_item i JOIN product p ON p.id = i.product_id WHERE ${whereClause}`;
    const countRes = await this.db.prepare(countSql).bind(...params).first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `
      SELECT 
        i.*, 
        p.name AS product_name, 
        p.category AS product_category,
        s.name AS supplier_name,
        link.asset_id AS active_asset_id,
        ou.name AS active_asset_customer_name
      FROM inventory_item i
      JOIN product p ON p.id = i.product_id
      LEFT JOIN supplier s ON s.id = i.supplier_id
      LEFT JOIN asset_inventory_item_link link ON link.inventory_item_id = i.id AND link.is_active = 1
      LEFT JOIN asset a ON a.id = link.asset_id
      LEFT JOIN organization_unit ou ON ou.id = a.installed_organization_unit_id
      WHERE ${whereClause}
      ORDER BY i.id DESC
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

  async insertItem(item: {
    brand: string;
    model: string;
    serialNo: string;
    normalizedSerialNo: string;
    productId: number;
    supplierId?: number | null;
    ownership: string;
    custodyStatus: string;
    intendedUse: string;
    qualityStatus: string;
    receiptItemId?: number | null;
    createdAt: string;
    updatedAt: string;
  }): Promise<number> {
    const res = await this.db
      .prepare(
        `INSERT INTO inventory_item (
          brand, model, serial_no, normalized_serial_no, product_id, supplier_id,
          ownership, custody_status, intended_use, quality_status, receipt_item_id,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        item.brand,
        item.model,
        item.serialNo,
        item.normalizedSerialNo,
        item.productId,
        item.supplierId ?? null,
        item.ownership,
        item.custodyStatus,
        item.intendedUse,
        item.qualityStatus,
        item.receiptItemId ?? null,
        item.createdAt,
        item.updatedAt,
      )
      .run();

    return res.meta.last_row_id as number;
  }

  async updateItemSerialNo(
    id: number,
    newSerialNo: string,
    newNormalizedSerialNo: string,
    expectedRowVersion: number,
    now: string,
  ): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE inventory_item
        SET serial_no = ?, normalized_serial_no = ?, row_version = row_version + 1, updated_at = ?
        WHERE id = ? AND row_version = ?`,
      )
      .bind(newSerialNo, newNormalizedSerialNo, now, id, expectedRowVersion)
      .run();

    return (res.meta.changes ?? 0) > 0;
  }

  async updateItemStatus(
    id: number,
    fields: {
      ownership?: string;
      custodyStatus?: string;
      intendedUse?: string;
      qualityStatus?: string;
    },
    expectedRowVersion: number,
    now: string,
  ): Promise<boolean> {
    const sets: string[] = ['updated_at = ?', 'row_version = row_version + 1'];
    const params: unknown[] = [now];

    if (fields.ownership) {
      sets.push('ownership = ?');
      params.push(fields.ownership);
    }
    if (fields.custodyStatus) {
      sets.push('custody_status = ?');
      params.push(fields.custodyStatus);
    }
    if (fields.intendedUse) {
      sets.push('intended_use = ?');
      params.push(fields.intendedUse);
    }
    if (fields.qualityStatus) {
      sets.push('quality_status = ?');
      params.push(fields.qualityStatus);
    }

    params.push(id, expectedRowVersion);

    const res = await this.db
      .prepare(`UPDATE inventory_item SET ${sets.join(', ')} WHERE id = ? AND row_version = ?`)
      .bind(...params)
      .run();

    return (res.meta.changes ?? 0) > 0;
  }

  async insertSerialHistory(record: {
    inventoryItemId: number;
    previousSerialNo: string;
    newSerialNo: string;
    reason: string;
    changedByAccountId: number;
    createdAt: string;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO inventory_item_serial_history (
          inventory_item_id, previous_serial_no, new_serial_no, reason, changed_by_account_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        record.inventoryItemId,
        record.previousSerialNo,
        record.newSerialNo,
        record.reason,
        record.changedByAccountId,
        record.createdAt,
      )
      .run();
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
          p.name AS product_name, 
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

  async findBatchByNo(batchNo: string): Promise<InventoryBatchRow | null> {
    return this.db
      .prepare(
        `SELECT b.*, p.name AS product_name, p.category AS product_category, p.unit AS product_unit
        FROM inventory_batch b
        JOIN product p ON p.id = b.product_id
        WHERE b.batch_no = ?`,
      )
      .bind(batchNo)
      .first<InventoryBatchRow>();
  }

  async listBatches(filters: {
    page: number;
    pageSize: number;
    q?: string;
    productId?: number;
    supplierId?: number;
    ownership?: string;
    custodyStatus?: string;
    qualityStatus?: string;
    sellableOnly?: boolean;
  }): Promise<{ items: InventoryBatchRow[]; total: number }> {
    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];

    if (filters.sellableOnly) {
      conditions.push(
        "b.ownership = 'company' AND b.custody_status = 'company' AND b.intended_use = 'sale' AND b.quality_status = 'qualified' AND (b.on_hand_quantity - b.allocated_quantity) > 0",
      );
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
      conditions.push('b.custody_status = ?');
      params.push(filters.custodyStatus);
    }
    if (filters.qualityStatus) {
      conditions.push('b.quality_status = ?');
      params.push(filters.qualityStatus);
    }
    if (filters.q?.trim()) {
      const escaped = escapeLike(filters.q.trim());
      conditions.push('(b.batch_no LIKE ? OR p.name LIKE ?)');
      params.push(`%${escaped}%`, `%${escaped}%`);
    }

    const whereClause = conditions.join(' AND ');
    const countSql = `SELECT COUNT(*) AS total FROM inventory_batch b JOIN product p ON p.id = b.product_id WHERE ${whereClause}`;
    const countRes = await this.db.prepare(countSql).bind(...params).first<{ total: number }>();
    const total = countRes?.total ?? 0;

    const offset = (filters.page - 1) * filters.pageSize;
    const selectSql = `
      SELECT 
        b.*, 
        p.name AS product_name, 
        p.category AS product_category,
        p.unit AS product_unit,
        s.name AS supplier_name
      FROM inventory_batch b
      JOIN product p ON p.id = b.product_id
      LEFT JOIN supplier s ON s.id = b.supplier_id
      WHERE ${whereClause}
      ORDER BY b.id DESC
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

  async insertBatch(batch: {
    batchNo: string;
    productId: number;
    supplierId?: number | null;
    receiptItemId?: number | null;
    onHandQuantity: number;
    allocatedQuantity?: number;
    ownership: string;
    custodyStatus: string;
    intendedUse: string;
    qualityStatus: string;
    createdAt: string;
    updatedAt: string;
  }): Promise<number> {
    const res = await this.db
      .prepare(
        `INSERT INTO inventory_batch (
          batch_no, product_id, supplier_id, receipt_item_id, on_hand_quantity,
          allocated_quantity, ownership, custody_status, intended_use, quality_status,
          row_version, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .bind(
        batch.batchNo,
        batch.productId,
        batch.supplierId ?? null,
        batch.receiptItemId ?? null,
        batch.onHandQuantity,
        batch.allocatedQuantity ?? 0,
        batch.ownership,
        batch.custodyStatus,
        batch.intendedUse,
        batch.qualityStatus,
        batch.createdAt,
        batch.updatedAt,
      )
      .run();

    return res.meta.last_row_id as number;
  }

  async updateBatchQuantities(
    batchId: number,
    deltaOnHand: number,
    deltaAllocated: number,
    expectedRowVersion: number,
    now: string,
  ): Promise<boolean> {
    const res = await this.db
      .prepare(
        `UPDATE inventory_batch
        SET 
          on_hand_quantity = on_hand_quantity + ?,
          allocated_quantity = allocated_quantity + ?,
          row_version = row_version + 1,
          updated_at = ?
        WHERE id = ? 
          AND row_version = ?
          AND (on_hand_quantity + ?) >= 0
          AND (allocated_quantity + ?) >= 0`,
      )
      .bind(
        deltaOnHand,
        deltaAllocated,
        now,
        batchId,
        expectedRowVersion,
        deltaOnHand,
        deltaAllocated,
      )
      .run();

    return (res.meta.changes ?? 0) > 0;
  }

  // --- Movements ---
  async insertMovement(movement: {
    movementType: string;
    inventoryItemId?: number | null;
    inventoryBatchId?: number | null;
    quantity: number;
    fromCustodyStatus: string;
    toCustodyStatus: string;
    referenceType: string;
    referenceId: number;
    createdByAccountId: number;
    createdAt: string;
  }): Promise<number> {
    const res = await this.db
      .prepare(
        `INSERT INTO inventory_movement (
          movement_type, inventory_item_id, inventory_batch_id, quantity,
          from_custody_status, to_custody_status, reference_type, reference_id,
          created_by_account_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        movement.movementType,
        movement.inventoryItemId ?? null,
        movement.inventoryBatchId ?? null,
        movement.quantity,
        movement.fromCustodyStatus,
        movement.toCustodyStatus,
        movement.referenceType,
        movement.referenceId,
        movement.createdByAccountId,
        movement.createdAt,
      )
      .run();

    return res.meta.last_row_id as number;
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
  async linkAsset(assetId: number, itemId: number, now: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO asset_inventory_item_link (asset_id, inventory_item_id, is_active, linked_at, created_at)
        VALUES (?, ?, 1, ?, ?)`,
      )
      .bind(assetId, itemId, now, now)
      .run();
  }

  async unlinkAsset(assetId: number, itemId: number, now: string): Promise<void> {
    await this.db
      .prepare(
        `UPDATE asset_inventory_item_link
        SET is_active = 0, unlinked_at = ?
        WHERE asset_id = ? AND inventory_item_id = ? AND is_active = 1`,
      )
      .bind(now, assetId, itemId)
      .run();
  }

  async findActiveAssetLinkByItemId(itemId: number): Promise<{ asset_id: number } | null> {
    return this.db
      .prepare(
        'SELECT asset_id FROM asset_inventory_item_link WHERE inventory_item_id = ? AND is_active = 1',
      )
      .bind(itemId)
      .first<{ asset_id: number }>();
  }

  async findActiveAssetLinkByAssetId(assetId: number): Promise<{ inventory_item_id: number } | null> {
    return this.db
      .prepare(
        'SELECT inventory_item_id FROM asset_inventory_item_link WHERE asset_id = ? AND is_active = 1',
      )
      .bind(assetId)
      .first<{ inventory_item_id: number }>();
  }
}

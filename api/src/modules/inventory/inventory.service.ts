import {
  calculateBatchAvailable,
  isBatchSellable,
  isItemSellable,
  normalizeSerialNo,
  type CorrectSerialRequest,
  type DirectInitialStockInRequest,
  type InventoryBatchListQuery,
  type InventoryBatchPublic,
  type InventoryItemListQuery,
  type InventoryItemPublic,
  type InventoryMovementListQuery,
  type InventoryMovementPublic,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  InventoryRepository,
  type InventoryBatchRow,
  type InventoryItemRow,
  type InventoryMovementRow,
} from '../../db/repositories/inventory.repository';
import { ProductRepository } from '../../db/repositories/product.repository';
import { auditStatement } from '../../db/transaction/audit-and-settings';

function toPublicItem(row: InventoryItemRow): InventoryItemPublic {
  return {
    id: row.id,
    brand: row.brand,
    model: row.model,
    serialNo: row.serial_no,
    normalizedSerialNo: row.normalized_serial_no,
    productId: row.product_id,
    productName: row.product_name,
    productCategory: row.product_category,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    ownership: row.ownership,
    custodyStatus: row.custody_status,
    intendedUse: row.intended_use as InventoryItemPublic['intendedUse'],
    qualityStatus: row.quality_status,
    receiptItemId: row.receipt_item_id,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    archivedByAccountId: row.archived_by_account_id,
    isSellable: isItemSellable({
      ownership: row.ownership,
      custodyStatus: row.custody_status,
      intendedUse: row.intended_use,
      qualityStatus: row.quality_status,
      archivedAt: row.archived_at,
    }),
    activeAssetId: row.active_asset_id ?? null,
    activeAssetCustomerName: row.active_asset_customer_name ?? null,
  };
}

function toPublicBatch(row: InventoryBatchRow): InventoryBatchPublic {
  const isSellable = isBatchSellable({
    ownership: row.ownership,
    custodyStatus: row.custody_status,
    intendedUse: row.intended_use,
    qualityStatus: row.quality_status,
  });
  const availableQuantity = calculateBatchAvailable(row.on_hand_quantity, row.allocated_quantity);

  return {
    id: row.id,
    batchNo: row.batch_no,
    productId: row.product_id,
    productName: row.product_name,
    productCategory: row.product_category,
    productUnit: row.product_unit,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    receiptItemId: row.receipt_item_id,
    onHandQuantity: row.on_hand_quantity,
    allocatedQuantity: row.allocated_quantity,
    availableQuantity,
    ownership: row.ownership,
    custodyStatus: row.custody_status,
    intendedUse: row.intended_use as InventoryBatchPublic['intendedUse'],
    qualityStatus: row.quality_status,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isSellable,
  };
}

function toPublicMovement(row: InventoryMovementRow): InventoryMovementPublic {
  return {
    id: row.id,
    movementType: row.movement_type as InventoryMovementPublic['movementType'],
    inventoryItemId: row.inventory_item_id,
    inventoryBatchId: row.inventory_batch_id,
    itemSerialNo: row.item_serial_no,
    itemBrand: row.item_brand,
    itemModel: row.item_model,
    batchNo: row.batch_no,
    productName: row.product_name,
    quantity: row.quantity,
    fromCustodyStatus: row.from_custody_status,
    toCustodyStatus: row.to_custody_status,
    referenceType: row.reference_type as InventoryMovementPublic['referenceType'],
    referenceId: row.reference_id,
    createdByAccountId: row.created_by_account_id,
    createdByAccountName: row.created_by_account_name,
    createdAt: row.created_at,
  };
}

export class InventoryService {
  constructor(private readonly db: D1Database) {}

  async listItems(query: InventoryItemListQuery): Promise<{ items: InventoryItemPublic[]; total: number }> {
    const repo = new InventoryRepository(this.db);
    const { items, total } = await repo.listItems(query);
    return {
      items: items.map(toPublicItem),
      total,
    };
  }

  async getItemDetail(id: number): Promise<{
    item: InventoryItemPublic;
    serialHistory: Array<{
      id: number;
      previousSerialNo: string;
      newSerialNo: string;
      reason: string;
      changedByAccountId: number;
      changedByAccountName?: string;
      createdAt: string;
    }>;
  }> {
    const repo = new InventoryRepository(this.db);
    const item = await repo.findItemById(id);
    if (!item) {
      throw new AppError('NOT_FOUND', '实物设备不存在');
    }

    const history = await repo.listSerialHistory(id);
    return {
      item: toPublicItem(item),
      serialHistory: history.map((h) => ({
        id: h.id,
        previousSerialNo: h.previous_serial_no,
        newSerialNo: h.new_serial_no,
        reason: h.reason,
        changedByAccountId: h.changed_by_account_id,
        changedByAccountName: h.changed_by_account_name,
        createdAt: h.created_at,
      })),
    };
  }

  async correctSerial(
    id: number,
    input: CorrectSerialRequest,
    accountId: number,
  ): Promise<InventoryItemPublic> {
    const repo = new InventoryRepository(this.db);
    const item = await repo.findItemById(id);
    if (!item) {
      throw new AppError('NOT_FOUND', '实物设备不存在');
    }

    const newNormalized = normalizeSerialNo(input.newSerialNo);
    if (!newNormalized) {
      throw new AppError('VALIDATION_ERROR', '序列号不能为空');
    }

    if (newNormalized === item.normalized_serial_no) {
      throw new AppError('VALIDATION_ERROR', '新序列号与原序列号规范化后一致，无需更正');
    }

    const existing = await repo.findItemByBrandAndNormalizedSerial(item.brand, newNormalized);
    if (existing && existing.id !== id) {
      throw new AppError('INVENTORY_SERIAL_DUPLICATE', `品牌 ${item.brand} 下已存在序列号为 ${input.newSerialNo} 的设备`);
    }

    const now = new Date().toISOString();
    const updated = await repo.updateItemSerialNo(
      id,
      input.newSerialNo.trim(),
      newNormalized,
      input.rowVersion,
      now,
    );

    if (!updated) {
      throw new AppError('STALE_WRITE', '实物设备已被其他人修改，请刷新后重试');
    }

    await repo.insertSerialHistory({
      inventoryItemId: id,
      previousSerialNo: item.serial_no,
      newSerialNo: input.newSerialNo.trim(),
      reason: input.reason.trim(),
      changedByAccountId: accountId,
      createdAt: now,
    });

    const audit = auditStatement({
      accountId,
      action: 'inventory_item.correct_serial',
      entityType: 'inventory_item',
      entityId: id,
      before: { serialNo: item.serial_no },
      after: {
        serialNo: input.newSerialNo.trim(),
        reason: input.reason.trim(),
      },
      requestId: 'internal',
      ipHash: null,
      createdAt: now,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();

    const reloaded = await repo.findItemById(id);
    return toPublicItem(reloaded!);
  }

  async listBatches(query: InventoryBatchListQuery): Promise<{ items: InventoryBatchPublic[]; total: number }> {
    const repo = new InventoryRepository(this.db);
    const { items, total } = await repo.listBatches(query);
    return {
      items: items.map(toPublicBatch),
      total,
    };
  }

  async getBatchDetail(id: number): Promise<InventoryBatchPublic> {
    const repo = new InventoryRepository(this.db);
    const batch = await repo.findBatchById(id);
    if (!batch) {
      throw new AppError('NOT_FOUND', '数量批次不存在');
    }
    return toPublicBatch(batch);
  }

  async verifyBatchBalance(id: number): Promise<{
    batchId: number;
    currentOnHand: number;
    reconstructedBalance: number;
    isConsistent: boolean;
  }> {
    const repo = new InventoryRepository(this.db);
    const batch = await repo.findBatchById(id);
    if (!batch) {
      throw new AppError('NOT_FOUND', '数量批次不存在');
    }
    const reconstructed = await repo.reconstructBatchBalance(id);
    return {
      batchId: id,
      currentOnHand: batch.on_hand_quantity,
      reconstructedBalance: reconstructed,
      isConsistent: batch.on_hand_quantity === reconstructed,
    };
  }

  async listMovements(
    query: InventoryMovementListQuery,
  ): Promise<{ items: InventoryMovementPublic[]; total: number }> {
    const repo = new InventoryRepository(this.db);
    const { items, total } = await repo.listMovements(query);
    return {
      items: items.map(toPublicMovement),
      total,
    };
  }

  /**
   * 期初库存录入（幂等、受控、记录不可变流水）：
   */
  async initialStockIn(
    input: DirectInitialStockInRequest,
    accountId: number,
  ): Promise<{
    success: boolean;
    createdItemIds: number[];
    createdBatchIds: number[];
  }> {
    const productRepo = new ProductRepository(this.db);
    const product = await productRepo.findById(input.productId);
    if (!product) {
      throw new AppError('NOT_FOUND', '产品不存在');
    }
    if (!product.is_active) {
      throw new AppError('VALIDATION_ERROR', '产品已停用，无法录入期初库存');
    }
    if (!product.inventory_mode) {
      throw new AppError('PRODUCT_SUPPLY_UNCONFIGURED', '该产品尚未配置库存模式，请先在产品主数据中配置');
    }
    if (product.inventory_mode === 'none') {
      throw new AppError('VALIDATION_ERROR', '非库存品产品不支持录入库存');
    }

    const repo = new InventoryRepository(this.db);
    const now = new Date().toISOString();
    const createdItemIds: number[] = [];
    const createdBatchIds: number[] = [];

    if (product.inventory_mode === 'serial') {
      if (!input.serialItems || input.serialItems.length === 0) {
        throw new AppError('VALIDATION_ERROR', '序列号管理商品必须至少录入一台设备序列号');
      }

      // Check in-payload duplicates
      const seenSerials = new Set<string>();
      for (const item of input.serialItems) {
        const norm = normalizeSerialNo(item.serialNo);
        if (!norm) {
          throw new AppError('VALIDATION_ERROR', '序列号不能为空');
        }
        if (seenSerials.has(norm)) {
          throw new AppError('INVENTORY_SERIAL_DUPLICATE', `录入明细中存在重复序列号: ${item.serialNo}`);
        }
        seenSerials.add(norm);

        const brand = item.brand?.trim() || product.brand;
        const existing = await repo.findItemByBrandAndNormalizedSerial(brand, norm);
        if (existing) {
          throw new AppError('INVENTORY_SERIAL_DUPLICATE', `系统已存在品牌 ${brand} 序列号为 ${item.serialNo} 的实物`);
        }
      }

      for (const item of input.serialItems) {
        const brand = item.brand?.trim() || product.brand;
        const model = item.model?.trim() || product.model;
        const norm = normalizeSerialNo(item.serialNo);

        const itemId = await repo.insertItem({
          brand,
          model,
          serialNo: item.serialNo.trim(),
          normalizedSerialNo: norm,
          productId: input.productId,
          supplierId: input.supplierId,
          ownership: 'company',
          custodyStatus: 'company',
          intendedUse: input.intendedUse,
          qualityStatus: 'qualified',
          createdAt: now,
          updatedAt: now,
        });
        createdItemIds.push(itemId);

        await repo.insertMovement({
          movementType: 'receipt',
          inventoryItemId: itemId,
          quantity: 1,
          fromCustodyStatus: 'supplier',
          toCustodyStatus: 'company',
          referenceType: 'initial_import',
          referenceId: itemId,
          createdByAccountId: accountId,
          createdAt: now,
        });
      }
    } else if (product.inventory_mode === 'batch') {
      if (!input.batches || input.batches.length === 0) {
        throw new AppError('VALIDATION_ERROR', '数量批次商品必须至少录入一条批次数量');
      }

      for (const b of input.batches) {
        if (b.quantity <= 0) {
          throw new AppError('VALIDATION_ERROR', '批次数量必须大于 0');
        }

        const batchNo = b.batchNo?.trim() || `INIT-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 1000)}`;
        const existing = await repo.findBatchByNo(batchNo);
        if (existing) {
          throw new AppError('VALIDATION_ERROR', `批次号 ${batchNo} 已存在`);
        }

        const batchId = await repo.insertBatch({
          batchNo,
          productId: input.productId,
          supplierId: input.supplierId,
          onHandQuantity: b.quantity,
          allocatedQuantity: 0,
          ownership: 'company',
          custodyStatus: 'company',
          intendedUse: input.intendedUse,
          qualityStatus: 'qualified',
          createdAt: now,
          updatedAt: now,
        });
        createdBatchIds.push(batchId);

        await repo.insertMovement({
          movementType: 'receipt',
          inventoryBatchId: batchId,
          quantity: b.quantity,
          fromCustodyStatus: 'supplier',
          toCustodyStatus: 'company',
          referenceType: 'initial_import',
          referenceId: batchId,
          createdByAccountId: accountId,
          createdAt: now,
        });
      }
    }

    const audit = auditStatement({
      accountId,
      action: 'inventory.initial_stock_in',
      entityType: 'product',
      entityId: input.productId,
      after: {
        createdItemIds,
        createdBatchIds,
        notes: input.notes,
        idempotencyKey: input.idempotencyKey,
      },
      requestId: 'internal',
      ipHash: null,
      createdAt: now,
    });
    await this.db.prepare(audit.sql).bind(...audit.params).run();

    return {
      success: true,
      createdItemIds,
      createdBatchIds,
    };
  }
}


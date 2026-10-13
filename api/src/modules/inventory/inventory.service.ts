import {
  calculateBatchAvailable,
  isBatchSellable,
  isItemSellable,
  normalizeSerialNo,
  type CorrectSerialRequest,
  type CreateInventoryAdjustmentInput,
  type CreateOpeningBalanceInput,
  type InventoryBatchDetailPublic,
  type InventoryBatchGroupPublic,
  type InventoryBatchGroupListResponse,
  type InventoryBatchListQuery,
  type InventoryBatchPublic,
  type InventoryItemListQuery,
  type InventoryItemPublic,
  type InventoryMovementListQuery,
  type InventoryMovementPublic,
  type OpeningBalancePublic,
  type QueryInventoryAdjustmentInput,
  type QueryOpeningBalanceInput,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import {
  InventoryRepository,
  type InventoryBatchRow,
  type InventoryItemRow,
  type InventoryMovementRow,
} from '../../db/repositories/inventory.repository';
import { auditStatement } from '../../db/transaction/audit-and-settings';

function toPublicItem(row: InventoryItemRow): InventoryItemPublic {
  const isAllocated = row.is_allocated === 1;
  return {
    id: row.id,
    brand: row.brand,
    model: row.model,
    serialNo: row.serial_no,
    normalizedSerialNo: row.normalized_serial_no,
    productId: row.product_id,
    productName: row.product_name,
    specification: row.product_specification,
    productCategory: row.product_category,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    ownership: row.ownership,
    custodyStatus: row.custody_status,
    intendedUse: row.intended_use as InventoryItemPublic['intendedUse'],
    qualityStatus: row.quality_status,
    receiptItemId: row.receipt_item_id,
    inboundDate: row.inbound_date,
    inboundCostCents: row.inbound_cost_cents,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    archivedByAccountId: row.archived_by_account_id,
    isAllocated,
    isSellable: isItemSellable({
      ownership: row.ownership,
      custodyStatus: row.custody_status,
      intendedUse: row.intended_use,
      qualityStatus: row.quality_status,
      isAllocated,
      archivedAt: row.archived_at,
    }),
    activeAssetId: row.active_asset_id ?? null,
    activeAssetCustomerName: row.active_asset_customer_name ?? null,
    allocatedContractId: row.allocated_contract_id ?? null,
    allocatedContractNo: row.allocated_contract_no ?? null,
    allocatedContractTitle: row.allocated_contract_title ?? null,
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
    brand: row.product_brand,
    model: row.product_model,
    productBrand: row.product_brand,
    productModel: row.product_model,
    productName: row.product_name,
    specification: row.product_specification,
    productCategory: row.product_category,
    productUnit: row.product_unit,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    receiptItemId: row.receipt_item_id,
    inboundDate: row.inbound_date,
    onHandQuantity: row.on_hand_quantity,
    allocatedQuantity: row.allocated_quantity,
    availableQuantity,
    inboundCostCents: row.inbound_cost_cents,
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

  async listBatchGroups(query: InventoryBatchListQuery): Promise<InventoryBatchGroupListResponse> {
    const { items, total } = await new InventoryRepository(this.db).listBatchGroupRows(query);
    const groups = new Map<number, InventoryBatchGroupPublic>();
    for (const row of items) {
      const batch = toPublicBatch(row);
      let group = groups.get(batch.productId);
      if (!group) {
        group = {
          productId: batch.productId,
          brand: batch.brand,
          model: batch.model,
          productName: batch.productName,
          specification: batch.specification,
          productUnit: batch.productUnit,
          onHandQuantity: 0,
          allocatedQuantity: 0,
          availableQuantity: 0,
          batches: [],
        };
        groups.set(batch.productId, group);
      }
      group.batches.push(batch);
      group.onHandQuantity += batch.onHandQuantity;
      group.allocatedQuantity += batch.allocatedQuantity;
      group.availableQuantity += batch.availableQuantity;
    }
    return { items: [...groups.values()], total };
  }

  async getBatchDetail(id: number): Promise<InventoryBatchDetailPublic> {
    const repo = new InventoryRepository(this.db);
    const batch = await repo.findBatchById(id);
    if (!batch) {
      throw new AppError('NOT_FOUND', '数量批次不存在');
    }
    const allocations = await repo.listBatchContractAllocations(id);
    return {
      ...toPublicBatch(batch),
      contractAllocations: allocations.map((allocation) => ({
        contractId: allocation.contract_id,
        contractNo: allocation.contract_no,
        contractTitle: allocation.contract_title,
        allocatedQuantity: allocation.allocated_quantity,
      })),
    };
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

  async listInventoryAdjustments(query: QueryInventoryAdjustmentInput) {
    return new InventoryRepository(this.db).listInventoryAdjustments(query);
  }

  async createInventoryAdjustment(input: CreateInventoryAdjustmentInput, actorId: number) {
    return new InventoryRepository(this.db).createInventoryAdjustment(input, actorId);
  }

  async listOpeningBalances(
    query: QueryOpeningBalanceInput,
  ): Promise<{ items: OpeningBalancePublic[]; total: number; page: number; pageSize: number }> {
    const { items, total, page, pageSize } = await new InventoryRepository(this.db).listOpeningBalances(
      query,
    );
    return {
      items: items.map((row) => ({
        id: row.id,
        productId: row.product_id,
        productBrand: row.brand,
        productModel: row.model,
        productName: row.product_name,
        inventoryMode: row.inventory_mode as OpeningBalancePublic['inventoryMode'],
        quantity: row.quantity,
        unitCostCents: row.unit_cost_cents,
        currency: row.currency,
        status: row.status as OpeningBalancePublic['status'],
        confirmedByAccountId: row.confirmed_by_account_id,
        confirmedByAccountName: row.confirmed_by_account_name ?? null,
        inboundDate: row.inbound_date,
        notes: row.notes,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      total,
      page,
      pageSize,
    };
  }

  async createOpeningBalance(input: CreateOpeningBalanceInput, actorId: number) {
    return new InventoryRepository(this.db).createOpeningBalance(input, actorId);
  }

  async confirmOpeningBalance(id: number, actorId: number, serialNos?: string[]) {
    return new InventoryRepository(this.db).confirmOpeningBalance(id, actorId, serialNos);
  }
}

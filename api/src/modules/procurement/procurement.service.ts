import type { RequestOperationContext } from '../../lib/actor';
import {
  type CreateGoodsReceiptInput,
  type CreatePurchaseOrderInput,
  type PurchaseOrderQuery,
  type ReverseGoodsReceiptInput,
  type UpdatePurchaseOrderInput,
} from '@ruiding/shared';
import {
  ProcurementRepository,
  type GoodsReceiptReverseUndo,
  type ProcurementWriteContext,
} from '../../db/repositories/procurement.repository';

export class ProcurementService {
  private readonly repo: ProcurementRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new ProcurementRepository(db);
  }

  async createPurchaseOrder(input: CreatePurchaseOrderInput, context: RequestOperationContext) {
    return this.repo.createPurchaseOrder(input, context);
  }

  async updatePurchaseOrder(
    id: number,
    input: UpdatePurchaseOrderInput,
    context: RequestOperationContext,
  ) {
    return this.repo.updatePurchaseOrder(id, input, context);
  }

  async getPurchaseOrder(id: number) {
    const data = await this.repo.findPurchaseOrderById(id);
    if (!data.order) {
      throw new Error('采购单不存在');
    }
    return data;
  }

  async listPurchaseOrders(query: PurchaseOrderQuery) {
    return this.repo.listPurchaseOrders(query);
  }

  async orderPurchaseOrder(
    id: number,
    orderDate: string,
    rowVersion: number,
    context: RequestOperationContext,
  ) {
    const success = await this.repo.orderPurchaseOrder(id, orderDate, rowVersion, context);
    if (!success) {
      throw new Error('确认下单失败，可能存在并发更新或状态已变更');
    }
  }

  async cancelPurchaseOrder(
    id: number,
    reason: string,
    rowVersion: number,
    context: RequestOperationContext,
  ) {
    const success = await this.repo.cancelPurchaseOrder(id, reason, rowVersion, context);
    if (!success) {
      throw new Error('取消采购单失败，可能存在并发冲突或已有收货');
    }
  }

  async closePurchaseOrder(id: number, rowVersion: number, context: RequestOperationContext) {
    const success = await this.repo.closePurchaseOrder(id, rowVersion, context);
    if (!success) {
      throw new Error('关闭采购单失败，可能存在并发冲突');
    }
  }

  async archivePurchaseOrder(
    id: number,
    context: RequestOperationContext,
    rowVersion: number,
    restore: boolean,
    reason?: string,
  ) {
    await this.repo.archivePurchaseOrder(id, context, rowVersion, restore, reason);
    return this.getPurchaseOrder(id);
  }

  async createGoodsReceipt(input: CreateGoodsReceiptInput, context: RequestOperationContext) {
    return this.repo.createGoodsReceipt(input, context);
  }

  async confirmGoodsReceipt(
    receiptId: number,
    itemSerialsOrBatches: Array<{
      goodsReceiptItemId?: number;
      purchaseOrderItemId: number;
      serialNos?: string[];
      batchNo?: string;
    }>,
    context: RequestOperationContext,
  ) {
    return this.repo.confirmGoodsReceipt(receiptId, itemSerialsOrBatches, context);
  }

  async reverseGoodsReceipt(
    receiptId: number,
    input: ReverseGoodsReceiptInput,
    context: ProcurementWriteContext,
    undo?: GoodsReceiptReverseUndo,
  ) {
    return this.repo.reverseGoodsReceipt(receiptId, input, context, undo);
  }

  async receiptReverseBlockers(receiptId: number) {
    return this.repo.receiptReverseBlockers(receiptId);
  }
}

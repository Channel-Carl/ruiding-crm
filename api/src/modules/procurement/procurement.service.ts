import {
  type CreateGoodsReceiptInput,
  type CreatePurchaseOrderInput,
  type PurchaseOrderQuery,
  type ReverseGoodsReceiptInput,
  type UpdatePurchaseOrderInput,
} from '@ruiding/shared';
import { ProcurementRepository } from '../../db/repositories/procurement.repository';

export class ProcurementService {
  private readonly repo: ProcurementRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new ProcurementRepository(db);
  }

  async createPurchaseOrder(input: CreatePurchaseOrderInput, actorId: number) {
    return this.repo.createPurchaseOrder(input, actorId);
  }

  async updatePurchaseOrder(id: number, input: UpdatePurchaseOrderInput, actorId: number) {
    return this.repo.updatePurchaseOrder(id, input, actorId);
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

  async orderPurchaseOrder(id: number, orderDate: string, rowVersion: number) {
    const success = await this.repo.orderPurchaseOrder(id, orderDate, rowVersion);
    if (!success) {
      throw new Error('确认下单失败，可能存在并发更新或状态已变更');
    }
  }

  async cancelPurchaseOrder(id: number, reason: string, rowVersion: number) {
    const success = await this.repo.cancelPurchaseOrder(id, reason, rowVersion);
    if (!success) {
      throw new Error('取消采购单失败，可能存在并发冲突或已有收货');
    }
  }

  async closePurchaseOrder(id: number, rowVersion: number) {
    const success = await this.repo.closePurchaseOrder(id, rowVersion);
    if (!success) {
      throw new Error('关闭采购单失败，可能存在并发冲突');
    }
  }

  async archivePurchaseOrder(
    id: number,
    actorId: number,
    rowVersion: number,
    restore: boolean,
    reason?: string,
  ) {
    await this.repo.archivePurchaseOrder(id, actorId, rowVersion, restore, reason);
    return this.getPurchaseOrder(id);
  }

  async createGoodsReceipt(input: CreateGoodsReceiptInput, actorId: number) {
    return this.repo.createGoodsReceipt(input, actorId);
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
  ) {
    return this.repo.confirmGoodsReceipt(receiptId, itemSerialsOrBatches, actorId);
  }

  async reverseGoodsReceipt(receiptId: number, input: ReverseGoodsReceiptInput, actorId: number) {
    return this.repo.reverseGoodsReceipt(receiptId, input, actorId);
  }
}

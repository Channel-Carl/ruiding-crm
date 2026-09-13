import {
  type CancelPurchaseOrderItemQuantityInput,
  type ChangePurchaseOrderItemPriceInput,
  type CreateGoodsReceiptInput,
  type CreateLogisticsBatchInput,
  type CreatePurchaseOrderInput,
  type PurchaseOrderQuery,
  type ReverseGoodsReceiptInput,
  type UpdateLogisticsBatchInput,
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

  async getPurchaseOrder(id: number, includeCosts: boolean) {
    const data = await this.repo.findPurchaseOrderById(id, includeCosts);
    if (!data.order) {
      throw new Error('采购单不存在');
    }
    return data;
  }

  async listPurchaseOrders(query: PurchaseOrderQuery, includeCosts: boolean) {
    return this.repo.listPurchaseOrders(query, includeCosts);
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

  async createLogisticsBatch(input: CreateLogisticsBatchInput) {
    return this.repo.createLogisticsBatch(input);
  }

  async updateLogisticsBatch(id: number, input: UpdateLogisticsBatchInput) {
    return this.repo.updateLogisticsBatch(id, input);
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

  async cancelPurchaseOrderItemQuantity(
    purchaseOrderId: number,
    itemId: number,
    input: CancelPurchaseOrderItemQuantityInput,
    actorId: number,
  ) {
    return this.repo.cancelPurchaseOrderItemQuantity(purchaseOrderId, itemId, input, actorId);
  }

  async changePurchaseOrderItemPrice(
    purchaseOrderId: number,
    itemId: number,
    input: ChangePurchaseOrderItemPriceInput,
    actorId: number,
  ) {
    return this.repo.changePurchaseOrderItemPrice(purchaseOrderId, itemId, input, actorId);
  }

  async reverseGoodsReceipt(receiptId: number, input: ReverseGoodsReceiptInput, actorId: number) {
    return this.repo.reverseGoodsReceipt(receiptId, input, actorId);
  }
}

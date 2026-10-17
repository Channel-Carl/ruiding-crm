import type { RequestOperationContext } from '../../lib/actor';
import {
  DeliveryRepository,
  type DeliveryReverseUndo,
  type DeliveryWriteContext,
} from '../../db/repositories/delivery.repository';
import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryContractOption,
  DeliveryOrderQuery,
  ReceiveDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  UpdateDeliveryOrderInput,
} from '@ruiding/shared';

export class DeliveryService {
  private readonly repo: DeliveryRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new DeliveryRepository(db);
  }

  async listDeliveryOrders(query: DeliveryOrderQuery) {
    return this.repo.listDeliveryOrders(query);
  }

  async getDeliveryOrder(id: number) {
    const res = await this.repo.getDeliveryOrder(id);
    if (!res) throw new Error('发货记录不存在');
    return res;
  }

  async getDeliveryOptions(contractId: number): Promise<DeliveryContractOption[]> {
    return this.repo.getDeliveryOptions(contractId);
  }

  async createDeliveryOrder(input: CreateDeliveryOrderInput, context: RequestOperationContext) {
    return this.repo.createDeliveryOrder(input, context);
  }

  async updateDeliveryOrder(
    id: number,
    input: UpdateDeliveryOrderInput,
    context: RequestOperationContext,
  ) {
    return this.repo.updateDeliveryOrder(id, input, context);
  }

  async receiveDeliveryOrder(
    id: number,
    input: ReceiveDeliveryOrderInput,
    context: RequestOperationContext,
  ) {
    return this.repo.receiveDeliveryOrder(id, input, context);
  }

  async cancelDeliveryOrder(
    id: number,
    input: CancelDeliveryOrderInput,
    context: RequestOperationContext,
  ) {
    return this.repo.cancelDeliveryOrder(id, input, context);
  }

  async reverseDeliveryOrder(
    id: number,
    input: ReverseDeliveryOrderInput,
    context: DeliveryWriteContext,
    undo?: DeliveryReverseUndo,
  ) {
    return this.repo.reverseDeliveryOrder(id, input, context, undo);
  }

  async reverseDependencyBlockers(id: number) {
    return this.repo.reverseDependencyBlockers(id);
  }
}

import { DeliveryRepository } from '../../db/repositories/delivery.repository';
import type {
  CancelDeliveryOrderInput,
  CreateDeliveryOrderInput,
  DeliveryOrderQuery,
  ReadyDeliveryOrderInput,
  ReceiveDeliveryOrderInput,
  ReverseDeliveryOrderInput,
  ShipDeliveryOrderInput,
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

  async createDeliveryOrder(input: CreateDeliveryOrderInput, creatorAccountId: number) {
    return this.repo.createDeliveryOrder(input, creatorAccountId);
  }

  async updateDeliveryOrder(
    id: number,
    input: UpdateDeliveryOrderInput,
    actorAccountId: number,
  ) {
    return this.repo.updateDeliveryOrder(id, input, actorAccountId);
  }

  async shipDeliveryOrder(id: number, input: ShipDeliveryOrderInput, actorAccountId: number) {
    return this.repo.shipDeliveryOrder(id, input, actorAccountId);
  }

  async readyDeliveryOrder(id: number, input: ReadyDeliveryOrderInput, actorAccountId: number) {
    return this.repo.readyDeliveryOrder(id, input, actorAccountId);
  }

  async receiveDeliveryOrder(
    id: number,
    input: ReceiveDeliveryOrderInput,
    actorAccountId: number,
  ) {
    return this.repo.receiveDeliveryOrder(id, input, actorAccountId);
  }

  async cancelDeliveryOrder(
    id: number,
    input: CancelDeliveryOrderInput,
    actorAccountId: number,
  ) {
    return this.repo.cancelDeliveryOrder(id, input, actorAccountId);
  }

  async reverseDeliveryOrder(
    id: number,
    input: ReverseDeliveryOrderInput,
    actorAccountId: number,
  ) {
    return this.repo.reverseDeliveryOrder(id, input, actorAccountId);
  }
}

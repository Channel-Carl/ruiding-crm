import type {
  CreateSupplyAllocationInput,
  ReassignSupplyAllocationInput,
  SupplyAllocationQuery,
  VerifyFulfillmentBaselineInput,
} from '@ruiding/shared';
import { AllocationRepository } from '../../db/repositories/allocation.repository';

export class AllocationService {
  private readonly repo: AllocationRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new AllocationRepository(db);
  }

  async getContractItemSupply(contractItemId: number) {
    const res = await this.repo.getContractItemSupplyOverview(contractItemId);
    if (!res) throw new Error('合同明细不存在');
    return res;
  }

  async getContractSupplyOverview(contractId: number) {
    return this.repo.getContractSupplyOverview(contractId);
  }

  async verifyBaseline(
    contractItemId: number,
    input: VerifyFulfillmentBaselineInput,
    actorId: number,
  ) {
    return this.repo.verifyBaseline(contractItemId, input, actorId);
  }

  async createAllocation(input: CreateSupplyAllocationInput, actorId: number) {
    return this.repo.createSupplyAllocation(input, actorId);
  }

  async releaseAllocation(allocationId: number, reason: string, actorId: number) {
    return this.repo.releaseSupplyAllocation(allocationId, reason, actorId);
  }

  async reassignAllocation(
    allocationId: number,
    input: ReassignSupplyAllocationInput,
    actorId: number,
  ) {
    return this.repo.reassignSupplyAllocation(allocationId, input, actorId);
  }

  async listAllocations(query: SupplyAllocationQuery) {
    return this.repo.listAllocations(query);
  }
}

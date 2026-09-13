import type {
  AllocateCostInput,
  CompleteSalesReturnInput,
  ConfirmCostInput,
  CreateCostComponentInput,
  CreateInventoryAdjustmentInput,
  CreateOpeningBalanceInput,
  CreatePurchaseReturnInput,
  CreateSalesReturnInput,
  InspectSalesReturnInput,
  QueryInventoryAdjustmentInput,
  QueryOpeningBalanceInput,
  QueryPurchaseReturnInput,
  QuerySalesReturnInput,
  ShipPurchaseReturnInput,
} from '@ruiding/shared';
import { ReturnsCostsRepository } from '../../db/repositories/returns-costs.repository';

export class ReturnsCostsService {
  private readonly repo: ReturnsCostsRepository;
  constructor(dbOrRepo: D1Database | ReturnsCostsRepository) {
    this.repo = 'prepare' in dbOrRepo ? new ReturnsCostsRepository(dbOrRepo) : dbOrRepo;
  }

  // 1. 销售退回
  async listSalesReturns(query: QuerySalesReturnInput) {
    return this.repo.listSalesReturns(query);
  }

  async getSalesReturnDetail(id: number) {
    const detail = await this.repo.getSalesReturnDetail(id);
    if (!detail) {
      throw new Error('销售退回单不存在');
    }
    return detail;
  }

  async createSalesReturn(input: CreateSalesReturnInput, actorAccountId: number) {
    return this.repo.createSalesReturn(input, actorAccountId);
  }

  async receiveSalesReturn(id: number, actorAccountId: number) {
    return this.repo.receiveSalesReturn(id, actorAccountId);
  }

  async inspectSalesReturn(id: number, input: InspectSalesReturnInput, actorAccountId: number) {
    return this.repo.inspectSalesReturn(id, input, actorAccountId);
  }

  async completeSalesReturn(id: number, input: CompleteSalesReturnInput, actorAccountId: number) {
    return this.repo.completeSalesReturn(id, input, actorAccountId);
  }

  // 2. 采购退货
  async listPurchaseReturns(query: QueryPurchaseReturnInput) {
    return this.repo.listPurchaseReturns(query);
  }

  async getPurchaseReturnDetail(id: number, includeCosts: boolean) {
    const detail = await this.repo.getPurchaseReturnDetail(id, includeCosts);
    if (!detail) {
      throw new Error('采购退货单不存在');
    }
    return detail;
  }

  async createPurchaseReturn(input: CreatePurchaseReturnInput, actorAccountId: number) {
    return this.repo.createPurchaseReturn(input, actorAccountId);
  }

  async shipPurchaseReturn(id: number, input: ShipPurchaseReturnInput, actorAccountId: number) {
    return this.repo.shipPurchaseReturn(id, input, actorAccountId);
  }

  // 3. 库存调整（管理员专用）
  async listInventoryAdjustments(query: QueryInventoryAdjustmentInput) {
    return this.repo.listInventoryAdjustments(query);
  }

  async createInventoryAdjustment(input: CreateInventoryAdjustmentInput, actorAccountId: number) {
    return this.repo.createInventoryAdjustment(input, actorAccountId);
  }

  // 4. 期初登记
  async listOpeningBalances(query: QueryOpeningBalanceInput, includeCosts: boolean) {
    return this.repo.listOpeningBalances(query, includeCosts);
  }

  async createOpeningBalance(input: CreateOpeningBalanceInput, actorAccountId: number) {
    return this.repo.createOpeningBalance(input, actorAccountId);
  }

  async confirmOpeningBalance(id: number, actorAccountId: number) {
    return this.repo.confirmOpeningBalance(id, actorAccountId);
  }

  // 5. 成本管理与分摊
  async listCostComponents(poId?: number, grId?: number, doId?: number) {
    return this.repo.listCostComponents(poId, grId, doId);
  }

  async createCostComponent(input: CreateCostComponentInput, actorAccountId: number) {
    return this.repo.createCostComponent(input, actorAccountId);
  }

  async createCostAllocation(input: AllocateCostInput, actorAccountId: number) {
    return this.repo.createCostAllocation(input, actorAccountId);
  }

  async listCostAllocations(costComponentId: number) {
    return this.repo.listCostAllocations(costComponentId);
  }

  async recordCostConfirmation(input: ConfirmCostInput, actorAccountId: number) {
    return this.repo.recordCostConfirmation(input, actorAccountId);
  }
}

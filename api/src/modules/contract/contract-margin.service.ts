import type { ContractMargin, BusinessParameterSnapshot } from '@ruiding/shared';
import type { ContractItemRow } from '../../db/repositories/contract.repository';
import {
  ContractMarginRepository,
  type ContractCostSource,
  type MarginContractRow,
} from '../../db/repositories/contract-margin.repository';
import { ProcurementRepository } from '../../db/repositories/procurement.repository';
import { AppError } from '../../lib/errors';
import { fulfillmentMode, type FulfillmentMode } from '../../lib/fulfillment-mode';
import { sumProfitAmounts } from '../../lib/profit-math';
import { readBusinessParameters } from '../system/business-parameters.service';

interface ItemAccount {
  id: number;
  label: string;
  productId: number;
  fulfillment: FulfillmentMode;
  required: number;
  shipped: number;
  /** 归属到本明细的有效出库流水数量。 */
  issued: number;
}

export interface ContractMarginBreakdown {
  margin: ContractMargin;
  items: ContractItemRow[];
  productCosts: Map<number, number | null>;
}

function groupByContract<T extends { contract_id: number }>(rows: T[]): Map<number, T[]> {
  const result = new Map<number, T[]>();
  for (const row of rows) {
    const group = result.get(row.contract_id) ?? [];
    group.push(row);
    result.set(row.contract_id, group);
  }
  return result;
}

/** 当前采购核算价；合同详情和后续月报共用，不把出库快照视为最终采购结算价。 */
export class ContractMarginService {
  constructor(private readonly db: D1Database) {}

  async get(contractId: number): Promise<ContractMargin> {
    return (await this.getBreakdown(contractId)).margin;
  }

  /** 单合同和报表使用相同批读及核算，不维护另一套成本算法。 */
  async getBreakdown(contractId: number): Promise<ContractMarginBreakdown> {
    const results = await this.getBreakdowns([contractId]);
    return results.get(contractId)!;
  }

  async getBreakdowns(
    contractIds: number[],
    snapshot?: BusinessParameterSnapshot,
  ): Promise<Map<number, ContractMarginBreakdown>> {
    const ids = [...new Set(contractIds)];
    const [inputs, parameters] = await Promise.all([
      new ContractMarginRepository(this.db).inputs(ids),
      snapshot ?? readBusinessParameters(this.db),
    ]);
    const contracts = new Map(inputs.contracts.map((row) => [row.id, row]));
    for (const id of ids) {
      if (!contracts.has(id)) throw new AppError('NOT_FOUND', '找不到这份合同');
    }
    const orderIds = [
      ...new Set(
        inputs.sources.flatMap((source) =>
          source.purchase_order_id === null ? [] : [source.purchase_order_id],
        ),
      ),
    ];
    const orders = await new ProcurementRepository(this.db).purchaseCostInputs(orderIds);
    const items = groupByContract(inputs.items);
    const sources = groupByContract(inputs.sources);
    const thresholdPct = parameters.values['analysis.low_margin_percent'] as number | null;
    return new Map(
      ids.map((id) => {
        const result = this.calculate(
          contracts.get(id)!,
          items.get(id) ?? [],
          sources.get(id) ?? [],
          orders,
        );
        result.margin.lowMarginRisk = {
          thresholdPct,
          belowThreshold:
            thresholdPct === null || result.margin.marginRatePct === null
              ? null
              : result.margin.marginRatePct < thresholdPct,
        };
        return [id, result];
      }),
    );
  }

  private calculate(
    contract: MarginContractRow,
    items: ContractItemRow[],
    sources: ContractCostSource[],
    purchaseOrders: Awaited<ReturnType<ProcurementRepository['purchaseCostInputs']>>,
  ): ContractMarginBreakdown {
    const problems = new Set<string>();
    if (items.length === 0) problems.add('尚无合同商品明细，无法核算采购费用');
    if (contract.missing_items) problems.add('部分历史发货缺少商品明细，需补齐成本来源');

    // 发货、出库来源与未发需求都按合同明细对账：同一商品的多条明细不会互相掩盖错配，
    // 每条提示也能定位到具体行。
    const accounts: ItemAccount[] = [];
    const accountById = new Map<number, ItemAccount>();
    const accountsByProduct = new Map<number, ItemAccount[]>();
    for (const item of items) {
      const label = `第 ${item.seq_no} 行「${item.brand_snapshot} ${item.model_snapshot}」`;
      if (item.product_id === null) {
        problems.add(`${label}未关联产品，需补齐采购来源`);
        continue;
      }
      const account: ItemAccount = {
        id: item.id,
        label,
        productId: item.product_id,
        fulfillment: fulfillmentMode(item.inventory_mode, item.creates_customer_asset),
        required: item.quantity,
        shipped: Number(item.shipped_quantity ?? 0),
        issued: 0,
      };
      if (account.shipped > account.required) {
        problems.add(
          `${label}已发 ${account.shipped} 件，超出合同数量 ${account.required} 件，需核对`,
        );
      }
      accounts.push(account);
      accountById.set(account.id, account);
      const siblings = accountsByProduct.get(account.productId) ?? [];
      siblings.push(account);
      accountsByProduct.set(account.productId, siblings);
    }

    // 出库流水先按发货行归属；跨批次发货的次级批次没有对应发货行，按商品补足仍缺来源的明细。
    const shippedPool = new Map<number, number>();
    for (const source of sources) {
      if (source.phase !== 'shipped') continue;
      if (source.product_id === null || !accountsByProduct.has(source.product_id)) {
        problems.add('存在与合同商品不一致的库存出库来源，需核对');
        continue;
      }
      const owner =
        source.contract_item_id === null ? undefined : accountById.get(source.contract_item_id);
      if (owner && owner.productId === source.product_id) {
        owner.issued += source.quantity;
      } else {
        shippedPool.set(
          source.product_id,
          (shippedPool.get(source.product_id) ?? 0) + source.quantity,
        );
      }
    }
    for (const [productId, quantity] of shippedPool) {
      const siblings = accountsByProduct.get(productId) ?? [];
      let unassigned = quantity;
      for (const account of siblings) {
        if (unassigned === 0) break;
        const take = Math.min(unassigned, Math.max(0, account.shipped - account.issued));
        account.issued += take;
        unassigned -= take;
      }
      // 出库总数多于该商品全部发货，记在首个明细上让提示指向具体行。
      if (unassigned > 0 && siblings[0]) siblings[0].issued += unassigned;
    }

    // 库存分配只有在仍代表公司保管的未发实物时才是成本来源。已发出未核销的旧分配
    // 既不能重复计成本，也不能算作未发供应。
    const allocationsByItem = new Map<number, ContractCostSource[]>();
    for (const source of sources) {
      if (source.phase !== 'allocated') continue;
      const owner =
        source.contract_item_id === null ? undefined : accountById.get(source.contract_item_id);
      if (!owner) {
        problems.add('存在不属于本合同明细的库存分配，需核对');
        continue;
      }
      if (source.product_id === null || source.product_id !== owner.productId) {
        problems.add(`${owner.label}的库存分配与合同商品不一致，需核对`);
        continue;
      }
      const list = allocationsByItem.get(owner.id) ?? [];
      list.push(source);
      allocationsByItem.set(owner.id, list);
    }
    const allocatedTake = new Map<ContractCostSource, number>();
    for (const account of accounts) {
      const allocations = (allocationsByItem.get(account.id) ?? []).sort(
        (left, right) => left.source_id - right.source_id,
      );
      const stale = allocations.filter((source) => source.stale_supply === 1);
      const usable = allocations.filter((source) => source.stale_supply !== 1);
      if (account.fulfillment === 'quantity_only') {
        // 非库存品/服务按数量交付、直接成本为零，不要求出库来源或库存锁定；
        // 出现库存分配说明商品库存方式或数据有误，保留核对提示。
        const allocated = allocations.reduce((sum, source) => sum + source.quantity, 0);
        if (allocated > 0) {
          problems.add(
            `${account.label}是非库存品，但存在 ${allocated} 件库存分配，需核对商品库存方式`,
          );
        }
        continue;
      }
      const cap = Math.max(0, account.required - account.shipped);
      let budget = cap;
      for (const source of usable) {
        const take = Math.min(budget, source.quantity);
        if (take > 0) allocatedTake.set(source, take);
        budget -= take;
      }
      const staleQuantity = stale.reduce((sum, source) => sum + source.quantity, 0);
      if (staleQuantity > 0) {
        problems.add(
          `${account.label}有 ${staleQuantity} 件旧库存分配对应的实物已不在公司保管，需核对清理后核算`,
        );
      }
      const usableQuantity = usable.reduce((sum, source) => sum + source.quantity, 0);
      if (usableQuantity > cap) {
        problems.add(
          `${account.label}未发需求 ${cap} 件，但仍有 ${usableQuantity} 件有效库存分配，需核对`,
        );
      } else if (usableQuantity < cap) {
        problems.add(
          `${account.label}还有 ${cap - usableQuantity} 件未采购或未关联库存，采购费用尚不完整`,
        );
      }
      if (account.issued < account.shipped) {
        problems.add(
          `${account.label}已发 ${account.shipped} 件，其中 ${account.shipped - account.issued} 件缺少对应的出库来源，需补齐后核算`,
        );
      } else if (account.issued > account.shipped) {
        problems.add(
          `${account.label}出库 ${account.issued} 件，多于已发 ${account.shipped} 件，需核对`,
        );
      }
    }

    const orderIds = [
      ...new Set(
        sources.flatMap((source) =>
          source.purchase_order_id === null ? [] : [source.purchase_order_id],
        ),
      ),
    ];
    const orders = orderIds.map((id) => purchaseOrders.get(id));
    const purchaseCosts = new Map<number, number>();
    for (const input of orders) {
      if (!input || input.order.status === 'cancelled') {
        problems.add('采购来源不存在或已取消，需核对费用');
        continue;
      }
      for (const item of input.items) {
        // 不将历史零价解释为已确认的零成本。
        if (
          item.unit_price_cents !== undefined &&
          item.unit_price_cents > 0 &&
          item.landed_unit_cost_cents !== undefined
        ) {
          purchaseCosts.set(item.id, item.landed_unit_cost_cents);
        }
      }
    }

    const costs: number[] = [];
    const costsByProduct = new Map<number, number[]>();
    for (const source of sources) {
      const owners =
        source.product_id === null ? undefined : accountsByProduct.get(source.product_id);
      if (!owners) continue;
      const quantity =
        source.phase === 'shipped' ? source.quantity : (allocatedTake.get(source) ?? 0);
      // 失效分配与超出未发需求的分配不计成本，只保留上方的核对提示。
      if (quantity === 0) continue;
      if (source.mixed_receipts) {
        problems.add('库存批次混入不同采购来源，需先核对批次成本');
        continue;
      }
      let unitCost: number | undefined;
      if (source.purchase_order_item_id !== null) {
        unitCost = purchaseCosts.get(source.purchase_order_item_id);
      } else if (source.receipt_item_id === null) {
        // 期初库存没有采购单，以建账时录入的进货成本为来源。
        unitCost = source.inbound_cost_cents ?? undefined;
      }
      if (unitCost === undefined || unitCost <= 0) {
        problems.add(`${owners[0]!.label}的库存来源缺少有效采购价格或期初进货成本，需补齐后核算`);
        continue;
      }
      if (!Number.isSafeInteger(unitCost)) {
        throw new AppError('VALIDATION_ERROR', '商品采购单价超出安全计算范围');
      }
      const lineCost = BigInt(unitCost) * BigInt(quantity);
      if (lineCost > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new AppError('VALIDATION_ERROR', '商品采购费用超出安全计算范围');
      }
      costs.push(Number(lineCost));
      const productCosts = costsByProduct.get(source.product_id!) ?? [];
      productCosts.push(Number(lineCost));
      costsByProduct.set(source.product_id!, productCosts);
    }

    const fullyShipped =
      items.length > 0 &&
      items.every((item) => item.shipped_quantity === item.quantity) &&
      !contract.missing_items;
    const knownCostCents = sumProfitAmounts(costs);
    const complete = problems.size === 0 && contract.status !== 'cancelled';
    const marginCents = complete
      ? sumProfitAmounts([contract.actual_amount_cents, -knownCostCents])
      : null;
    const margin: ContractMargin = {
      actualAmountCents: contract.actual_amount_cents,
      knownCostCents,
      procurementCostCents: complete ? knownCostCents : null,
      marginCents,
      marginRatePct:
        marginCents !== null && contract.actual_amount_cents > 0
          ? Math.round((marginCents / contract.actual_amount_cents) * 10_000) / 100
          : null,
      status:
        contract.status === 'cancelled'
          ? 'cancelled'
          : !complete
            ? 'pending'
            : fullyShipped
              ? 'calculated'
              : 'estimated',
      fullyShipped,
      recognitionMonth: contract.status === 'cancelled' ? null : contract.recognition_month,
      problems: [...problems],
    };
    return {
      margin,
      items,
      productCosts: new Map(
        accounts.map((account) => [
          account.productId,
          complete ? sumProfitAmounts(costsByProduct.get(account.productId) ?? []) : null,
        ]),
      ),
    };
  }
}

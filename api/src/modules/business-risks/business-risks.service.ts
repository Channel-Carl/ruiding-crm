import {
  isBusinessDate,
  type BusinessParameterValue,
  type PermissionModule,
} from '@ruiding/shared';
import {
  BusinessRisksRepository,
  type RiskFact,
} from '../../db/repositories/business-risks.repository';
import { readBusinessParameters } from '../system/business-parameters.service';
import { shanghaiToday } from '../../lib/payment-status';
import { AppError } from '../../lib/errors';

export const riskKinds: Record<
  string,
  { module: PermissionModule; key: string; entityType: string; future?: boolean; bands?: string }
> = {
  contact_stale: { module: 'customer_map', key: 'customer.inactive_days', entityType: 'contact' },
  opportunity_next_action: {
    module: 'opportunity',
    key: 'opportunity.next_action_days',
    entityType: 'opportunity',
    future: true,
    bands: 'opportunity.overdue_days',
  },
  opportunity_close: {
    module: 'opportunity',
    key: 'opportunity.expected_close_days',
    entityType: 'opportunity',
    future: true,
  },
  purchase_arrival: {
    module: 'procurement',
    key: 'procurement.arrival_days',
    entityType: 'purchase_order',
    future: true,
    bands: 'procurement.delay_bands',
  },
  delivery_backlog: { module: 'delivery', key: 'delivery.backlog_days', entityType: 'contract' },
  delivery_unsigned: {
    module: 'delivery',
    key: 'delivery.unsigned_days',
    entityType: 'delivery_order',
  },
  inventory_low: { module: 'inventory', key: 'inventory.safety_stock', entityType: 'product' },
  inventory_age: { module: 'inventory', key: 'inventory.age_bands', entityType: 'inventory_batch' },
  inventory_stale: {
    module: 'inventory',
    key: 'inventory.inactive_days',
    entityType: 'inventory_batch',
  },
  service_unhandled: {
    module: 'service',
    key: 'service.unhandled_bands',
    entityType: 'service_case',
  },
  service_resolution: {
    module: 'service',
    key: 'service.resolution_bands',
    entityType: 'service_case',
  },
  payment_due: {
    module: 'payment',
    key: 'payment.due_days',
    entityType: 'payment_installment',
    future: true,
    bands: 'payment.overdue_bands',
  },
  contract_large: {
    module: 'contract',
    key: 'contract.large_amount_cents',
    entityType: 'contract',
  },
};
export class BusinessRisksService {
  constructor(private readonly db: D1Database) {}
  async list(input: { kind: string; page: number; pageSize: number; now: string }) {
    const definition = riskKinds[input.kind];
    if (!definition || !Object.hasOwn(riskKinds, input.kind))
      throw new AppError('VALIDATION_ERROR', '未知风险类别');
    const { values } = await readBusinessParameters(this.db);
    const threshold = values[definition.key];
    const bands = definition.bands ? values[definition.bands] : null;
    const overrides = (values['inventory.product_safety_stock'] ?? {}) as unknown as Record<
      string,
      number
    >;
    const enabled =
      input.kind === 'inventory_low'
        ? Object.keys(overrides).length > 0 ||
          (values['inventory.inherit_safety_stock'] === true && threshold !== null)
        : threshold !== null || bands !== null;
    const today = shanghaiToday(input.now);
    type Item = RiskFact & {
      entityType: string;
      kind: string;
      days: number | null;
      band: number | null;
    };
    let items: Item[] = [];
    const band = (days: number | null, value: BusinessParameterValue | undefined) =>
      days === null || value === null || value === undefined
        ? null
        : (Array.isArray(value) ? value : [value]).filter((n) => typeof n === 'number' && days >= n)
            .length;
    const classify = (fact: RiskFact, entityType = definition.entityType): Item => {
      let businessDate: string | null = null;
      if (fact.date !== null) {
        if (fact.date.length === 10) businessDate = fact.date;
        else {
          if (!Number.isFinite(Date.parse(fact.date)))
            throw new AppError('VALIDATION_ERROR', '风险对象日期无效，请核对原始业务资料');
          businessDate = shanghaiToday(fact.date);
        }
        if (!isBusinessDate(businessDate))
          throw new AppError('VALIDATION_ERROR', '风险对象日期无效，请核对原始业务资料');
      }
      const days =
        businessDate === null
          ? null
          : Math.floor(
              (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${businessDate}T00:00:00Z`)) /
                86400000,
            );
      return {
        ...fact,
        entityType,
        kind: input.kind,
        days,
        band: band(days, bands ?? (Array.isArray(threshold) ? threshold : null)),
      };
    };
    if (enabled) {
      const repo = new BusinessRisksRepository(this.db);
      if (input.kind.startsWith('inventory_')) {
        const stock = await repo.stock();
        if (input.kind === 'inventory_low') {
          items = stock.products.flatMap((p) => {
            const target = Object.hasOwn(overrides, String(p.id))
              ? overrides[String(p.id)]
              : values['inventory.inherit_safety_stock'] === true
                ? threshold
                : null;
            const quantity = stock.available.get(p.id) ?? 0;
            return typeof target === 'number' && quantity < target
              ? [
                  classify(
                    {
                      id: p.id,
                      label: p.name,
                      date: null,
                      detail: `可用 ${quantity} ${p.unit ?? '（未设置单位）'}；安全库存 ${target} ${p.unit ?? '（未设置单位）'}（${Object.hasOwn(overrides, String(p.id)) ? '产品覆盖' : '平台默认'}）`,
                    },
                    'product',
                  ),
                ]
              : [];
          });
        } else {
          for (const [rows, type] of [
            [stock.batches, 'inventory_batch'],
            [stock.items, 'inventory_item'],
          ] as const)
            for (const row of rows) {
              const date = (input.kind === 'inventory_age' ? row.inbound_date : row.last_move) as
                string | null;
              const item = classify(
                {
                  id: Number(row.id),
                  label: String(row.label),
                  date: date ?? null,
                  detail: date
                    ? input.kind === 'inventory_age'
                      ? '实际入库业务日期'
                      : '最后库存移动事实'
                    : '缺少真实日期，无法判断',
                },
                type,
              );
              if (
                item.days === null ||
                (Array.isArray(threshold)
                  ? item.days >= threshold[0]!
                  : typeof threshold === 'number' && item.days >= threshold)
              )
                items.push(item);
            }
        }
      } else {
        items = (await repo.facts(input.kind))
          .map((f) => classify(f))
          .filter((item) => {
            if (input.kind === 'contract_large')
              return typeof threshold === 'number' && item.quantity! >= threshold;
            if (item.days === null) return true;
            if (definition.future)
              return (
                (typeof threshold === 'number' && item.days >= -threshold) ||
                (item.days > 0 && bands !== null)
              );
            return Array.isArray(threshold)
              ? item.days >= threshold[0]!
              : typeof threshold === 'number' && item.days >= threshold;
          });
      }
    }
    items.sort((a, b) => (b.days ?? -Infinity) - (a.days ?? -Infinity) || a.id - b.id);
    return {
      items: items.slice((input.page - 1) * input.pageSize, input.page * input.pageSize),
      total: items.length,
      page: input.page,
      pageSize: input.pageSize,
      asOf: today,
      kind: input.kind,
      threshold,
      enabled,
    };
  }
}

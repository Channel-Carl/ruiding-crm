import {
  CONTRACT_ITEM_SHIPPED_QTY_SQL,
  EFFECTIVE_DELIVERY_ORDER_WHERE,
} from '../../lib/delivery-sql';
import { SELLABLE_BATCH_BASE_SQL, SELLABLE_ITEM_BASE_SQL } from './inventory.repository';
import {
  DEFAULT_INVENTORY_FOCUS_SETTINGS,
  inventoryFocusSettingsSchema,
  type InventoryFocusSettings,
} from '@ruiding/shared';
import { guardedAuditStatement } from '../transaction/audit-and-settings';
import type { RequestOperationContext } from '../../lib/actor';
import { AppError } from '../../lib/errors';

const FOCUS_KEY = 'inventory.backlog.focus';
type FocusRow = { value_json: string };
function parseFocus(row: FocusRow | null): InventoryFocusSettings {
  return row
    ? inventoryFocusSettingsSchema.parse(JSON.parse(row.value_json))
    : structuredClone(DEFAULT_INVENTORY_FOCUS_SETTINGS);
}

export interface InventoryBacklogStockRow {
  product_id: number;
  brand: string;
  model: string;
  specification: string | null;
  inventory_mode: 'serial' | 'batch';
  kind: 'serial' | 'batch';
  id: number;
  reference_no: string;
  inbound_date: string;
  on_hand_quantity: number;
  allocated_quantity: number;
  unit_cost_cents: number;
  recent_shipped_quantity: number;
}

export interface InventoryBacklogDemandRow {
  id: number;
  product_id: number;
  contract_id: number;
  contract_no: string;
  quantity: number;
  shipped_quantity: number;
  required_delivery_date: string | null;
}

export interface InventoryBacklogAllocationRow {
  id: number;
  contract_item_id: number;
  contract_product_id: number | null;
  contract_id: number;
  contract_no: string;
  active_contract: number;
  allocation_source_type: 'on_hand_item' | 'on_hand_batch' | 'purchase_item';
  inventory_id: number | null;
  stock_product_id: number | null;
  allocated_quantity: number;
  created_at: string;
}

// Product totals are derived from these same physical stock rows in service.
const STOCK_SQL = `
WITH params(as_of_date, sales_months) AS (VALUES (?, ?)), shipments AS (
  SELECT ci.product_id,
    SUM(CASE WHEN do.shipped_date >= date(params.as_of_date, '-' || params.sales_months || ' months')
             THEN di.quantity ELSE 0 END) AS recent_shipped_quantity
  FROM delivery_item di
  JOIN delivery_order do ON do.id = di.delivery_order_id
  JOIN contract_item ci ON ci.id = di.contract_item_id
  CROSS JOIN params
  WHERE ${EFFECTIVE_DELIVERY_ORDER_WHERE} AND do.shipped_date <= params.as_of_date
    AND ci.product_id IS NOT NULL
  GROUP BY ci.product_id
), stock AS (
  SELECT i.product_id, 'serial' AS kind, i.id, i.serial_no AS reference_no, i.inbound_date,
    1 AS on_hand_quantity,
    COALESCE((SELECT SUM(sa.allocated_quantity) FROM supply_allocation sa
      WHERE sa.inventory_item_id=i.id AND sa.allocation_source_type='on_hand_item'
        AND sa.status='active'),0) AS allocated_quantity,
    i.inbound_cost_cents AS unit_cost_cents
  FROM inventory_item i WHERE ${SELLABLE_ITEM_BASE_SQL}
  UNION ALL
  SELECT b.product_id, 'batch', b.id, b.batch_no, b.inbound_date,
    b.on_hand_quantity, b.allocated_quantity, b.inbound_cost_cents
  FROM inventory_batch b WHERE ${SELLABLE_BATCH_BASE_SQL}
    AND (b.on_hand_quantity>0 OR b.allocated_quantity>0 OR EXISTS(
      SELECT 1 FROM supply_allocation sa WHERE sa.inventory_batch_id=b.id
        AND sa.allocation_source_type='on_hand_batch' AND sa.status='active'))
)
SELECT stock.*, p.brand, p.model, p.specification, p.inventory_mode,
  COALESCE(s.recent_shipped_quantity,0) AS recent_shipped_quantity
FROM stock JOIN product p ON p.id=stock.product_id
LEFT JOIN shipments s ON s.product_id=p.id
WHERE p.inventory_mode IN ('serial','batch')
ORDER BY p.id, stock.inbound_date, stock.id`;

const DEMANDS_SQL = `
SELECT ci.id, ci.product_id, ci.contract_id, c.contract_no, ci.quantity,
  ${CONTRACT_ITEM_SHIPPED_QTY_SQL} AS shipped_quantity, ci.required_delivery_date
FROM contract_item ci JOIN contract c ON c.id=ci.contract_id
WHERE c.archived_at IS NULL AND c.status IN ('signed','performing')
  AND ci.product_id IS NOT NULL
ORDER BY ci.product_id, ci.id`;

// Invalid/stale allocations stay visible instead of being silently converted into free stock.
const ALLOCATIONS_SQL = `
SELECT sa.id, sa.contract_item_id, ci.product_id AS contract_product_id,
  ci.contract_id, c.contract_no,
  CASE WHEN c.archived_at IS NULL AND c.status IN ('signed','performing') THEN 1 ELSE 0 END AS active_contract,
  sa.allocation_source_type,
  CASE WHEN sa.allocation_source_type='on_hand_item' THEN sa.inventory_item_id
       WHEN sa.allocation_source_type='on_hand_batch' THEN sa.inventory_batch_id ELSE NULL END AS inventory_id,
  CASE WHEN sa.allocation_source_type='on_hand_item' THEN i.product_id
       WHEN sa.allocation_source_type='on_hand_batch' THEN b.product_id ELSE NULL END AS stock_product_id,
  sa.allocated_quantity, sa.created_at
FROM supply_allocation sa JOIN contract_item ci ON ci.id=sa.contract_item_id
JOIN contract c ON c.id=ci.contract_id
LEFT JOIN inventory_item i ON i.id=sa.inventory_item_id
LEFT JOIN inventory_batch b ON b.id=sa.inventory_batch_id
WHERE sa.status='active'
ORDER BY sa.id`;

export class InventoryAgingRepository {
  constructor(private readonly db: D1Database) {}

  async facts(input: { asOfDate: string; salesWindowMonths: number }) {
    const [stocks, demands, allocations, settings] = await this.db.batch([
      this.db.prepare(STOCK_SQL).bind(input.asOfDate, input.salesWindowMonths),
      this.db.prepare(DEMANDS_SQL),
      this.db.prepare(ALLOCATIONS_SQL),
      this.db.prepare('SELECT value_json FROM system_setting WHERE key=?').bind(FOCUS_KEY),
    ]);
    return {
      stocks: stocks!.results as unknown as InventoryBacklogStockRow[],
      demands: demands!.results as unknown as InventoryBacklogDemandRow[],
      allocations: allocations!.results as unknown as InventoryBacklogAllocationRow[],
      focusSettings: parseFocus((settings!.results[0] as FocusRow | undefined) ?? null),
    };
  }

  async focusSettings() {
    const row = await this.db
      .prepare('SELECT value_json FROM system_setting WHERE key=?')
      .bind(FOCUS_KEY)
      .first<FocusRow>();
    return { raw: row?.value_json ?? null, value: parseFocus(row) };
  }

  async saveFocusSettings(
    before: { raw: string | null; value: InventoryFocusSettings },
    next: InventoryFocusSettings,
    context: RequestOperationContext,
  ) {
    const audit = guardedAuditStatement({
      accountId: context.actorAccountId,
      action: 'inventory.focus.update',
      entityType: 'system_setting',
      entityId: null,
      before: before.value,
      after: next,
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: context.now,
      guards: [],
      requireCondition:
        before.raw === null
          ? { sql: 'NOT EXISTS(SELECT 1 FROM system_setting WHERE key=?)', params: [FOCUS_KEY] }
          : {
              sql: 'EXISTS(SELECT 1 FROM system_setting WHERE key=? AND value_json=?)',
              params: [FOCUS_KEY, before.raw],
            },
    });
    const write =
      before.raw === null
        ? this.db
            .prepare(
              'INSERT INTO system_setting(key,value_json,description,updated_by_account_id,updated_at) VALUES(?,?,?,?,?)',
            )
            .bind(
              FOCUS_KEY,
              JSON.stringify(next),
              '重点库存获客清单及统一关注门槛',
              context.actorAccountId,
              context.now,
            )
        : this.db
            .prepare(
              'UPDATE system_setting SET value_json=?,updated_by_account_id=?,updated_at=? WHERE key=? AND value_json=?',
            )
            .bind(JSON.stringify(next), context.actorAccountId, context.now, FOCUS_KEY, before.raw);
    try {
      await this.db.batch([this.db.prepare(audit.sql).bind(...audit.params), write]);
    } catch (error) {
      if ((await this.focusSettings()).raw !== before.raw)
        throw new AppError('STALE_WRITE', '关注清单已被其他人修改，请刷新后再保存');
      throw error;
    }
    return next;
  }
}

import {
  SELLABLE_BATCH_BASE_SQL,
  SELLABLE_BATCH_SQL,
  SELLABLE_ITEM_BASE_SQL,
  SELLABLE_ITEM_SQL,
} from './inventory.repository';

export type InventoryBacklogFactRow = {
  product_id: number;
  brand: string;
  model: string;
  specification: string | null;
  inventory_mode: 'serial' | 'batch';
  available_quantity: number;
  allocated_quantity: number;
  overdue_allocated_quantity: number;
  overdue_allocated_contract_count: number;
  known_available_value_cents: number;
  known_overdue_allocated_value_cents: number;
  unknown_cost_quantity: number;
  earliest_inbound_date: string | null;
  earliest_allocated_date: string | null;
  longest_aging_days: number;
  recent_shipped_quantity: number;
  active_contract_pending_quantity: number;
};

export type InventoryBacklogDetailRow = {
  product_id: number;
  kind: 'serial' | 'batch';
  id: number;
  reference_no: string;
  inbound_date: string;
  aging_days: number;
  available_quantity: number;
  allocated_quantity: number;
  overdue_allocated_quantity: number;
  unit_cost_cents: number;
};

export type InventoryBacklogAllocationRow = {
  product_id: number;
  kind: 'serial' | 'batch';
  inventory_id: number;
  contract_id: number;
  contract_no: string;
  allocated_quantity: number;
  allocated_at: string;
  overdue: number;
};

const FACTS_SQL = `
WITH params(now_iso, overdue_days, as_of_date, sales_months) AS (VALUES (?, ?, ?, ?)),
serial_free AS (
  SELECT i.product_id,
         COUNT(*) AS available_quantity,
         COALESCE(SUM(CASE WHEN i.inbound_cost_cents > 0 THEN i.inbound_cost_cents ELSE 0 END), 0) AS known_value,
         COALESCE(SUM(CASE WHEN i.inbound_cost_cents > 0 THEN 0 ELSE 1 END), 0) AS unknown_cost_quantity,
         MIN(i.inbound_date) AS earliest_inbound_date
  FROM inventory_item i
  WHERE ${SELLABLE_ITEM_SQL}
  GROUP BY i.product_id
),
batch_free AS (
  SELECT b.product_id,
         SUM(b.on_hand_quantity - b.allocated_quantity) AS available_quantity,
         COALESCE(SUM(CASE WHEN b.inbound_cost_cents > 0
                           THEN (b.on_hand_quantity - b.allocated_quantity) * b.inbound_cost_cents ELSE 0 END), 0) AS known_value,
         COALESCE(SUM(CASE WHEN b.inbound_cost_cents > 0 THEN 0
                           ELSE b.on_hand_quantity - b.allocated_quantity END), 0) AS unknown_cost_quantity,
         MIN(b.inbound_date) AS earliest_inbound_date
  FROM inventory_batch b
  WHERE ${SELLABLE_BATCH_SQL}
  GROUP BY b.product_id
),
free_stock AS (
  SELECT product_id, SUM(available_quantity) AS available_quantity,
         SUM(known_value) AS known_value,
         SUM(unknown_cost_quantity) AS unknown_cost_quantity,
         MIN(earliest_inbound_date) AS earliest_inbound_date
  FROM (
    SELECT * FROM serial_free
    UNION ALL
    SELECT * FROM batch_free
  )
  GROUP BY product_id
),
allocation_rows AS (
  SELECT i.product_id, sa.allocated_quantity, ci.contract_id, sa.created_at,
         i.inbound_cost_cents AS unit_cost_cents,
         CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days') THEN 1 ELSE 0 END AS overdue
  FROM supply_allocation sa
  JOIN inventory_item i ON i.id = sa.inventory_item_id
  JOIN contract_item ci ON ci.id = sa.contract_item_id
  CROSS JOIN params
  WHERE sa.status = 'active' AND sa.allocation_source_type = 'on_hand_item'
    AND ${SELLABLE_ITEM_BASE_SQL}
  UNION ALL
  SELECT b.product_id, sa.allocated_quantity, ci.contract_id, sa.created_at,
         b.inbound_cost_cents AS unit_cost_cents,
         CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days') THEN 1 ELSE 0 END AS overdue
  FROM supply_allocation sa
  JOIN inventory_batch b ON b.id = sa.inventory_batch_id
  JOIN contract_item ci ON ci.id = sa.contract_item_id
  CROSS JOIN params
  WHERE sa.status = 'active' AND sa.allocation_source_type = 'on_hand_batch'
    AND ${SELLABLE_BATCH_BASE_SQL}
),
allocations AS (
  SELECT product_id,
         SUM(allocated_quantity) AS allocated_quantity,
         SUM(CASE WHEN overdue = 1 THEN allocated_quantity ELSE 0 END) AS overdue_allocated_quantity,
         COUNT(DISTINCT CASE WHEN overdue = 1 THEN contract_id END) AS overdue_allocated_contract_count,
         SUM(CASE WHEN overdue = 1 AND unit_cost_cents > 0 THEN allocated_quantity * unit_cost_cents ELSE 0 END) AS known_overdue_value,
         MIN(created_at) AS earliest_allocated_date
  FROM allocation_rows
  GROUP BY product_id
),
recent_shipments AS (
  SELECT ci.product_id, SUM(di.quantity) AS recent_shipped_quantity
  FROM delivery_item di
  JOIN delivery_order do ON do.id = di.delivery_order_id
  JOIN contract_item ci ON ci.id = di.contract_item_id
  CROSS JOIN params
  WHERE do.archived_at IS NULL AND do.status IN ('shipped', 'delivered')
    AND do.shipped_date >= date(params.as_of_date, '-' || params.sales_months || ' months')
    AND ci.product_id IS NOT NULL
  GROUP BY ci.product_id
),
effective_shipped AS (
  SELECT di.contract_item_id, SUM(di.quantity) AS shipped_quantity
  FROM delivery_item di
  JOIN delivery_order do ON do.id = di.delivery_order_id
  WHERE do.archived_at IS NULL AND do.status IN ('shipped', 'delivered')
  GROUP BY di.contract_item_id
),
pending_contracts AS (
  SELECT ci.product_id,
         SUM(CASE WHEN ci.quantity > COALESCE(es.shipped_quantity, 0)
                  THEN ci.quantity - COALESCE(es.shipped_quantity, 0) ELSE 0 END) AS pending_quantity
  FROM contract_item ci
  JOIN contract c ON c.id = ci.contract_id
  LEFT JOIN effective_shipped es ON es.contract_item_id = ci.id
  WHERE c.archived_at IS NULL AND c.status IN ('signed', 'performing')
    AND ci.product_id IS NOT NULL
  GROUP BY ci.product_id
)
SELECT p.id AS product_id, p.brand, p.model, p.specification, p.inventory_mode,
       COALESCE(fs.available_quantity, 0) AS available_quantity,
       COALESCE(a.allocated_quantity, 0) AS allocated_quantity,
       COALESCE(a.overdue_allocated_quantity, 0) AS overdue_allocated_quantity,
       COALESCE(a.overdue_allocated_contract_count, 0) AS overdue_allocated_contract_count,
       COALESCE(fs.known_value, 0) AS known_available_value_cents,
       COALESCE(a.known_overdue_value, 0) AS known_overdue_allocated_value_cents,
       COALESCE(fs.unknown_cost_quantity, 0) AS unknown_cost_quantity,
       fs.earliest_inbound_date,
       a.earliest_allocated_date,
       CASE WHEN fs.earliest_inbound_date IS NULL THEN 0
            ELSE MAX(0, CAST(julianday(params.as_of_date) - julianday(fs.earliest_inbound_date) AS INTEGER)) END AS longest_aging_days,
       COALESCE(rs.recent_shipped_quantity, 0) AS recent_shipped_quantity,
       COALESCE(pc.pending_quantity, 0) AS active_contract_pending_quantity
FROM product p
CROSS JOIN params
LEFT JOIN free_stock fs ON fs.product_id = p.id
LEFT JOIN allocations a ON a.product_id = p.id
LEFT JOIN recent_shipments rs ON rs.product_id = p.id
LEFT JOIN pending_contracts pc ON pc.product_id = p.id
WHERE p.inventory_mode IN ('serial', 'batch')
  AND (COALESCE(fs.available_quantity, 0) > 0 OR COALESCE(a.allocated_quantity, 0) > 0)
ORDER BY COALESCE(fs.known_value, 0) DESC, longest_aging_days DESC, p.id ASC`;

const DETAILS_SQL = `
WITH params(now_iso, overdue_days, as_of_date) AS (VALUES (?, ?, ?)), detail_rows AS (
  SELECT i.product_id, 'serial' AS kind, i.id, i.serial_no AS reference_no, i.inbound_date,
         MAX(0, CAST(julianday(params.as_of_date) - julianday(i.inbound_date) AS INTEGER)) AS aging_days,
         CASE WHEN COUNT(sa.id) = 0 THEN 1 ELSE 0 END AS available_quantity,
         COALESCE(SUM(sa.allocated_quantity), 0) AS allocated_quantity,
         COALESCE(SUM(CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days')
                           THEN sa.allocated_quantity ELSE 0 END), 0) AS overdue_allocated_quantity,
         i.inbound_cost_cents AS unit_cost_cents
  FROM inventory_item i
  CROSS JOIN params
  LEFT JOIN supply_allocation sa ON sa.inventory_item_id = i.id
    AND sa.status = 'active' AND sa.allocation_source_type = 'on_hand_item'
  WHERE ${SELLABLE_ITEM_BASE_SQL}
  GROUP BY i.id
  UNION ALL
  SELECT b.product_id, 'batch' AS kind, b.id, b.batch_no AS reference_no, b.inbound_date,
         MAX(0, CAST(julianday(params.as_of_date) - julianday(b.inbound_date) AS INTEGER)) AS aging_days,
         MAX(0, b.on_hand_quantity - b.allocated_quantity) AS available_quantity,
         b.allocated_quantity AS allocated_quantity,
         COALESCE(SUM(CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days')
                           THEN sa.allocated_quantity ELSE 0 END), 0) AS overdue_allocated_quantity,
         b.inbound_cost_cents AS unit_cost_cents
  FROM inventory_batch b
  CROSS JOIN params
  LEFT JOIN supply_allocation sa ON sa.inventory_batch_id = b.id
    AND sa.status = 'active' AND sa.allocation_source_type = 'on_hand_batch'
  WHERE ${SELLABLE_BATCH_BASE_SQL}
  GROUP BY b.id
)
SELECT * FROM detail_rows
WHERE available_quantity > 0 OR allocated_quantity > 0
ORDER BY product_id, inbound_date, id`;

const ALLOCATIONS_SQL = `
WITH params(now_iso, overdue_days) AS (VALUES (?, ?))
SELECT i.product_id, 'serial' AS kind, i.id AS inventory_id,
       c.id AS contract_id, c.contract_no, sa.allocated_quantity, sa.created_at AS allocated_at,
       CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days') THEN 1 ELSE 0 END AS overdue
FROM supply_allocation sa
JOIN inventory_item i ON i.id = sa.inventory_item_id
JOIN contract_item ci ON ci.id = sa.contract_item_id
JOIN contract c ON c.id = ci.contract_id
CROSS JOIN params
WHERE sa.status = 'active' AND sa.allocation_source_type = 'on_hand_item'
  AND ${SELLABLE_ITEM_BASE_SQL}
UNION ALL
SELECT b.product_id, 'batch' AS kind, b.id AS inventory_id,
       c.id AS contract_id, c.contract_no, sa.allocated_quantity, sa.created_at AS allocated_at,
       CASE WHEN datetime(sa.created_at) < datetime(params.now_iso, '-' || params.overdue_days || ' days') THEN 1 ELSE 0 END AS overdue
FROM supply_allocation sa
JOIN inventory_batch b ON b.id = sa.inventory_batch_id
JOIN contract_item ci ON ci.id = sa.contract_item_id
JOIN contract c ON c.id = ci.contract_id
CROSS JOIN params
WHERE sa.status = 'active' AND sa.allocation_source_type = 'on_hand_batch'
  AND ${SELLABLE_BATCH_BASE_SQL}`;

export class InventoryAgingRepository {
  constructor(private readonly db: D1Database) {}

  async facts(input: {
    nowIso: string;
    asOfDate: string;
    salesWindowMonths: number;
    overdueAllocationDays: number;
  }): Promise<{
    facts: InventoryBacklogFactRow[];
    details: InventoryBacklogDetailRow[];
    allocations: InventoryBacklogAllocationRow[];
  }> {
    const [facts, details, allocations] = await this.db.batch([
      this.db
        .prepare(FACTS_SQL)
        .bind(input.nowIso, input.overdueAllocationDays, input.asOfDate, input.salesWindowMonths),
      this.db
        .prepare(DETAILS_SQL)
        .bind(input.nowIso, input.overdueAllocationDays, input.asOfDate),
      this.db.prepare(ALLOCATIONS_SQL).bind(input.nowIso, input.overdueAllocationDays),
    ]);
    return {
      facts: (facts!.results ?? []) as InventoryBacklogFactRow[],
      details: (details!.results ?? []) as InventoryBacklogDetailRow[],
      allocations: (allocations!.results ?? []) as InventoryBacklogAllocationRow[],
    };
  }
}

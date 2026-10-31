import { beijingBusinessDateRangeToUtcBounds, type DataExportDateRange } from '@ruiding/shared';

const day = (field: string) =>
  `${field} BETWEEN (SELECT date_start FROM export_window) AND (SELECT date_end FROM export_window)`;
const instant = (field: string) =>
  `(${field} >= (SELECT utc_start FROM export_window) AND ${field} < (SELECT utc_end FROM export_window))`;
const ids = (field: string, scope: string) => `${field} IN (SELECT id FROM ${scope})`;

// Static SQL only. The date window and contract cohort are shared by all sheets
// inside the existing D1 batch snapshot, including when contracts aren't selected.
const scopeSql = `WITH
  export_window AS (SELECT ? AS date_start, ? AS date_end, ? AS utc_start, ? AS utc_end),
  cohort_contracts AS (SELECT id FROM contract WHERE ${day('sign_date')}),
  cohort_items AS (SELECT id FROM contract_item WHERE ${ids('contract_id', 'cohort_contracts')}),
  cohort_opportunities AS (SELECT opportunity_id AS id FROM contract_opportunity WHERE ${ids('contract_id', 'cohort_contracts')}),
  cohort_assets AS (SELECT id FROM asset WHERE ${ids('contract_item_id', 'cohort_items')}),
  cohort_cases AS (
    SELECT id FROM service_case WHERE ${ids('asset_id', 'cohort_assets')}
      OR id IN (SELECT service_case_id FROM service_case_asset WHERE ${ids('asset_id', 'cohort_assets')})
  ),
  cohort_inventory_items AS (
    SELECT inventory_item_id AS id FROM supply_allocation WHERE ${ids('contract_item_id', 'cohort_items')}
    UNION SELECT inventory_item_id FROM delivery_item WHERE ${ids('contract_item_id', 'cohort_items')}
    UNION SELECT inventory_item_id FROM asset_inventory_item_link WHERE ${ids('asset_id', 'cohort_assets')}
  ),
  cohort_inventory_batches AS (
    SELECT inventory_batch_id AS id FROM supply_allocation WHERE ${ids('contract_item_id', 'cohort_items')}
    UNION SELECT inventory_batch_id FROM delivery_item WHERE ${ids('contract_item_id', 'cohort_items')}
  ),
  cohort_receipt_items AS (
    SELECT receipt_item_id AS id FROM inventory_item WHERE ${ids('id', 'cohort_inventory_items')}
    UNION SELECT receipt_item_id FROM inventory_batch WHERE ${ids('id', 'cohort_inventory_batches')}
  ),
  cohort_orders AS (
    SELECT id FROM purchase_order WHERE ${ids('direct_contract_id', 'cohort_contracts')}
      OR id IN (SELECT direct_purchase_order_id FROM delivery_order WHERE ${ids('contract_id', 'cohort_contracts')})
      OR id IN (SELECT purchase_order_id FROM purchase_order_item WHERE id IN (
        SELECT purchase_order_item_id FROM supply_allocation WHERE ${ids('contract_item_id', 'cohort_items')}
        UNION SELECT purchase_order_item_id FROM goods_receipt_item WHERE ${ids('id', 'cohort_receipt_items')}
      ))
  ),
  period_opportunities AS (SELECT id FROM opportunity WHERE ${instant('created_at')} OR ${ids('id', 'cohort_opportunities')}),
  period_installments AS (
    SELECT id FROM payment_installment WHERE ${day('due_date')} OR ${ids('contract_id', 'cohort_contracts')}
      OR id IN (SELECT payment_installment_id FROM payment_receipt WHERE ${day('received_date')})
  ),
  period_cases AS (
    SELECT id FROM service_case WHERE ${instant('reported_at')} OR ${ids('id', 'cohort_cases')}
      OR id IN (SELECT service_case_id FROM service_action WHERE ${instant('action_at')})
  ),
  period_assets AS (
    SELECT id FROM asset WHERE ${day('delivery_date')} OR ${ids('id', 'cohort_assets')}
      OR id IN (SELECT asset_id FROM asset_history WHERE ${day('event_date')})
      OR id IN (SELECT asset_id FROM service_case WHERE ${ids('id', 'period_cases')})
      OR id IN (SELECT asset_id FROM service_case_asset WHERE ${ids('service_case_id', 'period_cases')})
  ),
  period_receipts AS (SELECT id FROM goods_receipt WHERE ${day('receipt_date')} OR ${ids('purchase_order_id', 'cohort_orders')}),
  period_orders AS (
    SELECT id FROM purchase_order WHERE ${day('order_date')} OR ${ids('id', 'cohort_orders')}
      OR id IN (SELECT purchase_order_id FROM goods_receipt WHERE ${ids('id', 'period_receipts')})
  ),
  period_deliveries AS (
    SELECT id FROM delivery_order WHERE ${day('shipped_date')} OR ${ids('contract_id', 'cohort_contracts')}
      OR id IN (SELECT delivery_order_id FROM delivery_receipt WHERE ${day('receipt_date')})
      OR id IN (SELECT delivery_order_id FROM delivery_reversal WHERE ${instant('created_at')})
  ),
  period_delivery_receipts AS (
    SELECT id FROM delivery_receipt WHERE ${day('receipt_date')}
      OR delivery_order_id IN (SELECT id FROM delivery_order WHERE ${ids('contract_id', 'cohort_contracts')})
  ),
  period_inventory_items AS (
    SELECT id FROM inventory_item WHERE ${day('inbound_date')} OR ${ids('id', 'cohort_inventory_items')}
      OR id IN (SELECT inventory_item_id FROM inventory_movement WHERE ${instant('created_at')})
      OR id IN (SELECT inventory_item_id FROM inventory_item_serial_history WHERE ${instant('created_at')})
      OR id IN (SELECT inventory_item_id FROM inventory_adjustment WHERE ${instant('created_at')})
  ),
  period_inventory_batches AS (
    SELECT id FROM inventory_batch WHERE ${day('inbound_date')} OR ${ids('id', 'cohort_inventory_batches')}
      OR id IN (SELECT inventory_batch_id FROM inventory_movement WHERE ${instant('created_at')})
      OR id IN (SELECT inventory_batch_id FROM inventory_adjustment WHERE ${instant('created_at')})
  )`;

const cohortInventory = `(${ids('e.inventory_item_id', 'cohort_inventory_items')} OR ${ids('e.inventory_batch_id', 'cohort_inventory_batches')})`;
// Explicit coverage: a newly exportable table must declare its date/parent rule.
const conditions: Record<string, string> = {
  organization_unit: '1 = 1',
  contact: '1 = 1',
  contact_affiliation: '1 = 1',
  organization_topic: '1 = 1',
  contact_topic: '1 = 1',
  supplier: '1 = 1',
  product_supplier: '1 = 1',
  product: '1 = 1',
  research_topic: '1 = 1',
  account: '1 = 1',
  contract: ids('e.id', 'cohort_contracts'),
  contract_party: ids('e.contract_id', 'cohort_contracts'),
  contract_item: ids('e.contract_id', 'cohort_contracts'),
  contract_opportunity: ids('e.contract_id', 'cohort_contracts'),
  contract_shipment: ids('e.contract_id', 'cohort_contracts'),
  opportunity: ids('e.id', 'period_opportunities'),
  opportunity_product: ids('e.opportunity_id', 'period_opportunities'),
  opportunity_stakeholder: ids('e.opportunity_id', 'period_opportunities'),
  opportunity_competitor: ids('e.opportunity_id', 'period_opportunities'),
  opportunity_stage_history: ids('e.opportunity_id', 'period_opportunities'),
  activity: `${instant('e.occurred_at')} OR ${ids('e.opportunity_id', 'cohort_opportunities')}`,
  task: `${instant('e.due_at')} OR ${ids('e.opportunity_id', 'cohort_opportunities')} OR ${ids('e.service_case_id', 'cohort_cases')}`,
  payment_installment: ids('e.id', 'period_installments'),
  payment_receipt: `${day('e.received_date')} OR e.payment_installment_id IN (SELECT id FROM payment_installment WHERE ${ids('contract_id', 'cohort_contracts')})`,
  asset: ids('e.id', 'period_assets'),
  asset_history: `${day('e.event_date')} OR ${ids('e.asset_id', 'cohort_assets')}`,
  asset_maintenance_plan: ids('e.asset_id', 'period_assets'),
  service_case: ids('e.id', 'period_cases'),
  service_case_asset: ids('e.service_case_id', 'period_cases'),
  service_action: `${instant('e.action_at')} OR ${ids('e.service_case_id', 'cohort_cases')}`,
  service_part: ids('e.service_case_id', 'period_cases'),
  purchase_order: ids('e.id', 'period_orders'),
  purchase_order_item: ids('e.purchase_order_id', 'period_orders'),
  goods_receipt: ids('e.id', 'period_receipts'),
  goods_receipt_item: ids('e.goods_receipt_id', 'period_receipts'),
  inventory_item: ids('e.id', 'period_inventory_items'),
  inventory_batch: ids('e.id', 'period_inventory_batches'),
  inventory_item_serial_history: `${instant('e.created_at')} OR ${ids('e.inventory_item_id', 'cohort_inventory_items')}`,
  inventory_movement: `${instant('e.created_at')} OR ${cohortInventory}`,
  inventory_adjustment: `${instant('e.created_at')} OR ${cohortInventory}`,
  asset_inventory_item_link: `${instant('e.linked_at')} OR ${ids('e.asset_id', 'cohort_assets')} OR ${ids('e.inventory_item_id', 'cohort_inventory_items')}`,
  supply_allocation: `${instant('e.created_at')} OR ${ids('e.contract_item_id', 'cohort_items')}`,
  inventory_opening_balance: day('e.inbound_date'),
  delivery_order: ids('e.id', 'period_deliveries'),
  delivery_item: ids('e.delivery_order_id', 'period_deliveries'),
  delivery_receipt: ids('e.id', 'period_delivery_receipts'),
  delivery_receipt_item: ids('e.delivery_receipt_id', 'period_delivery_receipts'),
  delivery_reversal: `${instant('e.created_at')} OR e.delivery_order_id IN (SELECT id FROM delivery_order WHERE ${ids('contract_id', 'cohort_contracts')})`,
  monthly_operating_expense:
    'e.expense_month BETWEEN (SELECT substr(date_start, 1, 7) FROM export_window) AND (SELECT substr(date_end, 1, 7) FROM export_window)',
};

export function dataExportScope(table: string, range?: DataExportDateRange) {
  if (!range) return { prefix: '', condition: '1 = 1', params: [] };
  const condition = conditions[table];
  if (!condition) throw new Error(`Missing date export rule for ${table}`);
  const bounds = beijingBusinessDateRangeToUtcBounds(range.startDate, range.endDate);
  return {
    prefix: scopeSql,
    condition,
    params: [range.startDate, range.endDate, bounds.fromUtc, bounds.toUtcExclusive],
  };
}

import { CONTRACT_RECOGNITION_MONTH_SQL } from '../../lib/profit-math';
import { contractNumberMonthRange } from '../../lib/contract-month-range';

export class ProfitContributionRepository {
  constructor(private readonly db: D1Database) {}

  async contracts(startMonth: string, endMonth: string) {
    const range = contractNumberMonthRange(startMonth, endMonth);
    const rows = await this.db
      .prepare(
        `
      SELECT c.id, c.contract_no, (${CONTRACT_RECOGNITION_MONTH_SQL}) AS month FROM contract c
      WHERE c.status IN ('signed','performing','completed')
        AND c.contract_no BETWEEN ? AND ?
      ORDER BY c.contract_no, c.id
    `,
      )
      .bind(range.start, range.end)
      .all<{ id: number; contract_no: string; month: string }>();
    return rows.results;
  }

  async groupItems(contractIds: number[]) {
    const rows: Array<{ contract_id: number; product_id: number | null; brand_snapshot: string }> =
      [];
    for (let start = 0; start < contractIds.length; start += 80) {
      const group = contractIds.slice(start, start + 80);
      const placeholders = group.map(() => '?').join(',');
      const result = await this.db
        .prepare(
          `SELECT contract_id, product_id, brand_snapshot
        FROM contract_item WHERE contract_id IN (${placeholders})`,
        )
        .bind(...group)
        .all<(typeof rows)[number]>();
      rows.push(...result.results);
    }
    return rows;
  }

  async priorYearSummary(startMonth: string, endMonth: string) {
    const priorStart = `${Number(startMonth.slice(0, 4)) - 1}${startMonth.slice(4)}`;
    const priorEnd = `${Number(endMonth.slice(0, 4)) - 1}${endMonth.slice(4)}`;
    const range = contractNumberMonthRange(priorStart, priorEnd);
    const salesRow = await this.db
      .prepare(
        `
      SELECT COALESCE(SUM(ci.quantity * ci.unit_price_cents), 0) AS sales_cents
      FROM contract c
      JOIN contract_item ci ON ci.contract_id = c.id
      WHERE c.status IN ('signed','performing','completed')
        AND c.contract_no BETWEEN ? AND ?
    `,
      )
      .bind(range.start, range.end)
      .first<{ sales_cents: number }>();
    const repairRow = await this.db
      .prepare(
        `
      SELECT COUNT(DISTINCT sc.id) AS repair_count
      FROM service_case sc
      JOIN service_case_asset sca ON sca.service_case_id = sc.id
      JOIN asset a ON a.id = sca.asset_id
      WHERE sc.archived_at IS NULL AND sc.status <> 'cancelled' AND sc.type = 'repair'
        AND substr(datetime(sc.reported_at, '+8 hours'), 1, 7) BETWEEN ? AND ?
    `,
      )
      .bind(priorStart, priorEnd)
      .first<{ repair_count: number }>();
    return {
      priorSalesCents: salesRow?.sales_cents ?? 0,
      priorRepairCount: repairRow?.repair_count ?? 0,
    };
  }

  async products() {
    const rows = await this.db
      .prepare(
        `
      SELECT id, brand, brand_normalized, model, specification, name FROM product
    `,
      )
      .all<{
        id: number;
        brand: string;
        brand_normalized: string;
        model: string;
        specification: string;
        name: string;
      }>();
    return rows.results;
  }

  async inventory() {
    // 先聚合库存，避免与合同及工单的多对多关系相乘；零入库价保留待核对。
    const rows = await this.db
      .prepare(
        `
      WITH stock AS (
        SELECT product_id, 1 AS quantity, inbound_cost_cents AS unit_cost, inbound_date
        FROM inventory_item
        WHERE archived_at IS NULL AND ownership='company' AND custody_status='company' AND intended_use='sale'
        UNION ALL
        SELECT product_id, on_hand_quantity, inbound_cost_cents, inbound_date
        FROM inventory_batch
        WHERE ownership='company' AND custody_status='company' AND intended_use='sale' AND on_hand_quantity>0
      )
      SELECT product_id, SUM(quantity) AS quantity,
        SUM(CASE WHEN unit_cost>0 THEN unit_cost*quantity ELSE 0 END) AS known_value,
        SUM(CASE WHEN unit_cost>0 THEN 0 ELSE quantity END) AS pending_quantity,
        MIN(inbound_date) AS oldest_date
      FROM stock GROUP BY product_id
    `,
      )
      .all<{
        product_id: number;
        quantity: number;
        known_value: number;
        pending_quantity: number;
        oldest_date: string;
      }>();
    return rows.results;
  }

  async availableInventory() {
    const rows = await this.db
      .prepare(
        `
      WITH available AS (
        SELECT i.product_id, 1 AS quantity, i.inbound_cost_cents AS unit_cost, i.inbound_date
        FROM inventory_item i
        WHERE i.archived_at IS NULL AND i.ownership='company' AND i.custody_status='company'
          AND i.intended_use='sale' AND i.quality_status='qualified'
          AND NOT EXISTS (SELECT 1 FROM supply_allocation sa WHERE sa.inventory_item_id=i.id
            AND sa.status='active' AND sa.allocation_source_type='on_hand_item')
        UNION ALL
        SELECT product_id, on_hand_quantity-allocated_quantity, inbound_cost_cents, inbound_date
        FROM inventory_batch
        WHERE ownership='company' AND custody_status='company' AND intended_use='sale'
          AND quality_status='qualified' AND on_hand_quantity>allocated_quantity
      ) SELECT product_id, SUM(quantity) AS quantity,
        SUM(CASE WHEN unit_cost>0 THEN quantity*unit_cost ELSE 0 END) AS known_value,
        SUM(CASE WHEN unit_cost>0 THEN 0 ELSE quantity END) AS pending_quantity,
        MIN(inbound_date) AS oldest_date FROM available GROUP BY product_id
    `,
      )
      .all<{
        product_id: number;
        quantity: number;
        known_value: number;
        pending_quantity: number;
        oldest_date: string;
      }>();
    return rows.results;
  }

  async repairs(startMonth: string, endMonth: string) {
    const rows = await this.db
      .prepare(
        `
      SELECT DISTINCT sc.id AS case_id, a.id AS asset_id, a.product_id
      FROM service_case sc
      JOIN service_case_asset sca ON sca.service_case_id=sc.id
      JOIN asset a ON a.id=sca.asset_id
      WHERE sc.archived_at IS NULL AND sc.status<>'cancelled' AND sc.type='repair'
        AND substr(datetime(sc.reported_at, '+8 hours'),1,7) BETWEEN ? AND ?
    `,
      )
      .bind(startMonth, endMonth)
      .all<{ case_id: number; asset_id: number; product_id: number | null }>();
    return rows.results;
  }
}

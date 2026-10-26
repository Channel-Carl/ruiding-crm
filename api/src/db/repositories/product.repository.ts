import { normalizeProductPart, type ProductSalesMetrics } from '@ruiding/shared';
import { escapeLike } from '../../lib/query';

export type ProductRow = {
  id: number;
  brand: string;
  brand_normalized: string;
  model: string;
  model_normalized: string;
  specification: string;
  specification_normalized: string;
  name: string;
  category: string;
  description: string | null;
  inventory_mode: string | null;
  unit: string | null;
  creates_customer_asset: number;
  is_active: number;
  row_version: number;
  created_at: string;
  updated_at: string;
  supplier_id?: number | null;
  supplier_name?: string | null;
  suppliers?: Array<{
    id: number;
    product_id: number;
    supplier_id: number;
    supplier_name: string;
    is_default: number;
    supplier_product_code: string | null;
    remark: string | null;
  }>;
  sales_metrics?: ProductSalesMetrics | null;
};

const PRODUCT_SORT: Record<string, string> = {
  brand: 'p.brand',
  model: 'p.model',
  category: 'p.category',
  updated_at: 'p.updated_at',
  id: 'p.id',
};

export class ProductRepository {
  constructor(private readonly db: D1Database) {}

  async attachSalesMetrics(rows: ProductRow[], hasAmountAccess: boolean): Promise<void> {
    if (rows.length === 0) return;
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const statsRows = await this.db
      .prepare(
        `SELECT
           ci.product_id,
           COUNT(DISTINCT c.id) AS contract_count,
           COALESCE(SUM(ci.quantity), 0) AS total_sold_quantity,
           COALESCE(SUM(ci.amount_cents), 0) AS total_sales_cents,
           COALESCE(ROUND(AVG(ci.unit_price_cents)), 0) AS avg_price_cents,
           MIN(ci.unit_price_cents) AS min_price_cents,
           MAX(ci.unit_price_cents) AS max_price_cents,
           MAX(c.sign_date) AS last_sold_date
         FROM contract_item ci
         JOIN contract c ON c.id = ci.contract_id
         WHERE ci.product_id IN (${placeholders})
           AND c.archived_at IS NULL
           AND c.status IN ('signed', 'performing', 'completed')
           AND ci.unit_price_cents > 0
         GROUP BY ci.product_id`,
      )
      .bind(...ids)
      .all<{
        product_id: number;
        contract_count: number;
        total_sold_quantity: number;
        total_sales_cents: number;
        avg_price_cents: number;
        min_price_cents: number;
        max_price_cents: number;
        last_sold_date: string | null;
      }>();

    const statsMap = new Map<number, ProductSalesMetrics>();
    for (const item of statsRows.results) {
      statsMap.set(item.product_id, {
        contractCount: item.contract_count,
        totalSoldQuantity: item.total_sold_quantity,
        totalSalesCents: hasAmountAccess ? item.total_sales_cents : null,
        avgPriceCents: hasAmountAccess ? item.avg_price_cents : null,
        minPriceCents: hasAmountAccess ? item.min_price_cents : null,
        maxPriceCents: hasAmountAccess ? item.max_price_cents : null,
        lastSoldDate: item.last_sold_date,
      });
    }

    for (const row of rows) {
      row.sales_metrics = statsMap.get(row.id) ?? {
        contractCount: 0,
        totalSoldQuantity: 0,
        totalSalesCents: hasAmountAccess ? 0 : null,
        avgPriceCents: hasAmountAccess ? null : null,
        minPriceCents: hasAmountAccess ? null : null,
        maxPriceCents: hasAmountAccess ? null : null,
        lastSoldDate: null,
      };
    }
  }

  private async attachSuppliers(rows: ProductRow[]): Promise<void> {
    if (rows.length === 0) return;
    const ids = rows.map((r) => r.id);
    const placeholders = ids.map(() => '?').join(',');
    const supplierRows = await this.db
      .prepare(
        `SELECT ps.id, ps.product_id, ps.supplier_id, s.name AS supplier_name,
                ps.is_default, ps.supplier_product_code, ps.remark
         FROM product_supplier ps
         JOIN supplier s ON s.id = ps.supplier_id
         WHERE ps.product_id IN (${placeholders})
         ORDER BY ps.is_default DESC, s.name ASC`,
      )
      .bind(...ids)
      .all<{
        id: number;
        product_id: number;
        supplier_id: number;
        supplier_name: string;
        is_default: number;
        supplier_product_code: string | null;
        remark: string | null;
      }>();
    const map = new Map<number, NonNullable<ProductRow['suppliers']>>();
    for (const item of supplierRows.results) {
      const list = map.get(item.product_id) || [];
      list.push(item);
      map.set(item.product_id, list);
    }
    for (const row of rows) {
      row.suppliers = map.get(row.id) || [];
    }
  }

  async findById(id: number): Promise<ProductRow | null> {
    const row = await this.db
      .prepare(
        `SELECT p.*, s.id AS supplier_id, s.name AS supplier_name
         FROM product p
         LEFT JOIN product_supplier ps ON ps.product_id = p.id AND ps.is_default = 1
         LEFT JOIN supplier s ON s.id = ps.supplier_id
         WHERE p.id = ?`,
      )
      .bind(id)
      .first<ProductRow>();
    if (row) {
      await this.attachSuppliers([row]);
    }
    return row;
  }

  async findByNormalized(brandNormalized: string, modelNormalized: string, specificationNormalized = ''): Promise<ProductRow | null> {
    const row = await this.db
      .prepare(
        `SELECT p.*, s.id AS supplier_id, s.name AS supplier_name
         FROM product p
         LEFT JOIN product_supplier ps ON ps.product_id = p.id AND ps.is_default = 1
         LEFT JOIN supplier s ON s.id = ps.supplier_id
         WHERE p.brand_normalized = ? AND p.model_normalized = ? AND p.specification_normalized = ?`,
      )
      .bind(brandNormalized, modelNormalized, specificationNormalized)
      .first<ProductRow>();
    if (row) {
      await this.attachSuppliers([row]);
    }
    return row;
  }

  async list(input: {
    q?: string;
    brand?: string;
    category?: string;
    inventoryMode?: string;
    supplierId?: number;
    includeInactive: boolean;
    sort: string;
    limit: number;
    offset: number;
  }): Promise<{ rows: ProductRow[]; total: number }> {
    const sortColumn = PRODUCT_SORT[input.sort] ?? 'p.brand';
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.includeInactive) {
      where.push('p.is_active = 1');
    }
    if (input.brand) {
      where.push(`p.brand LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(input.brand)}%`);
    }
    if (input.category) {
      where.push('p.category = ?');
      params.push(input.category);
    }
    if (input.inventoryMode === 'unconfigured') {
      where.push('p.inventory_mode IS NULL');
    } else if (input.inventoryMode === 'stockable') {
      where.push("p.inventory_mode IN ('serial','batch')");
    } else if (input.inventoryMode) {
      where.push('p.inventory_mode = ?');
      params.push(input.inventoryMode);
    }
    if (input.supplierId) {
      where.push('EXISTS (SELECT 1 FROM product_supplier ps_filter WHERE ps_filter.product_id = p.id AND ps_filter.supplier_id = ?)');
      params.push(input.supplierId);
    }
    if (input.q) {
      for (const token of input.q.trim().split(/\s+/u)) {
        where.push(`(p.brand LIKE ? ESCAPE '\\' OR p.model LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\' OR p.specification LIKE ? ESCAPE '\\' OR p.brand_normalized LIKE ? ESCAPE '\\' OR p.model_normalized LIKE ? ESCAPE '\\')`);
        const like = `%${escapeLike(token)}%`;
        const normalized = `%${escapeLike(normalizeProductPart(token) || token)}%`;
        params.push(like, like, like, like, like, normalized, normalized);
      }
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM product p
         LEFT JOIN product_supplier ps ON ps.product_id = p.id AND ps.is_default = 1
         LEFT JOIN supplier s ON s.id = ps.supplier_id
         ${clause}`,
      )
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT p.*, s.id AS supplier_id, s.name AS supplier_name
         FROM product p
         LEFT JOIN product_supplier ps ON ps.product_id = p.id AND ps.is_default = 1
         LEFT JOIN supplier s ON s.id = ps.supplier_id
         ${clause}
         ORDER BY ${sortColumn} ASC, p.id ASC LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.limit, input.offset)
      .all<ProductRow>();
    const productRows = rows.results;
    await this.attachSuppliers(productRows);
    return { rows: productRows, total: totalRow?.count ?? 0 };
  }

  async listBrands(): Promise<string[]> {
    const rows = await this.db
      .prepare(
        "SELECT DISTINCT brand FROM product WHERE brand IS NOT NULL AND TRIM(brand) != '' ORDER BY brand COLLATE NOCASE ASC",
      )
      .all<{ brand: string }>();
    return rows.results.map((r) => r.brand);
  }
}

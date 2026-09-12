import { escapeLike } from '../../lib/query';

export type ProductRow = {
  id: number;
  brand: string;
  brand_normalized: string;
  model: string;
  model_normalized: string;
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
};

const PRODUCT_SORT: Record<string, string> = {
  brand: 'brand',
  model: 'model',
  category: 'category',
  updated_at: 'updated_at',
  id: 'id',
};

export class ProductRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ProductRow | null> {
    return this.db.prepare('SELECT * FROM product WHERE id = ?').bind(id).first<ProductRow>();
  }

  findByNormalized(brandNormalized: string, modelNormalized: string): Promise<ProductRow | null> {
    return this.db
      .prepare('SELECT * FROM product WHERE brand_normalized = ? AND model_normalized = ?')
      .bind(brandNormalized, modelNormalized)
      .first<ProductRow>();
  }

  async list(input: {
    q?: string;
    brand?: string;
    category?: string;
    inventoryMode?: string;
    includeInactive: boolean;
    sort: string;
    limit: number;
    offset: number;
  }): Promise<{ rows: ProductRow[]; total: number }> {
    const sortColumn = PRODUCT_SORT[input.sort] ?? 'brand';
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.includeInactive) {
      where.push('is_active = 1');
    }
    if (input.brand) {
      where.push(`brand LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(input.brand)}%`);
    }
    if (input.category) {
      where.push('category = ?');
      params.push(input.category);
    }
    if (input.inventoryMode === 'unconfigured') {
      where.push('inventory_mode IS NULL');
    } else if (input.inventoryMode) {
      where.push('inventory_mode = ?');
      params.push(input.inventoryMode);
    }
    if (input.q) {
      where.push(`(brand LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\')`);
      const like = `%${escapeLike(input.q)}%`;
      params.push(like, like, like);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM product ${clause}`)
      .bind(...params)
      .first<{ count: number }>();
    const rows = await this.db
      .prepare(
        `SELECT * FROM product ${clause} ORDER BY ${sortColumn} ASC, id ASC LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.limit, input.offset)
      .all<ProductRow>();
    return { rows: rows.results, total: totalRow?.count ?? 0 };
  }
}

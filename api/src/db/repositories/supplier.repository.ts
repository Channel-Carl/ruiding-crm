import { escapeLike } from '../../lib/query';
import type { CurrencyCode } from '@ruiding/shared';

export type SupplierRow = {
  id: number;
  name: string;
  normalized_name: string;
  country_region: string;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  default_currency: CurrencyCode;
  organization_unit_id: number | null;
  organization_unit_name?: string | null;
  is_active: number;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
};

export type ProductSupplierRow = {
  id: number;
  product_id: number;
  supplier_id: number;
  supplier_name?: string;
  is_default: number;
  supplier_product_code: string | null;
  remark: string | null;
  created_at: string;
  updated_at: string;
};

export class SupplierRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<SupplierRow | null> {
    return this.db
      .prepare(
        `SELECT s.*, ou.name AS organization_unit_name
         FROM supplier s
         LEFT JOIN organization_unit ou ON ou.id = s.organization_unit_id
         WHERE s.id = ?`,
      )
      .bind(id)
      .first<SupplierRow>();
  }

  findByNormalizedName(normalizedName: string): Promise<SupplierRow | null> {
    return this.db
      .prepare('SELECT * FROM supplier WHERE normalized_name = ?')
      .bind(normalizedName)
      .first<SupplierRow>();
  }

  async list(input: {
    q?: string;
    isActive?: boolean;
    defaultCurrency?: string;
    limit: number;
    offset: number;
  }): Promise<{ rows: SupplierRow[]; total: number }> {
    const where: string[] = ['s.archived_at IS NULL'];
    const params: unknown[] = [];

    if (input.isActive !== undefined) {
      where.push('s.is_active = ?');
      params.push(input.isActive ? 1 : 0);
    }
    if (input.defaultCurrency) {
      where.push('s.default_currency = ?');
      params.push(input.defaultCurrency);
    }
    if (input.q) {
      where.push(
        `(s.name LIKE ? ESCAPE '\\' OR s.contact_name LIKE ? ESCAPE '\\' OR s.contact_phone LIKE ? ESCAPE '\\')`,
      );
      const like = `%${escapeLike(input.q)}%`;
      params.push(like, like, like);
    }

    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = await this.db
      .prepare(`SELECT COUNT(*) AS count FROM supplier s ${clause}`)
      .bind(...params)
      .first<{ count: number }>();

    const rows = await this.db
      .prepare(
        `SELECT s.*, ou.name AS organization_unit_name
         FROM supplier s
         LEFT JOIN organization_unit ou ON ou.id = s.organization_unit_id
         ${clause}
         ORDER BY s.is_active DESC, s.name ASC, s.id ASC
         LIMIT ? OFFSET ?`,
      )
      .bind(...params, input.limit, input.offset)
      .all<SupplierRow>();

    return { rows: rows.results, total: totalRow?.count ?? 0 };
  }

  async listProductSuppliers(productId: number): Promise<ProductSupplierRow[]> {
    const rows = await this.db
      .prepare(
        `SELECT ps.*, s.name AS supplier_name
         FROM product_supplier ps
         JOIN supplier s ON s.id = ps.supplier_id
         WHERE ps.product_id = ?
         ORDER BY ps.is_default DESC, s.name ASC`,
      )
      .bind(productId)
      .all<ProductSupplierRow>();
    return rows.results;
  }

  async findDefaultSupplierForProduct(productId: number): Promise<ProductSupplierRow | null> {
    return this.db
      .prepare(
        `SELECT ps.*, s.name AS supplier_name
         FROM product_supplier ps
         JOIN supplier s ON s.id = ps.supplier_id
         WHERE ps.product_id = ? AND ps.is_default = 1`,
      )
      .bind(productId)
      .first<ProductSupplierRow>();
  }
}

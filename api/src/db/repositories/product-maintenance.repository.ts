import { productMaintenanceConfigSchema, type ProductMaintenanceItem } from '@ruiding/shared';
import {
  auditObjectSql,
  auditStatement,
  type AuditSource,
} from '../transaction/audit-and-settings';

export class ProductMaintenanceRepository {
  constructor(private readonly db: D1Database) {}

  async find(productId: number) {
    const row = await this.db
      .prepare('SELECT items_json,row_version FROM product_maintenance_config WHERE product_id=?')
      .bind(productId)
      .first<{ items_json: string; row_version: number }>();
    return {
      productId,
      rowVersion: row?.row_version ?? 0,
      items: row
        ? productMaintenanceConfigSchema.shape.items.parse(JSON.parse(row.items_json))
        : [],
    };
  }

  save(
    productId: number | { sql: string; params: unknown[] },
    items: ProductMaintenanceItem[],
    now: string,
  ) {
    const identity = typeof productId === 'number' ? { sql: '?', params: [productId] } : productId;
    return this.db
      .prepare(
        `INSERT INTO product_maintenance_config(product_id,items_json,updated_at)
      VALUES (${identity.sql},?,?) ON CONFLICT(product_id) DO UPDATE SET items_json=excluded.items_json,
      row_version=product_maintenance_config.row_version+1,updated_at=excluded.updated_at`,
      )
      .bind(...identity.params, JSON.stringify(items), now);
  }

  createStatements(
    productId: { sql: string; params: unknown[] },
    items: ProductMaintenanceItem[] | undefined,
    source: AuditSource,
  ) {
    if (!items?.length) return [];
    const audit = auditStatement({
      ...source,
      action: 'product.maintenance_config',
      entityType: 'product',
      entityId: productId,
      before: { items: [], rowVersion: 0 },
      after: { items, rowVersion: 1 },
    });
    return [
      this.save(productId, items, source.createdAt),
      this.db.prepare(audit.sql).bind(...audit.params),
    ];
  }

  /** Internal selector uses alias a. One INSERT materializes the entire config or nothing.
   * Any historical plan (including archived) permanently protects an asset from reinitialization. */
  initializeStatements(selector: { sql: string; params: unknown[] }, source: AuditSource) {
    const operationId = crypto.randomUUID();
    const insert = this.db
      .prepare(
        `WITH eligible AS MATERIALIZED (
      SELECT a.id,c.product_id,c.row_version,c.items_json FROM asset a
      JOIN product_maintenance_config c ON c.product_id=a.product_id
      WHERE a.archived_at IS NULL AND a.lifecycle_status<>'retired'
        AND json_array_length(c.items_json)>0 AND (${selector.sql})
        AND NOT EXISTS(SELECT 1 FROM asset_maintenance_plan p WHERE p.asset_id=a.id)
      ) INSERT INTO asset_maintenance_plan(asset_id,title,kind,interval_months,enabled,
        source_product_id,source_config_version,source_operation_id,created_at,updated_at)
      SELECT e.id,json_extract(j.value,'$.title'),json_extract(j.value,'$.kind'),
        json_extract(j.value,'$.intervalMonths'),json_extract(j.value,'$.enabled'),
        e.product_id,e.row_version,?,?,?
      FROM eligible e CROSS JOIN json_each(e.items_json) j`,
      )
      .bind(...selector.params, operationId, source.createdAt, source.createdAt);
    const audit = auditStatement({
      ...source,
      action: 'asset.maintenance_import',
      entityType: 'asset',
      entityId: { sql: 'p.asset_id', params: [] },
      after: auditObjectSql({
        planId: { sql: 'p.id' },
        title: { sql: 'p.title' },
        kind: { sql: 'p.kind' },
        intervalMonths: { sql: 'p.interval_months' },
        enabled: { sql: 'p.enabled' },
        sourceProductId: { sql: 'p.source_product_id' },
        sourceConfigVersion: { sql: 'p.source_config_version' },
        completedCycles: { sql: 'p.completed_cycles' },
      }),
      metadata: { ...source.metadata, operationId },
      rowSource: {
        sql: 'FROM asset_maintenance_plan p WHERE p.source_operation_id=?',
        params: [operationId],
      },
    });
    return [insert, this.db.prepare(audit.sql).bind(...audit.params)];
  }

  async candidates(afterAssetId: number, productId?: number) {
    const result = await this.db
      .prepare(
        `SELECT a.id FROM asset a
      JOIN product_maintenance_config c ON c.product_id=a.product_id
      WHERE a.id>? AND a.archived_at IS NULL AND a.lifecycle_status<>'retired'
      AND json_array_length(c.items_json)>0
      AND NOT EXISTS(SELECT 1 FROM asset_maintenance_plan p WHERE p.asset_id=a.id)
      ${productId === undefined ? '' : 'AND a.product_id=?'} ORDER BY a.id LIMIT 100`,
      )
      .bind(afterAssetId, ...(productId === undefined ? [] : [productId]))
      .all<{ id: number }>();
    return result.results;
  }
}

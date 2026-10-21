import type { ProductMaintenanceItem } from '@ruiding/shared';
import { ProductMaintenanceRepository } from '../../db/repositories/product-maintenance.repository';
import { ProductRepository } from '../../db/repositories/product.repository';
import { guardedAuditStatement, type AuditSource } from '../../db/transaction/audit-and-settings';
import { runGuardedBatch } from '../../db/transaction/guarded-batch';
import { AppError } from '../../lib/errors';
import type { ServiceBase } from '../asset/asset.service';

export class ProductMaintenanceService {
  private readonly repo: ProductMaintenanceRepository;
  constructor(private readonly db: D1Database) {
    this.repo = new ProductMaintenanceRepository(db);
  }

  private async product(id: number) {
    if (!Number.isSafeInteger(id) || id <= 0)
      throw new AppError('VALIDATION_ERROR', '请选择有效的产品型号');
    const product = await new ProductRepository(this.db).findById(id);
    if (!product) throw new AppError('NOT_FOUND', '产品型号不存在');
    return product;
  }

  async get(productId: number) {
    await this.product(productId);
    return this.repo.find(productId);
  }

  async save(
    input: ServiceBase & { productId: number; rowVersion: number; items: ProductMaintenanceItem[] },
  ) {
    const product = await this.product(input.productId);
    const before = await this.repo.find(input.productId);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'product.maintenance_config',
      entityType: 'product',
      entityId: input.productId,
      before,
      after: { items: input.items, rowVersion: input.rowVersion + 1 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'product', id: product.id, expectedRowVersion: product.row_version }],
      requireCondition: {
        sql: 'COALESCE((SELECT row_version FROM product_maintenance_config WHERE product_id=?),0)=?',
        params: [product.id, input.rowVersion],
      },
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.repo.save(product.id, input.items, input.now),
    ]);
    return this.repo.find(product.id);
  }

  async applyBatch(source: AuditSource, afterAssetId: number, productId?: number) {
    if (productId !== undefined) await this.product(productId);
    const rows = await this.repo.candidates(afterAssetId, productId);
    if (!rows.length) return { importedPlans: 0, afterAssetId, hasMore: false };
    const results = await this.db.batch(
      this.repo.initializeStatements(
        {
          sql: `a.id IN (SELECT value FROM json_each(?))${productId === undefined ? '' : ' AND a.product_id=?'}`,
          params: [
            JSON.stringify(rows.map((row) => row.id)),
            ...(productId === undefined ? [] : [productId]),
          ],
        },
        source,
      ),
    );
    return {
      importedPlans: results[0]!.meta.changes,
      afterAssetId: rows.at(-1)!.id,
      hasMore: rows.length === 100,
    };
  }
}

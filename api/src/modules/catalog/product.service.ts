import {
  normalizeProductPart,
  type ProductPublic,
  type ProductMaintenanceItem,
} from '@ruiding/shared';
import { reviewProduct } from './product-review';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { guardedAuditStatement } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure, runGuardedBatch } from '../../db/transaction/guarded-batch';
import { productSupplierStatements } from '../../db/transaction/product-suppliers';
import { ProductRepository, type ProductRow } from '../../db/repositories/product.repository';
import type { AccountRow } from '../../db/repositories/account.repository';
import { ProductMaintenanceRepository } from '../../db/repositories/product-maintenance.repository';

export function toPublicProduct(row: ProductRow) {
  return {
    id: row.id,
    brand: row.brand,
    model: row.model,
    specification: row.specification,
    name: row.name,
    category: row.category,
    description: row.description,
    inventoryMode: row.inventory_mode as ProductPublic['inventoryMode'],
    unit: row.unit,
    createsCustomerAsset: row.creates_customer_asset === 1,
    supplierId: row.supplier_id ?? null,
    supplierName: row.supplier_name ?? null,
    suppliers: (row.suppliers || []).map((s) => ({
      id: s.id,
      supplierId: s.supplier_id,
      supplierName: s.supplier_name,
      isDefault: s.is_default === 1,
      supplierProductCode: s.supplier_product_code,
      remark: s.remark,
    })),
    salesMetrics: row.sales_metrics ?? null,
    isActive: row.is_active === 1,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ProductService {
  constructor(private readonly db: D1Database) {}

  async listBrands(): Promise<string[]> {
    return new ProductRepository(this.db).listBrands();
  }

  async list(input: {
    q?: string;
    brand?: string;
    category?: string;
    inventoryMode?: string;
    supplierId?: number;
    includeInactive: boolean;
    sort: string;
    page: number;
    pageSize: number;
    hasAmountAccess?: boolean;
  }) {
    const offset = (input.page - 1) * input.pageSize;
    const repo = new ProductRepository(this.db);
    const { rows, total } = await repo.list({
      q: input.q,
      brand: input.brand,
      category: input.category,
      inventoryMode: input.inventoryMode,
      supplierId: input.supplierId,
      includeInactive: input.includeInactive,
      sort: input.sort,
      limit: input.pageSize,
      offset,
    });
    await repo.attachSalesMetrics(rows, Boolean(input.hasAmountAccess));
    return {
      items: rows.map(toPublicProduct),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async get(id: number, hasAmountAccess = false) {
    const repo = new ProductRepository(this.db);
    const row = await repo.findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个产品。请返回列表刷新后再打开。');
    }
    await repo.attachSalesMetrics([row], hasAmountAccess);
    return toPublicProduct(row);
  }

  async create(input: {
    maintenanceItems?: ProductMaintenanceItem[];
    actor: AccountRow;
    brand?: string;
    model?: string;
    specification?: string;
    reviewFingerprint?: string;
    reviewReason?: string;
    name?: string;
    category?: string;
    description?: string | null;
    inventoryMode?: string | null;
    unit?: string | null;
    createsCustomerAsset?: boolean;
    supplierId?: number | null;
    suppliers?: Array<{ supplierId: number; isDefault?: boolean; remark?: string | null }>;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const brand = defaultText(input.brand, '待定');
    const model = defaultText(input.model, '待定');
    const name = defaultText(input.name, '未命名产品');
    const category = defaultText(input.category, '未分类');
    const inventoryMode = input.inventoryMode || null;
    const unit = input.unit?.trim() || null;
    const createsCustomerAsset = input.createsCustomerAsset === false ? 0 : 1;
    const brandNormalized = normalizeProductPart(brand);
    const modelNormalized = normalizeProductPart(model);
    if (!brandNormalized || !modelNormalized) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的品牌和型号');
    }
    const repo = new ProductRepository(this.db);
    const specification = input.specification?.trim() || '';
    const specificationNormalized = normalizeProductPart(specification);
    const review = await reviewProduct(this.db, { ...input, brand, model, name, specification });
    const operationId = crypto.randomUUID();
    const productId = {
      sql: '(SELECT id FROM product WHERE brand_normalized = ? AND model_normalized = ? AND specification_normalized = ?)',
      params: [brandNormalized, modelNormalized, specificationNormalized],
    };
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'product.create',
      entityType: 'product',
      entityId: productId,
      after: {
        brand,
        model,
        name,
        specification,
        category,
        description: input.description?.trim() || null,
        inventoryMode,
        unit,
        createsCustomerAsset: createsCustomerAsset === 1,
        isActive: true,
        rowVersion: 1,
        reviewedCandidates: review.candidates,
      },
      reason: input.reviewReason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      metadata: { operationId },
      guards: [],
      requireCondition: { sql: 'changes() = 1', params: [] },
    });
    try {
      await runGuardedBatch(
        this.db,
        [
          this.db
            .prepare(
              `INSERT INTO product (
          brand,brand_normalized,model,model_normalized,specification,specification_normalized,
          name,category,description,inventory_mode,unit,creates_customer_asset,
          is_active,row_version,created_at,updated_at
        ) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,1,1,?,? WHERE ${review.condition.sql}`,
            )
            .bind(
              brand,
              brandNormalized,
              model,
              modelNormalized,
              specification,
              specificationNormalized,
              name,
              category,
              input.description?.trim() || null,
              inventoryMode,
              unit,
              createsCustomerAsset,
              input.now,
              input.now,
              ...review.condition.params,
            ),
          this.db.prepare(audit.sql).bind(...audit.params),
          ...productSupplierStatements(this.db, {
            ...input,
            suppliers: input.suppliers?.length ? input.suppliers : undefined,
            productId,
            actorAccountId: input.actor.id,
            operationId,
          }),
          ...new ProductMaintenanceRepository(this.db).createStatements(
            productId,
            input.maintenanceItems,
            {
              accountId: input.actor.id,
              createdAt: input.now,
              requestId: input.requestId,
              ipHash: input.ipHash,
              metadata: { causedByOperationId: operationId },
            },
          ),
        ],
        '产品候选已变化，请重新保存并核对。',
      );
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'product.brand_normalized')) {
        await reviewProduct(this.db, {
          ...input,
          brand,
          model,
          name,
          specification,
          reviewFingerprint: undefined,
        });
      }
      throw error;
    }
    const created = await repo.findByNormalized(
      brandNormalized,
      modelNormalized,
      specificationNormalized,
    );
    if (!created) throw new AppError('INTERNAL_ERROR', '产品没有创建成功，请稍后重试');
    const fullCreated = await repo.findById(created.id);
    return toPublicProduct(fullCreated ?? created);
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    brand?: string;
    model?: string;
    specification?: string;
    reviewFingerprint?: string;
    reviewReason?: string;
    name?: string;
    category?: string;
    description?: string | null;
    inventoryMode?: string | null;
    unit?: string | null;
    createsCustomerAsset?: boolean;
    supplierId?: number | null;
    suppliers?: Array<{ supplierId: number; isDefault?: boolean; remark?: string | null }>;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ProductRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个产品。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const brand = input.brand?.trim() ?? current.brand;
    const model = input.model?.trim() ?? current.model;
    const brandNormalized = normalizeProductPart(brand);
    const modelNormalized = normalizeProductPart(model);
    if (!brandNormalized || !modelNormalized) {
      throw new AppError('VALIDATION_ERROR', '请填写有效的品牌和型号');
    }
    const specification = input.specification?.trim() ?? current.specification;
    const specificationNormalized = normalizeProductPart(specification);
    const name = input.name?.trim() ?? current.name;
    const category = input.category?.trim() ?? current.category;
    const description =
      input.description === undefined ? current.description : input.description?.trim() || null;
    const inventoryMode =
      input.inventoryMode === undefined ? current.inventory_mode : input.inventoryMode || null;
    const unit = input.unit === undefined ? current.unit : input.unit?.trim() || null;
    const createsCustomerAsset =
      input.createsCustomerAsset === undefined
        ? current.creates_customer_asset
        : input.createsCustomerAsset
          ? 1
          : 0;
    const identityChanged =
      brand !== current.brand ||
      model !== current.model ||
      specification !== current.specification ||
      name !== current.name;
    const review = identityChanged
      ? await reviewProduct(this.db, {
          ...input,
          brand,
          model,
          name,
          specification,
          excludeId: current.id,
        })
      : null;
    const operationId = crypto.randomUUID();
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: 'product.update',
      entityType: 'product',
      entityId: current.id,
      before: {
        brand: current.brand,
        model: current.model,
        specification: current.specification,
        name: current.name,
        category: current.category,
        description: current.description,
        inventoryMode: current.inventory_mode,
        unit: current.unit,
        createsCustomerAsset: current.creates_customer_asset === 1,
        rowVersion: current.row_version,
      },
      after: {
        brand,
        model,
        specification,
        name,
        category,
        description,
        inventoryMode,
        unit,
        createsCustomerAsset: createsCustomerAsset === 1,
        rowVersion: current.row_version + 1,
        reviewedCandidates: review?.candidates,
      },
      metadata: { operationId },
      reason: input.reviewReason,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'product', id: current.id, expectedRowVersion: input.rowVersion }],
      requireCondition: review?.condition,
    });
    try {
      await runGuardedBatch(
        this.db,
        [
          this.db.prepare(audit.sql).bind(...audit.params),
          this.db
            .prepare(
              `UPDATE product SET
          brand=?,brand_normalized=?,model=?,model_normalized=?,specification=?,specification_normalized=?,
          name=?,category=?,description=?,inventory_mode=?,unit=?,creates_customer_asset=?,
          updated_at=?,row_version=row_version+1 WHERE id=? AND row_version=?`,
            )
            .bind(
              brand,
              brandNormalized,
              model,
              modelNormalized,
              specification,
              specificationNormalized,
              name,
              category,
              description,
              inventoryMode,
              unit,
              createsCustomerAsset,
              input.now,
              input.id,
              input.rowVersion,
            ),
          ...productSupplierStatements(this.db, {
            ...input,
            productId: input.id,
            actorAccountId: input.actor.id,
            operationId,
          }),
        ],
        '产品或核对候选已变化，请刷新后重新核对。',
      );
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'product.brand_normalized')) {
        await reviewProduct(this.db, {
          ...input,
          brand,
          model,
          name,
          specification,
          excludeId: current.id,
          reviewFingerprint: undefined,
        });
      }
      throw error;
    }
    const updated = await repo.findById(input.id);
    return toPublicProduct(updated ?? current);
  }

  async setActive(input: {
    actor: AccountRow;
    id: number;
    isActive: boolean;
    rowVersion: number;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new ProductRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个产品。请返回列表刷新后再打开。');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    if ((current.is_active === 1) === input.isActive) return toPublicProduct(current);
    const audit = guardedAuditStatement({
      accountId: input.actor.id,
      action: input.isActive ? 'product.activate' : 'product.deactivate',
      entityType: 'product',
      entityId: current.id,
      before: { isActive: current.is_active === 1, rowVersion: current.row_version },
      after: { isActive: input.isActive, rowVersion: current.row_version + 1 },
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
      guards: [{ table: 'product', id: current.id, expectedRowVersion: input.rowVersion }],
    });
    await runGuardedBatch(this.db, [
      this.db.prepare(audit.sql).bind(...audit.params),
      this.db
        .prepare(
          `UPDATE product SET is_active = ?, updated_at = ?, row_version = row_version + 1 WHERE id = ? AND row_version = ?`,
        )
        .bind(input.isActive ? 1 : 0, input.now, input.id, input.rowVersion),
    ]);
    const updated = await repo.findById(input.id);
    return toPublicProduct(updated ?? current);
  }
}

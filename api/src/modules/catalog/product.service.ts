import { normalizeProductPart } from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { defaultText } from '../../lib/form-defaults';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure } from '../../db/transaction/guarded-batch';
import { ProductRepository, type ProductRow } from '../../db/repositories/product.repository';
import type { AccountRow } from '../../db/repositories/account.repository';

export function toPublicProduct(row: ProductRow) {
  return {
    id: row.id,
    brand: row.brand,
    model: row.model,
    name: row.name,
    category: row.category,
    description: row.description,
    inventoryMode: row.inventory_mode as any,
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
    isActive: row.is_active === 1,
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ProductService {
  constructor(private readonly db: D1Database) {}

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
  }) {
    const offset = (input.page - 1) * input.pageSize;
    const { rows, total } = await new ProductRepository(this.db).list({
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
    return {
      items: rows.map(toPublicProduct),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async get(id: number) {
    const row = await new ProductRepository(this.db).findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个产品。请返回列表刷新后再打开。');
    }
    return toPublicProduct(row);
  }

  async create(input: {
    actor: AccountRow;
    brand?: string;
    model?: string;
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
    const existing = await repo.findByNormalized(brandNormalized, modelNormalized);
    if (existing) {
      throw new AppError('DUPLICATE_PRODUCT', `已有相同品牌和型号「${existing.brand} ${existing.model}」，请换一个或直接打开已有产品`, {
        existingId: String(existing.id),
        existingName: existing.name,
        brand: existing.brand,
        model: existing.model,
      });
    }
    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO product (
              brand, brand_normalized, model, model_normalized, name, category, description,
              inventory_mode, unit, creates_customer_asset,
              is_active, row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
          )
          .bind(
            brand,
            brandNormalized,
            model,
            modelNormalized,
            name,
            category,
            input.description?.trim() || null,
            inventoryMode,
            unit,
            createsCustomerAsset,
            input.now,
            input.now,
          ),
        this.db
          .prepare(
            auditStatement({
              accountId: input.actor.id,
              action: 'product.create',
              entityType: 'product',
              entityId: null,
              after: {
                brand,
                model,
                name,
                category,
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).sql,
          )
          .bind(
            ...auditStatement({
              accountId: input.actor.id,
              action: 'product.create',
              entityType: 'product',
              entityId: null,
              after: {
                brand,
                model,
                name,
                category,
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).params,
          ),
      ]);
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'product.brand_normalized')) {
        const dup = await repo.findByNormalized(brandNormalized, modelNormalized);
        throw new AppError('DUPLICATE_PRODUCT', `已有相同品牌和型号「${dup?.brand ?? input.brand} ${dup?.model ?? input.model}」，请换一个或直接打开已有产品`, {
          existingId: dup ? String(dup.id) : '',
          existingName: dup?.name ?? '',
        });
      }
      throw error;
    }
    const created = await repo.findByNormalized(brandNormalized, modelNormalized);
    if (!created) {
      throw new AppError('INTERNAL_ERROR', '产品没有创建成功，请稍后重试');
    }
    await this.db
      .prepare('UPDATE audit_log SET entity_id = ? WHERE request_id = ? AND action = ? AND entity_id IS NULL')
      .bind(created.id, input.requestId, 'product.create')
      .run();
    if (input.suppliers && input.suppliers.length > 0) {
      for (const s of input.suppliers) {
        await this.db
          .prepare(
            `INSERT INTO product_supplier (product_id, supplier_id, is_default, remark, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(product_id, supplier_id) DO UPDATE SET is_default = excluded.is_default, remark = excluded.remark, updated_at = excluded.updated_at`,
          )
          .bind(created.id, s.supplierId, s.isDefault ? 1 : 0, s.remark?.trim() || null, input.now, input.now)
          .run();
      }
    } else if (input.supplierId) {
      await this.db
        .prepare(
          `INSERT INTO product_supplier (product_id, supplier_id, is_default, created_at, updated_at)
           VALUES (?, ?, 1, ?, ?)
           ON CONFLICT(product_id, supplier_id) DO UPDATE SET is_default = 1, updated_at = excluded.updated_at`,
        )
        .bind(created.id, input.supplierId, input.now, input.now)
        .run();
    }
    const fullCreated = await repo.findById(created.id);
    return toPublicProduct(fullCreated ?? created);
  }

  async patch(input: {
    actor: AccountRow;
    id: number;
    brand?: string;
    model?: string;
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
    const clash = await repo.findByNormalized(brandNormalized, modelNormalized);
    if (clash && clash.id !== current.id) {
      throw new AppError('DUPLICATE_PRODUCT', `已有相同品牌和型号「${clash.brand} ${clash.model}」，请换一个或直接打开已有产品`, {
        existingId: String(clash.id),
        existingName: clash.name,
        brand: clash.brand,
        model: clash.model,
      });
    }
    const name = input.name?.trim() ?? current.name;
    const category = input.category?.trim() ?? current.category;
    const description = input.description === undefined ? current.description : input.description?.trim() || null;
    const inventoryMode = input.inventoryMode === undefined ? current.inventory_mode : input.inventoryMode || null;
    const unit = input.unit === undefined ? current.unit : input.unit?.trim() || null;
    const createsCustomerAsset =
      input.createsCustomerAsset === undefined
        ? current.creates_customer_asset
        : input.createsCustomerAsset
          ? 1
          : 0;
    const result = await this.db
      .prepare(
        `UPDATE product SET
           brand = ?, brand_normalized = ?, model = ?, model_normalized = ?,
           name = ?, category = ?, description = ?,
           inventory_mode = ?, unit = ?, creates_customer_asset = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        brand,
        brandNormalized,
        model,
        modelNormalized,
        name,
        category,
        description,
        inventoryMode,
        unit,
        createsCustomerAsset,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'product.update',
          entityType: 'product',
          entityId: current.id,
          before: { brand: current.brand, model: current.model, name: current.name, category: current.category },
          after: { brand, model, name, category },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'product.update',
          entityType: 'product',
          entityId: current.id,
          before: { brand: current.brand, model: current.model, name: current.name, category: current.category },
          after: { brand, model, name, category },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    if (input.suppliers !== undefined) {
      const supplierIds = input.suppliers.map((s) => s.supplierId);
      if (supplierIds.length === 0) {
        await this.db.prepare('DELETE FROM product_supplier WHERE product_id = ?').bind(input.id).run();
      } else {
        const placeholders = supplierIds.map(() => '?').join(',');
        await this.db
          .prepare(`DELETE FROM product_supplier WHERE product_id = ? AND supplier_id NOT IN (${placeholders})`)
          .bind(input.id, ...supplierIds)
          .run();
        for (const s of input.suppliers) {
          await this.db
            .prepare(
              `INSERT INTO product_supplier (product_id, supplier_id, is_default, remark, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(product_id, supplier_id) DO UPDATE SET is_default = excluded.is_default, remark = excluded.remark, updated_at = excluded.updated_at`,
            )
            .bind(input.id, s.supplierId, s.isDefault ? 1 : 0, s.remark?.trim() || null, input.now, input.now)
            .run();
        }
      }
    } else if (input.supplierId !== undefined) {
      if (input.supplierId === null) {
        await this.db
          .prepare('UPDATE product_supplier SET is_default = 0, updated_at = ? WHERE product_id = ?')
          .bind(input.now, input.id)
          .run();
      } else {
        await this.db
          .prepare(
            'UPDATE product_supplier SET is_default = 0, updated_at = ? WHERE product_id = ? AND supplier_id != ?',
          )
          .bind(input.now, input.id, input.supplierId)
          .run();
        await this.db
          .prepare(
            `INSERT INTO product_supplier (product_id, supplier_id, is_default, created_at, updated_at)
             VALUES (?, ?, 1, ?, ?)
             ON CONFLICT(product_id, supplier_id) DO UPDATE SET is_default = 1, updated_at = excluded.updated_at`,
          )
          .bind(input.id, input.supplierId, input.now, input.now)
          .run();
      }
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
    const result = await this.db
      .prepare(
        `UPDATE product SET is_active = ?, updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(input.isActive ? 1 : 0, input.now, input.id, input.rowVersion)
      .run();
    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '数据已被其他人更新，请刷新后重试');
    }
    const action = input.isActive ? 'product.activate' : 'product.deactivate';
    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action,
          entityType: 'product',
          entityId: current.id,
          before: { isActive: current.is_active === 1 },
          after: { isActive: input.isActive },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action,
          entityType: 'product',
          entityId: current.id,
          before: { isActive: current.is_active === 1 },
          after: { isActive: input.isActive },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();
    const updated = await repo.findById(input.id);
    return toPublicProduct(updated ?? current);
  }
}

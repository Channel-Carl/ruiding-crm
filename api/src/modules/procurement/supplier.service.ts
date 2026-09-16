import {
  normalizeName,
  type CreateSupplierRequest,
  type PatchSupplierRequest,
  type SetProductSuppliersRequest,
  type SupplierListQuery,
} from '@ruiding/shared';
import { AppError } from '../../lib/errors';
import { auditStatement } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure } from '../../db/transaction/guarded-batch';
import {
  SupplierRepository,
  type SupplierRow,
  type ProductSupplierRow,
} from '../../db/repositories/supplier.repository';
import { ProductRepository } from '../../db/repositories/product.repository';
import type { AccountRow } from '../../db/repositories/account.repository';

export function toPublicSupplier(row: SupplierRow) {
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalized_name,
    countryRegion: row.country_region,
    contactName: row.contact_name,
    contactPhone: row.contact_phone,
    contactEmail: row.contact_email,
    defaultCurrency: row.default_currency,
    organizationUnitId: row.organization_unit_id,
    organizationUnitName: row.organization_unit_name ?? null,
    isActive: row.is_active === 1,
    remark: row.remark,
    brands: row.brands ?? [],
    rowVersion: row.row_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
    archivedByAccountId: row.archived_by_account_id,
  };
}

export function toPublicProductSupplier(row: ProductSupplierRow) {
  return {
    id: row.id,
    productId: row.product_id,
    supplierId: row.supplier_id,
    supplierName: row.supplier_name,
    isDefault: row.is_default === 1,
    supplierProductCode: row.supplier_product_code,
    remark: row.remark,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SupplierService {
  constructor(private readonly db: D1Database) {}

  async list(input: SupplierListQuery) {
    const offset = (input.page - 1) * input.pageSize;
    const { rows, total } = await new SupplierRepository(this.db).list({
      q: input.q,
      isActive: input.isActive,
      defaultCurrency: input.defaultCurrency,
      includeArchived: input.includeArchived,
      limit: input.pageSize,
      offset,
    });
    return {
      items: rows.map(toPublicSupplier),
      page: input.page,
      pageSize: input.pageSize,
      total,
    };
  }

  async get(id: number) {
    const row = await new SupplierRepository(this.db).findById(id);
    if (!row) {
      throw new AppError('NOT_FOUND', '找不到这个供应商。请返回列表刷新后再试。');
    }
    return toPublicSupplier(row);
  }

  async create(input: {
    actor: AccountRow;
    data: CreateSupplierRequest;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const name = input.data.name.trim();
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '供应商名称不能为空或仅包含空白及标点');
    }

    const repo = new SupplierRepository(this.db);
    const existing = await repo.findByNormalizedName(normalizedName);
    if (existing) {
      throw new AppError('DUPLICATE_SUPPLIER', `已存在同名供应商「${existing.name}」，请直接查看或使用已有供应商`, {
        existingId: String(existing.id),
      });
    }

    try {
      await this.db.batch([
        this.db
          .prepare(
            `INSERT INTO supplier (
              name, normalized_name, country_region, contact_name, contact_phone, contact_email,
              default_currency, organization_unit_id, is_active, remark,
              row_version, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)`,
          )
          .bind(
            name,
            normalizedName,
            input.data.countryRegion || 'CN',
            input.data.contactName?.trim() || null,
            input.data.contactPhone?.trim() || null,
            input.data.contactEmail?.trim() || null,
            input.data.defaultCurrency || 'CNY',
            input.data.organizationUnitId || null,
            input.data.remark?.trim() || null,
            input.now,
            input.now,
          ),
        this.db
          .prepare(
            auditStatement({
              accountId: input.actor.id,
              action: 'supplier.create',
              entityType: 'supplier',
              entityId: null,
              after: {
                name,
                countryRegion: input.data.countryRegion || 'CN',
                defaultCurrency: input.data.defaultCurrency || 'CNY',
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).sql,
          )
          .bind(
            ...auditStatement({
              accountId: input.actor.id,
              action: 'supplier.create',
              entityType: 'supplier',
              entityId: null,
              after: {
                name,
                countryRegion: input.data.countryRegion || 'CN',
                defaultCurrency: input.data.defaultCurrency || 'CNY',
              },
              requestId: input.requestId,
              ipHash: input.ipHash,
              createdAt: input.now,
            }).params,
          ),
      ]);
    } catch (error) {
      if (isUniqueConstraintFailure(error, 'supplier.normalized_name')) {
        throw new AppError('DUPLICATE_SUPPLIER', `已存在同名供应商「${name}」`);
      }
      throw error;
    }

    const created = await repo.findByNormalizedName(normalizedName);
    if (!created) {
      throw new AppError('INTERNAL_ERROR', '供应商创建失败，请稍后重试');
    }

    await this.db
      .prepare(
        'UPDATE audit_log SET entity_id = ? WHERE request_id = ? AND action = ? AND entity_id IS NULL',
      )
      .bind(created.id, input.requestId, 'supplier.create')
      .run();

    return toPublicSupplier(created);
  }

  async patch(input: {
    id: number;
    actor: AccountRow;
    data: PatchSupplierRequest;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new SupplierRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个供应商。请返回列表刷新后再试。');
    }
    if (current.row_version !== input.data.rowVersion) {
      throw new AppError('STALE_WRITE', '供应商数据已被其他人更新，请刷新后重试');
    }

    const name = input.data.name?.trim() ?? current.name;
    const normalizedName = normalizeName(name);
    if (!normalizedName) {
      throw new AppError('VALIDATION_ERROR', '供应商名称不能为空');
    }

    const clash = await repo.findByNormalizedName(normalizedName);
    if (clash && clash.id !== current.id) {
      throw new AppError('DUPLICATE_SUPPLIER', `已存在同名供应商「${clash.name}」`);
    }

    const countryRegion = input.data.countryRegion?.trim() ?? current.country_region;
    const contactName =
      input.data.contactName !== undefined ? input.data.contactName?.trim() || null : current.contact_name;
    const contactPhone =
      input.data.contactPhone !== undefined ? input.data.contactPhone?.trim() || null : current.contact_phone;
    const contactEmail =
      input.data.contactEmail !== undefined ? input.data.contactEmail?.trim() || null : current.contact_email;
    const defaultCurrency = input.data.defaultCurrency ?? current.default_currency;
    const organizationUnitId =
      input.data.organizationUnitId !== undefined
        ? input.data.organizationUnitId || null
        : current.organization_unit_id;
    const remark =
      input.data.remark !== undefined ? input.data.remark?.trim() || null : current.remark;

    const result = await this.db
      .prepare(
        `UPDATE supplier SET
           name = ?, normalized_name = ?, country_region = ?, contact_name = ?, contact_phone = ?,
           contact_email = ?, default_currency = ?, organization_unit_id = ?, remark = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        name,
        normalizedName,
        countryRegion,
        contactName,
        contactPhone,
        contactEmail,
        defaultCurrency,
        organizationUnitId,
        remark,
        input.now,
        input.id,
        input.data.rowVersion,
      )
      .run();

    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '供应商数据已被其他人更新，请刷新后重试');
    }

    await this.db
      .prepare(
        auditStatement({
          accountId: input.actor.id,
          action: 'supplier.update',
          entityType: 'supplier',
          entityId: current.id,
          before: { name: current.name, countryRegion: current.country_region, defaultCurrency: current.default_currency },
          after: { name, countryRegion, defaultCurrency },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).sql,
      )
      .bind(
        ...auditStatement({
          accountId: input.actor.id,
          action: 'supplier.update',
          entityType: 'supplier',
          entityId: current.id,
          before: { name: current.name, countryRegion: current.country_region, defaultCurrency: current.default_currency },
          after: { name, countryRegion, defaultCurrency },
          requestId: input.requestId,
          ipHash: input.ipHash,
          createdAt: input.now,
        }).params,
      )
      .run();

    const updated = await repo.findById(input.id);
    if (!updated) {
      throw new AppError('NOT_FOUND', '找不到这个供应商');
    }
    return toPublicSupplier(updated);
  }

  async archive(input: {
    id: number;
    actor: AccountRow;
    rowVersion: number;
    restore?: boolean;
    reason?: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const repo = new SupplierRepository(this.db);
    const current = await repo.findById(input.id);
    if (!current) {
      throw new AppError('NOT_FOUND', '找不到这个供应商');
    }
    if (current.row_version !== input.rowVersion) {
      throw new AppError('STALE_WRITE', '供应商数据已被其他人更新，请刷新后重试');
    }

    const restore = Boolean(input.restore);
    const result = await this.db
      .prepare(
        `UPDATE supplier SET
           is_active = ?, archived_at = ?, archived_by_account_id = ?,
           updated_at = ?, row_version = row_version + 1
         WHERE id = ? AND row_version = ?`,
      )
      .bind(
        restore ? 1 : 0,
        restore ? null : input.now,
        restore ? null : input.actor.id,
        input.now,
        input.id,
        input.rowVersion,
      )
      .run();

    if ((result.meta.changes ?? 0) === 0) {
      throw new AppError('STALE_WRITE', '供应商已被其他人更新，请刷新后重试');
    }

    const audit = auditStatement({
      accountId: input.actor.id,
      action: restore ? 'supplier.restore' : 'supplier.archive',
      entityType: 'supplier',
      entityId: current.id,
      before: { isActive: current.is_active, archivedAt: current.archived_at },
      after: { isActive: restore ? 1 : 0, archivedAt: restore ? null : input.now },
      reason: input.reason ?? null,
      requestId: input.requestId,
      ipHash: input.ipHash,
      createdAt: input.now,
    });
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();

    const updated = await repo.findById(input.id);
    if (!updated) {
      throw new AppError('NOT_FOUND', '找不到这个供应商');
    }
    return toPublicSupplier(updated);
  }

  async listProductSuppliers(productId: number) {
    const productRepo = new ProductRepository(this.db);
    const prod = await productRepo.findById(productId);
    if (!prod) {
      throw new AppError('NOT_FOUND', '找不到对应的产品型号');
    }
    const repo = new SupplierRepository(this.db);
    const rows = await repo.listProductSuppliers(productId);
    return rows.map(toPublicProductSupplier);
  }

  async setProductSuppliers(input: {
    productId: number;
    actor: AccountRow;
    data: SetProductSuppliersRequest;
    now: string;
    requestId: string;
    ipHash: string | null;
  }) {
    const productRepo = new ProductRepository(this.db);
    const prod = await productRepo.findById(input.productId);
    if (!prod) {
      throw new AppError('NOT_FOUND', '找不到对应的产品型号');
    }

    // 校验同产品最多一个默认供应商
    const defaultCount = input.data.suppliers.filter((s) => s.isDefault).length;
    if (defaultCount > 1) {
      throw new AppError('VALIDATION_ERROR', '同一个产品最多只能设置一个默认供应商');
    }

    // 在单 batch 事务中原子替换
    const statements = [
      this.db.prepare('DELETE FROM product_supplier WHERE product_id = ?').bind(input.productId),
    ];

    for (const item of input.data.suppliers) {
      statements.push(
        this.db
          .prepare(
            `INSERT INTO product_supplier (
              product_id, supplier_id, is_default, supplier_product_code, remark, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            input.productId,
            item.supplierId,
            item.isDefault ? 1 : 0,
            item.supplierProductCode?.trim() || null,
            item.remark?.trim() || null,
            input.now,
            input.now,
          ),
      );
    }

    statements.push(
      this.db
        .prepare(
          auditStatement({
            accountId: input.actor.id,
            action: 'product_supplier.set',
            entityType: 'product',
            entityId: input.productId,
            after: { suppliersCount: input.data.suppliers.length },
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).sql,
        )
        .bind(
          ...auditStatement({
            accountId: input.actor.id,
            action: 'product_supplier.set',
            entityType: 'product',
            entityId: input.productId,
            after: { suppliersCount: input.data.suppliers.length },
            requestId: input.requestId,
            ipHash: input.ipHash,
            createdAt: input.now,
          }).params,
        ),
    );

    await this.db.batch(statements);
    const repo = new SupplierRepository(this.db);
    const rows = await repo.listProductSuppliers(input.productId);
    return rows.map(toPublicProductSupplier);
  }
}

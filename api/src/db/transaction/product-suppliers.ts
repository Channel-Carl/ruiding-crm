import { auditObjectSql, auditStatement, type AuditEntityId } from './audit-and-settings';

type SupplierInput = {
  supplierId: number;
  isDefault?: boolean;
  remark?: string | null;
  supplierProductCode?: string | null;
};

/** Product-owned relation changes; caller guards the product version in this same batch. */
export function productSupplierStatements(
  db: D1Database,
  input: {
    productId: AuditEntityId;
    suppliers?: SupplierInput[];
    supplierId?: number | null;
    replaceAll?: boolean;
    actorAccountId: number;
    operationId: string;
    now: string;
    requestId: string;
    ipHash: string | null;
  },
): D1PreparedStatement[] {
  if (input.suppliers === undefined && input.supplierId === undefined) return [];
  const product =
    typeof input.productId === 'object' && input.productId !== null
      ? input.productId
      : { sql: '?', params: [input.productId] };
  const snapshot = (next?: SupplierInput, clearDefault = false) =>
    auditObjectSql({
      id: { sql: 'ps.id' },
      productId: { sql: 'ps.product_id' },
      supplierId: { sql: 'ps.supplier_id' },
      isDefault: {
        sql: next ? '?' : clearDefault ? '0' : 'ps.is_default',
        params: next ? [next.isDefault ? 1 : 0] : [],
      },
      supplierProductCode: {
        sql: input.replaceAll && next ? '?' : 'ps.supplier_product_code',
        params: input.replaceAll && next ? [next.supplierProductCode?.trim() || null] : [],
      },
      remark: { sql: next ? '?' : 'ps.remark', params: next ? [next.remark?.trim() || null] : [] },
    });
  const audit = (
    action: string,
    where: string,
    params: unknown[],
    before: unknown,
    after?: unknown,
  ) => {
    const statement = auditStatement({
      accountId: input.actorAccountId,
      action,
      entityType: 'product_supplier',
      entityId: { sql: 'ps.id', params: [] },
      before,
      after,
      createdAt: input.now,
      requestId: input.requestId,
      ipHash: input.ipHash,
      metadata: { causedByOperationId: input.operationId },
      rowSource: {
        sql: `FROM product_supplier ps WHERE ps.product_id = ${product.sql} AND (${where})`,
        params: [...product.params, ...params],
      },
    });
    return db.prepare(statement.sql).bind(...statement.params);
  };
  const statements: D1PreparedStatement[] = [];
  if (input.suppliers !== undefined) {
    const ids = input.suppliers.map((supplier) => supplier.supplierId);
    const remove =
      input.replaceAll || !ids.length
        ? '1 = 1'
        : `ps.supplier_id NOT IN (${ids.map(() => '?').join(',')})`;
    const removeParams = input.replaceAll ? [] : ids;
    statements.push(audit('product_supplier.remove', remove, removeParams, snapshot()));
    statements.push(
      db
        .prepare(
          `DELETE FROM product_supplier AS ps WHERE ps.product_id = ${product.sql} AND (${remove})`,
        )
        .bind(...product.params, ...removeParams),
    );
  } else {
    const condition =
      input.supplierId === null
        ? 'ps.is_default <> 0'
        : 'ps.is_default <> 0 AND ps.supplier_id <> ?';
    const params = input.supplierId === null ? [] : [input.supplierId];
    statements.push(
      audit('product_supplier.update', condition, params, snapshot(), snapshot(undefined, true)),
    );
    statements.push(
      db
        .prepare(
          `UPDATE product_supplier AS ps SET is_default = 0, updated_at = ? WHERE ps.product_id = ${product.sql} AND (${condition})`,
        )
        .bind(input.now, ...product.params, ...params),
    );
  }
  const suppliers =
    input.suppliers ??
    (input.supplierId ? [{ supplierId: input.supplierId, isDefault: true }] : []);
  for (const supplier of suppliers) {
    // Legacy supplierId only changes the default flag, preserving code and remark on existing rows.
    const legacy = input.suppliers === undefined;
    const isDefault = supplier.isDefault ? 1 : 0;
    const remark = supplier.remark?.trim() || null;
    const after = legacy
      ? auditObjectSql({
          id: { sql: 'ps.id' },
          productId: { sql: 'ps.product_id' },
          supplierId: { sql: 'ps.supplier_id' },
          isDefault: { sql: '1' },
          supplierProductCode: { sql: 'ps.supplier_product_code' },
          remark: { sql: 'ps.remark' },
        })
      : snapshot(supplier);
    statements.push(
      audit(
        'product_supplier.update',
        `ps.supplier_id = ? AND (ps.is_default IS NOT ?${legacy ? '' : ' OR ps.remark IS NOT ?'})`,
        [supplier.supplierId, isDefault, ...(legacy ? [] : [remark])],
        snapshot(),
        after,
      ),
    );
    statements.push(
      db
        .prepare(
          `UPDATE product_supplier SET is_default = ?${legacy ? '' : ', remark = ?'}, updated_at = ?
      WHERE product_id = ${product.sql} AND supplier_id = ?`,
        )
        .bind(
          isDefault,
          ...(legacy ? [] : [remark]),
          input.now,
          ...product.params,
          supplier.supplierId,
        ),
    );
    statements.push(
      db
        .prepare(
          `INSERT INTO product_supplier (product_id, supplier_id, is_default, supplier_product_code, remark, created_at, updated_at)
      SELECT ${product.sql}, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM product_supplier WHERE product_id = ${product.sql} AND supplier_id = ?)`,
        )
        .bind(
          ...product.params,
          supplier.supplierId,
          isDefault,
          supplier.supplierProductCode?.trim() || null,
          remark,
          input.now,
          input.now,
          ...product.params,
          supplier.supplierId,
        ),
    );
    statements.push(
      audit(
        'product_supplier.create',
        'ps.supplier_id = ? AND changes() = 1',
        [supplier.supplierId],
        undefined,
        snapshot(),
      ),
    );
  }
  return statements;
}

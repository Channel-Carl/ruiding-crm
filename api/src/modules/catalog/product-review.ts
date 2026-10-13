import { normalizeProductPart } from '@ruiding/shared';
import { ProductRepository } from '../../db/repositories/product.repository';
import { AppError } from '../../lib/errors';
import { sha256Hex } from '../../lib/crypto';
import { escapeLike } from '../../lib/query';
import { toPublicProduct } from './product.service';

export async function reviewProduct(
  db: D1Database,
  input: {
    brand: string;
    model: string;
    name: string;
    specification: string;
    excludeId?: number;
    reviewReason?: string;
    reviewFingerprint?: string;
  },
) {
  const brand = normalizeProductPart(input.brand);
  const model = normalizeProductPart(input.model);
  const specification = normalizeProductPart(input.specification);
  const tokens = [
    ...new Set(
      [model, ...`${input.model} ${input.name}`.matchAll(/[a-zA-Z][a-zA-Z0-9-]{1,}/g)].map((value) =>
        normalizeProductPart(typeof value === 'string' ? value : value[0]),
      ),
    ),
  ].filter(Boolean);
  const matches = tokens.map(() => "model_normalized LIKE ? ESCAPE '\\'");
  const params: (string | number)[] = tokens.map((token) => `%${escapeLike(token)}%`);
  matches.push(
    "(brand_normalized LIKE ? ESCAPE '\\' OR instr(?, brand_normalized) > 0) AND instr(?, model_normalized) > 0",
  );
  params.push(`%${escapeLike(brand)}%`, brand, normalizeProductPart(input.name));
  const where = `id != ? AND (${matches.join(' OR ')})`;
  params.unshift(input.excludeId ?? 0);
  const query = `SELECT * FROM product WHERE ${where} ORDER BY CASE WHEN brand_normalized = ? AND model_normalized = ? AND specification_normalized = ? THEN 0 ELSE 1 END,id LIMIT 20`;
  params.push(brand, model, specification);
  const rows = (
    await db
      .prepare(query)
      .bind(...params)
      .all<import('../../db/repositories/product.repository').ProductRow>()
  ).results;
  const signature = rows.map((row) => `${row.id}:${row.row_version}`).join(',');
  const fingerprint = await sha256Hex(
    JSON.stringify([input.brand, input.model, input.name, input.specification, signature]),
  );
  const repo = new ProductRepository(db);
  const exact = await repo.findByNormalized(brand, model, specification);
  if (
    rows.length &&
    (input.reviewFingerprint !== fingerprint ||
      !input.reviewReason?.trim() ||
      (exact && exact.id !== input.excludeId))
  ) {
    throw new AppError(
      'DUPLICATE_PRODUCT',
      exact && exact.id !== input.excludeId
        ? '已有相同品牌、型号和规格，请核对已有产品；坚持新建请填写不同的规格/配置及说明。'
        : '发现相近产品，请先核对；可选择已有产品，或填写说明后坚持创建。',
      {
        candidates: JSON.stringify(rows.map(toPublicProduct)),
        reviewFingerprint: fingerprint,
        ...(exact && exact.id !== input.excludeId ? {
          existingId: String(exact.id), existingName: exact.name, brand: exact.brand, model: exact.model,
        } : {}),
      },
    );
  }
  return {
    condition: {
      sql: `COALESCE((SELECT group_concat(id || ':' || row_version, ',') FROM (${query})), '') = ?`,
      params: [...params, signature],
    },
    candidates: rows.map((row) => ({ id: row.id, rowVersion: row.row_version })),
  };
}

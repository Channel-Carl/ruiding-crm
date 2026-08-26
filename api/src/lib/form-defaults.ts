import { AppError } from './errors';

export function defaultText(value: string | undefined | null, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed || fallback;
}

export async function firstOrganizationUnitId(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT id FROM organization_unit WHERE archived_at IS NULL ORDER BY id LIMIT 1')
    .bind()
    .first<{ id: number }>();
  if (!row) {
    throw new AppError('VALIDATION_ERROR', '系统中还没有机构，请先创建一个机构');
  }
  return row.id;
}

export async function firstAssetId(db: D1Database): Promise<number> {
  const row = await db
    .prepare('SELECT id FROM asset WHERE archived_at IS NULL ORDER BY id LIMIT 1')
    .bind()
    .first<{ id: number }>();
  if (!row) {
    throw new AppError('VALIDATION_ERROR', '系统中还没有设备，请先在设备台账添加设备');
  }
  return row.id;
}

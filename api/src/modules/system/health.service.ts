import { AppError } from '../../lib/errors';

export async function checkDatabase(db: D1Database): Promise<boolean> {
  try {
    const row = await db.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}

export async function requireDatabase(db: D1Database): Promise<void> {
  const reachable = await checkDatabase(db);
  if (!reachable) {
    throw new AppError('DATABASE_UNAVAILABLE', '数据库暂时连不上，请稍后刷新再试');
  }
}

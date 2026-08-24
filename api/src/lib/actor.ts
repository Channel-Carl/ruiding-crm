import { AppError } from './errors';
import { AccountRepository, type AccountRow } from '../db/repositories/account.repository';
import { clientIp } from './origin';
import { hashIp } from './crypto';

export async function loadActor(db: D1Database, id: number | undefined): Promise<AccountRow> {
  if (!id) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  const row = await new AccountRepository(db).findById(id);
  if (!row) {
    throw new AppError('UNAUTHENTICATED', '请先登录');
  }
  return row;
}

export async function requestIpHash(request: Request, pepper: string | undefined): Promise<string> {
  return hashIp(clientIp(request), pepper ?? 'local-ip-pepper');
}

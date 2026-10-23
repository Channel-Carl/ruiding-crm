import { AppError } from './errors';
import { AccountRepository, type AccountRow } from '../db/repositories/account.repository';
import { clientIp } from './origin';
import { hashIp } from './crypto';
import { nowUtc } from './constants';

export type RequestOperationContext = {
  actorAccountId: number;
  requestId: string;
  ipHash: string;
  now: string;
  operationId: string;
  fieldWarnings?: string[];
};

export async function requestOperationContext(
  request: Request,
  env: IpPepperEnv,
  actorAccountId: number,
  requestId: string,
): Promise<RequestOperationContext> {
  return {
    actorAccountId,
    requestId,
    ipHash: await requestIpHash(request, env),
    now: nowUtc(),
    operationId: crypto.randomUUID(),
  };
}

export type IpPepperEnv = { IP_HASH_PEPPER?: string; ENVIRONMENT?: string };

/**
 * IP 哈希 pepper。local 环境允许回退内置常量；其余环境缺失必须立即失败，
 * 避免审计 ip_hash 退化为可离线反查的弱哈希（2026-08-26 安全审计 M-3）。
 */
export function requireIpPepper(env: IpPepperEnv): string {
  if (env.IP_HASH_PEPPER) {
    return env.IP_HASH_PEPPER;
  }
  if ((env.ENVIRONMENT ?? 'local') === 'local') {
    return 'local-ip-pepper';
  }
  throw new AppError('INTERNAL_ERROR', '服务暂时不可用，请稍后重试');
}

export async function loadActor(
  db: D1Database,
  id: number | undefined,
  authenticated?: AccountRow,
): Promise<AccountRow> {
  if (!id) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  if (authenticated?.id === id) {
    return authenticated;
  }
  const row = await new AccountRepository(db).findById(id);
  if (!row) {
    throw new AppError('UNAUTHENTICATED', '请先登录后再操作。');
  }
  return row;
}

export async function requestIpHash(request: Request, env: IpPepperEnv): Promise<string> {
  return hashIp(clientIp(request), requireIpPepper(env));
}

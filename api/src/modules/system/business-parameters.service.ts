import {
  businessParameterDefinitions,
  businessParameterDefaults,
  parseBusinessParameterValue,
  saveBusinessParametersSchema,
  type BusinessParameterSnapshot,
  type SaveBusinessParametersRequest,
} from '@ruiding/shared';
import { BusinessParametersRepository } from '../../db/repositories/business-parameters.repository';
import { AppError } from '../../lib/errors';
import type { AccountRow } from '../../db/repositories/account.repository';
import { auditInputDigest } from '../../lib/audit-digest';
export { businessParameterGuardStatement } from '../../db/repositories/business-parameters.repository';

export async function readBusinessParameters(db: D1Database): Promise<BusinessParameterSnapshot> {
  const rows = await new BusinessParametersRepository(db).rows();
  const snapshot: BusinessParameterSnapshot = {
    values: structuredClone(businessParameterDefaults),
    tokens: {},
    updated: {},
  };
  for (const d of businessParameterDefinitions) {
    snapshot.tokens[d.key] = null;
    snapshot.updated[d.key] = null;
  }
  for (const row of rows) {
    try {
      snapshot.values[row.key] = parseBusinessParameterValue(row.key, JSON.parse(row.value_json));
    } catch {
      throw new AppError('INTERNAL_ERROR', `业务参数配置无效：${row.key}，请联系管理员检查`);
    }
    snapshot.tokens[row.key] = row.token;
    snapshot.updated[row.key] = { at: row.updated_at, by: row.updated_by_account_id };
  }
  return snapshot;
}
export class BusinessParametersService {
  constructor(private readonly db: D1Database) {}
  async effective(account: { id: number; isAdmin: number }) {
    const snapshot = await readBusinessParameters(this.db);
    if (account.isAdmin === 1) return snapshot;
    const permissions = (
      await this.db
        .prepare('SELECT module FROM account_permission WHERE account_id=? AND can_view=1')
        .bind(account.id)
        .all<{ module: string }>()
    ).results;
    const allowed = new Set(permissions.map((p) => p.module));
    if (allowed.has('research')) allowed.add('opportunity');
    for (const d of businessParameterDefinitions)
      if (!d.modules.some((module) => allowed.has(module))) {
        delete snapshot.values[d.key];
        delete snapshot.tokens[d.key];
        delete snapshot.updated[d.key];
      }
    return snapshot;
  }
  async save(
    body: SaveBusinessParametersRequest,
    source: { actor: AccountRow; now: string; ipHash: string | null },
  ) {
    if (source.actor.is_admin !== 1 || source.actor.is_active !== 1)
      throw new AppError('FORBIDDEN', '仅管理员可修改业务参数');
    const parsed = saveBusinessParametersSchema.safeParse(body);
    if (!parsed.success)
      throw new AppError(
        'VALIDATION_ERROR',
        '业务参数无效',
        Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])),
      );
    const input = parsed.data;
    const digest = await auditInputDigest({
      group: input.group,
      changes: input.changes,
      reason: input.reason,
      expectedTokens: input.expectedTokens,
    });
    const repo = new BusinessParametersRepository(this.db);
    const replay = await repo.replay(input.requestId);
    if (replay) {
      const stored = JSON.parse(replay.after_json) as { inputDigest: string };
      if (replay.account_id !== source.actor.id || stored.inputDigest !== digest)
        throw new AppError('VALIDATION_ERROR', '请求标识已用于其他参数修改，请刷新后重试');
      return readBusinessParameters(this.db);
    }
    if (input.changes['inventory.product_safety_stock']) {
      const ids = Object.keys(input.changes['inventory.product_safety_stock'] as object).map(
        Number,
      );
      const products = await this.db
        .prepare(
          "SELECT id FROM product WHERE id IN(SELECT value FROM json_each(?)) AND inventory_mode IN ('serial','batch') AND is_active=1",
        )
        .bind(JSON.stringify(ids))
        .all<{ id: number }>();
      if (products.results.length !== ids.length)
        throw new AppError('VALIDATION_ERROR', '安全库存覆盖只能用于有效的序列号或批次产品');
    }
    const snapshot = await readBusinessParameters(this.db);
    const before: Record<string, unknown> = {};
    for (const key of Object.keys(input.changes)) {
      if (snapshot.tokens[key] !== input.expectedTokens[key])
        throw new AppError('STALE_WRITE', '业务参数已被更新，请刷新后重试');
      before[key] = snapshot.values[key];
    }
    try {
      await repo.save({
        accountId: source.actor.id,
        now: source.now,
        ipHash: source.ipHash,
        reason: input.reason,
        requestId: input.requestId,
        changes: input.changes,
        tokens: input.expectedTokens,
        before,
        digest,
        group: input.group,
      });
    } catch (error) {
      if (error instanceof AppError && error.code === 'STALE_WRITE') {
        const concurrentReplay = await repo.replay(input.requestId);
        if (
          concurrentReplay &&
          concurrentReplay.account_id === source.actor.id &&
          JSON.parse(concurrentReplay.after_json).inputDigest === digest
        )
          return readBusinessParameters(this.db);
      }
      throw error;
    }
    return readBusinessParameters(this.db);
  }
}

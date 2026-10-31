import type { ReleasePublic, ListResult } from '@ruiding/shared';
import { loadContractFieldAccess, type ContractFieldAccess } from '../../middleware/session';
import { ReleaseReadRepository } from '../../db/repositories/release-read.repository';
import type { AuditSource } from '../../db/transaction/audit-and-settings';
import { AppError } from '../../lib/errors';
import { RELEASE_NOTES, type ReleaseDefinition } from './release-notes.data';

type Account = { id: number; isAdmin: number };
export function visibleReleases(
  manifest: ReleaseDefinition[],
  access: { admin: boolean; modules: Set<string>; fields: ContractFieldAccess },
): ReleasePublic[] {
  return manifest
    .map((release) => ({
      releaseId: release.releaseId,
      releasedAt: release.releasedAt,
      title: '系统更新',
      read: false,
      items: release.items
        .filter(
          ({ access: rule }) =>
            access.admin ||
            (!rule.requiresAdmin &&
              rule.requiredModules.every((m) => access.modules.has(m)) &&
              (!rule.requiredAnyModules ||
                rule.requiredAnyModules.some((m) => access.modules.has(m))) &&
              rule.requiredContractFields.every(
                (f) => access.modules.has('contract') && access.fields[f],
              )),
        )
        .map(({ id, category, title, content }) => ({ id, category, title, content })),
    }))
    .filter((r) => r.items.length > 0)
    .sort(
      (a, b) =>
        Date.parse(b.releasedAt) - Date.parse(a.releasedAt) ||
        b.releaseId.localeCompare(a.releaseId),
    );
}
export class ReleaseNotesService {
  constructor(
    private db: D1Database,
    private manifest = RELEASE_NOTES,
  ) {}
  async visible(account: Account) {
    const [rows, fields] = await Promise.all([
      this.db
        .prepare('SELECT module FROM account_permission WHERE account_id=? AND can_view=1')
        .bind(account.id)
        .all<{ module: string }>(),
      loadContractFieldAccess(this.db, account),
    ]);
    return visibleReleases(this.manifest, {
      admin: account.isAdmin === 1,
      modules: new Set(rows.results.map((r) => r.module)),
      fields,
    });
  }
  async list(
    account: Account,
    query: { page: number; pageSize: number },
    pending = false,
  ): Promise<ListResult<ReleasePublic>> {
    const [visible, read] = await Promise.all([
      this.visible(account),
      new ReleaseReadRepository(this.db).ids(account.id),
    ]);
    const rows = visible
      .map((r) => ({ ...r, read: read.has(r.releaseId) }))
      .filter((r) => !pending || !r.read);
    return {
      ...query,
      total: rows.length,
      items: rows.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
    };
  }
  async mark(account: Account, ids: string[], source: AuditSource) {
    const allowed = new Set((await this.visible(account)).map((r) => r.releaseId));
    if (ids.some((id) => !allowed.has(id)))
      throw new AppError('NOT_FOUND', '找不到可确认的更新，请刷新后重试');
    await new ReleaseReadRepository(this.db).mark(account.id, ids, source);
    return { saved: true };
  }
}

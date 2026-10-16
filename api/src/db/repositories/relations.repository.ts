import type { RelationEntityType, RelationNode } from '@ruiding/shared';
import { ENTITIES, LINKS } from '../../modules/relations/relation-definitions';

export interface RelationAccess {
  types: Set<RelationEntityType>;
  actorId: number;
  buyer: boolean;
  notifications: string[];
  contractView?: boolean;
}
export interface NeighborRow {
  source_id: number | string;
  target_id: number | string;
  relation_id: string;
  source_type: RelationEntityType;
  target_type: RelationEntityType;
  label: string;
  history: number;
  evidence: string;
  definition: number;
}
type DbNode = { id: number | string; label: string; status: string; history: number };
export class RelationsRepository {
  constructor(
    private readonly db: D1Database,
    private readonly access: RelationAccess,
  ) {}

  private visible(type: RelationEntityType, includeHistory: boolean) {
    const notificationFilter =
      type === 'notification'
        ? `AND n.status IN (${this.access.notifications.map(() => '?').join(',')})`
        : '';
    return {
      sql: `SELECT * FROM (${ENTITIES[type].sql}) n WHERE
        (n.recipient_id IS NULL OR n.recipient_id = ?)
        ${includeHistory ? '' : 'AND n.history = 0'} ${notificationFilter}`,
      params: [this.access.actorId, ...(type === 'notification' ? this.access.notifications : [])],
    };
  }

  async nodes(
    type: RelationEntityType,
    ids: string[],
    includeHistory: boolean,
  ): Promise<RelationNode[]> {
    if (!this.access.types.has(type) || !ids.length) return [];
    const visible = this.visible(type, includeHistory);
    const result = await this.db
      .prepare(
        `SELECT id, label, status, history FROM (${visible.sql})
      WHERE id IN (${ids.map(() => '?').join(',')})`,
      )
      .bind(...visible.params, ...ids.map((id) => (type === 'monthly_profit' ? id : Number(id))))
      .all<DbNode>();
    return result.results.map((row) => ({
      key: `${type}:${row.id}`,
      type,
      id: String(row.id),
      label: row.label,
      status: row.status,
      history: row.history === 1,
      href: ENTITIES[type].href?.replace('{id}', encodeURIComponent(String(row.id))) ?? null,
    }));
  }

  async neighbors(
    type: RelationEntityType,
    id: string,
    includeHistory: boolean,
    page: number,
    limit: number,
    rootHistorical = false,
  ) {
    const parts: { sql: string; params: (string | number)[] }[] = [];
    LINKS.forEach((link, index) => {
      if (
        this.access.contractView === false &&
        (link.source === 'contract' || link.target === 'contract') &&
        !(link.source === 'payment_installment' && link.target === 'contract')
      )
        return;
      if (
        (link.source !== type && link.target !== type) ||
        !this.access.types.has(link.source) ||
        !this.access.types.has(link.target) ||
        (link.buyer && !this.access.buyer)
      )
        return;
      // A self relation has two directions. All identifiers come from LINKS.
      const source = this.visible(link.source, true);
      const target = this.visible(link.target, true);
      const direction = [
        ...(link.source === type ? ['e.source_id = ?'] : []),
        ...(link.target === type ? ['e.target_id = ?'] : []),
      ];
      const rootValue = type === 'monthly_profit' ? id : Number(id);
      // Keep a selected historical root visible while the history switch is off;
      // all other historical nodes and historical relations remain filtered.
      const history = includeHistory
        ? ''
        : `AND e.history = 0
        AND (s.history = 0 ${rootHistorical && link.source === type ? 'OR e.source_id = ?' : ''})
        AND (t.history = 0 ${rootHistorical && link.target === type ? 'OR e.target_id = ?' : ''})`;
      const sql = `
        SELECT e.*, '${link.source}' AS source_type, '${link.target}' AS target_type,
          ${index} AS definition
        FROM (${link.sql}) e JOIN (${source.sql}) s ON s.id = e.source_id
        JOIN (${target.sql}) t ON t.id = e.target_id
        WHERE (${direction.join(' OR ')}) ${history}
      `;
      const params = [
        ...source.params,
        ...target.params,
        ...direction.map(() => rootValue),
        ...(!includeHistory
          ? [
              ...(rootHistorical && link.source === type ? [rootValue] : []),
              ...(rootHistorical && link.target === type ? [rootValue] : []),
            ]
          : []),
      ];
      parts.push({ sql, params });
    });
    if (!parts.length) return { rows: [], hasMore: false };
    // D1 limits compound SELECTs. Query each registered relation as a bounded
    // batch instead of building one growing UNION or loading all neighbor rows.
    const counts = await this.db.batch<{ count: number }>(
      parts.map((part) =>
        this.db.prepare(`SELECT COUNT(*) AS count FROM (${part.sql})`).bind(...part.params),
      ),
    );
    const total = counts.reduce((sum, result) => sum + result.results[0]!.count, 0);
    let skip = (page - 1) * limit;
    let remaining = limit;
    const reads: D1PreparedStatement[] = [];
    parts.forEach((part, index) => {
      const count = counts[index]!.results[0]!.count;
      if (skip >= count) {
        skip -= count;
        return;
      }
      if (!remaining) return;
      const take = Math.min(remaining, count - skip);
      reads.push(
        this.db
          .prepare(`${part.sql} ORDER BY source_id, target_id, relation_id LIMIT ? OFFSET ?`)
          .bind(...part.params, take, skip),
      );
      remaining -= take;
      skip = 0;
    });
    const rows = reads.length
      ? (await this.db.batch<NeighborRow>(reads)).flatMap((result) => result.results)
      : [];
    return { rows, hasMore: total > page * limit };
  }
}

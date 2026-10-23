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
export interface NeighborPage {
  rows: NeighborRow[];
  hasMore: boolean;
}

const NODE_READ_CHUNK_SIZE = 80;
const NEIGHBOR_ROOT_CHUNK_SIZE = 20;
const NEIGHBOR_RELATION_CHUNK_SIZE = 5;

export class RelationsRepository {
  // A repository belongs to one graph request; never retain visibility across requests.
  private readonly nodeCache = new Map<string, RelationNode | null>();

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
    const unique = [...new Set(ids)];
    const cacheKey = (id: string) => `${type}:${id}:${includeHistory}`;
    const pending = unique.filter((id) => !this.nodeCache.has(cacheKey(id)));
    for (let start = 0; start < pending.length; start += NODE_READ_CHUNK_SIZE) {
      const chunk = pending.slice(start, start + NODE_READ_CHUNK_SIZE);
      const result = await this.db
        .prepare(
          `SELECT id, label, status, history FROM (${visible.sql})
           WHERE id IN (${chunk.map(() => '?').join(',')}) ORDER BY id`,
        )
        .bind(
          ...visible.params,
          ...chunk.map((id) => (type === 'monthly_profit' ? id : Number(id))),
        )
        .all<DbNode>();
      for (const id of chunk) this.nodeCache.set(cacheKey(id), null);
      for (const row of result.results) {
        this.nodeCache.set(cacheKey(String(row.id)), {
          key: `${type}:${row.id}`,
          type,
          id: String(row.id),
          label: row.label,
          status: row.status,
          history: row.history === 1,
          href: ENTITIES[type].href?.replace('{id}', encodeURIComponent(String(row.id))) ?? null,
        });
      }
    }
    return unique
      .map((id) => this.nodeCache.get(cacheKey(id))!)
      .filter((node): node is RelationNode => node !== null)
      .sort((left, right) =>
        type === 'monthly_profit'
          ? left.id.localeCompare(right.id)
          : Number(left.id) - Number(right.id),
      );
  }

  async neighbors(
    type: RelationEntityType,
    id: string,
    includeHistory: boolean,
    page: number,
    limit: number,
    rootHistorical = false,
  ): Promise<NeighborPage> {
    return (await this.neighborsMany(type, [id], includeHistory, page, limit, rootHistorical)).get(
      id,
    )!;
  }

  /** Read one page for every same-type root, retaining the registry's cross-relation order. */
  async neighborsMany(
    type: RelationEntityType,
    ids: string[],
    includeHistory: boolean,
    page: number,
    limit: number,
    rootHistorical = false,
  ): Promise<Map<string, NeighborPage>> {
    const pages = new Map<string, NeighborPage>(
      [...new Set(ids)].map((id) => [id, { rows: [], hasMore: false }]),
    );
    if (!pages.size) return pages;
    const visibleTypes = new Set<RelationEntityType>();
    const parts: string[] = [];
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
      visibleTypes.add(link.source);
      visibleTypes.add(link.target);
      const direction = [
        ...(link.source === type ? ['e.source_id = roots.root_id'] : []),
        ...(link.target === type ? ['e.target_id = roots.root_id'] : []),
      ];
      // Keep a selected historical root visible while the history switch is off;
      // all other historical nodes and historical relations remain filtered.
      const history = includeHistory
        ? ''
        : `AND e.history = 0
        AND (s.history = 0 ${rootHistorical && link.source === type ? 'OR e.source_id = roots.root_id' : ''})
        AND (t.history = 0 ${rootHistorical && link.target === type ? 'OR e.target_id = roots.root_id' : ''})`;
      parts.push(`
        SELECT roots.root_id, e.*, '${link.source}' AS source_type, '${link.target}' AS target_type,
          ${index} AS definition
        FROM roots JOIN (${link.sql}) e ON (${direction.join(' OR ')})
        JOIN visible_${link.source} s ON s.id = e.source_id
        JOIN visible_${link.target} t ON t.id = e.target_id
        ${history ? `WHERE 1=1 ${history}` : ''}
      `);
    });
    if (!parts.length) return pages;
    // D1 allows at most five compound SELECT terms. Keep each registry group
    // within that limit and share root/visibility bindings within the group.
    const visibility = [...visibleTypes].map((entityType) => ({
      name: `visible_${entityType}`,
      ...this.visible(entityType, true),
    }));
    const roots = [...pages.keys()];
    const offset = (page - 1) * limit;
    const skips = new Map(roots.map((id) => [id, offset]));
    for (
      let relationStart = 0;
      relationStart < parts.length;
      relationStart += NEIGHBOR_RELATION_CHUNK_SIZE
    ) {
      const relationParts = parts.slice(
        relationStart,
        relationStart + NEIGHBOR_RELATION_CHUNK_SIZE,
      );
      const activeRoots = roots.filter((id) => pages.get(id)!.rows.length <= limit);
      for (let start = 0; start < activeRoots.length; start += NEIGHBOR_ROOT_CHUNK_SIZE) {
        const chunk = activeRoots.slice(start, start + NEIGHBOR_ROOT_CHUNK_SIZE);
        // The first page only needs a lookahead row; later pages count a group
        // only while there are rows left to skip across registry boundaries.
        const needsCount = chunk.some((id) => skips.get(id)! > 0);
        const result = await this.db
          .prepare(
            `WITH roots(root_id, skip, take) AS (VALUES ${chunk.map(() => '(?,?,?)').join(',')}),
           ${visibility.map((entry) => `${entry.name} AS (${entry.sql})`).join(',')},
           neighbors AS (${relationParts.join(' UNION ALL ')}),
           numbered AS (
             SELECT *, ROW_NUMBER() OVER (
               PARTITION BY root_id ORDER BY definition, source_id, target_id, relation_id
             ) AS position
             FROM neighbors
           )
           ${needsCount ? ', totals AS (SELECT root_id, COUNT(*) AS total_count FROM neighbors GROUP BY root_id)' : ''}
           SELECT roots.root_id, ${needsCount ? 'COALESCE(totals.total_count, 0)' : '0'} AS total_count,
             numbered.source_id, numbered.target_id, numbered.relation_id, numbered.source_type,
             numbered.target_type, numbered.label, numbered.history, numbered.evidence, numbered.definition
           FROM roots
           ${needsCount ? 'LEFT JOIN totals ON totals.root_id = roots.root_id' : ''}
           LEFT JOIN numbered ON numbered.root_id = roots.root_id
             AND numbered.position > roots.skip AND numbered.position <= roots.skip + roots.take
           ORDER BY roots.root_id, numbered.position`,
          )
          .bind(
            ...chunk.flatMap((id) => [
              type === 'monthly_profit' ? id : Number(id),
              skips.get(id)!,
              limit + 1 - pages.get(id)!.rows.length,
            ]),
            ...visibility.flatMap((entry) => entry.params),
          )
          .all<
            {
              root_id: number | string;
              total_count: number;
            } & { [Key in keyof NeighborRow]: NeighborRow[Key] | null }
          >();
        const seen = new Set<string>();
        for (const { root_id, total_count, ...row } of result.results) {
          const id = String(root_id);
          if (!seen.has(id)) {
            skips.set(id, Math.max(0, skips.get(id)! - total_count));
            seen.add(id);
          }
          if (row.definition !== null) pages.get(id)!.rows.push(row as NeighborRow);
        }
      }
    }
    for (const result of pages.values()) {
      if (result.rows.length > limit) {
        result.rows.pop();
        result.hasMore = true;
      }
    }
    return pages;
  }
}

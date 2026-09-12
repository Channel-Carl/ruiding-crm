import { assembleLeafPaths } from '../../lib/tree';
import { escapeLike } from '../../lib/query';

export type OrganizationUnitRow = {
  id: number;
  parent_id: number | null;
  type: string;
  name: string;
  short_name: string | null;
  normalized_name: string;
  province: string | null;
  city: string | null;
  address: string | null;
  website: string | null;
  importance: string;
  is_internal: number;
  owner_account_id: number | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by_account_id: number | null;
  has_children?: number;
  topic_count?: number;
  contact_count?: number;
};

export type OrganizationAliasRow = {
  id: number;
  organization_unit_id: number;
  alias: string;
  normalized_alias: string;
  created_at: string;
};

export class OrganizationRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<OrganizationUnitRow | null> {
    return this.db
      .prepare('SELECT * FROM organization_unit WHERE id = ?')
      .bind(id)
      .first<OrganizationUnitRow>();
  }

  listParents(): Promise<Array<{ id: number; parent_id: number | null; name: string }>> {
    return this.db
      .prepare('SELECT id, parent_id, name FROM organization_unit')
      .all<{ id: number; parent_id: number | null; name: string }>()
      .then((result) => result.results);
  }

  async pathsFor(ids: number[]): Promise<Map<number, string[]>> {
    const unique = [...new Set(ids.filter((id) => Number.isFinite(id) && id > 0))];
    if (unique.length === 0) {
      return new Map();
    }
    const paths = new Map<number, string[]>();
    const chunkSize = 80;
    for (let offset = 0; offset < unique.length; offset += chunkSize) {
      const chunk = unique.slice(offset, offset + chunkSize);
      const placeholders = chunk.map(() => '?').join(', ');
      const result = await this.db
        .prepare(
          `WITH RECURSIVE chain AS (
             SELECT id, parent_id, name, id AS leaf_id, 0 AS depth
             FROM organization_unit
             WHERE id IN (${placeholders})
             UNION ALL
             SELECT u.id, u.parent_id, u.name, chain.leaf_id, chain.depth + 1
             FROM organization_unit u
             INNER JOIN chain ON u.id = chain.parent_id
             WHERE chain.depth < 32
           )
           SELECT leaf_id, name, depth FROM chain`,
        )
        .bind(...chunk)
        .all<{ leaf_id: number; name: string; depth: number }>();
      for (const [leafId, path] of assembleLeafPaths(
        result.results.map((row) => ({ leafId: row.leaf_id, name: row.name, depth: row.depth })),
      )) {
        paths.set(leafId, path);
      }
    }
    return paths;
  }

  async ancestors(id: number): Promise<OrganizationUnitRow[]> {
    const result = await this.db
      .prepare(
        `WITH RECURSIVE chain AS (
           SELECT id, parent_id, 0 AS depth
           FROM organization_unit
           WHERE id = ?
           UNION ALL
           SELECT u.id, u.parent_id, chain.depth + 1
           FROM organization_unit u
           INNER JOIN chain ON u.id = chain.parent_id
           WHERE chain.depth < 32
         )
         SELECT u.*,
                EXISTS(
                  SELECT 1 FROM organization_unit child
                  WHERE child.parent_id = u.id AND child.archived_at IS NULL
                ) AS has_children
         FROM chain
         JOIN organization_unit u ON u.id = chain.id
         WHERE chain.depth > 0
         ORDER BY chain.depth DESC`,
      )
      .bind(id)
      .all<OrganizationUnitRow>();
    return result.results;
  }

  private treeSelectSql(whereClause: string): string {
    return `SELECT u.*,
              EXISTS(
                SELECT 1 FROM organization_unit c
                WHERE c.parent_id = u.id AND c.archived_at IS NULL
              ) AS has_children
       FROM organization_unit u
       WHERE ${whereClause}
       ORDER BY u.name ASC, u.id ASC`;
  }

  private async attachTreeStats(rows: OrganizationUnitRow[]): Promise<OrganizationUnitRow[]> {
    if (rows.length === 0) {
      return rows;
    }
    const topicById = new Map<number, number>();
    const contactById = new Map<number, number>();
    const chunkSize = 80;
    for (let offset = 0; offset < rows.length; offset += chunkSize) {
      const chunk = rows.slice(offset, offset + chunkSize);
      const ids = chunk.map((row) => row.id);
      const placeholders = ids.map(() => '?').join(', ');
      const [topics, contacts] = await Promise.all([
        this.db
          .prepare(
            `SELECT organization_unit_id AS id, COUNT(*) AS n
             FROM organization_topic
             WHERE organization_unit_id IN (${placeholders})
             GROUP BY organization_unit_id`,
          )
          .bind(...ids)
          .all<{ id: number; n: number }>(),
        this.db
          .prepare(
            `SELECT a.organization_unit_id AS id, COUNT(*) AS n
             FROM contact_affiliation a
             JOIN contact c ON c.id = a.contact_id
             WHERE a.end_date IS NULL AND c.archived_at IS NULL
               AND a.organization_unit_id IN (${placeholders})
             GROUP BY a.organization_unit_id`,
          )
          .bind(...ids)
          .all<{ id: number; n: number }>(),
      ]);
      for (const row of topics.results) {
        topicById.set(row.id, row.n);
      }
      for (const row of contacts.results) {
        contactById.set(row.id, row.n);
      }
    }
    for (const row of rows) {
      row.topic_count = topicById.get(row.id) ?? 0;
      row.contact_count = contactById.get(row.id) ?? 0;
    }
    return rows;
  }

  async roots(includeArchived: boolean): Promise<OrganizationUnitRow[]> {
    const archived = includeArchived ? '' : 'AND archived_at IS NULL';
    const result = await this.db
      .prepare(this.treeSelectSql(`u.parent_id IS NULL ${archived}`))
      .all<OrganizationUnitRow>();
    return this.attachTreeStats(result.results);
  }

  async children(parentId: number, includeArchived: boolean): Promise<OrganizationUnitRow[]> {
    const archived = includeArchived ? '' : 'AND u.archived_at IS NULL';
    const result = await this.db
      .prepare(this.treeSelectSql(`u.parent_id = ? ${archived}`))
      .bind(parentId)
      .all<OrganizationUnitRow>();
    return this.attachTreeStats(result.results);
  }

  countUnarchivedChildren(id: number): Promise<number> {
    return this.db
      .prepare(
        'SELECT COUNT(*) AS count FROM organization_unit WHERE parent_id = ? AND archived_at IS NULL',
      )
      .bind(id)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  countCurrentAffiliations(id: number): Promise<number> {
    return this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM contact_affiliation a
         JOIN contact c ON c.id = a.contact_id AND c.archived_at IS NULL
         WHERE a.organization_unit_id = ? AND a.end_date IS NULL`,
      )
      .bind(id)
      .first<{ count: number }>()
      .then((row) => row?.count ?? 0);
  }

  similarSiblings(parentId: number | null, normalizedName: string, exceptId?: number): Promise<OrganizationUnitRow[]> {
    const except = exceptId ? 'AND id != ?' : '';
    const params = exceptId ? [parentId, normalizedName, exceptId] : [parentId, normalizedName];
    return this.db
      .prepare(
        `SELECT * FROM organization_unit
         WHERE parent_id IS ? AND normalized_name = ? AND archived_at IS NULL ${except}
         ORDER BY id ASC`,
      )
      .bind(...params)
      .all<OrganizationUnitRow>()
      .then((result) => result.results);
  }

  aliases(organizationUnitId: number): Promise<OrganizationAliasRow[]> {
    return this.db
      .prepare(
        'SELECT * FROM organization_alias WHERE organization_unit_id = ? ORDER BY id ASC',
      )
      .bind(organizationUnitId)
      .all<OrganizationAliasRow>()
      .then((result) => result.results);
  }

  topicIds(organizationUnitId: number): Promise<number[]> {
    return this.db
      .prepare(
        'SELECT research_topic_id FROM organization_topic WHERE organization_unit_id = ? ORDER BY research_topic_id',
      )
      .bind(organizationUnitId)
      .all<{ research_topic_id: number }>()
      .then((result) => result.results.map((row) => row.research_topic_id));
  }

  async search(input: {
    q?: string;
    type?: string;
    province?: string;
    city?: string;
    importance?: string;
    topicId?: number;
    ownerAccountId?: number;
    includeArchived: boolean;
    includeInternal: boolean;
    cursorName?: string;
    cursorId?: number;
    limit: number;
  }): Promise<OrganizationUnitRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.includeArchived) {
      where.push('u.archived_at IS NULL');
    }
    if (!input.includeInternal) {
      where.push('u.is_internal = 0');
    }
    if (input.type) {
      where.push('u.type = ?');
      params.push(input.type);
    }
    if (input.province) {
      where.push('u.province = ?');
      params.push(input.province);
    }
    if (input.city) {
      where.push('u.city = ?');
      params.push(input.city);
    }
    if (input.importance) {
      where.push('u.importance = ?');
      params.push(input.importance);
    }
    if (input.ownerAccountId) {
      where.push('u.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.topicId) {
      where.push(
        'EXISTS (SELECT 1 FROM organization_topic t WHERE t.organization_unit_id = u.id AND t.research_topic_id = ?)',
      );
      params.push(input.topicId);
    }
    if (input.q) {
      where.push(
        `(u.name LIKE ? ESCAPE '\\' OR IFNULL(u.short_name, '') LIKE ? ESCAPE '\\' OR EXISTS (
           SELECT 1 FROM organization_alias a
           WHERE a.organization_unit_id = u.id AND a.alias LIKE ? ESCAPE '\\'
         ))`,
      );
      const like = `%${escapeLike(input.q)}%`;
      params.push(like, like, like);
    }
    if (input.cursorName !== undefined && input.cursorId !== undefined) {
      where.push('(u.name > ? OR (u.name = ? AND u.id > ?))');
      params.push(input.cursorName, input.cursorName, input.cursorId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const result = await this.db
      .prepare(
        `SELECT u.*,
                EXISTS(
                  SELECT 1 FROM organization_unit c
                  WHERE c.parent_id = u.id AND c.archived_at IS NULL
                ) AS has_children
         FROM organization_unit u
         ${clause}
         ORDER BY u.name ASC, u.id ASC
         LIMIT ?`,
      )
      .bind(...params, input.limit + 1)
      .all<OrganizationUnitRow>();
    return result.results;
  }
}

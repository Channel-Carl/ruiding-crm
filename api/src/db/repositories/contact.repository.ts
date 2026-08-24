export type ContactRow = {
  id: number;
  name: string;
  title: string | null;
  phone: string | null;
  phone_normalized: string | null;
  email: string | null;
  email_normalized: string | null;
  wechat: string | null;
  office_address: string | null;
  profile_summary: string | null;
  owner_account_id: number | null;
  last_contact_at: string | null;
  remark: string | null;
  row_version: number;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
};

export type AffiliationRow = {
  id: number;
  contact_id: number;
  organization_unit_id: number;
  position: string | null;
  is_primary: number;
  start_date: string | null;
  end_date: string | null;
};

export class ContactRepository {
  constructor(private readonly db: D1Database) {}

  findById(id: number): Promise<ContactRow | null> {
    return this.db.prepare('SELECT * FROM contact WHERE id = ?').bind(id).first<ContactRow>();
  }

  findAffiliation(contactId: number, affiliationId: number): Promise<AffiliationRow | null> {
    return this.db
      .prepare('SELECT * FROM contact_affiliation WHERE id = ? AND contact_id = ?')
      .bind(affiliationId, contactId)
      .first<AffiliationRow>();
  }

  affiliations(contactId: number): Promise<AffiliationRow[]> {
    return this.db
      .prepare(
        `SELECT * FROM contact_affiliation WHERE contact_id = ?
         ORDER BY end_date IS NULL DESC, is_primary DESC, start_date DESC, id DESC`,
      )
      .bind(contactId)
      .all<AffiliationRow>()
      .then((result) => result.results);
  }

  topicIds(contactId: number): Promise<number[]> {
    return this.db
      .prepare('SELECT research_topic_id FROM contact_topic WHERE contact_id = ? ORDER BY research_topic_id')
      .bind(contactId)
      .all<{ research_topic_id: number }>()
      .then((result) => result.results.map((row) => row.research_topic_id));
  }

  descendantIds(rootId: number): Promise<number[]> {
    return this.db
      .prepare(
        `WITH RECURSIVE subtree(id) AS (
           SELECT ? AS id
           UNION ALL
           SELECT u.id FROM organization_unit u JOIN subtree s ON u.parent_id = s.id
         )
         SELECT id FROM subtree`,
      )
      .bind(rootId)
      .all<{ id: number }>()
      .then((result) => result.results.map((row) => row.id));
  }

  duplicateCandidates(input: {
    phoneNormalized?: string | null;
    emailNormalized?: string | null;
    wechat?: string | null;
    exceptId?: number;
  }): Promise<ContactRow[]> {
    const where: string[] = ['archived_at IS NULL'];
    const params: unknown[] = [];
    const match: string[] = [];
    if (input.phoneNormalized) {
      match.push('phone_normalized = ?');
      params.push(input.phoneNormalized);
    }
    if (input.emailNormalized) {
      match.push('email_normalized = ?');
      params.push(input.emailNormalized);
    }
    if (input.wechat) {
      match.push('wechat = ?');
      params.push(input.wechat);
    }
    if (match.length === 0) {
      return Promise.resolve([]);
    }
    where.push(`(${match.join(' OR ')})`);
    if (input.exceptId) {
      where.push('id != ?');
      params.push(input.exceptId);
    }
    return this.db
      .prepare(`SELECT * FROM contact WHERE ${where.join(' AND ')} ORDER BY id ASC LIMIT 20`)
      .bind(...params)
      .all<ContactRow>()
      .then((result) => result.results);
  }

  async list(input: {
    q?: string;
    organizationIds?: number[];
    title?: string;
    topicId?: number;
    ownerAccountId?: number;
    includeArchived: boolean;
    cursorName?: string;
    cursorId?: number;
    limit: number;
  }): Promise<ContactRow[]> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (!input.includeArchived) {
      where.push('c.archived_at IS NULL');
    }
    if (input.q) {
      where.push('(c.name LIKE ? OR IFNULL(c.title, \'\') LIKE ?)');
      const like = `%${input.q}%`;
      params.push(like, like);
    }
    if (input.title) {
      where.push('c.title = ?');
      params.push(input.title);
    }
    if (input.ownerAccountId) {
      where.push('c.owner_account_id = ?');
      params.push(input.ownerAccountId);
    }
    if (input.topicId) {
      where.push(
        'EXISTS (SELECT 1 FROM contact_topic t WHERE t.contact_id = c.id AND t.research_topic_id = ?)',
      );
      params.push(input.topicId);
    }
    if (input.organizationIds && input.organizationIds.length > 0) {
      const placeholders = input.organizationIds.map(() => '?').join(',');
      where.push(
        `EXISTS (
           SELECT 1 FROM contact_affiliation a
           WHERE a.contact_id = c.id AND a.organization_unit_id IN (${placeholders})
         )`,
      );
      params.push(...input.organizationIds);
    }
    if (input.cursorName !== undefined && input.cursorId !== undefined) {
      where.push('(c.name > ? OR (c.name = ? AND c.id > ?))');
      params.push(input.cursorName, input.cursorName, input.cursorId);
    }
    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const result = await this.db
      .prepare(
        `SELECT c.* FROM contact c ${clause} ORDER BY c.name ASC, c.id ASC LIMIT ?`,
      )
      .bind(...params, input.limit + 1)
      .all<ContactRow>();
    return result.results;
  }
}

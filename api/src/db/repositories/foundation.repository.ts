import type { FoundationQualityIssue } from '@ruiding/shared';

type IssueRow = {
  id: number;
  name: string;
  owner_account_id: number | null;
  extra?: string | null;
};

export class FoundationRepository {
  constructor(private readonly db: D1Database) {}

  async keyOrganizationCount(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM organization_unit
         WHERE archived_at IS NULL AND is_internal = 0 AND importance = 'key'`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async organizationsWithContactsEntered(): Promise<number> {
    const row = await this.db
      .prepare(
        `SELECT COUNT(DISTINCT a.organization_unit_id) AS count
         FROM contact_affiliation a
         JOIN contact c ON c.id = a.contact_id AND c.archived_at IS NULL
         JOIN organization_unit o ON o.id = a.organization_unit_id AND o.archived_at IS NULL`,
      )
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  async contactCount(): Promise<number> {
    const row = await this.db
      .prepare('SELECT COUNT(*) AS count FROM contact WHERE archived_at IS NULL')
      .first<{ count: number }>();
    return row?.count ?? 0;
  }

  recentOrganizations(limit = 8) {
    return this.db
      .prepare(
        `SELECT id, name, created_at FROM organization_unit
         WHERE archived_at IS NULL
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<{ id: number; name: string; created_at: string }>()
      .then((result) => result.results);
  }

  recentContacts(limit = 8) {
    return this.db
      .prepare(
        `SELECT id, name, created_at FROM contact
         WHERE archived_at IS NULL
         ORDER BY created_at DESC, id DESC LIMIT ?`,
      )
      .bind(limit)
      .all<{ id: number; name: string; created_at: string }>()
      .then((result) => result.results);
  }

  async contactsWithoutPrimary(): Promise<IssueRow[]> {
    const result = await this.db
      .prepare(
        `SELECT c.id, c.name, c.owner_account_id
         FROM contact c
         WHERE c.archived_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM contact_affiliation a
             WHERE a.contact_id = c.id AND a.is_primary = 1 AND a.end_date IS NULL
           )
         ORDER BY c.id ASC LIMIT 100`,
      )
      .all<IssueRow>();
    return result.results;
  }

  async keyOrgsWithoutOwner(): Promise<IssueRow[]> {
    const result = await this.db
      .prepare(
        `SELECT id, name, owner_account_id
         FROM organization_unit
         WHERE archived_at IS NULL AND is_internal = 0 AND importance = 'key' AND owner_account_id IS NULL
         ORDER BY id ASC LIMIT 100`,
      )
      .all<IssueRow>();
    return result.results;
  }

  async contactsWithoutChannel(): Promise<IssueRow[]> {
    const result = await this.db
      .prepare(
        `SELECT id, name, owner_account_id
         FROM contact
         WHERE archived_at IS NULL
           AND IFNULL(phone, '') = ''
           AND IFNULL(email, '') = ''
           AND IFNULL(wechat, '') = ''
         ORDER BY id ASC LIMIT 100`,
      )
      .all<IssueRow>();
    return result.results;
  }

  async duplicateOrganizations(): Promise<IssueRow[]> {
    const result = await this.db
      .prepare(
        `SELECT u.id, u.name, u.owner_account_id, u.normalized_name AS extra
         FROM organization_unit u
         JOIN (
           SELECT parent_id, normalized_name
           FROM organization_unit
           WHERE archived_at IS NULL
           GROUP BY parent_id, normalized_name
           HAVING COUNT(*) > 1
         ) d ON u.normalized_name = d.normalized_name
           AND (u.parent_id = d.parent_id OR (u.parent_id IS NULL AND d.parent_id IS NULL))
         WHERE u.archived_at IS NULL
         ORDER BY u.normalized_name, u.id LIMIT 100`,
      )
      .all<IssueRow>();
    return result.results;
  }

  async duplicateContacts(): Promise<IssueRow[]> {
    const result = await this.db
      .prepare(
        `SELECT c.id, c.name, c.owner_account_id,
                COALESCE(c.phone_normalized, c.email_normalized, c.wechat) AS extra
         FROM contact c
         WHERE c.archived_at IS NULL AND (
           (c.phone_normalized IS NOT NULL AND c.phone_normalized IN (
             SELECT phone_normalized FROM contact
             WHERE archived_at IS NULL AND phone_normalized IS NOT NULL
             GROUP BY phone_normalized HAVING COUNT(*) > 1
           ))
           OR (c.email_normalized IS NOT NULL AND c.email_normalized IN (
             SELECT email_normalized FROM contact
             WHERE archived_at IS NULL AND email_normalized IS NOT NULL
             GROUP BY email_normalized HAVING COUNT(*) > 1
           ))
           OR (c.wechat IS NOT NULL AND c.wechat IN (
             SELECT wechat FROM contact
             WHERE archived_at IS NULL AND wechat IS NOT NULL
             GROUP BY wechat HAVING COUNT(*) > 1
           ))
         )
         ORDER BY c.id ASC LIMIT 100`,
      )
      .all<IssueRow>();
    return result.results;
  }
}

export function toQualityIssue(
  code: FoundationQualityIssue['code'],
  title: string,
  entityType: FoundationQualityIssue['entityType'],
  row: IssueRow,
  summary: string,
): FoundationQualityIssue {
  return {
    code,
    title,
    entityType,
    entityId: row.id,
    name: row.name,
    summary,
    href:
      entityType === 'contact'
        ? `/contacts?q=${encodeURIComponent(row.name)}`
        : `/customer-map?id=${row.id}`,
    ownerAccountId: row.owner_account_id,
  };
}

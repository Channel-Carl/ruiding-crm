import type { SearchHit, SearchHitType } from '@ruiding/shared';
import type { AccountRow } from '../../db/repositories/account.repository';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

const PER_TYPE_LIMIT = 5;
const TOTAL_LIMIT = 20;

export class GlobalSearchService {
  constructor(private readonly db: D1Database) {}

  private async canView(actor: AccountRow, module: string): Promise<boolean> {
    if (actor.is_admin === 1) return true;
    const row = await this.db
      .prepare('SELECT can_view FROM account_permission WHERE account_id = ? AND module = ?')
      .bind(actor.id, module)
      .first<{ can_view: number }>();
    return row?.can_view === 1;
  }

  /** slice-06 §2.4: opportunity hits accept the legacy research permission too. */
  private async canViewOpportunity(actor: AccountRow): Promise<boolean> {
    if (actor.is_admin === 1) return true;
    const rows = await this.db
      .prepare(
        "SELECT module FROM account_permission WHERE account_id = ? AND can_view = 1 AND module IN ('opportunity','research')",
      )
      .bind(actor.id)
      .all<{ module: string }>();
    return rows.results.length > 0;
  }

  async search(
    actor: AccountRow,
    rawQuery: string,
  ): Promise<SearchHit[]> {
    const q = rawQuery.trim();
    if (!q || q.length > 80) {
      return [];
    }
    const like = `%${escapeLike(q)}%`;

    const [
      organizations,
      contacts,
      opportunities,
      contracts,
      assets,
    ] = await Promise.all([
      (await this.canView(actor, 'customer_map'))
        ? this.searchOrganizations(like)
        : Promise.resolve<SearchHit[]>([]),
      (await this.canView(actor, 'customer_map')) ? this.searchContacts(like) : Promise.resolve<SearchHit[]>([]),
      (await this.canViewOpportunity(actor)) ? this.searchOpportunities(like) : Promise.resolve<SearchHit[]>([]),
      (await this.canView(actor, 'contract')) ? this.searchContracts(like) : Promise.resolve<SearchHit[]>([]),
      (await this.canView(actor, 'asset')) ? this.searchAssets(like) : Promise.resolve<SearchHit[]>([]),
    ]);

    // Interleave by type so one noisy type cannot crowd out the others, then cap.
    const buckets = [
      organizations as SearchHit[],
      contacts as SearchHit[],
      opportunities as SearchHit[],
      contracts as SearchHit[],
      assets as SearchHit[],
    ];
    const items: SearchHit[] = [];
    let index = 0;
    while (items.length < TOTAL_LIMIT) {
      let added = false;
      for (const bucket of buckets) {
        if (items.length >= TOTAL_LIMIT) break;
        const hit = bucket[index];
        if (hit) {
          items.push(hit);
          added = true;
        }
      }
      if (!added) break;
      index += 1;
    }
    return items;
  }

  private async searchOrganizations(like: string): Promise<SearchHit[]> {
    const rows = await this.db
      .prepare(
        `SELECT u.id, u.name, u.short_name
         FROM organization_unit u
         WHERE u.archived_at IS NULL
           AND (u.name LIKE ? ESCAPE '\\' OR IFNULL(u.short_name,'') LIKE ? ESCAPE '\\'
                OR EXISTS (SELECT 1 FROM organization_alias a WHERE a.organization_unit_id = u.id AND a.alias LIKE ? ESCAPE '\\'))
         ORDER BY u.name LIMIT ?`,
      )
      .bind(like, like, like, PER_TYPE_LIMIT)
      .all<{ id: number; name: string; short_name: string | null }>();
    return rows.results.map((row) => ({
      type: 'organization' as SearchHitType,
      id: row.id,
      title: row.name,
      subtitle: row.short_name,
      href: `/customer-map?id=${row.id}`,
    }));
  }

  private async searchContacts(like: string): Promise<SearchHit[]> {
    const rows = await this.db
      .prepare(
        `SELECT c.id, c.name, c.title,
                COALESCE(NULLIF(c.phone, ''), NULLIF(c.email, '')) AS channel
         FROM contact c
         WHERE c.archived_at IS NULL
           AND (c.name LIKE ? ESCAPE '\\' OR IFNULL(c.phone,'') LIKE ? ESCAPE '\\'
                OR IFNULL(c.email,'') LIKE ? ESCAPE '\\')
         ORDER BY c.name LIMIT ?`,
      )
      .bind(like, like, like, PER_TYPE_LIMIT)
      .all<{ id: number; name: string; title: string | null; channel: string | null }>();
    return rows.results.map((row) => ({
      type: 'contact' as SearchHitType,
      id: row.id,
      title: row.name,
      subtitle: row.channel ?? row.title ?? null,
      href: `/contacts?contactId=${row.id}`,
    }));
  }

  private async searchOpportunities(like: string): Promise<SearchHit[]> {
    const rows = await this.db
      .prepare(
        `SELECT o.id, o.title, o.project_name, o.project_code, ou.name AS org_name
         FROM opportunity o
         JOIN organization_unit ou ON ou.id = o.organization_unit_id
         WHERE o.archived_at IS NULL
           AND (o.title LIKE ? ESCAPE '\\'
                OR IFNULL(o.project_name,'') LIKE ? ESCAPE '\\'
                OR IFNULL(o.project_code,'') LIKE ? ESCAPE '\\'
                OR ou.name LIKE ? ESCAPE '\\')
         ORDER BY o.updated_at DESC LIMIT ?`,
      )
      .bind(like, like, like, like, PER_TYPE_LIMIT)
      .all<{ id: number; title: string; project_name: string | null; project_code: string | null; org_name: string }>();
    return rows.results.map((row) => ({
      type: 'opportunity' as SearchHitType,
      id: row.id,
      title: row.title,
      subtitle: row.project_name ?? row.project_code ?? row.org_name,
      href: `/opportunities/${row.id}`,
    }));
  }

  private async searchContracts(like: string): Promise<SearchHit[]> {
    const rows = await this.db
      .prepare(
        `SELECT id, contract_no, title FROM contract
         WHERE archived_at IS NULL AND (contract_no LIKE ? ESCAPE '\\' OR IFNULL(title,'') LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .bind(like, like, PER_TYPE_LIMIT)
      .all<{ id: number; contract_no: string; title: string | null }>();
    return rows.results.map((row) => ({
      type: 'contract' as SearchHitType,
      id: row.id,
      title: row.contract_no,
      subtitle: row.title,
      href: `/contracts/${row.id}`,
    }));
  }

  private async searchAssets(like: string): Promise<SearchHit[]> {
    const rows = await this.db
      .prepare(
        `SELECT id, serial_no, brand, model FROM asset
         WHERE archived_at IS NULL
           AND (IFNULL(serial_no,'') LIKE ? ESCAPE '\\'
                OR brand LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\'
                OR (brand || ' ' || model) LIKE ? ESCAPE '\\')
         ORDER BY updated_at DESC LIMIT ?`,
      )
      .bind(like, like, like, like, PER_TYPE_LIMIT)
      .all<{ id: number; serial_no: string | null; brand: string; model: string }>();
    return rows.results.map((row) => ({
      type: 'asset' as SearchHitType,
      id: row.id,
      title: row.serial_no ?? `${row.brand} ${row.model}`,
      subtitle: row.serial_no ? `${row.brand} ${row.model}` : null,
      href: `/assets/${row.id}`,
    }));
  }
}

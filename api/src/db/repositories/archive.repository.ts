import type { ArchiveEntityType } from '@ruiding/shared';

export type ArchivedRecordRow = {
  entity_type: ArchiveEntityType;
  entity_id: number;
  title: string;
  subtitle: string | null;
  archived_at: string;
  archived_by_account_id: number | null;
  archived_by_name: string | null;
};

const ORGANIZATION_AND_CONTACT_SQL = `
  SELECT 'organization_unit' AS entity_type, o.id AS entity_id, o.name AS title,
         NULLIF(TRIM(COALESCE(o.province, '') || ' ' || COALESCE(o.city, '')), '') AS subtitle,
         o.archived_at, o.archived_by_account_id, a.display_name AS archived_by_name
    FROM organization_unit o LEFT JOIN account a ON a.id = o.archived_by_account_id
   WHERE o.archived_at IS NOT NULL
  UNION ALL
  SELECT 'contact', c.id, c.name, c.title, c.archived_at, c.archived_by_account_id, a.display_name
    FROM contact c LEFT JOIN account a ON a.id = c.archived_by_account_id
   WHERE c.archived_at IS NOT NULL
`;

const OPPORTUNITY_AND_CONTRACT_SQL = `
  SELECT 'opportunity', o.id, o.title, o.status, o.archived_at, o.archived_by_account_id, a.display_name
    FROM opportunity o LEFT JOIN account a ON a.id = o.archived_by_account_id
   WHERE o.archived_at IS NOT NULL
  UNION ALL
  SELECT 'contract', c.id, c.contract_no || ' · ' || c.title, c.status,
         c.archived_at, c.archived_by_account_id, a.display_name
    FROM contract c LEFT JOIN account a ON a.id = c.archived_by_account_id
   WHERE c.archived_at IS NOT NULL
`;

const ASSET_AND_SERVICE_SQL = `
  SELECT 'asset', s.id, s.brand || ' ' || s.model, s.serial_no,
         s.archived_at, s.archived_by_account_id, a.display_name
    FROM asset s LEFT JOIN account a ON a.id = s.archived_by_account_id
   WHERE s.archived_at IS NOT NULL
  UNION ALL
  SELECT 'service_case', s.id, s.case_no || ' · ' || s.subject, s.status,
         s.archived_at, s.archived_by_account_id, a.display_name
    FROM service_case s LEFT JOIN account a ON a.id = s.archived_by_account_id
   WHERE s.archived_at IS NOT NULL
`;

const ACTIVITY_AND_TASK_SQL = `
  SELECT 'activity', w.id, w.subject, w.type, w.archived_at, w.archived_by_account_id, a.display_name
    FROM activity w LEFT JOIN account a ON a.id = w.archived_by_account_id
   WHERE w.archived_at IS NOT NULL
  UNION ALL
  SELECT 'task', t.id, t.title, t.status, t.archived_at, t.archived_by_account_id, a.display_name
    FROM task t LEFT JOIN account a ON a.id = t.archived_by_account_id
   WHERE t.archived_at IS NOT NULL`;

const SUPPLY_CHAIN_SQL = `
  SELECT 'supplier' AS entity_type, s.id AS entity_id, s.name AS title,
         NULLIF(TRIM(COALESCE(s.contact_name, '') || ' ' || COALESCE(s.contact_phone, '')), '') AS subtitle,
         s.archived_at, s.archived_by_account_id, a.display_name AS archived_by_name
    FROM supplier s LEFT JOIN account a ON a.id = s.archived_by_account_id
   WHERE s.archived_at IS NOT NULL
  UNION ALL
  SELECT 'purchase_order', po.id, po.order_no || ' · ' || s.name, po.status,
         po.archived_at, po.archived_by_account_id, a.display_name
    FROM purchase_order po
    JOIN supplier s ON s.id = po.supplier_id
    LEFT JOIN account a ON a.id = po.archived_by_account_id
   WHERE po.archived_at IS NOT NULL`;

export class ArchiveRepository {
  constructor(private readonly db: D1Database) {}

  async list(input: {
    type?: ArchiveEntityType;
    q?: string;
    page: number;
    pageSize: number;
  }): Promise<{ rows: ArchivedRecordRow[]; total: number }> {
    const filters: string[] = [];
    const params: string[] = [];
    if (input.type) {
      filters.push('entity_type = ?');
      params.push(input.type);
    }
    if (input.q) {
      filters.push(`(title LIKE ? ESCAPE '\\' OR COALESCE(subtitle, '') LIKE ? ESCAPE '\\')`);
      params.push(`%${input.q}%`, `%${input.q}%`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const cte = `WITH
      organization_and_contact AS (${ORGANIZATION_AND_CONTACT_SQL}),
      opportunity_and_contract AS (${OPPORTUNITY_AND_CONTRACT_SQL}),
      asset_and_service AS (${ASSET_AND_SERVICE_SQL}),
      activity_and_task AS (${ACTIVITY_AND_TASK_SQL}),
      supply_chain AS (${SUPPLY_CHAIN_SQL}),
      customer_and_sales AS (
        SELECT * FROM organization_and_contact
        UNION ALL
        SELECT * FROM opportunity_and_contract
      ),
      operations AS (
        SELECT * FROM asset_and_service
        UNION ALL
        SELECT * FROM activity_and_task
        UNION ALL
        SELECT * FROM supply_chain
      ),
      archived_records AS (
        SELECT * FROM customer_and_sales
        UNION ALL
        SELECT * FROM operations
      )`;
    const [records, count] = await Promise.all([
      this.db
        .prepare(
          `${cte}
           SELECT entity_type, entity_id, title, subtitle, archived_at, archived_by_account_id, archived_by_name
             FROM archived_records ${where}
            ORDER BY archived_at DESC, entity_type ASC, entity_id DESC
            LIMIT ? OFFSET ?`,
        )
        .bind(...params, input.pageSize, (input.page - 1) * input.pageSize)
        .all<ArchivedRecordRow>(),
      this.db
        .prepare(`${cte} SELECT COUNT(*) AS count FROM archived_records ${where}`)
        .bind(...params)
        .first<{ count: number }>(),
    ]);
    return { rows: records.results, total: count?.count ?? 0 };
  }
}

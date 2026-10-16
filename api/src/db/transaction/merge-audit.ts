import { auditObjectSql, auditStatement, type AuditSource } from './audit-and-settings';

const MERGE_COLUMNS = {
  organization_alias: {
    id: 'id',
    organizationUnitId: 'organization_unit_id',
    alias: 'alias',
    normalizedAlias: 'normalized_alias',
    createdAt: 'created_at',
  },
  organization_topic: {
    organizationUnitId: 'organization_unit_id',
    researchTopicId: 'research_topic_id',
    createdAt: 'created_at',
    createdByAccountId: 'created_by_account_id',
  },
  contact_topic: {
    contactId: 'contact_id',
    researchTopicId: 'research_topic_id',
    createdAt: 'created_at',
    createdByAccountId: 'created_by_account_id',
  },
  contact_affiliation: {
    id: 'id',
    contactId: 'contact_id',
    organizationUnitId: 'organization_unit_id',
    position: 'position',
    isPrimary: 'is_primary',
    startDate: 'start_date',
    endDate: 'end_date',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  organization_unit: {
    id: 'id',
    parentId: 'parent_id',
    name: 'name',
    archivedAt: 'archived_at',
    rowVersion: 'row_version',
    updatedAt: 'updated_at',
  },
  entity_merge_map: {
    id: 'id',
    entityType: 'entity_type',
    sourceId: 'source_id',
    targetId: 'target_id',
    reason: 'reason',
    mergedByAccountId: 'merged_by_account_id',
    mergedAt: 'merged_at',
  },
} as const;
type MergeTable = keyof typeof MERGE_COLUMNS;
function snapshot(
  table: MergeTable,
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  return auditObjectSql({
    ...Object.fromEntries(
      Object.entries(MERGE_COLUMNS[table]).map(([key, column]) => [key, { sql: `r.${column}` }]),
    ),
    ...overrides,
  });
}

/** Capture only relations the existing merge actually migrates or deduplicates. Never returns them to the UI. */
export async function inspectMergeRelations(
  db: D1Database,
  kind: 'organization_unit' | 'contact',
  sourceId: number,
  targetId: number,
) {
  const plans: Array<{ table: MergeTable; where: string }> =
    kind === 'contact'
      ? [
          { table: 'contact_affiliation', where: 'r.contact_id IN (?,?)' },
          { table: 'contact_topic', where: 'r.contact_id IN (?,?)' },
        ]
      : [
          { table: 'organization_alias', where: 'r.organization_unit_id IN (?,?)' },
          { table: 'organization_topic', where: 'r.organization_unit_id IN (?,?)' },
          { table: 'contact_affiliation', where: 'r.organization_unit_id IN (?,?)' },
          { table: 'organization_unit', where: 'r.parent_id IN (?,?)' },
        ];
  const signatures: string[] = [];
  const conditions: string[] = [];
  const params: unknown[] = [];
  for (const plan of plans) {
    const fields = Object.entries(MERGE_COLUMNS[plan.table]);
    const json = `json_object(${fields.map(([key, column]) => `'${key}',r.${column}`).join(',')})`;
    const query = `SELECT ${json} AS snapshot FROM ${plan.table} r WHERE ${plan.where} ORDER BY ${fields.map(([, column]) => `r.${column}`).join(',')}`;
    const rows = await db.prepare(query).bind(sourceId, targetId).all<{ snapshot: string }>();
    const signature = JSON.stringify(rows.results.map((row) => row.snapshot));
    signatures.push(signature);
    conditions.push(`(SELECT json_group_array(snapshot) FROM (${query}))=?`);
    params.push(sourceId, targetId, signature);
  }
  return { signatures, condition: { sql: conditions.join(' AND '), params } };
}

/** Exact per-row evidence, evaluated immediately before the matching merge mutation. */
export function mergeRowAudit(
  db: D1Database,
  source: AuditSource,
  operationId: string,
  table: MergeTable,
  action: 'move' | 'remove' | 'demote' | 'create',
  where: string,
  params: unknown[],
  overrides: Record<string, { sql: string; params?: unknown[] }> = {},
) {
  const statement = auditStatement({
    ...source,
    action: `${table}.${action}`,
    entityType: table,
    entityId:
      table === 'organization_topic' || table === 'contact_topic'
        ? null
        : { sql: 'r.id', params: [] },
    before: action === 'create' ? undefined : snapshot(table),
    after:
      action === 'remove'
        ? auditObjectSql({ removed: { sql: "json('true')" }, ...overrides })
        : snapshot(table, overrides),
    metadata: { causedByOperationId: operationId },
    rowSource: { sql: `FROM ${table} r WHERE ${where}`, params },
  });
  return db.prepare(statement.sql).bind(...statement.params);
}

import type { ExportCell } from '@ruiding/shared';
import type { ExportTable } from '../../modules/system/data-export-tables';
import { auditStatement, type AuditInput } from '../transaction/audit-and-settings';

export type ExportRow = Record<string, ExportCell>;
export const MAX_EXPORT_ROWS = 50_000;

export class DataExportRepository {
  constructor(private readonly db: D1Database) {}

  async snapshot(
    tables: ExportTable[],
    buyer: boolean,
  ): Promise<{
    organizations: ExportRow[];
    contacts: ExportRow[];
    rows: ExportRow[][];
  }> {
    // D1 batch is a single transaction: mapping and business sheets see the same data.
    const results = await this.db.batch<ExportRow>([
      this.db.prepare(`SELECT id, name, short_name, parent_id, address, website,
        (SELECT json_group_array(alias) FROM organization_alias a WHERE a.organization_unit_id = o.id) AS aliases,
        (SELECT json_group_array(name_snapshot) FROM contract_party p WHERE p.organization_unit_id = o.id) AS snapshots
        FROM organization_unit o ORDER BY id`),
      this.db.prepare(
        'SELECT id, name, phone, email, wechat, office_address FROM contact ORDER BY id',
      ),
      ...tables.map((table) => {
        // Identifiers come only from EXPORT_TABLES, never the request.
        const where = table.table === 'contract_party' && !buyer ? "WHERE role <> 'buyer'" : '';
        const columns = Object.keys(table.fields)
          .map((key) => `"${key}"`)
          .join(', ');
        return this.db.prepare(
          `SELECT ${columns} FROM "${table.table}" ${where} ORDER BY 1 LIMIT ${MAX_EXPORT_ROWS + 1}`,
        );
      }),
    ]);
    return {
      organizations: results[0]!.results,
      contacts: results[1]!.results,
      rows: results.slice(2).map((result) => result.results),
    };
  }

  async recordExport(input: AuditInput): Promise<void> {
    const audit = auditStatement(input);
    await this.db
      .prepare(audit.sql)
      .bind(...audit.params)
      .run();
  }
}

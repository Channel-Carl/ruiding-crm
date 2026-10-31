import {
  DATA_EXPORT_GROUPS,
  type DataExportGroup,
  type DataExportOptions,
  type DataExportResult,
  type DataExportDateRange,
  type ExportCell,
  type PermissionModule,
} from '@ruiding/shared';
import { AccountRepository } from '../../db/repositories/account.repository';
import {
  DataExportRepository,
  MAX_EXPORT_ROWS,
  type ExportRow,
} from '../../db/repositories/data-export.repository';
import type { AuthenticatedAccount } from '../../env';
import { AppError } from '../../lib/errors';
import { loadContractFieldAccess } from '../../middleware/session';
import type { RequestOperationContext } from '../../lib/actor';
import { EXPORT_TABLES } from './data-export-tables';

const GROUP_MODULES: Record<DataExportGroup, PermissionModule[]> = {
  customers: ['customer_map'],
  opportunities: ['opportunity', 'research'],
  work: ['work'],
  contracts: ['contract'],
  payments: ['payment'],
  assets: ['asset'],
  service: ['service'],
  procurement: ['procurement'],
  inventory: ['inventory'],
  delivery: ['delivery'],
  expenses: ['monthly_profit'],
  catalog: [],
};
const TEXT_FIELDS = new Set([
  'name',
  'display_name',
  'brand',
  'model',
  'brand_snapshot',
  'model_snapshot',
  'specification',
  'category',
  'unit',
  'part_name',
  'serial_no',
  'previous_serial_no',
  'new_serial_no',
  'competitor_name',
]);
const GENERIC_TITLES: Record<string, string> = {
  contract: '合同',
  opportunity: '商机',
  task: '待办',
  service_case: '工单',
  asset_maintenance_plan: '维护计划',
};

/** One identity map per export, keyed by database identity, never by display name. */
class ExportIdentities {
  private readonly organizations: Map<number, ExportRow>;
  private readonly contacts: Map<number, ExportRow>;
  private readonly usedOrganizations = new Set<number>();
  private readonly usedContacts = new Set<number>();
  private readonly replacements = new Map<string, string>();
  private readonly pattern: RegExp | null;

  constructor(organizations: ExportRow[], contacts: ExportRow[]) {
    this.organizations = new Map(organizations.map((row) => [Number(row.id), row]));
    this.contacts = new Map(contacts.map((row) => [Number(row.id), row]));
    const add = (value: ExportCell | undefined, replacement: string) => {
      if (typeof value !== 'string' || !value.trim()) return;
      const key = value.trim();
      const existing = this.replacements.get(key);
      this.replacements.set(key, existing && existing !== replacement ? '[客户信息]' : replacement);
    };
    for (const row of organizations) {
      const alias = this.code('客户', Number(row.id));
      add(row.name, alias);
      add(row.short_name, alias);
      for (const field of ['aliases', 'snapshots']) {
        for (const value of JSON.parse(String(row[field])) as string[]) add(value, alias);
      }
      add(row.address, '[地址已移除]');
      add(row.website, '[网址已移除]');
    }
    for (const row of contacts) {
      add(row.name, this.code('联系人', Number(row.id)));
      for (const field of ['phone', 'email', 'wechat', 'office_address'])
        add(row[field], '[联系方式已移除]');
    }
    const words = [...this.replacements.keys()].sort((a, b) => b.length - a.length);
    this.pattern = words.length
      ? new RegExp(
          words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'),
          'giu',
        )
      : null;
  }

  private code(prefix: string, id: number): string {
    return `${prefix}${String(id).padStart(3, '0')}`;
  }

  identity(kind: 'organization' | 'contact', value: ExportCell): ExportCell {
    if (value === null) return null;
    const id = Number(value);
    const source = kind === 'organization' ? this.organizations : this.contacts;
    if (!source.has(id))
      throw new AppError('INTERNAL_ERROR', '导出遇到缺失的客户关联，请检查数据后重试。');
    (kind === 'organization' ? this.usedOrganizations : this.usedContacts).add(id);
    return this.code(kind === 'organization' ? '客户' : '联系人', id);
  }

  text(value: string): string {
    return (
      this.pattern
        ? value.replace(this.pattern, (match) => {
            const replacement = this.replacements.get(match) ?? '[客户信息]';
            const identity = /^(客户|联系人)(\d+)$/.exec(replacement);
            if (identity)
              this.identity(
                identity[1] === '客户' ? 'organization' : 'contact',
                Number(identity[2]),
              );
            return replacement;
          })
        : value
    )
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[邮箱已移除]')
      .replace(/(?:\+?86[-\s]?)?1[3-9]\d{9}/g, '[电话已移除]');
  }

  sheets() {
    return [
      {
        name: '客户身份对照',
        columns: ['客户代号', '真实机构名称'],
        rows: [...this.usedOrganizations]
          .sort((a, b) => a - b)
          .map((id) => [this.code('客户', id), this.organizations.get(id)!.name!] as ExportCell[]),
      },
      {
        name: '联系人身份对照',
        columns: ['联系人代号', '真实姓名'],
        rows: [...this.usedContacts]
          .sort((a, b) => a - b)
          .map((id) => [this.code('联系人', id), this.contacts.get(id)!.name!] as ExportCell[]),
      },
    ];
  }
}

export class DataExportService {
  constructor(private readonly db: D1Database) {}

  async options(account: AuthenticatedAccount): Promise<DataExportOptions> {
    const permissions = await new AccountRepository(this.db).permissions(account.id);
    const visible = new Set(
      permissions.filter((row) => row.can_view === 1).map((row) => row.module),
    );
    return {
      groups: DATA_EXPORT_GROUPS.map((group) => ({
        ...group,
        allowed:
          account.isAdmin === 1 ||
          GROUP_MODULES[group.key].length === 0 ||
          GROUP_MODULES[group.key].some((module) => visible.has(module)),
      })),
    };
  }

  async generate(
    account: AuthenticatedAccount,
    groups: DataExportGroup[],
    context: RequestOperationContext,
    masked: boolean = true,
    dateRange?: DataExportDateRange,
  ): Promise<DataExportResult> {
    const options = await this.options(account);
    if (groups.some((key) => !options.groups.find((group) => group.key === key)?.allowed)) {
      throw new AppError('FORBIDDEN', '选中的数据范围没有查看权限，请调整选择后重试。');
    }
    const access = await loadContractFieldAccess(this.db, account);
    const tables = EXPORT_TABLES.filter((table) => groups.includes(table.group)).map((table) => {
      const activeFields = !masked && table.unmaskedFields ? table.unmaskedFields : table.fields;
      return {
        ...table,
        fields: Object.fromEntries(
          Object.entries(activeFields).filter(
            ([key]) => !table.contractFields?.[key] || access[table.contractFields[key]!],
          ),
        ),
      };
    });
    const repository = new DataExportRepository(this.db);
    const snapshot = await repository.snapshot(tables, access.buyer, masked, dateRange);
    const totalRows = snapshot.rows.reduce((sum, rows) => sum + rows.length, 0);
    if (totalRows > MAX_EXPORT_ROWS)
      throw new AppError(
        'VALIDATION_ERROR',
        '本次数据超过五万行，请减少选择的业务范围后分别导出。',
      );
    const identities = masked
      ? new ExportIdentities(snapshot.organizations, snapshot.contacts)
      : null;
    const sheets = tables.map((table, index) => {
      const keys = Object.keys(table.fields);
      const genericTitle = masked ? GENERIC_TITLES[table.table] : undefined;
      return {
        name: table.name,
        columns: [...Object.values(table.fields), ...(genericTitle ? ['名称'] : [])],
        rows: snapshot.rows[index]!.map((row) => {
          const values = keys.map((key): ExportCell => {
            const value = row[key]!;
            if (masked && identities) {
              if (
                (table.table === 'organization_unit' && (key === 'id' || key === 'parent_id')) ||
                key.endsWith('organization_unit_id')
              )
                return identities.identity('organization', value);
              if ((table.table === 'contact' && key === 'id') || key.endsWith('contact_id'))
                return identities.identity('contact', value);
              if (typeof value === 'number' && key.endsWith('_cents')) return value / 100;
              if (typeof value === 'string' && TEXT_FIELDS.has(key)) return identities.text(value);
              return value;
            }
            if (typeof value === 'number' && key.endsWith('_cents')) return value / 100;
            return value;
          });
          if (genericTitle) values.push(`${genericTitle}${String(row.id).padStart(3, '0')}`);
          return values;
        }),
      };
    });
    const batchId = `${context.now.slice(0, 10)}-${context.operationId}`;
    // Audit stores only scope and counts; no identities or exported payloads.
    await repository.recordExport({
      accountId: account.id,
      action: 'data_export.generate',
      entityType: 'data_export',
      entityId: null,
      after: { batchId, groups, totalRows, masked, dateRange: dateRange ?? null },
      requestId: context.requestId,
      ipHash: context.ipHash,
      createdAt: context.now,
      metadata: { operationId: context.operationId },
    });
    return {
      batchId,
      generatedAt: context.now,
      groups,
      masked,
      dateRange: dateRange ?? null,
      totalRows,
      sheets,
      identitySheets: identities ? identities.sheets() : [],
    };
  }
}

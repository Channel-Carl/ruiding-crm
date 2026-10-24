import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';
import { ContactRepository } from '../../api/src/db/repositories/contact.repository';
import { OrganizationRepository } from '../../api/src/db/repositories/organization.repository';
import { ContactService } from '../../api/src/modules/contact/contact.service';
import { DashboardService } from '../../api/src/modules/dashboard/dashboard.service';

afterEach(() => vi.restoreAllMocks());

const admin = { id: 1, is_admin: 1 } as AccountRow;
const now = '2026-10-22T06:00:00.000Z';

function dashboardDatabase(
  input: {
    fail?: (sql: string) => boolean;
    waitForFunnel?: Promise<{ results: never[] }>;
  } = {},
) {
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind() {
          return this;
        },
        async first() {
          queries.push(sql);
          if (input.fail?.(sql)) throw new Error('query failed');
          if (sql.includes("status = 'won'")) return { count: 3, amount: 300 };
          if (sql.includes('AS weighted')) return { count: 2, amount: 200, weighted: 100 };
          return null;
        },
        async all() {
          queries.push(sql);
          if (input.fail?.(sql)) throw new Error('query failed');
          if (sql.includes('GROUP BY bucket') && input.waitForFunnel) return input.waitForFunnel;
          return { results: [] };
        },
      };
    },
  } as unknown as D1Database;
  return { db, queries };
}

describe('dashboard request reads', () => {
  it('reads won opportunities once for both widgets and funnel, reuses active count', async () => {
    const { db, queries } = dashboardDatabase();
    const result = await new DashboardService(db).summary(admin, '2026-10-22', now, 'req_test');
    // Business parameters were removed from the active branch; dashboard no longer reads them.
    expect(queries.filter((sql) => sql.includes('FROM system_setting'))).toHaveLength(0);
    expect(queries.filter((sql) => !sql.includes('FROM system_setting'))).toHaveLength(16);
    expect(queries.filter((sql) => sql.includes("status = 'won'"))).toHaveLength(1);
    expect(queries.filter((sql) => sql.includes('AS weighted'))).toHaveLength(1);
    expect(result.widgets.activeNeeds?.count).toBe(result.widgets.activeOpportunities?.count);
    expect(result.widgets.wonThisMonth?.count).toBe(3);
    expect(result.funnel?.find((row) => row.key === 'won_month')?.count).toBe(3);
    expect(result.partial).toBeUndefined();
  });

  it('retains partial widget errors and does not replace failed shared reads with zero', async () => {
    const { db } = dashboardDatabase({ fail: (sql) => sql.includes("status = 'won'") });
    const result = await new DashboardService(db).summary(admin, '2026-10-22', now, 'req_test');
    expect(result.partial).toBe(true);
    expect(result.widgets._error_0?.drillDown?._error).toBe('WIDGET_QUERY_FAILED');
    expect(result.widgets.wonThisMonth).toBeUndefined();
    expect(result.widgets.activeNeeds?.count).toBe(2);
    expect(result.widgets.homeSignedAmount).toBeDefined();
    expect(result.funnel).toBeUndefined();
  });

  it('starts independent sections while the funnel query is still pending', async () => {
    let release!: (value: { results: never[] }) => void;
    const waitForFunnel = new Promise<{ results: never[] }>((resolve) => {
      release = resolve;
    });
    const { db, queries } = dashboardDatabase({ waitForFunnel });
    const pending = new DashboardService(db).summary(admin, '2026-10-22', now, 'req_test');
    await vi.waitFor(() => {
      expect(queries.some((sql) => sql.includes('GROUP BY bucket'))).toBe(true);
      expect(queries.some((sql) => sql.includes('FROM asset'))).toBe(true);
      expect(queries.some((sql) => sql.includes('organization_unit'))).toBe(true);
    });
    release({ results: [] });
    expect((await pending).partial).toBeUndefined();
  });

  it('does not issue sales or restricted section reads without module permissions', async () => {
    const { db, queries } = dashboardDatabase();
    const result = await new DashboardService(db).summary(
      { id: 2, is_admin: 0 } as AccountRow,
      '2026-10-22',
      now,
      'req_test',
    );
    expect(queries.filter((sql) => sql.includes('FROM system_setting'))).toHaveLength(0);
    expect(queries.every((sql) => sql.includes('account_permission'))).toBe(true);
    expect(result.widgets).toEqual({});
    expect(result.funnel).toBeUndefined();
    expect(result.provinces).toBeUndefined();
    expect(result.paymentPreview).toBeUndefined();
  });
});

describe('contact organization paths', () => {
  function fixtures() {
    const row = { id: 4, name: '测试联系人', title: null } as never;
    const affiliations = [
      {
        id: 1,
        contact_id: 4,
        organization_unit_id: 11,
        is_primary: 1,
        position: '研究员',
        start_date: '2025-01-01',
        end_date: null,
      },
      {
        id: 2,
        contact_id: 4,
        organization_unit_id: 12,
        is_primary: 0,
        position: '工程师',
        start_date: '2020-01-01',
        end_date: '2024-12-31',
      },
      {
        id: 3,
        contact_id: 4,
        organization_unit_id: 11,
        is_primary: 0,
        position: '顾问',
        start_date: '2020-01-01',
        end_date: '2023-12-31',
      },
    ] as never;
    vi.spyOn(OrganizationRepository.prototype, 'listParents').mockImplementation(() => {
      throw new Error('full organization tree must not be read');
    });
    const paths = vi.spyOn(OrganizationRepository.prototype, 'pathsFor').mockResolvedValue(
      new Map([
        [11, ['研究院', '当前实验室']],
        [12, ['原单位', '历史部门']],
      ]),
    );
    return { row, affiliations, paths, service: new ContactService({} as D1Database) };
  }

  it('batches current and historical affiliations once without changing their order or dates', async () => {
    const { row, affiliations, paths, service } = fixtures();
    vi.spyOn(ContactRepository.prototype, 'findById').mockResolvedValue(row);
    vi.spyOn(ContactRepository.prototype, 'affiliations').mockResolvedValue(affiliations);
    vi.spyOn(ContactRepository.prototype, 'topicIds').mockResolvedValue([7]);
    const result = await service.get(4);
    expect(paths).toHaveBeenCalledExactlyOnceWith([11, 12, 11]);
    expect(result.topicIds).toEqual([7]);
    expect(result.affiliations.map((row) => row.organizationPath)).toEqual([
      ['研究院', '当前实验室'],
      ['原单位', '历史部门'],
      ['研究院', '当前实验室'],
    ]);
    expect(result.affiliations[1]).toMatchObject({
      id: 2,
      isPrimary: false,
      startDate: '2020-01-01',
      endDate: '2024-12-31',
      position: '工程师',
    });
  });

  it('loads list paths only for current primary affiliations', async () => {
    const { row, affiliations, paths, service } = fixtures();
    vi.spyOn(ContactRepository.prototype, 'list').mockResolvedValue([row]);
    vi.spyOn(ContactRepository.prototype, 'count').mockResolvedValue(1);
    vi.spyOn(ContactRepository.prototype, 'affiliationsForContacts').mockResolvedValue(
      affiliations,
    );
    vi.spyOn(ContactRepository.prototype, 'topicIdsForContacts').mockResolvedValue([]);
    const result = await service.list({ includeArchived: false, limit: 20, page: 1, pageSize: 20 });
    expect(paths).toHaveBeenCalledExactlyOnceWith([11]);
    expect(result.items[0]?.primaryOrganizationPath).toEqual(['研究院', '当前实验室']);
    expect(result.page.total).toBe(1);
  });
});

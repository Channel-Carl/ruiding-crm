import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import {
  SUPPORTED_LIST_IDS,
  putListColumnSettingRequestSchema,
  type ColumnMetaDef,
} from '@ruiding/shared';
import { UiSettingService } from '../../api/src/modules/system/ui-setting.service';
import type { AccountRow } from '../../api/src/db/repositories/account.repository';

// 1. Mock element-plus & system API
vi.mock('element-plus', () => ({
  ElMessage: {
    success: vi.fn(),
    warning: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../web/src/api/system', () => ({
  fetchSystemListColumnSetting: vi.fn().mockResolvedValue(null),
  saveSystemListColumnSetting: vi.fn().mockResolvedValue(undefined),
}));

// Polyfill minimal document & localStorage for node environment
if (typeof globalThis.document === 'undefined') {
  (globalThis as any).document = {
    createElement: () => ({ style: {}, appendChild: () => {} }),
    body: { appendChild: () => {}, removeChild: () => {} },
  };
}

const storage = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, String(value)),
  removeItem: (key: string) => storage.delete(key),
  clear: () => storage.clear(),
  get length() {
    return storage.size;
  },
  key: (index: number) => Array.from(storage.keys())[index] ?? null,
};

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
  configurable: true,
});

import { useListColumns } from '../../web/src/composables/useListColumns';
import { useAuthStore } from '../../web/src/stores/auth';

describe('UI List Column Settings: Schema & Validation', () => {
  it('registers exactly 12 main entry lists in SUPPORTED_LIST_IDS', () => {
    expect(SUPPORTED_LIST_IDS.length).toBe(12);
    expect(SUPPORTED_LIST_IDS).toEqual([
      'contract-list',
      'payment-list',
      'opportunity-list',
      'contact-list',
      'asset-list',
      'service-list',
      'supplier-list',
      'purchase-order-list',
      'delivery-list',
      'inventory-list',
      'product-list',
      'account-list',
    ]);
  });

  it('validates putListColumnSettingRequestSchema correctly', () => {
    const validPayload = {
      version: 1,
      columns: [
        { key: 'contractNo', visible: true, order: 0, width: 180, alias: '合同编号（新）' },
        { key: 'customerName', visible: false, order: 1 },
      ],
    };

    const parsed = putListColumnSettingRequestSchema.safeParse(validPayload);
    expect(parsed.success).toBe(true);

    // Negative version should fail
    const invalidVersion = putListColumnSettingRequestSchema.safeParse({
      ...validPayload,
      version: -1,
    });
    expect(invalidVersion.success).toBe(false);

    // Out of bound width (< 40 or > 1200) should fail
    const invalidWidth = putListColumnSettingRequestSchema.safeParse({
      version: 1,
      columns: [{ key: 'col1', visible: true, order: 0, width: 20 }],
    });
    expect(invalidWidth.success).toBe(false);

    // Alias exceeding max length (50) should fail
    const invalidAlias = putListColumnSettingRequestSchema.safeParse({
      version: 1,
      columns: [{ key: 'col1', visible: true, order: 0, alias: 'a'.repeat(51) }],
    });
    expect(invalidAlias.success).toBe(false);
  });
});

describe('UiSettingService: Backend Logic & Optimistic Lock', () => {
  function createMockDb(initialData: Record<string, string> = {}) {
    const data = { ...initialData };
    const executedQueries: string[] = [];
    const batches: any[] = [];

    const db = {
      prepare(sql: string) {
        return {
          _params: [] as any[],
          bind(...params: any[]) {
            this._params = params;
            return this;
          },
          async first<T>() {
            executedQueries.push(sql);
            if (sql.includes('FROM system_setting')) {
              const key = this._params[this._params.length - 1];
              if (data[key]) {
                return {
                  key,
                  value_json: data[key],
                  updated_at: '2026-10-23T12:00:00.000Z',
                  updated_by: '管理员',
                } as T;
              }
              return null;
            }
            return null;
          },
          async all() {
            executedQueries.push(sql);
            return { results: [] };
          },
        };
      },
      async batch(statements: any[]) {
        batches.push(statements);
        return statements.map(() => ({ success: true }));
      },
    } as unknown as D1Database;

    return { db, data, executedQueries, batches };
  }

  const adminActor = {
    id: 1,
    display_name: '管理员',
    is_admin: 1,
  } as AccountRow;

  it('rejects unsupported list IDs with VALIDATION_ERROR', async () => {
    const { db } = createMockDb();
    const service = new UiSettingService(db);

    await expect(service.getListSetting('unsupported-module')).rejects.toThrow(
      '不支持的列表标识: unsupported-module',
    );
  });

  it('retrieves null when no system setting exists', async () => {
    const { db } = createMockDb();
    const service = new UiSettingService(db);

    const setting = await service.getListSetting('contract-list');
    expect(setting).toBeNull();
  });

  it('retrieves and parses valid system setting', async () => {
    const { db } = createMockDb({
      'ui.list.contract-list': JSON.stringify({
        version: 2,
        columns: [{ key: 'contractNo', visible: true, order: 0, width: 200 }],
      }),
    });
    const service = new UiSettingService(db);

    const setting = await service.getListSetting('contract-list');
    expect(setting).not.toBeNull();
    expect(setting?.listId).toBe('contract-list');
    expect(setting?.version).toBe(2);
    expect(setting?.columns[0]?.key).toBe('contractNo');
  });

  it('saves new system setting and increments version to 1', async () => {
    const { db, batches } = createMockDb();
    const service = new UiSettingService(db);

    const result = await service.saveListSetting({
      actor: adminActor,
      listId: 'contract-list',
      request: {
        version: 0,
        columns: [{ key: 'contractNo', visible: true, order: 0 }],
      },
      now: '2026-10-23T12:30:00.000Z',
      requestId: 'req_123',
      ipHash: 'hash_abc',
    });

    expect(result.version).toBe(1);
    expect(result.listId).toBe('contract-list');
    expect(batches.length).toBe(1);
    expect(batches[0].length).toBe(2); // writeStmt + auditStmt
  });

  it('throws STALE_WRITE if optimistic lock version mismatches existing version', async () => {
    const { db } = createMockDb({
      'ui.list.contract-list': JSON.stringify({
        version: 2,
        columns: [],
      }),
    });
    const service = new UiSettingService(db);

    await expect(
      service.saveListSetting({
        actor: adminActor,
        listId: 'contract-list',
        request: {
          version: 1, // Stale version! (current is 2)
          columns: [],
        },
        now: '2026-10-23T12:30:00.000Z',
        requestId: 'req_123',
        ipHash: 'hash_abc',
      }),
    ).rejects.toThrow('该列表的系统默认设置已被其他人修改，请刷新后再保存');
  });
});

describe('useListColumns: Frontend Composable Logic', () => {
  const sampleMeta: ColumnMetaDef[] = [
    { key: 'id', label: 'ID', isLocked: true, minWidth: 50 },
    { key: 'name', label: '名称', minWidth: 100, defaultVisible: true },
    {
      key: 'amount',
      label: '金额',
      minWidth: 80,
      defaultVisible: true,
      requiredPermission: 'canViewAmount',
    },
    { key: 'remark', label: '备注', minWidth: 120, defaultVisible: false },
  ];

  beforeEach(() => {
    setActivePinia(createPinia());
    globalThis.localStorage.clear();
  });

  it('filters out restricted columns when user has no permission (Security Guard)', () => {
    const auth = useAuthStore();
    // Non-admin without canViewAmount
    auth.account = {
      id: 99,
      username: 'sales',
      displayName: '销售员',
      role: 'sales',
      isAdmin: false,
      permissions: [],
      contractFieldPermissions: {
        canViewAmount: false,
      },
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    } as any;

    const { allColumns, displayColumns } = useListColumns('contract-list', sampleMeta);

    // 'amount' must be completely absent from both allColumns and displayColumns
    expect(allColumns.value.some((c) => c.key === 'amount')).toBe(false);
    expect(displayColumns.value.some((c) => c.key === 'amount')).toBe(false);
    expect(displayColumns.value.map((c) => c.key)).toEqual(['id', 'name']);
  });

  it('includes restricted columns when user is admin', () => {
    const auth = useAuthStore();
    auth.account = {
      id: 1,
      username: 'admin',
      displayName: '管理员',
      role: 'admin',
      isAdmin: true,
      permissions: [],
      contractFieldPermissions: {
        canViewAmount: true,
      },
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    } as any;

    const { allColumns, displayColumns } = useListColumns('contract-list', sampleMeta);

    expect(allColumns.value.some((c) => c.key === 'amount')).toBe(true);
    expect(displayColumns.value.map((c) => c.key)).toEqual(['id', 'name', 'amount']);
  });

  it('handles corrupted localStorage without crashing and falls back to code defaults', () => {
    const auth = useAuthStore();
    auth.account = { id: 1, isAdmin: true } as any;

    // Poison localStorage with bad JSON
    globalThis.localStorage.setItem(
      'ruiding_crm_list_cols_v1_1_contract-list',
      '{ corrupted json @#$%',
    );

    const { displayColumns } = useListColumns('contract-list', sampleMeta);
    expect(displayColumns.value.length).toBeGreaterThan(0);
    // Malformed localStorage is cleaned
    expect(globalThis.localStorage.getItem('ruiding_crm_list_cols_v1_1_contract-list')).toBeNull();
  });

  it('persists column visibility, ordering, and alias correctly via savePersonalConfig', () => {
    const auth = useAuthStore();
    auth.account = { id: 1, isAdmin: true } as any;

    const {
      allColumns,
      displayColumns,
      savePersonalConfig,
      resetPersonalToDefault,
    } = useListColumns('contract-list', sampleMeta);

    // Initial check
    expect(displayColumns.value.map((c) => c.key)).toEqual(['id', 'name', 'amount']);

    // Reorder (move 'name' before 'id') and enable 'remark' with alias
    const customized = [
      { key: 'name', visible: true, alias: '单位名称' },
      { key: 'id', visible: true },
      { key: 'remark', visible: true, alias: '特殊说明' },
      { key: 'amount', visible: false },
    ];

    savePersonalConfig(customized);

    // Verify allColumns and displayColumns updated
    expect(allColumns.value[0]?.key).toBe('name');
    expect(allColumns.value[0]?.title).toBe('单位名称');
    expect(allColumns.value[1]?.key).toBe('id');
    expect(displayColumns.value.map((c) => c.key)).toEqual(['name', 'id', 'remark']);

    // Check localStorage
    const raw = globalThis.localStorage.getItem('ruiding_crm_list_cols_v1_1_contract-list');
    expect(raw).not.toBeNull();
    const stored = JSON.parse(raw!);
    expect(stored.columns[0].alias).toBe('单位名称');

    // Reset to default
    resetPersonalToDefault();
    expect(allColumns.value[0]?.key).toBe('id');
    expect(displayColumns.value.map((c) => c.key)).toEqual(['id', 'name', 'amount']);
  });

  it('prevents locked column from being hidden', () => {
    const auth = useAuthStore();
    auth.account = { id: 1, isAdmin: true } as any;

    const { displayColumns, savePersonalConfig } = useListColumns('contract-list', sampleMeta);

    // Try to hide the locked 'id' column
    savePersonalConfig([
      { key: 'id', visible: false }, // Should be forced visible
      { key: 'name', visible: true },
    ]);

    // 'id' is locked, so it MUST remain visible in displayColumns
    expect(displayColumns.value.some((c) => c.key === 'id')).toBe(true);
  });
});

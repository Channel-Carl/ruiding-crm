import { beforeEach, describe, expect, it } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import {
  useNavigationLayoutStore,
  ALL_NAV_ITEMS,
  DEFAULT_NAV_GROUPS,
  NAV_ITEMS_MAP,
} from '../../web/src/stores/navigation-layout';

// Polyfill localStorage for node environment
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

describe('navigation-layout store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    globalThis.localStorage.clear();
  });

  it('default layout covers all 18 registered sub-modules without duplicates', () => {
    const allRegisteredKeys = ALL_NAV_ITEMS.map((item) => item.key);
    expect(allRegisteredKeys.length).toBe(18);

    const keysInDefaultGroups = DEFAULT_NAV_GROUPS.flatMap((g) => g.children);
    expect(keysInDefaultGroups.length).toBe(18);

    const uniqueKeys = new Set(keysInDefaultGroups);
    expect(uniqueKeys.size).toBe(18);

    for (const key of allRegisteredKeys) {
      expect(uniqueKeys.has(key)).toBe(true);
      expect(NAV_ITEMS_MAP.has(key)).toBe(true);
    }
  });

  it('can add a new group and toggle collapsible state', () => {
    const store = useNavigationLayoutStore();
    expect(() => store.addGroup('   ')).toThrow('一级模块名称不能为空');

    const created = store.addGroup('专项运营', true);
    expect(created.title).toBe('专项运营');
    expect(created.isCollapsible).toBe(true);
    expect(created.children).toEqual([]);

    const inList = store.groups.find((g) => g.id === created.id);
    expect(inList).toBeDefined();
    expect(inList?.isCollapsible).toBe(true);

    // Update group title and collapsible
    store.updateGroup(created.id, { title: '重点专项', isCollapsible: false });
    expect(inList?.title).toBe('重点专项');
    expect(inList?.isCollapsible).toBe(false);
  });

  it('enforces deletion protection (Policy A): cannot delete group with children', () => {
    const store = useNavigationLayoutStore();
    const groupWithChildren = store.groups.find((g) => g.children.length > 0);
    expect(groupWithChildren).toBeDefined();

    expect(() => store.removeGroup(groupWithChildren!.id)).toThrow(/无法删除.*仍包含/);

    // Empty group can be deleted
    const emptyGroup = store.addGroup('临时空组');
    expect(store.groups.some((g) => g.id === emptyGroup.id)).toBe(true);
    store.removeGroup(emptyGroup.id);
    expect(store.groups.some((g) => g.id === emptyGroup.id)).toBe(false);
  });

  it('supports moving children across groups and reordering within a group', () => {
    const store = useNavigationLayoutStore();
    const analysisGroup = store.groups.find((g) => g.id === 'group-analysis')!;
    const tradeGroup = store.groups.find((g) => g.id === 'group-trade')!;

    expect(analysisGroup.children.includes('customer-rfm')).toBe(true);
    expect(tradeGroup.children.includes('customer-rfm')).toBe(false);

    // Move customer-rfm to trade group
    store.moveChild('group-analysis', 'group-trade', 'customer-rfm');
    expect(analysisGroup.children.includes('customer-rfm')).toBe(false);
    expect(tradeGroup.children.includes('customer-rfm')).toBe(true);

    // Move to specific position in tradeGroup
    store.moveChild('group-trade', 'group-trade', 'customer-rfm', 0);
    expect(tradeGroup.children[0]).toBe('customer-rfm');
  });

  it('supports reordering groups and resetting to default layout', () => {
    const store = useNavigationLayoutStore();
    const originalFirstId = store.groups[0].id;
    const originalSecondId = store.groups[1].id;

    store.moveGroup(0, 1);
    expect(store.groups[0].id).toBe(originalSecondId);
    expect(store.groups[1].id).toBe(originalFirstId);

    // Reset
    store.resetToDefault();
    expect(store.groups[0].id).toBe(originalFirstId);
    expect(store.groups[1].id).toBe(originalSecondId);
  });

  it('automatically sanitizes and recovers missing items from corrupted storage', () => {
    // Inject a layout that only has 1 group with 1 child
    globalThis.localStorage.setItem(
      'ruiding_crm_nav_layout_v1_default',
      JSON.stringify([
        {
          id: 'custom-single',
          title: '单组测试',
          isCollapsible: false,
          children: ['contracts'],
        },
      ]),
    );

    const store = useNavigationLayoutStore();
    store.loadLayout();

    // All 18 items must still be present across groups (missing ones recovered)
    const totalItems = store.groups.flatMap((g) => g.children);
    expect(totalItems.length).toBe(18);
    const set = new Set(totalItems);
    expect(set.size).toBe(18);
  });
});

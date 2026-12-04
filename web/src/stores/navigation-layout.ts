import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { useAuthStore } from './auth';

export interface NavItemDef {
  key: string;
  title: string;
  route: string;
  icon: string;
  canView: (auth: ReturnType<typeof useAuthStore>) => boolean;
}

export interface NavGroupConfig {
  id: string;
  title: string;
  isCollapsible: boolean;
  children: string[]; // list of NavItemDef keys
}

export const ALL_NAV_ITEMS: NavItemDef[] = [
  {
    key: 'acquisition',
    title: '公开信息获客',
    route: '/acquisition',
    icon: 'Search',
    canView: (auth) => auth.canView('opportunity') || auth.canView('research'),
  },
  {
    key: 'customer-map',
    title: '客户地图',
    route: '/customer-map',
    icon: 'OfficeBuilding',
    canView: (auth) => auth.canView('customer_map'),
  },
  {
    key: 'contacts',
    title: '联系人',
    route: '/contacts',
    icon: 'User',
    canView: (auth) => auth.canView('customer_map'),
  },
  {
    key: 'opportunities',
    title: '销售机会',
    route: '/opportunities',
    icon: 'TrendCharts',
    canView: (auth) => auth.canView('opportunity') || auth.canView('research'),
  },
  {
    key: 'workbench',
    title: '跟进与待办',
    route: '/workbench',
    icon: 'Calendar',
    canView: (auth) => auth.canView('work'),
  },
  {
    key: 'contracts',
    title: '合同',
    route: '/contracts',
    icon: 'Document',
    canView: (auth) => auth.canView('contract'),
  },
  {
    key: 'payments',
    title: '应收货款',
    route: '/payments',
    icon: 'Money',
    canView: (auth) => auth.canView('payment'),
  },
  {
    key: 'customer-rfm',
    title: 'RFM 客户分析',
    route: '/customer-rfm',
    icon: 'UserFilled',
    canView: (auth) => auth.canView('contract') && auth.canViewContractField('canViewAmount'),
  },
  {
    key: 'profit-contribution',
    title: '品牌与单品贡献',
    route: '/profit-contribution',
    icon: 'Histogram',
    canView: (auth) => auth.canView('monthly_profit'),
  },
  {
    key: 'monthly-profit',
    title: '月度利润',
    route: '/monthly-profit',
    icon: 'TrendCharts',
    canView: (auth) => auth.canView('monthly_profit'),
  },
  {
    key: 'pricing-analysis',
    title: '价格分析',
    route: '/system/pricing-analysis',
    icon: 'TrendCharts',
    canView: (auth) => auth.pricingAnalysisAccess.any,
  },
  {
    key: 'assets',
    title: '设备台账',
    route: '/assets',
    icon: 'Monitor',
    canView: (auth) => auth.canView('asset'),
  },
  {
    key: 'service-cases',
    title: '售后中心',
    route: '/service-cases',
    icon: 'Service',
    canView: (auth) => auth.canView('service'),
  },
  {
    key: 'suppliers',
    title: '供应商',
    route: '/suppliers',
    icon: 'Goods',
    canView: (auth) => auth.canView('procurement'),
  },
  {
    key: 'purchase-orders',
    title: '采购管理',
    route: '/purchase-orders',
    icon: 'ShoppingBag',
    canView: (auth) => auth.canView('procurement'),
  },
  {
    key: 'inventory',
    title: '库存台账',
    route: '/inventory',
    icon: 'Box',
    canView: (auth) => auth.canView('inventory'),
  },
  {
    key: 'inventory-aging',
    title: '库存重点获客清单',
    route: '/inventory-aging',
    icon: 'DataAnalysis',
    canView: (auth) => auth.canView('inventory'),
  },
  {
    key: 'opening-balances',
    title: '期初建账',
    route: '/inventory/opening-balances',
    icon: 'Document',
    canView: (auth) => auth.canView('inventory'),
  },
  {
    key: 'inventory-movements',
    title: '库存流水',
    route: '/inventory/movements',
    icon: 'Tickets',
    canView: (auth) => auth.canView('inventory'),
  },
  {
    key: 'deliveries',
    title: '交付履约',
    route: '/deliveries',
    icon: 'Van',
    canView: (auth) => auth.canView('delivery'),
  },
  {
    key: 'products',
    title: '产品型号',
    route: '/system/products',
    icon: 'Box',
    canView: () => true,
  },
  {
    key: 'topics',
    title: '研究方向',
    route: '/system/topics',
    icon: 'CollectionTag',
    canView: () => true,
  },
];

export const NAV_ITEMS_MAP = new Map<string, NavItemDef>(
  ALL_NAV_ITEMS.map((item) => [item.key, item]),
);

export const DEFAULT_NAV_GROUPS: NavGroupConfig[] = [
  {
    id: 'group-customer',
    title: '客户与商机',
    isCollapsible: false,
    children: ['customer-map', 'contacts', 'opportunities', 'acquisition'],
  },
  {
    id: 'group-trade',
    title: '跟进与交易',
    isCollapsible: false,
    children: ['workbench', 'contracts', 'payments'],
  },
  {
    id: 'group-analysis',
    title: '经营分析',
    isCollapsible: false,
    children: ['customer-rfm', 'profit-contribution', 'monthly-profit', 'pricing-analysis'],
  },
  {
    id: 'group-service',
    title: '设备与服务',
    isCollapsible: false,
    children: ['assets', 'service-cases'],
  },
  {
    id: 'group-supply',
    title: '供应链与履约',
    isCollapsible: false,
    children: [
      'suppliers',
      'purchase-orders',
      'inventory',
      'inventory-aging',
      'opening-balances',
      'inventory-movements',
      'deliveries',
    ],
  },
  {
    id: 'group-product',
    title: '产品中心',
    isCollapsible: false,
    children: ['products', 'topics'],
  },
];

function cloneDefaultGroups(): NavGroupConfig[] {
  return structuredClone(DEFAULT_NAV_GROUPS);
}

function getStorageKey(accountId?: number | null): string {
  return `ruiding_crm_nav_layout_v1_${accountId ?? 'default'}`;
}

export const useNavigationLayoutStore = defineStore('navigation-layout', () => {
  const auth = useAuthStore();
  const groups = ref<NavGroupConfig[]>(cloneDefaultGroups());

  // Load layout from localStorage, keeping integrity with current ALL_NAV_ITEMS
  function loadLayout() {
    try {
      const key = getStorageKey(auth.account?.id);
      const raw = localStorage.getItem(key);
      if (!raw) {
        groups.value = cloneDefaultGroups();
        return;
      }
      const parsed = JSON.parse(raw) as NavGroupConfig[];
      if (!Array.isArray(parsed) || parsed.length === 0) {
        groups.value = cloneDefaultGroups();
        return;
      }

      // Check missing items across parsed groups
      const presentItemKeys = new Set<string>();
      const sanitizedGroups: NavGroupConfig[] = [];

      for (const group of parsed) {
        if (!group.id || typeof group.title !== 'string') continue;
        const validChildren: string[] = [];
        for (const childKey of group.children || []) {
          if (NAV_ITEMS_MAP.has(childKey) && !presentItemKeys.has(childKey)) {
            validChildren.push(childKey);
            presentItemKeys.add(childKey);
          }
        }
        sanitizedGroups.push({
          id: group.id,
          title: group.title.trim() || '未命名分组',
          isCollapsible: !!group.isCollapsible,
          children: validChildren,
        });
      }

      // Find any newly introduced or missing items
      const missingItems = ALL_NAV_ITEMS.filter((item) => !presentItemKeys.has(item.key));
      if (missingItems.length > 0) {
        // Append missing items to appropriate groups if matched or to the first group
        for (const missing of missingItems) {
          const defaultGroup = DEFAULT_NAV_GROUPS.find((dg) => dg.children.includes(missing.key));
          const targetGroup =
            (defaultGroup && sanitizedGroups.find((g) => g.id === defaultGroup.id)) ||
            sanitizedGroups[0];
          if (targetGroup) {
            targetGroup.children.push(missing.key);
          }
        }
      }

      groups.value = sanitizedGroups;
    } catch {
      groups.value = cloneDefaultGroups();
    }
  }

  function persist() {
    try {
      const key = getStorageKey(auth.account?.id);
      localStorage.setItem(key, JSON.stringify(groups.value));
    } catch (err) {
      console.error('Failed to persist navigation layout:', err);
    }
  }

  // Watch account changes to rehydrate
  watch(
    () => auth.account?.id,
    () => {
      loadLayout();
    },
    { immediate: true },
  );

  function addGroup(title: string, isCollapsible: boolean = false): NavGroupConfig {
    const trimmed = title.trim();
    if (!trimmed) {
      throw new Error('一级模块名称不能为空');
    }
    const newGroup: NavGroupConfig = {
      id: `group-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: trimmed,
      isCollapsible,
      children: [],
    };
    groups.value.push(newGroup);
    persist();
    return newGroup;
  }

  function updateGroup(groupId: string, updates: { title?: string; isCollapsible?: boolean }) {
    const target = groups.value.find((g) => g.id === groupId);
    if (!target) return;
    if (typeof updates.title === 'string') {
      const trimmed = updates.title.trim();
      if (!trimmed) throw new Error('一级模块名称不能为空');
      target.title = trimmed;
    }
    if (typeof updates.isCollapsible === 'boolean') {
      target.isCollapsible = updates.isCollapsible;
    }
    persist();
  }

  function removeGroup(groupId: string) {
    const index = groups.value.findIndex((g) => g.id === groupId);
    if (index === -1) return;
    const group = groups.value[index];
    if (!group) return;
    if (group.children && group.children.length > 0) {
      throw new Error(
        `无法删除：“${group.title}” 下仍包含 ${group.children.length} 个二级模块，请先移走后再删除`,
      );
    }
    groups.value.splice(index, 1);
    persist();
  }

  function moveChild(
    sourceGroupId: string,
    targetGroupId: string,
    childKey: string,
    targetIndex?: number,
  ) {
    const sourceGroup = groups.value.find((g) => g.id === sourceGroupId);
    const targetGroup = groups.value.find((g) => g.id === targetGroupId);
    if (!sourceGroup || !targetGroup) return;

    const sourceChildIdx = sourceGroup.children.indexOf(childKey);
    if (sourceChildIdx === -1) return;

    // Remove from source
    sourceGroup.children.splice(sourceChildIdx, 1);

    // Insert into target
    if (
      typeof targetIndex === 'number' &&
      targetIndex >= 0 &&
      targetIndex <= targetGroup.children.length
    ) {
      targetGroup.children.splice(targetIndex, 0, childKey);
    } else {
      targetGroup.children.push(childKey);
    }
    persist();
  }

  function moveGroup(sourceIndex: number, targetIndex: number) {
    if (
      sourceIndex < 0 ||
      sourceIndex >= groups.value.length ||
      targetIndex < 0 ||
      targetIndex >= groups.value.length ||
      sourceIndex === targetIndex
    ) {
      return;
    }
    const [moved] = groups.value.splice(sourceIndex, 1);
    if (!moved) return;
    groups.value.splice(targetIndex, 0, moved);
    persist();
  }

  function resetToDefault() {
    groups.value = cloneDefaultGroups();
    persist();
  }

  return {
    groups,
    loadLayout,
    addGroup,
    updateGroup,
    removeGroup,
    moveChild,
    moveGroup,
    resetToDefault,
  };
});

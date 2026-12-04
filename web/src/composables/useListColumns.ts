import { computed, ref, onMounted, watch, getCurrentInstance } from 'vue';
import { ElMessage } from 'element-plus';
import type {
  ColumnMetaDef,
  ListColumnSettingDto,
  UserColumnConfig,
  PutListColumnSettingRequest,
} from '@ruiding/shared';
import { useAuthStore } from '../stores/auth';
import { useResponsive } from './useResponsive';
import { fetchSystemListColumnSetting, saveSystemListColumnSetting } from '../api/system';

export interface MergedColumnState {
  key: string;
  label: string;
  title: string; // Active display title (alias or label)
  alias: string;
  visible: boolean;
  order: number;
  width?: number;
  draggedWidth?: number;
  minWidth: number;
  fixed?: 'left' | 'right';
  align?: 'left' | 'center' | 'right';
  sortable?: boolean | string;
  isLocked?: boolean;
}

function getStorageKey(accountId: number | undefined, listId: string): string {
  return `ruiding_crm_list_cols_v1_${accountId ?? 'anon'}_${listId}`;
}

export function useListColumns(listId: string, defaultMeta: ColumnMetaDef[]) {
  const auth = useAuthStore();
  const { isMobile } = useResponsive();
  const systemSetting = ref<ListColumnSettingDto | null>(null);
  const isLoadingSystem = ref(false);
  const isSavingSystem = ref(false);

  // 1. Filter out columns the user has no permission to view (Hard Security Line)
  const allowedMeta = computed<ColumnMetaDef[]>(() => {
    return defaultMeta.filter((col) => {
      if (!col.requiredPermission) return true;
      if (col.requiredPermission === 'canViewAmount') {
        return auth.canViewContractField('canViewAmount');
      }
      return auth.canView(col.requiredPermission as any);
    });
  });

  // Local storage state
  const localConfigMap = ref<Record<string, UserColumnConfig>>({});
  const localOrderList = ref<string[]>([]);
  const draggedWidths = ref<Record<string, number>>({});

  // 2. Safe local storage loader with schema guard
  function loadLocalConfig() {
    draggedWidths.value = {};
    try {
      const key = getStorageKey(auth.account?.id, listId);
      const raw = localStorage.getItem(key);
      if (!raw) {
        localConfigMap.value = {};
        localOrderList.value = [];
        return;
      }
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.columns)) {
        localStorage.removeItem(key);
        localConfigMap.value = {};
        localOrderList.value = [];
        return;
      }

      const map: Record<string, UserColumnConfig> = {};
      const order: string[] = [];
      if (parsed.widths && typeof parsed.widths === 'object') {
        draggedWidths.value = Object.fromEntries(Object.entries(parsed.widths).filter(
          ([key, width]) => defaultMeta.some((col) => col.key === key) &&
            typeof width === 'number' && Number.isFinite(width) && width >= 40 && width <= 800,
        )) as Record<string, number>;
      }
      for (const item of parsed.columns) {
        if (!item || typeof item.key !== 'string') continue;
        map[item.key] = {
          key: item.key,
          visible: typeof item.visible === 'boolean' ? item.visible : true,
          order: typeof item.order === 'number' ? item.order : 0,
          width: typeof item.width === 'number' && item.width >= 40 ? item.width : undefined,
          alias: typeof item.alias === 'string' ? item.alias.trim() : undefined,
        };
        order.push(item.key);
      }
      localConfigMap.value = map;
      localOrderList.value = order;
    } catch {
      // In case of parsing crash, fallback silently and clear corrupted entry
      const key = getStorageKey(auth.account?.id, listId);
      localStorage.removeItem(key);
      localConfigMap.value = {};
      localOrderList.value = [];
    }
  }

  // 3. Load server system default
  async function loadSystemSetting() {
    try {
      isLoadingSystem.value = true;
      const data = await fetchSystemListColumnSetting(listId);
      systemSetting.value = data;
    } catch (err) {
      // System setting fetch failure shouldn't crash the page, fallback to default meta
      console.warn(`[useListColumns] Failed to load system setting for ${listId}:`, err);
    } finally {
      isLoadingSystem.value = false;
    }
  }

  // Initial load
  loadLocalConfig();
  if (getCurrentInstance()) {
    onMounted(() => {
      loadSystemSetting();
    });
  }

  // Reload when account changes
  watch(
    () => auth.account?.id,
    () => {
      loadLocalConfig();
      loadSystemSetting();
    },
  );

  // 4. Compute merged columns state
  const allColumns = computed<MergedColumnState[]>(() => {
    const metaList = allowedMeta.value;
    const metaMap = new Map(metaList.map((m) => [m.key, m]));
    const sysMap = new Map(systemSetting.value?.columns.map((c) => [c.key, c]) ?? []);

    // Determine order: local custom order -> sys order -> code default order
    const orderedKeys: string[] = [];
    const seen = new Set<string>();

    // If local has explicit order, prioritize it
    for (const key of localOrderList.value) {
      if (metaMap.has(key) && !seen.has(key)) {
        orderedKeys.push(key);
        seen.add(key);
      }
    }
    // Then system order
    if (systemSetting.value?.columns) {
      const sortedSys = [...systemSetting.value.columns].sort((a, b) => a.order - b.order);
      for (const col of sortedSys) {
        if (metaMap.has(col.key) && !seen.has(col.key)) {
          orderedKeys.push(col.key);
          seen.add(col.key);
        }
      }
    }
    // Finally code default order
    for (const m of metaList) {
      if (!seen.has(m.key)) {
        orderedKeys.push(m.key);
        seen.add(m.key);
      }
    }

    return orderedKeys.map((key, index) => {
      const meta = metaMap.get(key)!;
      const sys = sysMap.get(key);
      const loc = localConfigMap.value[key];

      // Alias
      const alias = loc?.alias ?? sys?.alias ?? '';
      const title = alias || meta.label;

      // Visible
      let visible = meta.defaultVisible ?? true;
      if (sys && typeof sys.visible === 'boolean') {
        visible = sys.visible;
      }
      if (loc && typeof loc.visible === 'boolean') {
        visible = loc.visible;
      }
      if (meta.isLocked) {
        visible = true; // Hard locked column cannot be hidden
      }

      // Width
      const minW = meta.minWidth ?? 60;
      let width = meta.defaultWidth;
      if (sys?.width && sys.width >= minW) {
        width = sys.width;
      }
      if (loc?.width && loc.width >= minW) {
        width = loc.width;
      }
      const draggedWidth = draggedWidths.value[key];
      if (draggedWidth !== undefined && draggedWidth >= minW) width = draggedWidth;

      return {
        key: meta.key,
        label: meta.label,
        title,
        alias,
        visible,
        order: index,
        width,
        draggedWidth,
        minWidth: minW,
        fixed: isMobile.value ? undefined : meta.fixed,
        align: meta.align ?? 'left',
        sortable: meta.sortable,
        isLocked: meta.isLocked,
      };
    });
  });

  // 5. Final displayed columns for el-table
  const displayColumns = computed<MergedColumnState[]>(() => {
    return allColumns.value.filter((col) => col.visible);
  });

  // Save personal modifications to local storage
  function savePersonalConfig(updatedList: Array<{ key: string; visible: boolean; width?: number; alias?: string }>) {
    const key = getStorageKey(auth.account?.id, listId);
    const columnsToSave: UserColumnConfig[] = updatedList.map((col, idx) => ({
      key: col.key,
      visible: col.visible,
      order: idx,
      width: col.width,
      alias: col.alias?.trim() || undefined,
    }));

    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          updatedAt: new Date().toISOString(),
          columns: columnsToSave,
        }),
      );
    } catch (err) {
      console.warn('[useListColumns] Failed to save to localStorage:', err);
    }

    loadLocalConfig();
  }

  // Reset personal modifications back to system default
  function resetPersonalToDefault() {
    const key = getStorageKey(auth.account?.id, listId);
    localStorage.removeItem(key);
    localConfigMap.value = {};
    localOrderList.value = [];
    draggedWidths.value = {};
    ElMessage.success('已恢复为系统默认列设置');
  }

  function saveDraggedWidth(key: string, width: number) {
    const column = allowedMeta.value.find((meta) => meta.key === key);
    if (!column) return false;
    const storageKey = getStorageKey(auth.account?.id, listId);
    draggedWidths.value = { ...draggedWidths.value, [key]: Math.min(800, width) };
    try {
      localStorage.setItem(storageKey, JSON.stringify({
        version: 1,
        updatedAt: new Date().toISOString(),
        columns: localOrderList.value.map((id) => localConfigMap.value[id]),
        widths: draggedWidths.value,
      }));
    } catch (err) {
      console.warn('[useListColumns] Failed to save column width:', err);
    }
    return true;
  }

  // Admin save as system default
  async function saveAsSystemDefault(updatedList: Array<{ key: string; visible: boolean; width?: number; alias?: string }>) {
    if (!auth.isAdmin) {
      ElMessage.error('只有管理员有权保存系统默认设置');
      return;
    }
    const version = systemSetting.value?.version ?? 0;
    const columns: UserColumnConfig[] = updatedList.map((col, idx) => ({
      key: col.key,
      visible: col.visible,
      order: idx,
      width: col.width,
      alias: col.alias?.trim() || undefined,
    }));

    const payload: PutListColumnSettingRequest = {
      version,
      columns,
    };

    try {
      isSavingSystem.value = true;
      const res = await saveSystemListColumnSetting(listId, payload);
      systemSetting.value = res;
      ElMessage.success('已保存为全员系统默认设置');
    } catch (err: any) {
      ElMessage.error(err.message || '保存系统默认设置失败');
      throw err;
    } finally {
      isSavingSystem.value = false;
    }
  }

  return {
    allColumns,
    displayColumns,
    systemSetting,
    isLoadingSystem,
    isSavingSystem,
    savePersonalConfig,
    saveDraggedWidth,
    resetPersonalToDefault,
    saveAsSystemDefault,
    reloadSystemSetting: loadSystemSetting,
  };
}

<script setup lang="ts">
import { computed, onBeforeUnmount, provide, reactive, ref, useAttrs, watch } from 'vue';
import type { TableInstance } from 'element-plus';
import { useAuthStore } from '../stores/auth';
import {
  columnOptions, compareTableValues, matchesColumnFilter, tableViewKey,
  type ColumnFilter, type ColumnValues, type Row, type SortOrder,
} from '../lib/table-view';

defineOptions({ inheritAttrs: false });

const props = defineProps<{
  tableId: string;
  data: readonly Row[];
  allRows?: readonly Row[];
  loadPage?: unknown;
  pageSize?: number;
  saveWidth?: (key: string, width: number) => boolean;
}>();

const emit = defineEmits<{ 'update:active': [value: boolean] }>();
const attrs = useAttrs();
const auth = useAuthStore();
const table = ref<TableInstance>();
const filters = reactive<Record<string, ColumnFilter>>({});
const columns = reactive(new Map<string, ColumnValues>());
const widths = ref<Record<string, number>>({});
const sort = ref<{ key: string; order: SortOrder } | null>(null);
const active = computed(() => Boolean(sort.value || Object.keys(filters).length));
const openColumn = ref('');
const key = computed(() => `ruiding_crm_table_widths_${auth.account?.id ?? 'anon'}_${props.tableId}`);

watch(key, () => {
  widths.value = {};
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key.value) ?? '{}');
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      widths.value = Object.fromEntries(Object.entries(saved).filter(
        ([, width]) => typeof width === 'number' && Number.isFinite(width) && width >= 60 && width <= 2400,
      ));
    }
  } catch (err) {
    console.warn('无法读取表格列宽', err);
  }
}, { immediate: true });

function resize(width: number, _previous: number, column: { columnKey?: string; width: number; realWidth: number }) {
  const id = column.columnKey;
  if (!id || !columns.has(id)) return;
  const next = Math.min(props.saveWidth ? 800 : 2400, Math.max(columns.get(id)!.minWidth, Math.round(width)));
  column.width = column.realWidth = next;
  if (props.saveWidth?.(id, next)) return;
  widths.value = { ...widths.value, [id]: next };
  try {
    localStorage.setItem(key.value, JSON.stringify(widths.value));
  } catch (err) {
    console.warn('无法保存表格列宽', err);
  }
}

function setFilter(field: string, value?: ColumnFilter) {
  if (value) filters[field] = value;
  else delete filters[field];
}

function setSort(field: string, order?: SortOrder) {
  if (order) sort.value = { key: field, order };
  else if (sort.value?.key === field) sort.value = null;
}

provide(tableViewKey, {
  widths, filters, sort, setFilter, setSort,
  register: (id, column) => columns.set(id, column),
  unregister: (id) => {
    columns.delete(id);
    if (openColumn.value === id) openColumn.value = '';
    if (filters[id]) setFilter(id);
    setSort(id);
  },
  setOpenColumn: (id, open) => {
    if (open) openColumn.value = id;
    else if (openColumn.value === id) openColumn.value = '';
  },
  options: (id) => {
    const column = columns.get(id);
    if (!column) return columnOptions([]);
    const available = source.value.filter((row) => matchesOtherColumns(row, id));
    return columnOptions(available.map(column.read), available.map(column.filterValue ?? column.read), column.type);
  },
});

watch(active, (value) => emit('update:active', value));
onBeforeUnmount(() => emit('update:active', false));

const source = computed(() => props.allRows ?? props.data);
const columnFilters = computed(() => Object.entries(filters).map(
  ([field, filter]) => ({ field, column: columns.get(field), filter }),
));
function matchesOtherColumns(row: Row, except?: string) {
  return columnFilters.value.every(({ field, column, filter }) => {
    if (field === except || !column) return true;
    const value = column.read(row);
    return matchesColumnFilter(value, column.filterValue ? column.filterValue(row) : value, filter);
  });
}

const results = computed(() => {
  if (!active.value) return props.data;
  const rows = [...source.value.filter((row) => matchesOtherColumns(row))];
  const ordered = sort.value;
  const column = ordered && columns.get(ordered.key);
  const read = column && (column.sortValue ?? column.read);
  if (ordered && read) rows.sort((a, b) => compareTableValues(read(a), read(b), ordered.order, column?.type));
  return rows;
});

function clearFilters() {
  for (const field of Object.keys(filters)) delete filters[field];
}

function clear() {
  clearFilters();
  sort.value = null;
}

defineExpose({
  setScrollTop: (top = 0) => table.value?.setScrollTop(top),
  setScrollLeft: (left = 0) => table.value?.setScrollLeft(left),
  clearSelection: () => table.value?.clearSelection(),
  clear,
  getTransformedRows: () => active.value ? results.value : undefined,
});
</script>

<template>
  <div class="list-table-view">
    <el-table
      ref="table"
      v-bind="attrs"
      class="list-table-view__grid"
      border
      allow-drag-last-column
      :data="results"
      @header-dragend="resize"
    >
      <slot />
    </el-table>
  </div>
</template>

<style scoped>
.list-table-view { min-width: 0; max-width: 100%; }
.list-table-view__grid {
  --el-table-border-color: #eef2f7;
  --el-table-row-hover-bg-color: #f7f9fc;
}
.list-table-view__grid :deep(.el-table__body tr),
.list-table-view__grid :deep(.el-table__row) {
  content-visibility: auto;
  contain-intrinsic-size: auto 40px;
}
.list-table-view__grid :deep(.el-table__cell) { border-right-color: transparent; }
.list-table-view__grid.el-table--border::before,
.list-table-view__grid.el-table--border::after,
.list-table-view__grid.el-table--border :deep(.el-table__inner-wrapper::after) { display: none; }
.list-table-view__grid :deep(th.el-table__cell) { border-bottom-color: #e2e8f1; }
.list-table-view__grid :deep(th.list-table-value)::after {
  content: ""; position: absolute; right: 0; top: 50%; z-index: 1; width: 1px; height: 14px;
  transform: translateY(-50%); border-radius: 1px; background: #d7e0ed; pointer-events: none;
  transition: background-color 150ms ease, height 150ms ease;
}
.list-table-view__grid :deep(th.list-table-value:hover)::after { height: 22px; background: #a9b8cd; }
.list-table-view__grid :deep(.el-table__inner-wrapper::before) { background-color: #eef2f7; }
</style>

<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, shallowRef, toRaw, useAttrs, watch } from 'vue';
import { CaretBottom, CaretTop, Filter } from '@element-plus/icons-vue';
import {
  matchesTableValue, tableViewKey,
  type ColumnType, type Row, type SortOrder, type ValueOf,
} from '../lib/table-view';

defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{
  field?: string;
  prop?: string;
  label?: string;
  width?: number | string;
  minWidth?: number | string;
  resizeMinWidth?: number;
  value?: ValueOf;
  sortValue?: ValueOf;
  filterValue?: ValueOf;
  columnType?: ColumnType;
  sortLabels?: Record<SortOrder, string>;
  extraActive?: boolean;
  filterLabel?: string;
  filterWidth?: number | string;
  showSearch?: boolean;
}>(), {
  showSearch: undefined,
});

const emit = defineEmits<{ 'clear-filter': []; 'clear-extra': [] }>();
const attrs = useAttrs();
const view = inject(tableViewKey)!;
const field = computed(() => props.field || props.prop || '');
const open = ref(false);
const search = ref('');
const selected = shallowRef<Set<string> | null>(null);
let selectionBeforeSearch: Set<string> | null = null;
const limit = ref(100);
const filtered = computed(() => Boolean(view.filters[field.value]) || Boolean(props.extraActive));
const order = computed(() => view.sort.value?.key === field.value ? view.sort.value.order : undefined);
const width = computed(() => view.widths.value[field.value] ?? props.width);
const options = computed(() => open.value ? view.options(field.value) : null);
const columnType = computed(() => props.columnType ?? options.value?.type ?? 'text');

const commands = {
  text: { asc: '从 A 到 Z 排序', desc: '从 Z 到 A 排序' },
  number: { asc: '从小到大排序', desc: '从大到小排序' },
  date: { asc: '从旧到新排序', desc: '从新到旧排序' },
};
const sortLabels = computed(() => props.sortLabels ?? commands[columnType.value]);
const entries = computed(() => options.value?.entries ?? []);
const matching = computed(() => entries.value.filter(({ label }) => matchesTableValue(label, search.value.trim())));
const checkedCount = computed(() => matching.value.filter(({ key }) => isChecked(key)).length);
const isAll = computed(() => matching.value.length > 0 && checkedCount.value === matching.value.length);

// 选项数 > 8 时自动显示搜索框，或由 props.showSearch 显式控制
const shouldShowSearch = computed(() => {
  if (props.showSearch !== undefined) return props.showSearch;
  return entries.value.length > 8;
});

const canApply = computed(() => entries.value.length > 0 && selected.value?.size !== 0);

const readValue = (row: Row) => {
  const { value, prop } = toRaw(props);
  return value ? value(row) : row[prop ?? field.value];
};

watch(
  [field, () => props.resizeMinWidth, () => props.columnType],
  ([key, minWidth, type], previous) => {
    const oldKey = previous?.[0];
    if (oldKey && oldKey !== key) view.unregister(oldKey);
    if (key) view.register(key, {
      read: readValue,
      minWidth: minWidth || 60,
      sortValue: (row) => {
        const { sortValue } = toRaw(props);
        return sortValue ? sortValue(row) : readValue(row);
      },
      filterValue: (row) => {
        const raw = toRaw(props);
        const read = raw.filterValue ?? (type === 'date' ? raw.sortValue : undefined);
        return read ? read(row) : readValue(row);
      },
      type,
    });
  },
  { immediate: true },
);

onBeforeUnmount(() => { if (field.value) view.unregister(field.value); });

watch(open, (value) => {
  if (value) {
    const current = view.filters[field.value];
    search.value = '';
    selectionBeforeSearch = null;
    limit.value = 100;
    selected.value = current ? new Set(current.keys) : null;
  }
  view.setOpenColumn(field.value, value);
});

function changeSearch(value: string) {
  if (!search.value.trim()) selectionBeforeSearch = selected.value;
  search.value = value;
  limit.value = 100;
  selected.value = value.trim() ? new Set(matching.value.map(({ key }) => key)) : selectionBeforeSearch;
}

function isChecked(key: string) {
  return selected.value === null || selected.value.has(key);
}

function toggleValues(keys: readonly string[], checked: boolean) {
  const next = new Set(selected.value ?? entries.value.map(({ key }) => key));
  for (const key of keys) {
    if (checked) next.add(key);
    else next.delete(key);
  }
  selected.value = next;
}

function toggleAll(checked: boolean) {
  if (checked && !search.value.trim()) selected.value = null;
  else toggleValues(matching.value.map(({ key }) => key), checked);
}

function applyFilter() {
  if (!canApply.value) return;
  const keys = selected.value;
  const allValues = keys === null || (entries.value.every(({ key }) => keys.has(key)) && !Object.keys(view.filters).some((key) => key !== field.value));
  view.setFilter(field.value, keys && !allValues ? { keys } : undefined);
  open.value = false;
}

function clearFilter() {
  view.setFilter(field.value);
  selected.value = null;
  search.value = '';
  emit('clear-filter');
  emit('clear-extra');
}

function toggleSort(direction: SortOrder) {
  view.setSort(field.value, order.value === direction ? undefined : direction);
}

const popoverWidth = computed(() => {
  if (props.filterWidth) return props.filterWidth;
  return 'min(280px, calc(100vw - 24px))';
});
</script>

<template>
  <el-table-column
    v-bind="attrs"
    :prop="prop"
    :label="label"
    :width="width"
    :min-width="minWidth"
    :column-key="field"
    :resizable="Boolean(field)"
    :show-overflow-tooltip="false"
    :class-name="field ? 'list-table-value' : undefined"
  >
    <template v-if="field" #header="scope">
      <span class="list-table-heading">
        <span class="list-table-heading__label">
          <slot name="header" v-bind="scope"><span>{{ label }}</span></slot>
        </span>
        <span class="list-table-tools">
          <span class="list-table-sort" role="group" :aria-label="`${label || field}：排序`">
            <button
              type="button"
              class="list-table-sort__btn"
              :class="{ 'list-table-sort__btn--active': order === 'asc' }"
              :title="sortLabels.asc"
              :aria-label="sortLabels.asc"
              :aria-pressed="order === 'asc'"
              @click.stop="toggleSort('asc')"
            ><el-icon><CaretTop /></el-icon></button>
            <button
              type="button"
              class="list-table-sort__btn"
              :class="{ 'list-table-sort__btn--active': order === 'desc' }"
              :title="sortLabels.desc"
              :aria-label="sortLabels.desc"
              :aria-pressed="order === 'desc'"
              @click.stop="toggleSort('desc')"
            ><el-icon><CaretBottom /></el-icon></button>
          </span>
          <el-popover
            v-model:visible="open"
            placement="bottom-start"
            trigger="click"
            :width="popoverWidth"
          >
            <template #reference>
              <button
                type="button"
                class="list-table-filter-btn"
                :class="{ 'list-table-filter-btn--active': filtered }"
                :aria-label="filterLabel || `筛选${label || field}`"
                :aria-expanded="open"
                :title="filtered ? '已筛选' : filterLabel || '筛选'"
                @click.stop
              ><el-icon><Filter /></el-icon></button>
            </template>

            <!-- 自定义完整筛选面板插槽 -->
            <div v-if="$slots.filter" class="list-table-filter">
              <slot name="filter" :close="() => { open = false; }" :clear="clearFilter" />
            </div>

            <!-- 兼容插槽 filter-extra 直接平铺展示，无 details 折叠 -->
            <div v-else-if="$slots['filter-extra']" class="list-table-filter">
              <slot name="filter-extra" :close="() => { open = false; }" :clear="clearFilter" />
            </div>

            <!-- 默认仿 Excel 值勾选面板 -->
            <form v-else class="list-table-filter" @submit.prevent="applyFilter" @keydown.esc.stop="open = false">
              <div class="list-table-filter__head">
                <span class="list-table-filter__title">{{ label || '筛选' }}</span>
                <el-button link type="primary" size="small" :disabled="!filtered && selected === null" @click="clearFilter">
                  清空
                </el-button>
              </div>

              <!-- 选项很多时才展示搜索框 -->
              <el-input
                v-if="shouldShowSearch"
                :model-value="search"
                maxlength="120"
                size="small"
                :aria-label="`搜索${label || field}的候选值`"
                placeholder="搜索候选值..."
                clearable
                @update:model-value="changeSearch"
              />

              <div class="list-table-filter__values">
                <el-checkbox
                  :model-value="isAll"
                  :indeterminate="checkedCount > 0 && !isAll"
                  :disabled="!matching.length"
                  @change="toggleAll($event === true)"
                >{{ search.trim() ? '全选搜索结果' : '全选' }}</el-checkbox>
                <el-checkbox
                  v-for="entry in matching.slice(0, limit)"
                  :key="entry.key"
                  :model-value="isChecked(entry.key)"
                  :title="entry.label"
                  @change="toggleValues([entry.key], $event === true)"
                >{{ entry.label }}</el-checkbox>
                <div v-if="!matching.length" class="list-table-filter__message">无匹配项</div>
                <el-button v-if="matching.length > limit" link type="primary" size="small" @click="limit += 100">显示更多</el-button>
              </div>

              <div class="list-table-filter__actions">
                <el-button size="small" @click="open = false">取消</el-button>
                <el-button native-type="submit" type="primary" size="small" :disabled="!canApply">确定</el-button>
              </div>
            </form>
          </el-popover>
        </span>
      </span>
    </template>
    <template v-if="$slots.default" #default="scope"><slot v-bind="scope" /></template>
  </el-table-column>
</template>

<style scoped>
.list-table-heading { display: flex; align-items: center; gap: 4px; width: 100%; min-width: 0; white-space: nowrap; }
.list-table-heading__label { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.list-table-tools { display: inline-flex; align-items: center; gap: 2px; flex: none; margin-left: auto; }
.list-table-sort { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; width: 14px; }
.list-table-sort__btn {
  display: grid; place-items: center; width: 14px; height: 10px; padding: 0; line-height: 1;
  border: 0; border-radius: 2px; background: transparent; color: var(--el-text-color-placeholder); cursor: pointer;
}
.list-table-sort__btn .el-icon { font-size: 10px; }
.list-table-sort__btn:hover { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.list-table-sort__btn--active { color: var(--el-color-primary); }
.list-table-filter-btn {
  display: inline-grid; place-items: center; width: 18px; height: 18px; padding: 0;
  border: 1px solid transparent; border-radius: 3px; background: transparent;
  color: var(--el-text-color-placeholder); cursor: pointer;
}
.list-table-filter-btn .el-icon { font-size: 12px; }
.list-table-filter-btn:hover { color: var(--el-color-primary); background: var(--el-color-primary-light-9); }
.list-table-filter-btn--active { color: var(--el-color-primary); background: var(--el-color-primary-light-9); border-color: var(--el-color-primary-light-7); }

.list-table-filter { display: grid; gap: 8px; }
.list-table-filter__head { display: flex; align-items: center; justify-content: space-between; padding-bottom: 2px; border-bottom: 1px solid var(--el-border-color-lighter); }
.list-table-filter__title { font-weight: 600; font-size: 13px; color: var(--el-text-color-primary); }
.list-table-filter__values {
  display: grid; align-content: start; min-height: 60px; max-height: min(220px, 32vh); overflow: auto;
  padding: 2px 6px; border: 1px solid var(--el-border-color-light); border-radius: 4px;
}
.list-table-filter__values :deep(.el-checkbox) { margin-right: 0; min-width: 0; }
.list-table-filter__values :deep(.el-checkbox__label) { overflow: hidden; text-overflow: ellipsis; }
.list-table-filter__message { padding: 8px 0; color: var(--el-text-color-secondary); text-align: center; font-size: 12px; }
.list-table-filter__actions { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
</style>

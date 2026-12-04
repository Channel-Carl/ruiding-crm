<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  formatCurrencyAmount,
  type InventoryBacklogResponse,
  type UpdateInventoryFocusDecision,
} from '@ruiding/shared';
import {
  getInventoryBacklog,
  updateInventoryFocusDecision,
  updateInventoryFocusSettings,
} from '../../api/inventory';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import InventoryFocusDetails from './components/InventoryFocusDetails.vue';

type Item = InventoryBacklogResponse['items'][number];
const auth = useAuthStore();
const response = ref<InventoryBacklogResponse | null>(null);
const loading = ref(false);
const saving = ref(false);
const errorMessage = ref('');
const filter = ref<'selected' | 'all' | 'review'>('selected');
const search = ref('');
const page = ref(1);
const pageSize = 20;
const settingsOpen = ref(false);
const draftDays = ref(180);
const draftWan = ref(5);
let sequence = 0;
const canViewCost = computed(() => auth.isAdmin || auth.canView('procurement'));
const canEdit = computed(() => auth.canEdit('inventory') && canViewCost.value);
const items = computed(() => response.value?.items ?? []);
const selected = computed(() => items.value.filter((item) => item.focus.selected));
const reviewCount = computed(
  () => items.value.filter((item) => item.focus.status === 'review').length,
);
const minDays = computed(() => response.value?.summary.minAgingDays ?? 180);
const filtered = computed(() =>
  items.value.filter((item) => {
    if (filter.value === 'selected' && !item.focus.selected) return false;
    if (filter.value === 'review' && item.focus.status !== 'review') return false;
    const query = search.value.trim().toLocaleLowerCase();
    return (
      !query ||
      [item.brand, item.model, item.specification].some((text) =>
        text?.toLocaleLowerCase().includes(query),
      )
    );
  }),
);
const pageItems = computed(() =>
  filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);
const money = (value: number | null) => (value === null ? '未评估' : formatCurrencyAmount(value));
const selectedValue = computed(() =>
  selected.value.reduce((sum, item) => sum + (item.focus.knownAgedValueCents ?? 0), 0),
);
const selectedIncomplete = computed(() =>
  selected.value.some((item) => item.focus.unknownAgedCostQuantity > 0),
);
watch([filter, search], () => {
  page.value = 1;
});
watch(
  () => filtered.value.length,
  (count) => {
    page.value = Math.min(page.value, Math.max(1, Math.ceil(count / pageSize)));
  },
);

async function loadFacts() {
  const current = ++sequence;
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await getInventoryBacklog({ salesWindowMonths: 6, overdueAllocationDays: 60 });
    if (current === sequence) response.value = data;
  } catch (error) {
    if (current === sequence) {
      response.value = null;
      errorMessage.value = formatApiError(error, '清单读取失败，请重试');
    }
  } finally {
    if (current === sequence) loading.value = false;
  }
}
onMounted(() => {
  if (!canViewCost.value) filter.value = 'all';
  void loadFacts();
});
watch(
  () => auth.account?.id,
  () => {
    response.value = null;
    filter.value = canViewCost.value ? 'selected' : 'all';
    void loadFacts();
  },
);

function statusLabel(item: Item) {
  return {
    selected: '重点关注',
    unselected: '未纳入',
    review: '待核对 / 未评估',
    unavailable: '无可用库存',
  }[item.focus.status];
}

async function saveDecision(item: Item, decision: UpdateInventoryFocusDecision['decision']) {
  if (!response.value?.focusSettings || saving.value) return;
  if (decision === 'include' && (item.unallocatedDemandQuantity ?? 0) > 0) {
    try {
      await ElMessageBox.confirm(
        `该产品还有${item.unallocatedDemandQuantity}件未锁货合同需求，是否确认纳入重点关注？`,
        '提示',
        { confirmButtonText: '确认纳入', cancelButtonText: '取消', type: 'warning' },
      );
    } catch (error) {
      if (error === 'cancel' || error === 'close') return;
      throw error;
    }
  }
  saving.value = true;
  errorMessage.value = '';
  try {
    response.value = await updateInventoryFocusDecision(item.productId, {
      version: response.value!.focusSettings!.version,
      decision,
    });
    ElMessage.success('公司共用关注清单已保存');
  } catch (error) {
    errorMessage.value = formatApiError(error, '保存失败，请重新读取清单后再试');
  } finally {
    saving.value = false;
  }
}

function openSettings() {
  const settings = response.value?.focusSettings;
  if (!settings) return;
  draftDays.value = settings.minAgingDays;
  draftWan.value = settings.minKnownValueCents / 1_000_000;
  settingsOpen.value = true;
}
async function saveSettings() {
  const settings = response.value?.focusSettings;
  if (!settings || saving.value) return;
  const cents = Math.round(draftWan.value * 1_000_000);
  if (
    !Number.isInteger(draftDays.value) ||
    draftDays.value < 1 ||
    draftDays.value > 3650 ||
    !Number.isSafeInteger(cents) ||
    cents < 0 ||
    cents > 1_000_000_000_000
  ) {
    ElMessage.warning('请填写有效库龄和金额');
    return;
  }
  saving.value = true;
  errorMessage.value = '';
  try {
    response.value = await updateInventoryFocusSettings({
      version: settings.version,
      minAgingDays: draftDays.value,
      minKnownValueCents: cents,
    });
    settingsOpen.value = false;
    ElMessage.success('公司共用关注条件已保存');
  } catch (error) {
    errorMessage.value = formatApiError(error, '保存失败，请重新读取清单后再试');
  } finally {
    saving.value = false;
  }
}

function csvCell(value: unknown) {
  const text = String(value ?? '');
  // Keep names starting with spreadsheet formula characters as literal text.
  return `"${(/^[\s]*[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
}
function exportCsv() {
  if (!response.value || errorMessage.value) return;
  const header = [
    '关注状态',
    '选择方式',
    '品牌',
    '型号',
    '规格',
    `≥${minDays.value}天可用数量`,
    '总可用数量',
    '超龄已知成本(元)',
    '超龄成本待补数量',
    '最长可用库龄(天)',
    '未锁货合同需求',
    '关注原因',
    '必要提醒',
  ];
  const shown = (focusTable.value?.getTransformedRows() as typeof filtered.value | undefined) ?? filtered.value;
  const rows = shown.map((item) => [
    statusLabel(item),
    item.focus.decision === 'auto' ? '自动筛选' : '人工选择',
    item.brand,
    item.model,
    item.specification,
    item.focus.agedAvailableQuantity,
    item.availableQuantity,
    item.focus.knownAgedValueCents === null ? '' : item.focus.knownAgedValueCents / 100,
    item.focus.unknownAgedCostQuantity,
    item.issues.some((issue) => issue.includes('入库日期')) ? '日期待核对' : item.longestAgingDays,
    item.unallocatedDemandQuantity ?? '待核对',
    item.focus.reasons.join('；'),
    item.focus.warnings.join('；'),
  ]);
  const content = `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `库存重点关注_${response.value.summary.asOfDate}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const tableViewActive = ref(false);
const focusTable = ref<InstanceType<typeof ListTable>>();
</script>

<template>
  <div class="focus-page">
    <header class="page-header">
      <div>
        <h1>库存重点获客清单</h1>
        <p>筛选长库龄或高成本库存，制定去化与获客计划。</p>
      </div>
      <div class="header-actions">
        <el-button :disabled="loading || saving" @click="loadFacts">刷新</el-button>
        <el-button
          :disabled="!response || !filtered.length || !!errorMessage || loading || saving"
          @click="exportCsv"
          >导出当前清单</el-button
        >
        <el-button
          v-if="canEdit"
          :disabled="!response || loading || saving || !!errorMessage"
          @click="openSettings"
          >关注条件</el-button
        >
      </div>
    </header>
    <el-alert v-if="errorMessage" type="error" :closable="false" show-icon>
      <template #title
        >{{ errorMessage
        }}<el-button link type="danger" :disabled="loading || saving" @click="loadFacts"
          >重新读取</el-button
        ></template
      >
    </el-alert>
    <el-alert
      v-if="!canViewCost"
      title="当前账号无采购成本查看权限，仅展示数量、库龄及合同需求。"
      type="info"
      :closable="false"
      show-icon
    />
    <template v-if="response">
      <div class="summary-strip">
        <span v-if="canViewCost"
          >重点关注 <strong>{{ selected.length }}</strong> 个产品</span
        >
        <span v-if="canViewCost"
          >其中超龄已知成本 <strong>{{ money(selectedValue) }}</strong
          ><small v-if="selectedIncomplete">（另有成本待补）</small></span
        >
        <span
          >待核对 / 未评估 <strong>{{ reviewCount }}</strong> 个产品</span
        >
        <span class="as-of">截至 {{ response.summary.asOfDate }}</span>
      </div>
      <p v-if="response.focusSettings" class="scope-note">
        自动关注规则：可用库存库龄达到 {{ minDays }} 天且已知成本不少于
        {{ money(response.focusSettings.minKnownValueCents) }}。
      </p>
      <section class="list-panel" aria-label="库存关注清单">
        <div class="filter-row">
          <el-radio-group v-model="filter" :disabled="loading || saving" aria-label="清单范围">
            <el-radio-button v-if="canViewCost" value="selected">重点关注</el-radio-button>
            <el-radio-button value="all">全部库存</el-radio-button>
            <el-radio-button value="review">待核对 / 未评估</el-radio-button>
          </el-radio-group>
          <el-input
            v-model="search"
            clearable
            placeholder="搜索品牌、型号、规格"
            aria-label="搜索品牌、型号、规格"
            class="search-input"
          />
          <span class="result-count">{{ filtered.length }} 个产品</span>
        </div>
        <ListTable
          ref="focusTable"
          table-id="inventory-aging"
          @update:active="tableViewActive = $event"
          :page-size="pageSize"
          :all-rows="filtered"
          v-loading="loading || saving"
          :data="pageItems"
          row-key="productId"
          stripe
          empty-text="当前清单为空，可切换全部库存查看或调整关注条件"
        >
          <el-table-column type="expand" width="44"
            ><template #default="{ row }"
              ><InventoryFocusDetails
                :item="row"
                :can-view-cost="canViewCost"
                :min-days="minDays" /></template
          ></el-table-column>
          <ListTableColumn
            field="status"
            :value="(row) => [statusLabel(row), row.focus.decision === 'include' ? '人工纳入' : row.focus.decision === 'exclude' ? '人工取消' : '']" label="关注状态" width="145"
            ><template #default="{ row }">
              <el-tag
                :type="
                  row.focus.selected ? 'warning' : row.focus.status === 'review' ? 'danger' : 'info'
                "
                effect="plain"
                >{{ statusLabel(row) }}</el-tag
              >
              <small v-if="row.focus.decision !== 'auto'">{{
                row.focus.decision === 'include' ? '人工纳入' : '人工取消'
              }}</small>
            </template></ListTableColumn
          >
          <ListTableColumn
            field="product"
            :value="(row) => [row.brand, row.model, row.specification]" label="品牌 / 型号 / 规格" min-width="210"
            ><template #default="{ row }"
              ><strong>{{ row.brand }} / {{ row.model }}</strong
              ><small>{{
                row.specification || '未填写规格，匹配商机时请核实配置'
              }}</small></template
            ></ListTableColumn
          >
          <ListTableColumn
            field="available"
            :value="(row) => row.focus.agedAvailableQuantity" :label="`≥${minDays}天可用数`" width="125" align="right"
            ><template #default="{ row }"
              ><strong>{{ row.focus.agedAvailableQuantity }}</strong
              ><small>总可用 {{ row.availableQuantity }}</small></template
            ></ListTableColumn
          >
          <ListTableColumn
            field="cost"
            :value="(row) => row.focus.knownAgedValueCents / 100" v-if="canViewCost" label="超龄已知成本" width="150" align="right"
            ><template #default="{ row }"
              ><strong>{{ money(row.focus.knownAgedValueCents) }}</strong
              ><small v-if="row.focus.unknownAgedCostQuantity"
                >另 {{ row.focus.unknownAgedCostQuantity }} 件成本待补</small
              ></template
            ></ListTableColumn
          >
          <ListTableColumn
            field="longestAgingDays" label="最长可用库龄" width="130" align="right"
            ><template #default="{ row }">{{
              row.availableQuantity === 0
                ? '无可用库存'
                : row.issues.some((issue: string) => issue.includes('入库日期'))
                  ? '日期待核对'
                  : `${row.longestAgingDays} 天`
            }}</template></ListTableColumn
          >
          <ListTableColumn
            field="reasons"
            :value="(row) => [row.focus.reasons, row.focus.warnings]" label="关注原因 / 必要提醒" min-width="290"
            ><template #default="{ row }"
              ><div>{{ row.focus.reasons.join('；') }}</div>
              <small v-for="warning in row.focus.warnings" :key="warning" class="warning-text">{{
                warning
              }}</small></template
            ></ListTableColumn
          >
          <el-table-column v-if="canEdit" label="调整关注" width="185"
            ><template #default="{ row }">
              <el-button
                v-if="row.focus.selected"
                link
                type="primary"
                :disabled="saving || loading || !!errorMessage"
                @click="saveDecision(row, 'exclude')"
                >取消关注</el-button
              >
              <el-button
                v-else
                link
                type="primary"
                :disabled="
                  saving ||
                  loading ||
                  !!errorMessage ||
                  row.availableQuantity === 0 ||
                  row.issues.length > 0 ||
                  row.unallocatedDemandQuantity === null
                "
                @click="saveDecision(row, 'include')"
                >纳入关注</el-button
              >
              <el-button
                v-if="row.focus.decision !== 'auto'"
                link
                :disabled="saving || loading || !!errorMessage"
                @click="saveDecision(row, 'auto')"
                >恢复自动</el-button
              >
            </template></el-table-column
          >
        </ListTable>
        <el-pagination
          v-if="!tableViewActive"
          v-model:current-page="page"
          :page-size="pageSize"
          :total="filtered.length"
          layout="prev, pager, next"
          :disabled="loading || saving"
          class="pagination"
        />
      </section>
    </template>
    <div
      v-else-if="loading"
      v-loading="true"
      class="initial-loading"
      aria-label="正在读取库存清单"
    />
    <el-dialog
      v-model="settingsOpen"
      title="公司共用关注条件"
      width="min(520px, calc(100vw - 32px))"
      :close-on-click-modal="!saving"
      :show-close="!saving"
      :close-on-press-escape="!saving"
    >
      <p class="dialog-note">
        只计算达到库龄门槛的可用库存成本。保存后所有人和后续获客都使用同一条件，保留人工选择。
      </p>
      <el-form label-position="top">
        <el-form-item label="关注库龄（天）"
          ><el-input-number
            v-model="draftDays"
            :min="1"
            :max="3650"
            :precision="0"
            :disabled="saving"
            aria-label="关注库龄（天）"
        /></el-form-item>
        <el-form-item label="超龄已知成本门槛（万元）"
          ><el-input-number
            v-model="draftWan"
            :min="0"
            :max="1000000"
            :precision="4"
            :disabled="saving"
            aria-label="超龄已知成本门槛（万元）"
        /></el-form-item>
      </el-form>
      <p v-if="errorMessage" role="alert" class="warning-text">
        {{ errorMessage }}。关闭后重新读取，再保存。
      </p>
      <template #footer
        ><el-button :disabled="saving" @click="settingsOpen = false">取消</el-button
        ><el-button
          type="primary"
          :loading="saving"
          :disabled="!!errorMessage"
          @click="saveSettings"
          >保存共用条件</el-button
        ></template
      >
    </el-dialog>
  </div>
</template>

<style scoped>
.focus-page {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.page-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
}
h1 {
  margin: 0;
  font-size: 20px;
  color: var(--rd-ink);
}
.page-header p,
.scope-note,
.dialog-note {
  color: var(--el-text-color-secondary);
  line-height: 1.6;
  margin: 8px 0 0;
}
.header-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  flex-shrink: 0;
}
.header-actions .el-button + .el-button {
  margin-left: 0;
}
.summary-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 12px 24px;
  padding: 14px 0;
  border-block: 1px solid var(--el-border-color-light);
  font-variant-numeric: tabular-nums;
}
.summary-strip strong {
  font-weight: 600;
}
.as-of {
  margin-left: auto;
  color: var(--el-text-color-secondary);
}
.scope-note {
  margin: 0;
  font-size: 13px;
}
.list-panel {
  min-width: 0;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-light);
  border-radius: 6px;
}
.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px;
  padding: 14px;
}
.search-input {
  width: 260px;
}
.result-count {
  color: var(--el-text-color-secondary);
  margin-left: auto;
}
small {
  display: block;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
  line-height: 1.5;
}
.summary-strip small {
  display: inline;
}
.warning-text {
  color: var(--el-color-danger-dark-2);
}
.pagination {
  justify-content: flex-end;
  padding: 14px;
}
.initial-loading {
  min-height: 240px;
}
@media (max-width: 700px) {
  .page-header {
    flex-direction: column;
  }
  .header-actions {
    width: 100%;
  }
  .as-of {
    margin-left: 0;
  }
  .filter-row {
    padding: 12px;
  }
  .filter-row :deep(.el-radio-button__inner) {
    padding: 8px 10px;
  }
  .search-input {
    width: 100%;
  }
}
</style>

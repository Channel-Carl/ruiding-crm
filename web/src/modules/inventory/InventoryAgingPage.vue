<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  summarizeInventoryAging,
  type InventoryBacklogFactItem,
  type InventoryBacklogResponse,
} from '@ruiding/shared';
import { getInventoryBacklog } from '../../api/inventory';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import InventoryAgingConfigDialog from './components/InventoryAgingConfigDialog.vue';
import {
  classifyInventoryBacklog,
  loadInventoryBacklogConfig,
  saveInventoryBacklogConfig,
  type InventoryBacklogClassification,
  type InventoryBacklogConfig,
} from './utils/inventory-classification';

type AnalyzedItem = InventoryBacklogFactItem & { classification: InventoryBacklogClassification };
type UrgencyFilter = 'all' | InventoryBacklogClassification['urgency'];

const auth = useAuthStore();
const loading = ref(false);
const errorMessage = ref('');
const response = ref<InventoryBacklogResponse | null>(null);
const config = ref<InventoryBacklogConfig>(loadInventoryBacklogConfig(auth.account?.id));
const configOpen = ref(false);
const urgencyFilter = ref<UrgencyFilter>('all');
const zeroSalesOnly = ref(false);
const overdueOnly = ref(false);
const deliveryOverdueOnly = ref(false);
const brandFilter = ref('');
let loadSequence = 0;

const canViewCost = computed(() => auth.isAdmin || auth.canView('procurement'));

watch(
  () => auth.account?.id,
  (accountId) => {
    config.value = loadInventoryBacklogConfig(accountId);
  },
);

async function loadFacts() {
  const sequence = ++loadSequence;
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await getInventoryBacklog({
      salesWindowMonths: config.value.salesWindowMonths,
      overdueAllocationDays: config.value.overdueAllocationDays,
    });
    if (sequence === loadSequence) response.value = data;
  } catch (error) {
    if (sequence === loadSequence) {
      errorMessage.value = formatApiError(error, '库存积压事实读取失败，请重试');
    }
  } finally {
    if (sequence === loadSequence) loading.value = false;
  }
}

onMounted(loadFacts);

const analyzedItems = computed<AnalyzedItem[]>(() =>
  (response.value?.items ?? []).map((item) => ({
    ...item,
    classification: classifyInventoryBacklog(item, config.value),
  })),
);

const brands = computed(() =>
  [...new Set(analyzedItems.value.map((item) => item.brand))].sort((a, b) =>
    a.localeCompare(b, 'zh-CN'),
  ),
);

const filteredItems = computed(() =>
  analyzedItems.value.filter((item) => {
    if (urgencyFilter.value !== 'all' && item.classification.urgency !== urgencyFilter.value) {
      return false;
    }
    if (zeroSalesOnly.value && !item.classification.motionSignals.includes('zero')) return false;
    if (overdueOnly.value && !item.classification.longLocked) return false;
    if (deliveryOverdueOnly.value && item.overduePendingQuantity === 0) return false;
    if (brandFilter.value && item.brand !== brandFilter.value) return false;
    return true;
  }),
);

function itemsAt(level: InventoryBacklogClassification['urgency']) {
  return analyzedItems.value.filter((item) => item.classification.urgency === level);
}

function knownValue(items: AnalyzedItem[], field: 'risk' | 'locked') {
  if (!canViewCost.value) return null;
  const values = items.map((item) =>
    field === 'risk' ? item.classification.riskKnownValueCents : item.knownLongLockedValueCents,
  );
  return values.some((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + value!, 0);
}
const p0Items = computed(() => itemsAt('P0'));
const p1Items = computed(() => itemsAt('P1'));
const delayedItems = computed(() =>
  analyzedItems.value.filter((item) => item.classification.longLocked),
);
const delayedContractCount = computed(() => response.value?.summary.longLockedContractCount ?? 0);
const systemTargetIds = computed(() => new Set(response.value?.systemTargets?.productIds ?? []));
const ageRanges = computed(() => [
  {
    min: 0,
    max: config.value.attentionAgingDays,
    label: `0–${config.value.attentionAgingDays - 1}天`,
  },
  {
    min: config.value.attentionAgingDays,
    max: config.value.warningAgingDays,
    label: `${config.value.attentionAgingDays}–${config.value.warningAgingDays - 1}天`,
  },
  {
    min: config.value.warningAgingDays,
    max: config.value.deadAgingDays,
    label: `${config.value.warningAgingDays}–${config.value.deadAgingDays - 1}天`,
  },
  { min: config.value.deadAgingDays, max: Infinity, label: `≥${config.value.deadAgingDays}天` },
]);
function pendingDemands(item: AnalyzedItem) {
  return item.demands.filter((line) => line.pendingQuantity > 0 || line.allocatedQuantity > 0);
}
function ageBreakdown(item: AnalyzedItem) {
  return ageRanges.value
    .filter((range) => range.min < range.max)
    .map((range) => ({
      ...range,
      ...summarizeInventoryAging(item.details, range.min, range.max),
    }));
}

const brandMeters = computed(() => {
  if (!canViewCost.value) return [];
  const values = new Map<string, number>();
  for (const item of filteredItems.value) {
    const value = item.classification.riskKnownValueCents ?? 0;
    if (value <= 0) continue;
    values.set(item.brand, (values.get(item.brand) ?? 0) + value);
  }
  const sorted = [...values.entries()].sort((left, right) => right[1] - left[1]);
  const top = sorted.slice(0, 5);
  const other = sorted.slice(5).reduce((sum, [, value]) => sum + value, 0);
  if (other > 0) top.push(['其他', other]);
  const total = top.reduce((sum, [, value]) => sum + value, 0);
  return top.map(([brand, value], index) => ({
    brand,
    value,
    percentage: total > 0 ? (value / total) * 100 : 0,
    color: ['#315c8c', '#c7683a', '#5f7b66', '#a8843d', '#7b668e', '#9aa2aa'][index]!,
  }));
});

function money(value: number | null) {
  if (value === null) return '--';
  return `¥${(value / 100).toLocaleString('zh-CN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;
}

function percent(value: number) {
  return `${(value * 100).toLocaleString('zh-CN', { maximumFractionDigits: 1 })}%`;
}

function urgencyType(level: InventoryBacklogClassification['urgency']) {
  return level === 'P0'
    ? 'danger'
    : level === 'P1'
      ? 'warning'
      : level === 'P2'
        ? 'info'
        : 'success';
}

function applyConfig(next: InventoryBacklogConfig) {
  const reload =
    next.salesWindowMonths !== config.value.salesWindowMonths ||
    next.overdueAllocationDays !== config.value.overdueAllocationDays;
  config.value = next;
  saveInventoryBacklogConfig(auth.account?.id, next);
  if (reload) void loadFacts();
  ElMessage.success('库存积压规则已保存');
}

function csvCell(value: unknown) {
  const text = String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

function exportCsv() {
  const headers = [
    '去化定位',
    '品牌',
    '型号',
    '规格',
    '库存形态',
    '可用库存',
    '当前锁库',
    '长期锁库',
    '已知可用货值(元)',
    '成本待补数量',
    '最长库龄(天)',
    '达到当前库龄档位数量',
    '达到当前库龄档位占比',
    `近${config.value.salesWindowMonths}月出库`,
    '活合同待发',
    '有效现货占供',
    '未占供合同需求',
    '潜在覆盖数量',
    '暂无合同支持数量',
    '约定交期逾期待发',
    '交期未填待发',
    '定位范围已知货值(元)',
    '定位范围成本待补',
    '数据待核对',
    '原子标签',
    '行动说明',
  ];
  const lines = filteredItems.value.map((item) => [
    item.classification.urgencyName,
    item.brand,
    item.model,
    item.specification ?? '',
    item.inventoryMode === 'serial' ? '序列号管理' : '数量批次',
    item.availableQuantity,
    item.allocatedQuantity,
    item.longLockedQuantity,
    item.knownAvailableValueCents === null ? '' : item.knownAvailableValueCents / 100,
    item.unknownCostQuantity,
    item.longestAgingDays,
    item.classification.agingBandAvailableQuantity,
    percent(item.classification.agingBandAvailableRatio),
    item.recentShippedQuantity,
    item.activeContractPendingQuantity,
    item.effectiveAllocatedQuantity,
    item.unallocatedDemandQuantity,
    item.potentialCoveredQuantity,
    item.unsupportedAvailableQuantity,
    item.overduePendingQuantity,
    item.missingDeliveryDateQuantity,
    item.classification.riskKnownValueCents === null
      ? ''
      : item.classification.riskKnownValueCents / 100,
    item.classification.riskUnknownCostQuantity,
    item.issues.join('；'),
    item.classification.tags.join('；'),
    item.classification.action,
  ]);
  const content = `\uFEFF${[headers, ...lines].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `库存积压分析_${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="aging-page">
    <header class="page-header">
      <div>
        <p class="eyebrow">库存去化 · 获客靶向</p>
        <h1>库存积压分析</h1>
        <p class="page-description">
          按真实剩余实物/批次计算超龄资金；合同未占供需求、长期锁库和约定交期逾期分别展示。
        </p>
      </div>
      <div class="header-actions">
        <el-button :disabled="filteredItems.length === 0" @click="exportCsv"
          >导出当前清单</el-button
        >
        <el-button type="primary" @click="configOpen = true">规则设置</el-button>
      </div>
    </header>

    <el-alert v-if="errorMessage" type="error" :closable="false" show-icon>
      <template #title>
        {{ errorMessage }}
        <el-button link type="danger" @click="loadFacts">重新读取</el-button>
      </template>
    </el-alert>
    <el-alert
      v-else-if="!canViewCost"
      type="info"
      :closable="false"
      show-icon
      title="当前账号没有采购查看权限，资金优先级未评估；金额不返回，库龄、数量和需求仍可查看。"
    />

    <p class="page-description">
      资金按台账入库成本计算。个人规则保留在本机；已保存的设置未被覆盖，可在规则设置中主动恢复新版默认。
    </p>
    <p v-if="response?.systemTargets" class="page-description">
      系统搜索种子：近{{ response.systemTargets.salesWindowMonths }}月零交付、≥{{
        response.systemTargets.selectionBasis.minAgingDays
      }}天自由已知货值≥{{
        response.systemTargets.selectionBasis.minKnownValueCents / 1_000_000
      }}万元、无未占供合同需求且数据无异常。入选不代表已执行获客。
    </p>
    <section v-loading="loading" class="kpi-grid">
      <article class="kpi-card neutral">
        <span>自由在库沉淀</span>
        <strong>{{ money(response?.summary.totalKnownAvailableValueCents ?? null) }}</strong>
        <small>
          {{ response?.summary.totalSKUCount ?? 0 }} 个型号
          <template v-if="response && !response.summary.costComplete"> · *仅含已知成本</template>
        </small>
      </article>
      <article class="kpi-card danger" @click="urgencyFilter = 'P0'">
        <span>P0 获客特急</span>
        <strong>{{ money(knownValue(p0Items, 'risk')) }}</strong>
        <small>{{ p0Items.length }} 个型号 · 点击筛选</small>
      </article>
      <article class="kpi-card warning" @click="urgencyFilter = 'P1'">
        <span>P1 重点去化</span>
        <strong>{{ money(knownValue(p1Items, 'risk')) }}</strong>
        <small>{{ p1Items.length }} 个型号 · 点击筛选</small>
      </article>
      <article class="kpi-card locked" @click="overdueOnly = true">
        <span>长期锁库</span>
        <strong>{{ money(knownValue(delayedItems, 'locked')) }}</strong>
        <small
          >{{ delayedContractCount }} 笔合同 · {{ delayedItems.length }} 个型号
          <template v-if="delayedItems.some((item) => !item.longLockedCostComplete)">
            · 成本不完整或待核对</template
          >
          <br />约定交期逾期
          {{ response?.summary.overdueContractCount ?? 0 }} 笔（仅当前库存型号）</small
        >
      </article>
    </section>

    <section class="brand-panel">
      <div class="section-title-row">
        <div>
          <h2>品牌资金沉淀透视</h2>
          <p>按当前定位所涉及的超龄自由货值汇总；总自由货值另列，不用新品金额抬高老货资金。</p>
        </div>
        <span
          v-if="filteredItems.some((item) => item.classification.riskUnknownCostQuantity > 0)"
          class="cost-note"
          >部分库存成本待补</span
        >
      </div>
      <div v-if="brandMeters.length" class="brand-meter" aria-label="品牌已知货值占比">
        <div
          v-for="item in brandMeters"
          :key="item.brand"
          class="meter-segment"
          :style="{ width: `${item.percentage}%`, backgroundColor: item.color }"
          :title="`${item.brand} ${item.percentage.toFixed(1)}%`"
        />
      </div>
      <div v-if="brandMeters.length" class="brand-legend">
        <span v-for="item in brandMeters" :key="item.brand">
          <i :style="{ backgroundColor: item.color }" />
          {{ item.brand }} {{ item.percentage.toFixed(1) }}%
        </span>
      </div>
      <el-empty v-else :image-size="48" description="当前筛选下没有可展示的已知成本货值" />
    </section>

    <section class="list-panel">
      <div class="filter-row">
        <el-radio-group v-model="urgencyFilter" size="small">
          <el-radio-button value="all">全部</el-radio-button>
          <el-radio-button value="P0">P0 特急</el-radio-button>
          <el-radio-button value="P1">P1 重点</el-radio-button>
          <el-radio-button value="P2">P2 常规</el-radio-button>
          <el-radio-button value="normal">观察/正常</el-radio-button>
          <el-radio-button value="unassessed">未评估/待核对</el-radio-button>
          <el-radio-button value="unavailable">无自由库存</el-radio-button>
        </el-radio-group>
        <el-checkbox v-model="zeroSalesOnly" label="窗口内零交付" />
        <el-checkbox v-model="overdueOnly" label="长期锁库" />
        <el-checkbox v-model="deliveryOverdueOnly" label="约定交期逾期" />
        <el-select
          v-model="brandFilter"
          clearable
          filterable
          placeholder="全部品牌"
          class="brand-select"
        >
          <el-option v-for="brand in brands" :key="brand" :label="brand" :value="brand" />
        </el-select>
        <span class="result-count">{{ filteredItems.length }} 个型号</span>
      </div>

      <el-table
        v-loading="loading"
        :data="filteredItems"
        row-key="productId"
        stripe
        empty-text="没有符合当前规则的库存"
      >
        <el-table-column type="expand" width="44">
          <template #default="{ row }">
            <div class="detail-wrap">
              <p class="action-guide"><strong>行动建议：</strong>{{ row.classification.action }}</p>
              <el-alert
                v-if="row.issues.length"
                type="warning"
                :closable="false"
                :title="row.issues.join('；')"
              />
              <p>
                未锁需求只能说明同型号存在潜在客户需求，不能认定某台设备或某个老批次已被覆盖。远期交期不代表近期能发货。
              </p>
              <el-table :data="ageBreakdown(row)" size="small" border>
                <el-table-column prop="label" label="自由库存库龄区间" />
                <el-table-column prop="quantity" label="数量" />
                <el-table-column label="总自由已知货值"
                  ><template #default="scope">{{
                    canViewCost ? money(scope.row.knownValueCents) : '--'
                  }}</template></el-table-column
                >
                <el-table-column prop="unknownCostQuantity" label="成本待补数量" />
              </el-table>
              <p>约定交期与合同待发</p>
              <el-table
                :data="pendingDemands(row)"
                size="small"
                border
                empty-text="无有效合同待发需求"
              >
                <el-table-column prop="contractNo" label="合同号" />
                <el-table-column prop="pendingQuantity" label="待发" />
                <el-table-column prop="allocatedQuantity" label="当前占供" />
                <el-table-column label="尚未占供"
                  ><template #default="scope">{{
                    scope.row.unallocatedQuantity ?? '待核对'
                  }}</template></el-table-column
                >
                <el-table-column label="约定交货日"
                  ><template #default="scope">{{
                    scope.row.requiredDeliveryDate || '未填写，逾期未知'
                  }}</template></el-table-column
                >
                <el-table-column label="交期"
                  ><template #default="scope">{{
                    scope.row.overdue === null
                      ? '未知'
                      : scope.row.overdue && scope.row.pendingQuantity > 0
                        ? '逾期待发'
                        : '未逾期'
                  }}</template></el-table-column
                >
              </el-table>
              <p>实际库存明细</p>
              <el-table :data="row.details" size="small" border>
                <el-table-column label="形态" width="90">
                  <template #default="scope">{{
                    scope.row.kind === 'serial' ? '序列号' : '批次'
                  }}</template>
                </el-table-column>
                <el-table-column prop="referenceNo" label="序列号 / 批次号" min-width="150" />
                <el-table-column prop="inboundDate" label="入库日" width="112" />
                <el-table-column prop="agingDays" label="库龄" width="82" align="right">
                  <template #default="scope">{{
                    scope.row.agingDays === null ? '日期待核对' : `${scope.row.agingDays} 天`
                  }}</template>
                </el-table-column>
                <el-table-column prop="availableQuantity" label="可用" width="75" align="right" />
                <el-table-column prop="allocatedQuantity" label="锁库" width="75" align="right" />
                <el-table-column
                  prop="longLockedQuantity"
                  label="长期锁库"
                  width="75"
                  align="right"
                />
                <el-table-column v-if="canViewCost" label="单件成本" width="120" align="right">
                  <template #default="scope">{{ money(scope.row.unitCostCents) }}</template>
                </el-table-column>
                <el-table-column label="锁库合同" min-width="220">
                  <template #default="scope">
                    <span v-if="scope.row.allocations.length === 0">--</span>
                    <div v-else class="allocation-list">
                      <span v-for="allocation in scope.row.allocations" :key="allocation.id">
                        {{ allocation.contractNo }} × {{ allocation.allocatedQuantity }}
                        <b v-if="allocation.longLocked">长期锁库</b>
                        <b v-if="!allocation.validDemand">占供待核对</b>
                      </span>
                    </div>
                  </template>
                </el-table-column>
              </el-table>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="去化定位" width="130" fixed="left">
          <template #default="{ row }">
            <el-tooltip :content="row.classification.action" placement="top">
              <el-tag :type="urgencyType(row.classification.urgency)" effect="dark">
                {{ row.classification.urgencyName }}
              </el-tag>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column label="品牌 / 型号 / 规格" min-width="220">
          <template #default="{ row }">
            <div class="product-cell">
              <strong>{{ row.brand }} / {{ row.model }}</strong>
              <span>{{ row.specification || '未填写规格' }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="可用库存" width="100" align="right">
          <template #default="{ row }">{{ row.availableQuantity }}</template>
        </el-table-column>
        <el-table-column label="总自由已知货值" width="130" align="right">
          <template #default="{ row }">
            <strong>{{ money(row.knownAvailableValueCents) }}</strong>
            <small v-if="row.unknownCostQuantity > 0" class="missing-cost"
              >{{ row.unknownCostQuantity }} 件待补成本</small
            >
          </template>
        </el-table-column>
        <el-table-column label="定位范围超龄货值" width="155" align="right">
          <template #default="{ row }">
            <strong>{{ money(row.classification.riskKnownValueCents) }}</strong>
            <small>{{ row.classification.riskQuantity }} 件；按该定位库龄条件计算</small>
            <small v-if="row.classification.riskUnknownCostQuantity > 0"
              >另{{ row.classification.riskUnknownCostQuantity }}件成本待补</small
            >
          </template>
        </el-table-column>
        <el-table-column label="库龄 / 同档占比" width="145" align="right">
          <template #default="{ row }">
            <div class="aging-cell">
              <strong>最长 {{ row.longestAgingDays }} 天</strong>
              <small v-if="row.classification.agingBand !== 'normal'">
                达到该档 {{ row.classification.agingBandAvailableQuantity }} /
                {{ row.availableQuantity }} （{{
                  percent(row.classification.agingBandAvailableRatio)
                }}）；{{ money(row.classification.agingBandKnownValueCents) }}
              </small>
            </div>
          </template>
        </el-table-column>
        <el-table-column :label="`近${config.salesWindowMonths}月交付`" width="110" align="right">
          <template #default="{ row }">{{ row.recentShippedQuantity }}</template>
        </el-table-column>
        <el-table-column label="合同需求" min-width="200">
          <template #default="{ row }">
            <div>
              总待发 {{ row.activeContractPendingQuantity }} / 有效现货占供
              {{ row.effectiveAllocatedQuantity ?? '待核对' }}
            </div>
            <div>未占供需求 {{ row.unallocatedDemandQuantity ?? '待核对' }}</div>
            <div>自由库存暂无合同支持 {{ row.unsupportedAvailableQuantity ?? '待核对' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="履约提醒" min-width="175">
          <template #default="{ row }">
            <div v-if="row.longLockedQuantity > 0">
              长期锁库 {{ row.longLockedQuantity }}；{{ money(row.knownLongLockedValueCents) }}
            </div>
            <div v-if="row.unknownLongLockedCostQuantity > 0">
              {{ row.unknownLongLockedCostQuantity }}件锁库成本待补
            </div>
            <el-tag v-if="row.overduePendingQuantity > 0" type="danger"
              >交期逾期待发 {{ row.overduePendingQuantity }}</el-tag
            >
            <div v-if="row.missingDeliveryDateQuantity > 0">
              {{ row.missingDeliveryDateQuantity }}件交期未填
            </div>
            <span v-if="row.longLockedQuantity === 0 && row.activeContractPendingQuantity === 0"
              >无合同待发</span
            >
          </template>
        </el-table-column>
        <el-table-column v-if="canViewCost" label="系统搜索种子" width="130">
          <template #default="{ row }">{{
            systemTargetIds.has(row.productId) ? '符合系统基线' : '未入选'
          }}</template>
        </el-table-column>
        <el-table-column label="原子标签" min-width="310">
          <template #default="{ row }">
            <div class="tag-list">
              <el-tag v-for="tag in row.classification.tags" :key="tag" size="small" effect="plain">
                {{ tag }}
              </el-tag>
            </div>
          </template>
        </el-table-column>
      </el-table>
    </section>

    <InventoryAgingConfigDialog v-model="configOpen" :config="config" @save="applyConfig" />
  </div>
</template>

<style scoped>
.aging-page {
  display: grid;
  gap: 18px;
  min-width: 0;
}
.page-header {
  display: flex;
  justify-content: space-between;
  gap: 24px;
  align-items: flex-start;
  min-width: 0;
}
.page-header > div:first-child {
  min-width: 0;
}
.eyebrow {
  margin: 0 0 6px;
  color: var(--el-color-primary);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.page-header h1 {
  margin: 0;
  color: var(--rd-ink);
  font-size: 28px;
}
.page-description {
  max-width: 760px;
  margin: 8px 0 0;
  color: var(--el-text-color-secondary);
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.header-actions {
  display: flex;
  gap: 10px;
  flex-shrink: 0;
}
.kpi-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  min-height: 118px;
}
.kpi-card {
  position: relative;
  overflow: hidden;
  display: grid;
  gap: 8px;
  padding: 18px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 14px;
  background: var(--el-bg-color);
  box-shadow: 0 5px 18px rgba(25, 42, 61, 0.05);
  cursor: default;
}
.kpi-card:not(.neutral) {
  cursor: pointer;
}
.kpi-card::before {
  content: '';
  position: absolute;
  inset: 0 auto 0 0;
  width: 4px;
  background: #7f8a93;
}
.kpi-card.danger::before {
  background: #c64747;
}
.kpi-card.warning::before {
  background: #c9822d;
}
.kpi-card.locked::before {
  background: #765b87;
}
.kpi-card span {
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.kpi-card strong {
  color: var(--rd-ink);
  font-size: clamp(20px, 2vw, 30px);
  font-variant-numeric: tabular-nums;
}
.kpi-card small {
  color: var(--el-text-color-secondary);
}
.brand-panel,
.list-panel {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 14px;
  background: var(--el-bg-color);
  padding: 18px;
  min-width: 0;
}
.list-panel {
  overflow: hidden;
}
.section-title-row {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
}
.section-title-row h2 {
  margin: 0;
  color: var(--rd-ink);
  font-size: 17px;
}
.section-title-row p {
  margin: 5px 0 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.cost-note {
  color: var(--el-color-warning);
  font-size: 12px;
}
.brand-meter {
  display: flex;
  width: 100%;
  height: 18px;
  margin-top: 18px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--el-fill-color-light);
}
.meter-segment {
  min-width: 2px;
  transition: width 0.25s ease;
}
.brand-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 20px;
  margin-top: 12px;
  font-size: 13px;
  color: var(--el-text-color-regular);
}
.brand-legend span {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.brand-legend i {
  width: 9px;
  height: 9px;
  border-radius: 50%;
}
.filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 18px;
  margin-bottom: 16px;
}
.brand-select {
  width: 180px;
}
.result-count {
  margin-left: auto;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}
.product-cell {
  display: grid;
  gap: 4px;
}
.product-cell span {
  color: var(--el-text-color-secondary);
  font-size: 12px;
}
.missing-cost {
  display: block;
  color: var(--el-color-warning);
  margin-top: 3px;
}
.aging-cell {
  display: grid;
  gap: 3px;
}
.aging-cell small {
  color: var(--el-text-color-secondary);
  line-height: 1.35;
}
.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.detail-wrap {
  padding: 12px 18px 18px 56px;
  background: var(--el-fill-color-lighter);
}
.action-guide {
  margin: 0 0 12px;
  color: var(--el-text-color-regular);
}
.allocation-list {
  display: grid;
  gap: 3px;
}
.allocation-list b {
  margin-left: 5px;
  color: var(--el-color-danger);
  font-weight: 600;
}
@media (max-width: 1100px) {
  .kpi-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 720px) {
  .page-header {
    display: grid;
  }
  .header-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    width: 100%;
  }
  .header-actions :deep(.el-button) {
    width: 100%;
    margin-left: 0;
  }
  .kpi-grid {
    grid-template-columns: 1fr;
  }
  .brand-panel,
  .list-panel {
    padding: 14px;
  }
  .filter-row {
    align-items: stretch;
  }
  .filter-row :deep(.el-radio-group) {
    flex-wrap: wrap;
  }
  .brand-select {
    width: 100%;
  }
  .result-count {
    margin-left: 0;
  }
  .detail-wrap {
    padding-left: 8px;
  }
}
</style>

<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: paymentColsAll,
  displayColumns: paymentColsDisplay,
  savePersonalConfig: savePaymentPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetPaymentDefault,
  saveAsSystemDefault: savePaymentSystem,
  isSavingSystem: isPaymentSavingSystem,
} = useListColumns('payment-list', getListDefaultColumns('payment-list'));
import { computed, ref, watch } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { Download, RefreshRight } from '@element-plus/icons-vue';
import type { ContractReceivablePublic } from '@ruiding/shared';
import { useRoute, useRouter } from 'vue-router';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';
import { getContractReceivableSummary, listContractReceivables } from '../../api/contract';
import { contentEmptyDescription, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useAuthStore } from '../../stores/auth';
import { contractReceivablesQuerySchema } from '@ruiding/shared';
import { yuan as formatYuan } from '../../utils/format';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const auth = useAuthStore();
const canViewContract = computed(() => auth.canView('contract'));
const canViewBuyer = computed(() => auth.canViewContractField('canViewBuyer'));
const canViewAmount = computed(() => auth.canViewContractField('canViewAmount'));
const canViewActualAmount = computed(() => auth.canViewContractField('canViewActualAmount'));
const canViewPaymentStatus = computed(
  () => auth.canViewContractField('canViewPaymentStatus') || auth.canView('payment'),
);
/** 应收、未收、回款进度都派生自合同金额，须与合同金额同权限；到款笔数等归回款权限。 */
const canViewReceivable = computed(() => canViewAmount.value && canViewPaymentStatus.value);
const thresholdDialog = ref(false);
const thresholdKey = computed(() => `crm:receivable-clues:${auth.account?.id}`);
const thresholds = ref({ planOverdueDays: 1, deliveredUnpaidDays: 60 });
const thresholdError = ref('');
function loadThresholds() {
  try {
    const stored = localStorage.getItem(thresholdKey.value);
    if (!stored) return;
    const parsed = contractReceivablesQuerySchema.safeParse(JSON.parse(stored));
    if (parsed.success)
      thresholds.value = {
        planOverdueDays: parsed.data.planOverdueDays,
        deliveredUnpaidDays: parsed.data.deliveredUnpaidDays,
      };
    else thresholdError.value = '保存的线索设置无效，请重新设置。';
  } catch {
    thresholdError.value = '保存的线索设置无法读取，请重新设置。';
  }
}
watch(
  thresholdKey,
  () => {
    thresholds.value = { planOverdueDays: 1, deliveredUnpaidDays: 60 };
    thresholdError.value = '';
    loadThresholds();
  },
  { immediate: true },
);
const draftThresholds = ref({ ...thresholds.value });
function saveThresholds() {
  const parsed = contractReceivablesQuerySchema.safeParse(draftThresholds.value);
  if (!parsed.success) {
    thresholdError.value = '请输入 1 至 3650 的整数天数。';
    return;
  }
  const next = {
    planOverdueDays: parsed.data.planOverdueDays,
    deliveredUnpaidDays: parsed.data.deliveredUnpaidDays,
  };
  try {
    localStorage.setItem(thresholdKey.value, JSON.stringify(next));
  } catch {
    thresholdError.value = '设置保存失败，请检查浏览器存储是否可用。';
    return;
  }
  thresholds.value = next;
  thresholdError.value = '';
  thresholdDialog.value = false;
}
const selectedCollectionPeriod = ref<'year' | 'month' | 'week'>('year');
const hoveredMonth = ref<string | null>(null);
const outstandingOnly = computed(
  () => canViewAmount.value && route.query.outstandingOnly === 'true',
);
const q = computed(() => String(route.query.q ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);
const view = computed(() => (outstandingOnly.value ? 'outstanding' : 'all'));
const collectionPeriod = computed(() =>
  summary.value?.collectionPeriods.find((period) => period.key === selectedCollectionPeriod.value),
);
const collectionRate = computed(() => {
  if (!canViewReceivable.value || !collectionPeriod.value?.dueCents) return 0;
  return Math.min(
    100,
    Math.round((collectionPeriod.value.receivedCents / collectionPeriod.value.dueCents) * 100),
  );
});
const progressBackground = computed(
  () => `conic-gradient(var(--collection-blue) ${collectionRate.value * 3.6}deg, #e8eef8 0deg)`,
);
const trendMaxCents = computed(() => {
  if (!canViewReceivable.value) {
    const actuals = summary.value?.months.map((month) => month.actualReceivedCents) ?? [0];
    return Math.max(1, ...actuals);
  }
  return Math.max(
    1,
    ...(summary.value?.months.flatMap((month) => [
      month.signedCents,
      month.receivedCents,
      month.actualReceivedCents,
    ]) ?? [0]),
  );
});
const actualReceivedLinePoints = computed(() =>
  (summary.value?.months ?? [])
    .map((month, index) => `${50 + index * 100},${lineY(month.actualReceivedCents)}`)
    .join(' '),
);

function selectView(next: 'all' | 'outstanding') {
  setQuery({ outstandingOnly: next === 'outstanding' ? 'true' : undefined, page: 1 });
}
function resetFilters() {
  setQuery({ q: undefined, outstandingOnly: undefined, page: undefined });
}
const listFilters = computed(() => ({
  ...thresholds.value,
  q: q.value || undefined,
  outstandingOnly: outstandingOnly.value ? 'true' : 'false',
  page: page.value,
  pageSize: 20,
}));
const ledger = useQuery({
  queryKey: computed(() => ['contracts', 'receivables', listFilters.value]),
  queryFn: ({ signal }) => listContractReceivables(listFilters.value, signal),
  placeholderData: keepPreviousData,
});
const summaryQuery = useQuery({
  queryKey: ['contracts', 'receivables-summary'],
  queryFn: ({ signal }) => getContractReceivableSummary(signal),
});
const rows = computed(() => ledger.data.value?.items ?? []);
const total = computed(() => ledger.data.value?.total ?? 0);
const summary = summaryQuery.data;
const loading = ledger.isPending;
const failure = computed(() => {
  const error = ledger.error.value ?? summaryQuery.error.value;
  return error
    ? parseContentLoadFailure(error, '无法加载应收货款')
    : { errorMessage: '', forbiddenEmpty: false };
});
const errorMessage = computed(() => failure.value.errorMessage);
const forbiddenEmpty = computed(() => failure.value.forbiddenEmpty);
const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => !ledger.isPending.value && !!ledger.data.value,
  table: listTableRef,
});
function yuan(cents: number): string {
  return formatYuan(cents, { minimumFractionDigits: 0 });
}
function compactYuan(cents: number): string {
  const value = cents / 100;
  return Math.abs(value) >= 10_000
    ? `${(value / 10_000).toFixed(value >= 100_000 ? 0 : 1)}万`
    : yuan(cents);
}
function monthLabel(month: string): string {
  return `${Number(month.slice(5))}月`;
}
function barScaleY(cents: number): number {
  return trendMaxCents.value ? Math.max(0, Math.min(1, cents / trendMaxCents.value)) : 0;
}
function lineY(cents: number): number {
  return Math.max(3, 73 - (cents / trendMaxCents.value) * 70);
}
function collectionPeriodLabel(key: 'year' | 'month' | 'week'): string {
  return { year: '本年', month: '本月', week: '本周' }[key];
}
function receivableStatus(row: ContractReceivablePublic): 'settled' | 'partial' | 'outstanding' {
  if (row.outstandingCents <= 0) return 'settled';
  return row.receivedTotalCents > 0 ? 'partial' : 'outstanding';
}
const STATUS_LABELS = { settled: '已收清', partial: '部分收款', outstanding: '未收款' } as const;
const COLLECTION_PERIODS = ['year', 'month', 'week'] as const;
function exportCurrentRows() {
  const headers = ['合同号', '标题'];
  if (canViewBuyer.value) headers.push('买方');
  if (canViewAmount.value) headers.push('合同金额（元）', '未收余额（元）');
  headers.push('已收金额（元）');
  if (canViewAmount.value)
    headers.push(
      '逾期期次与到期日',
      '逾期金额（元）',
      '逾期天数',
      '签收日期',
      '交付未收天数',
      '线索提示',
    );
  const csv = (value: unknown) => {
    const text = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = [
    headers.map(csv).join(','),
    ...rows.value.map((row) =>
      [
        row.contractNo,
        row.title,
        ...(canViewBuyer.value ? [row.buyerName] : []),
        ...(canViewAmount.value
          ? [(row.amountCents / 100).toFixed(2), (row.outstandingCents / 100).toFixed(2)]
          : []),
        (row.receivedTotalCents / 100).toFixed(2),
        ...(canViewAmount.value
          ? [
              row.clues?.overdueInstallments
                .map(
                  (i) =>
                    `第${i.seqNo}期 ${i.name} ${i.dueDate} 未收${(i.outstandingCents / 100).toFixed(2)}元`,
                )
                .join('；'),
              row.clues ? (row.clues.overdueCents / 100).toFixed(2) : '',
              row.clues?.overdueDays,
              row.clues?.receiptDate,
              row.clues?.deliveredUnpaidDays,
              [
                row.clues?.planOverdue ? '按付款计划逾期' : '',
                row.clues?.deliveredUnpaid ? '交付后未收时长' : '',
              ]
                .filter(Boolean)
                .join('；'),
            ]
          : []),
      ]
        .map(csv)
        .join(','),
    ),
  ];
  const url = URL.createObjectURL(
    new Blob([`\ufeff${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `应收货款-本页-${summary.value?.asOf ?? '导出'}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listContractReceivables({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage(result);
}
</script>

<template>
  <section class="receivables-page">
    <header class="page-heading">
      <div>
        <h1>应收货款</h1>
        <p>管理合同回款，集中查看待收金额与回款进度。</p>
      </div>
      <div class="heading-actions">
        <el-button
          v-if="canViewAmount"
          @click="
            draftThresholds = { ...thresholds };
            thresholdDialog = true;
          "
          >线索设置</el-button
        >
        <el-button :icon="Download" @click="exportCurrentRows">导出本页</el-button>
        <el-button v-if="canViewContract" type="primary" @click="router.push('/contracts')"
          >查看合同台账</el-button
        >
      </div>
    </header>

    <el-dialog v-model="thresholdDialog" title="应收线索设置" width="min(440px, 95vw)">
      <el-form label-position="top">
        <el-form-item label="计划逾期预警天数（达到即提示）"
          ><el-input-number
            v-model="draftThresholds.planOverdueDays"
            inputmode="numeric"
            :min="1"
            :max="3650"
            :precision="0"
        /></el-form-item>
        <el-form-item label="交付未收关注天数（超过才提示）"
          ><el-input-number
            v-model="draftThresholds.deliveredUnpaidDays"
            inputmode="numeric"
            :min="1"
            :max="3650"
            :precision="0"
        /></el-form-item>
      </el-form>
      <el-alert v-if="thresholdError" :title="thresholdError" type="error" :closable="false" />
      <template #footer
        ><el-button @click="thresholdDialog = false">取消</el-button
        ><el-button type="primary" @click="saveThresholds">保存</el-button></template
      >
    </el-dialog>
    <section
      v-if="canViewAmount && canViewBuyer && ledger.data.value?.buyerExposure.length"
      class="analytics-card exposure-card"
    >
      <h2>买方垫资敞口 Top 5</h2>
      <p>按已签收合同的未收余额汇总；多个买方的合同待明确金额归属，暂不纳入。</p>
      <p v-for="buyer in ledger.data.value.buyerExposure" :key="buyer.buyerId">
        {{ buyer.buyerName }}：¥{{ yuan(buyer.outstandingCents) }}
      </p>
    </section>
    <MotionReveal
      :content-key="summaryQuery.isPending.value ? 'summary-loading' : `summary-${summary?.asOf}`"
    >
      <el-skeleton v-if="summaryQuery.isPending.value" :rows="7" animated />
      <div v-else-if="summary" class="analytics-grid">
        <section class="analytics-card trend-card">
          <div class="card-heading">
            <div>
              <h2>合同回款进度与到账趋势</h2>
            </div>
            <div class="trend-key">
              <span v-if="canViewAmount"><i class="signed-key" />当月合同金额</span
              ><span v-if="canViewPaymentStatus"><i class="received-key" />累计已回款</span
              ><span v-if="canViewPaymentStatus"><i class="actual-received-key" />当月到账</span>
            </div>
          </div>
          <div
            class="trend-chart"
            aria-label="近十二个月按合同签约月统计的回款进度及按到账月统计的回款趋势"
          >
            <div
              v-for="point in summary.months"
              :key="point.month"
              class="trend-column"
              tabindex="0"
              @mouseenter="hoveredMonth = point.month"
              @mouseleave="hoveredMonth = null"
              @focus="hoveredMonth = point.month"
              @blur="hoveredMonth = null"
            >
              <div v-if="hoveredMonth === point.month" class="trend-tooltip" role="status">
                <strong>{{ point.month }}</strong>
                <span v-if="canViewAmount">当月合同金额 ¥{{ yuan(point.signedCents) }}</span>
                <span v-if="canViewPaymentStatus">累计已回款 ¥{{ yuan(point.receivedCents) }}</span>
                <span v-if="canViewPaymentStatus"
                  >当月实际到账 ¥{{ yuan(point.actualReceivedCents) }}</span
                >
                <span v-if="canViewReceivable"
                  >回款进度
                  {{
                    point.signedCents
                      ? Math.round((point.receivedCents / point.signedCents) * 100)
                      : 0
                  }}%</span
                >
              </div>
              <div class="bar-area">
                <span
                  v-if="canViewAmount"
                  class="signed-bar"
                  :style="{ transform: `scaleY(${barScaleY(point.signedCents)})` }"
                /><span
                  v-if="canViewPaymentStatus"
                  class="received-bar"
                  :style="{ transform: `scaleY(${barScaleY(point.receivedCents)})` }"
                />
              </div>
              <span>{{ monthLabel(point.month) }}</span>
            </div>
            <svg
              class="actual-received-line"
              viewBox="0 0 1200 76"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <polyline :points="actualReceivedLinePoints" />
              <ellipse
                v-for="(point, index) in summary.months"
                :key="`actual-${point.month}`"
                :cx="50 + index * 100"
                :cy="lineY(point.actualReceivedCents)"
                rx="8"
                ry="3.5"
              />
            </svg>
          </div>
        </section>

        <section v-if="canViewAmount" class="analytics-card outstanding-card">
          <div class="outstanding-orb">￥</div>
          <div>
            <p>当前待收（元）</p>
            <strong>{{ yuan(summary.outstandingTotalCents) }}</strong
            ><span>共 {{ summary.outstandingContractCount }} 份合同待跟进</span>
          </div>
        </section>

        <section v-if="canViewReceivable" class="analytics-card progress-card">
          <div class="card-heading compact-heading">
            <div>
              <h2>回款进度</h2>
            </div>
            <div class="period-switch" aria-label="回款进度口径">
              <button
                v-for="period in COLLECTION_PERIODS"
                :key="period"
                :class="{ active: selectedCollectionPeriod === period }"
                @click="selectedCollectionPeriod = period"
              >
                {{ collectionPeriodLabel(period) }}
              </button>
            </div>
          </div>
          <div class="progress-body">
            <div class="progress-ring" :style="{ background: progressBackground }">
              <div>
                <strong>{{ collectionRate }}%</strong
                ><span>{{ collectionPeriodLabel(selectedCollectionPeriod) }}回款率</span>
              </div>
            </div>
            <dl>
              <div>
                <dt>已回款（元）</dt>
                <dd>{{ yuan(collectionPeriod?.receivedCents ?? 0) }}</dd>
              </div>
              <div>
                <dt>应回款（元）</dt>
                <dd>{{ yuan(collectionPeriod?.dueCents ?? 0) }}</dd>
              </div>
              <div>
                <dt>回款笔数</dt>
                <dd>
                  {{ collectionPeriod?.receivedCount ?? 0 }} /
                  {{ collectionPeriod?.dueCount ?? 0 }} 笔
                </dd>
              </div>
              <div class="progress-track"><i :style="{ width: `${collectionRate}%` }" /></div>
            </dl>
          </div>
        </section>
      </div>
    </MotionReveal>

    <section class="ledger-shell">
      <div class="ledger-tabs">
        <button :class="{ active: view === 'all' }" @click="selectView('all')">
          全部 <span>{{ summary?.contractCount ?? 0 }}</span>
        </button>
        <button
          v-if="canViewAmount"
          :class="{ active: view === 'outstanding' }"
          @click="selectView('outstanding')"
        >
          待收款 <span>{{ summary?.outstandingContractCount ?? 0 }}</span>
        </button>
        <span v-if="canViewAmount" class="tab-note"
          >部分收款 {{ summary?.partialContractCount ?? 0 }} 份</span
        >
      </div>
      <div class="ledger-toolbar">
        <el-input
          :model-value="q"
          :placeholder="canViewBuyer ? '搜索合同号、合同主题或合同甲方' : '搜索合同号或合同主题'"
          clearable
          class="ledger-search"
          @update:model-value="setQuery({ q: $event, page: 1 })"
        />
        <el-button :icon="RefreshRight" @click="resetFilters">重置</el-button>
        <ListColumnSettingPopover
          :all-columns="paymentColsAll"
          :is-saving-system="isPaymentSavingSystem"
          @save-personal="savePaymentPersonal"
          @reset-default="resetPaymentDefault"
          @save-system="savePaymentSystem"
        />
        <span v-if="canViewAmount" class="toolbar-summary"
          >本页待收
          <strong>{{
            compactYuan(rows.reduce((sum, row) => sum + row.outstandingCents, 0))
          }}</strong>
          元</span
        >
      </div>
      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
      />
      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}-${view}`">
        <el-skeleton v-if="loading" :rows="6" animated />
        <el-empty
          v-else-if="rows.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的应收合同')"
        />
        <template v-else>
          <ListTable
            table-id="payments-ledger"
            @update:active="tableViewActive = $event"
            :page-size="20"
            :load-page="loadTablePage"
            :save-width="saveDraggedWidth"
            ref="listTableRef"
            :data="rows"
            class="receivables-table"
            @scroll="onTableScroll"
            @row-click="
              (row: ContractReceivablePublic) =>
                canViewContract && router.push(`/contracts/${row.id}`)
            "
          >
            <template v-for="col in paymentColsDisplay" :key="col.key">
              <ListTableColumn
                v-if="col.key === 'contractNo'"
                prop="contractNo"
                :label="col.title"
                :width="col.width || 142"
                :resize-min-width="col.minWidth"
              />
              <ListTableColumn
                v-else-if="col.key === 'title'"
                prop="title"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 190"
                :resize-min-width="col.minWidth"
              />
              <ListTableColumn
                field="parties"
                :value="(row) => row.buyerName"
                v-else-if="col.key === 'parties' && canViewBuyer"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 160"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.buyerName || '未填写' }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="amount"
                :value="(row) => row.amountCents / 100"
                v-else-if="col.key === 'amount' && canViewAmount"
                :label="col.title"
                :width="col.width || 145"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="actualAmount"
                :value="(row) => row.actualAmountCents / 100"
                v-else-if="col.key === 'actualAmount' && canViewActualAmount"
                :label="col.title"
                :width="col.width || 145"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ yuan(row.actualAmountCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="received"
                :value="(row) => row.receivedTotalCents / 100"
                v-else-if="col.key === 'received'"
                :label="col.title"
                :width="col.width || 130"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ yuan(row.receivedTotalCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="unreceived"
                :value="(row) => inYuan(row.outstandingCents)"
                v-else-if="col.key === 'unreceived' && canViewAmount"
                :label="col.title"
                :width="col.width || 130"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">
                  <span :class="{ 'text-alert': row.outstandingCents > 0 }">{{
                    yuan(row.outstandingCents)
                  }}</span>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="status"
                :value="(row) => STATUS_LABELS[receivableStatus(row)]"
                v-else-if="col.key === 'status' && canViewAmount"
                :label="col.title"
                :width="col.width || 112"
                :resize-min-width="col.minWidth"
                align="center"
              >
                <template #default="{ row }">
                  <el-tag
                    :type="
                      receivableStatus(row) === 'settled'
                        ? 'success'
                        : receivableStatus(row) === 'partial'
                          ? 'primary'
                          : 'warning'
                    "
                    effect="light"
                    size="small"
                  >
                    {{ STATUS_LABELS[receivableStatus(row)] }}
                  </el-tag>
                </template>
              </ListTableColumn>
              <ListTableColumn
                column-type="date"
                v-else-if="col.key === 'signDate'"
                prop="signDate"
                :label="col.title"
                :width="col.width || 116"
                :resize-min-width="col.minWidth"
              />
            </template>

            <ListTableColumn field="clues" :value="(row) => [row.clues.planOverdue ? '计划逾期' : '', row.clues.deliveredUnpaid ? '已签收未收款' : '', row.clues.receiptDate]" v-if="canViewAmount" label="线索与签收" min-width="240">
              <template #default="{ row }">
                <template v-if="row.clues">
                  <el-tag v-if="row.clues.planOverdue" type="danger" size="small"
                    >按付款计划逾期 {{ row.clues.overdueDays }} 天</el-tag
                  >
                  <el-tag v-if="row.clues.deliveredUnpaid" type="warning" size="small"
                    >交付后未收 {{ row.clues.deliveredUnpaidDays }} 天</el-tag
                  >
                  <div v-for="i in row.clues.overdueInstallments" :key="i.seqNo">
                    第{{ i.seqNo }}期 · {{ i.dueDate }} · 未收 ¥{{ yuan(i.outstandingCents) }}
                  </div>
                  <div v-if="row.clues.receiptDate">首次签收 {{ row.clues.receiptDate }}</div>
                  <span v-if="!row.clues.planOverdue && !row.clues.deliveredUnpaid">—</span>
                </template>
              </template>
            </ListTableColumn>
            <RelatedQueryColumn entity-type="contract" />
          </ListTable>
          <footer class="ledger-footer">
            <span>共 {{ total }} 份合同</span
            ><el-pagination
              v-if="!tableViewActive && (total > 20)"
              layout="prev, pager, next"
              :total="total"
              :page-size="20"
              :current-page="page"
              @current-change="setQuery({ page: $event })"
            />
          </footer>
        </template>
      </MotionReveal>
    </section>
  </section>
</template>

<style scoped>
.exposure-card {
  padding: 16px 20px;
  margin-bottom: 12px;
}
.exposure-card h2 {
  margin: 0 0 8px;
  font-size: 15px;
}
.exposure-card p {
  margin: 6px 0;
  font-size: 13px;
}

.receivables-page {
  --collection-navy: var(--rd-ink);
  --collection-blue: var(--rd-accent);
  --collection-pale: #a9d0ff;
  --collection-line: var(--rd-line);
  color: var(--collection-navy);
}
.page-heading {
  display: flex;
  align-items: end;
  justify-content: space-between;
  gap: 18px;
  margin: 2px 4px 20px;
}
.page-heading h1 {
  margin: 0;
  font-size: 18px;
  letter-spacing: -0.04em;
}
.page-heading p {
  margin: 6px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}
.heading-actions {
  display: flex;
  gap: 8px;
}
.analytics-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) minmax(235px, 0.9fr) minmax(340px, 1.12fr);
  gap: 12px;
  margin-bottom: 12px;
}
.analytics-card,
.ledger-shell {
  border: 1px solid var(--collection-line);
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 8px 24px rgba(23, 43, 77, 0.035);
}
.analytics-card {
  min-height: 166px;
  padding: 14px 16px;
}
.card-heading {
  display: flex;
  justify-content: space-between;
  align-items: start;
  gap: 12px;
}
.card-heading h2 {
  margin: 0;
  font-size: 15px;
  letter-spacing: -0.02em;
}
.trend-key {
  display: flex;
  gap: 12px;
  color: #60718d;
  font-size: 12px;
}
.trend-key span {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}
.trend-key i {
  width: 8px;
  height: 8px;
  border-radius: 2px;
}
.signed-key {
  background: var(--collection-pale);
}
.received-key {
  background: var(--collection-blue);
}
.actual-received-key {
  width: 14px !important;
  height: 6px !important;
  border-radius: 0 !important;
  background:
    radial-gradient(circle, #168b72 0 2px, transparent 2.5px),
    linear-gradient(transparent 2px, #168b72 2px 4px, transparent 4px);
}
.trend-chart {
  position: relative;
  display: grid;
  grid-template-columns: repeat(12, minmax(18px, 1fr));
  align-items: end;
  gap: 8px;
  height: 104px;
  margin-top: 9px;
  padding: 5px 4px 0;
  border-bottom: 1px solid #eaf0f7;
  background: repeating-linear-gradient(to bottom, transparent 0, transparent 25px, #edf2f8 26px);
}
.trend-column {
  position: relative;
  display: grid;
  grid-template-rows: 76px auto;
  gap: 5px;
  min-width: 0;
  color: #71809a;
  font-size: 11px;
  text-align: center;
  outline: none;
  cursor: crosshair;
}
.trend-column:focus-visible .bar-area {
  outline: 2px solid color-mix(in srgb, var(--collection-blue) 45%, transparent);
  outline-offset: 3px;
  border-radius: 4px;
}
.bar-area {
  position: relative;
  align-self: end;
  height: 76px;
}
.signed-bar,
.received-bar {
  position: absolute;
  right: 12%;
  bottom: 0;
  left: 12%;
  height: 100%;
  border-radius: 4px 4px 0 0;
  transform-origin: bottom;
  transition: transform 0.25s ease;
}
.signed-bar {
  background: var(--collection-pale);
}
.received-bar {
  background: var(--collection-blue);
}
.actual-received-line {
  position: absolute;
  z-index: 2;
  top: 5px;
  right: 4px;
  left: 4px;
  width: calc(100% - 8px);
  height: 76px;
  overflow: visible;
  pointer-events: none;
}
.actual-received-line polyline {
  fill: none;
  stroke: #168b72;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.actual-received-line ellipse {
  fill: #fff;
  stroke: #168b72;
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}
.trend-tooltip {
  position: absolute;
  z-index: 4;
  bottom: calc(100% + 8px);
  left: 50%;
  display: grid;
  min-width: 142px;
  gap: 3px;
  padding: 8px 9px;
  border: 1px solid #d7e4f5;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 8px 20px rgb(24 52 93 / 0.14);
  color: #4d6281;
  font-size: 11px;
  line-height: 1.4;
  text-align: left;
  transform: translateX(-50%);
  pointer-events: none;
}
.trend-tooltip strong {
  color: var(--collection-navy);
  font-size: 12px;
}
.outstanding-card {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 18px;
  background: linear-gradient(135deg, #fff 0%, #fff 67%, #fbfcff 100%);
}
.outstanding-orb {
  display: grid;
  flex: 0 0 52px;
  width: 52px;
  height: 52px;
  place-items: center;
  border-radius: 50%;
  color: #e64c51;
  background: #fff0f1;
  font-size: 22px;
  font-weight: 700;
}
.outstanding-card p {
  margin: 0 0 5px;
  color: #7b899d;
  font-size: 13px;
}
.outstanding-card strong {
  display: block;
  color: #ef3139;
  font-size: 23px;
  letter-spacing: -0.04em;
  line-height: 1.1;
}
.outstanding-card span {
  display: block;
  margin-top: 8px;
  color: #71809a;
  font-size: 12px;
}
.progress-card {
  padding-bottom: 13px;
}
.compact-heading {
  margin-bottom: 5px;
}
.period-switch {
  display: inline-grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  overflow: hidden;
  border: 1px solid #dce6f4;
  border-radius: 6px;
  background: #f8fbff;
}
.period-switch button {
  min-width: 36px;
  height: 27px;
  padding: 0 8px;
  border: 0;
  border-left: 1px solid #dce6f4;
  background: transparent;
  color: #60718d;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.period-switch button:first-child {
  border-left: 0;
}
.period-switch button.active {
  background: var(--collection-blue);
  color: #fff;
  font-weight: 700;
}
.progress-body {
  display: flex;
  align-items: center;
  gap: 15px;
}
.progress-ring {
  display: grid;
  flex: 0 0 104px;
  width: 104px;
  height: 104px;
  place-items: center;
  border-radius: 50%;
}
.progress-ring > div {
  display: grid;
  width: 76px;
  height: 76px;
  place-items: center;
  border-radius: 50%;
  background: #fff;
}
.progress-ring strong {
  display: block;
  font-size: 23px;
  line-height: 1;
}
.progress-ring span {
  color: #71809a;
  font-size: 10px;
}
.progress-body dl {
  flex: 1;
  min-width: 0;
  margin: 0;
}
.progress-body dl > div:not(.progress-track) {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin: 0 0 6px;
  font-size: 12px;
}
.progress-body dt {
  color: #6c7d96;
}
.progress-body dd {
  margin: 0;
  color: #1a2e50;
  font-weight: 700;
  white-space: nowrap;
}
.progress-track {
  height: 5px;
  overflow: hidden;
  border-radius: 99px;
  background: #e8eef7;
}
.progress-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--collection-blue);
}
.ledger-shell {
  overflow: hidden;
}
.ledger-tabs {
  display: flex;
  align-items: center;
  gap: 28px;
  min-height: 51px;
  padding: 0 18px;
  border-bottom: 1px solid var(--collection-line);
}
.ledger-tabs button {
  height: 51px;
  padding: 0 5px;
  border: 0;
  border-bottom: 2px solid transparent;
  color: #5f708b;
  background: transparent;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.ledger-tabs button.active {
  border-color: var(--collection-blue);
  color: var(--collection-blue);
  font-weight: 700;
}
.ledger-tabs button span {
  margin-left: 3px;
}
.tab-note {
  margin-left: auto;
  color: #8190a8;
  font-size: 12px;
}
.ledger-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--collection-line);
  background: #fcfdff;
}
.ledger-search {
  width: min(330px, 100%);
}
.toolbar-summary {
  margin-left: auto;
  color: #70809a;
  font-size: 12px;
}
.toolbar-summary strong {
  margin: 0 3px;
  color: var(--collection-blue);
  font-size: 15px;
}
.receivables-table :deep(th.el-table__cell) {
  height: 48px;
  color: #536782;
  background: #fbfcff;
  font-size: 12px;
  font-weight: 700;
}
.receivables-table :deep(td.el-table__cell) {
  height: 48px;
  color: #364b6b;
}
.receivables-table :deep(.el-table__row) {
  cursor: pointer;
}
.text-alert {
  color: #e83b43;
  font-weight: 700;
}
.ledger-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 54px;
  padding: 0 16px;
  color: #7b8ba3;
  font-size: 12px;
}
@media (max-width: 1180px) {
  .analytics-grid {
    grid-template-columns: minmax(0, 1.3fr) minmax(260px, 1fr);
  }
  .progress-card {
    grid-column: span 2;
  }
  .page-heading {
    align-items: start;
  }
}
@media (max-width: 760px) {
  .page-heading,
  .heading-actions,
  .ledger-toolbar {
    align-items: stretch;
    flex-direction: column;
  }
  .page-heading h1 {
    font-size: 18px;
  }
  .analytics-grid {
    grid-template-columns: 1fr;
  }
  .progress-card {
    grid-column: auto;
  }
  .trend-key {
    gap: 8px;
    font-size: 11px;
  }
  .analytics-card {
    padding: 16px;
  }
  .progress-body {
    justify-content: center;
  }
  .ledger-tabs {
    gap: 16px;
    overflow-x: auto;
  }
  .tab-note {
    display: none;
  }
  .ledger-search {
    width: 100%;
  }
  .toolbar-summary {
    margin-left: 0;
  }
  .ledger-footer {
    align-items: flex-start;
    flex-direction: column;
    gap: 10px;
    padding: 12px 16px;
  }
}
</style>

<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage, inYuan } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import RelatedQueryButton from '../../components/RelatedQueryButton.vue';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Wallet,
  Document,
  PieChart,
  Histogram,
  House,
  UserFilled,
  Van,
  Grid,
  Refresh,
  Search,
  ArrowUp,
  ArrowDown,
  InfoFilled,
  WarningFilled,
} from '@element-plus/icons-vue';
import {
  beijingToday,
  monthlyExpenseInputSchema,
  parseCurrencyAmount,
  type MonthlyExpenseInput,
  type MonthlyProfit,
  type MonthlyProfitDecomposition,
} from '@ruiding/shared';
import {
  getMonthlyProfit,
  saveMonthlyExpense,
  getMonthlyProfitDecomposition,
} from '@/api/monthly-profit';
import { yuan } from '@/utils/format';
import { useAuthStore } from '@/stores/auth';
import MonthlyProfitTrend from './components/MonthlyProfitTrend.vue';
import MonthlyProfitComposition from './components/MonthlyProfitComposition.vue';
import { compareMonthlyAmount } from './monthly-profit-presentation';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEditExpenses = computed(() => auth.canEdit('monthly_profit'));
const today = beijingToday();
const defaultMonth = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 2, 1))
  .toISOString()
  .slice(0, 7);
const month = computed(() => String(route.query.month ?? defaultMonth));
const page = computed(() => Number(route.query.page ?? 1));
const query = computed(() => String(route.query.q ?? ''));
const search = ref(query.value);
watch(query, (value) => {
  search.value = value;
});
const report = ref<MonthlyProfit | null>(null);
const loading = ref(false);
const error = ref('');
let request = 0;
const decompositionOpen = ref(false);
const decomposition = ref<MonthlyProfitDecomposition | null>(null);
const decompositionLoading = ref(false);
const decompositionError = ref('');
let decompositionRequest = 0;
async function openDecomposition() {
  const current = ++decompositionRequest;
  decompositionOpen.value = true;
  decompositionLoading.value = true;
  decomposition.value = null;
  decompositionError.value = '';
  try {
    const result = await getMonthlyProfitDecomposition(month.value);
    if (current === decompositionRequest) decomposition.value = result;
  } catch (cause) {
    if (current === decompositionRequest)
      decompositionError.value = cause instanceof Error ? cause.message : '量价成本拆解加载失败';
  } finally {
    if (current === decompositionRequest) decompositionLoading.value = false;
  }
}
watch(month, () => {
  decompositionRequest += 1;
  decompositionOpen.value = false;
});
const decompositionTotalPriceEffect = computed(() =>
  decomposition.value?.items.reduce((total, row) => total + row.priceEffectCents, 0) ?? 0,
);
const decompositionTotalQuantityEffect = computed(() =>
  decomposition.value?.items.reduce((total, row) => total + row.quantityEffectCents, 0) ?? 0,
);
const decompositionTotalCostEffect = computed(() =>
  decomposition.value?.items.reduce((total, row) => total + row.costEffectCents, 0) ?? 0,
);

function amountTone(cents: number | null | undefined) {
  if (!cents) return 'is-zero';
  return cents > 0 ? 'is-favorable' : 'is-unfavorable';
}

function formatDiffAmount(cents: number | null | undefined) {
  if (cents === null || cents === undefined) return '—';
  if (cents === 0) return '0.00 元';
  const prefix = cents > 0 ? '+' : '';
  return `${prefix}${yuan(cents)} 元`;
}
const dialog = ref(false);
const saving = ref(false);
const saveError = ref('');
const editMonth = ref('');
const rowVersion = ref(0);
const remark = ref('');
const expenseFields = [
  {
    key: 'rentCents',
    label: '房租',
    help: '归属当月的房租',
    icon: House,
    color: '#fa925c',
    tone: 'orange',
  },
  {
    key: 'laborCents',
    label: '人工',
    help: '当月人工费用合计',
    icon: UserFilled,
    color: '#5dcc98',
    tone: 'green',
  },
  {
    key: 'outboundFreightCents',
    label: '对外运费',
    help: '从公司发给客户的运费，不含采购进货运费',
    icon: Van,
    color: '#5e9ffc',
    tone: 'blue',
  },
  {
    key: 'otherCents',
    label: '其他费用',
    help: '其余费用合计，可在备注中说明',
    icon: Grid,
    color: '#9384e8',
    tone: 'purple',
  },
] as const;
type ExpenseKey = (typeof expenseFields)[number]['key'];
const amounts = ref<Record<ExpenseKey, string>>({
  outboundFreightCents: '',
  laborCents: '',
  rentCents: '',
  otherCents: '',
});
const expenseConfirmed = computed(() => report.value?.expense?.status === 'confirmed');
const metrics = computed(() => {
  if (!report.value) return [];
  const current = report.value.summary;
  const completeMonth = report.value.signals.completeMonth;
  const previous = report.value.trend.at(-2);
  return [
    {
      key: 'actualAmountCents',
      label: '实际合同额',
      icon: Wallet,
      tone: 'blue',
      note: `${current.contractCount} 份合同按合同号归属`,
    },
    {
      key: 'marginCents',
      label: '合同毛利合计',
      icon: Document,
      tone: 'green',
      note: current.pendingCostCount
        ? `${current.pendingCostCount} 份成本待核对`
        : '已扣商品采购及进货费用',
    },
    {
      key: 'expenseCents',
      label: '月度费用合计',
      icon: PieChart,
      tone: 'orange',
      note: expenseConfirmed.value ? '当月费用已确认' : '费用待补齐或确认',
    },
    {
      key: 'profitCents',
      label: '经营利润',
      icon: Histogram,
      tone: 'result',
      note: current.profitCents === null ? '成本及费用完整后计算' : '合同毛利 − 月度费用',
    },
  ].map((metric) => {
    const key = metric.key as 'actualAmountCents' | 'marginCents' | 'expenseCents' | 'profitCents';
    const comparable =
      key !== 'expenseCents' || (expenseConfirmed.value && previous?.expenseStatus === 'confirmed');
    const change =
      comparable && completeMonth && previous
        ? compareMonthlyAmount(current[key], previous.summary[key])
        : null;
    const difference = change?.difference ?? 0;
    return {
      ...metric,
      value: current[key],
      change,
      favorable: key === 'expenseCents' ? difference < 0 : difference > 0,
      changeText: !change
        ? '暂无可比数据'
        : change.percent === null
          ? `${difference > 0 ? '+' : ''}${yuan(difference)} 元`
          : `${change.percent > 0 ? '+' : ''}${change.percent.toFixed(1)}%`,
    };
  });
});
function expenseShare(key: ExpenseKey) {
  const value = report.value?.expense?.[key];
  const total = report.value?.summary.expenseCents;
  return value === null ||
    value === undefined ||
    total === null ||
    total === undefined ||
    total === 0
    ? null
    : (value / total) * 100;
}
function displayAmount(value: number | null | undefined) {
  return value === null || value === undefined ? '—' : yuan(value);
}

async function load() {
  const current = ++request;
  loading.value = true;
  error.value = '';
  report.value = null;
  try {
    const result = await getMonthlyProfit(month.value, page.value, query.value);
    if (current === request) {
      const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
      if (page.value > lastPage) selectPage(lastPage);
      else report.value = result;
    }
  } catch (cause) {
    if (current === request)
      error.value = cause instanceof Error ? cause.message : '月度利润加载失败';
  } finally {
    if (current === request) loading.value = false;
  }
}
watch([month, page, query], load, { immediate: true });
onBeforeUnmount(() => {
  request += 1;
});

function selectMonth(value: string) {
  void router.replace({ query: { month: value, q: query.value || undefined } });
}
function selectPage(value: number) {
  void router.replace({ query: { month: month.value, page: value, q: query.value || undefined } });
}
function searchContracts() {
  void router.replace({ query: { month: month.value, q: search.value.trim() || undefined } });
}
function openExpenses() {
  if (!report.value) return;
  editMonth.value = report.value.month;
  rowVersion.value = report.value.expense?.rowVersion ?? 0;
  remark.value = report.value.expense?.remark ?? '';
  for (const field of expenseFields) {
    const cents = report.value.expense?.[field.key];
    amounts.value[field.key] =
      cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
  }
  saveError.value = '';
  dialog.value = true;
}
async function save(status: MonthlyExpenseInput['status']) {
  if (saving.value) return;
  saveError.value = '';
  saving.value = true;
  try {
    const valueOf = (key: ExpenseKey) =>
      amounts.value[key].trim() === ''
        ? null
        : parseCurrencyAmount(amounts.value[key].trim(), 'CNY');
    const values = monthlyExpenseInputSchema.safeParse({
      outboundFreightCents: valueOf('outboundFreightCents'),
      laborCents: valueOf('laborCents'),
      rentCents: valueOf('rentCents'),
      otherCents: valueOf('otherCents'),
      remark: remark.value.trim() || null,
      rowVersion: rowVersion.value,
      status,
    });
    if (!values.success) {
      saveError.value = values.error.issues[0]?.message ?? '请检查费用金额';
      return;
    }
    await saveMonthlyExpense(editMonth.value, values.data);
    dialog.value = false;
    ElMessage.success(status === 'confirmed' ? '本月费用已确认' : '费用草稿已保存');
    await load();
  } catch (cause) {
    saveError.value = cause instanceof Error ? cause.message : '费用保存失败';
  } finally {
    saving.value = false;
  }
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  return tablePage(await getMonthlyProfit(month.value, page, query.value, TABLE_FETCH_SIZE, signal));
}
</script>

<template>
  <main class="profit-page">
    <header class="profit-heading">
      <div>
        <h1>月度利润</h1>
        <p>按合同号年月汇总合同毛利，扣除当月经营费用，直观反映当月经营成果。</p>
      </div>
      <div class="profit-actions">
        <el-date-picker
          :model-value="month"
          type="month"
          value-format="YYYY-MM"
          format="YYYY 年 MM 月"
          :clearable="false"
          aria-label="利润月份"
          @update:model-value="selectMonth"
        />
        <el-button :loading="loading" :icon="Refresh" @click="load">刷新</el-button>
        <el-button :disabled="!report" @click="openDecomposition">量价成本拆解</el-button>
        <el-button
          tag="a"
          :href="`/api/v1/monthly-profit/export?month=${encodeURIComponent(month)}`"
          :disabled="!report"
          >导出全月 CSV</el-button
        >
        <RelatedQueryButton
          v-if="report && (report.summary.contractCount || report.expense)"
          entity-type="monthly_profit"
          :entity-id="month"
        />
      </div>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <el-skeleton v-else-if="loading" :rows="12" animated />
    <template v-else-if="report">
      <el-alert
        v-if="!report.signals.completeMonth"
        title="当前月份尚未结束，数据展示为截至目前的累计进度。"
        type="info"
        :closable="false"
      />
      <section class="profit-summary" aria-label="月度经营汇总">
        <article
          v-for="metric in metrics"
          :key="metric.key"
          class="metric-card"
          :class="metric.tone"
        >
          <span class="metric-icon" :class="metric.tone"
            ><el-icon><component :is="metric.icon" /></el-icon
          ></span>
          <div class="metric-content">
            <span class="metric-label">{{ metric.label }}</span>
            <strong :class="{ loss: metric.value !== null && metric.value < 0 }"
              >{{ displayAmount(metric.value) }}<small> 元</small></strong
            >
            <p class="metric-change">
              <span>较上月</span>
              <span
                :class="
                  metric.change && metric.change.difference !== 0
                    ? metric.favorable
                      ? 'favorable'
                      : 'unfavorable'
                    : ''
                "
              >
                {{ metric.changeText }}
                <el-icon v-if="metric.change && metric.change.difference !== 0"
                  ><component :is="metric.change.difference > 0 ? ArrowUp : ArrowDown"
                /></el-icon>
              </span>
            </p>
            <p class="metric-note">{{ metric.note }}</p>
          </div>
        </article>
      </section>

      <el-alert
        v-if="report.summary.pendingCostCount"
        class="pending-notice"
        :title="`${report.summary.pendingCostCount} 份合同成本待核对，已核算部分毛利 ${yuan(report.summary.knownMarginCents)} 元；全月毛利及经营利润暂不出数。`"
        type="warning"
        :closable="false"
        show-icon
      />

      <div class="profit-charts">
        <MonthlyProfitTrend class="profit-section" :points="report.trend" />
        <MonthlyProfitComposition
          class="profit-section"
          :summary="report.summary"
          :confirmed="expenseConfirmed"
        />
      </div>

      <section class="profit-section expense-section" aria-label="当月经营费用">
        <div class="section-heading">
          <div class="section-title">
            <h2>当月经营费用细分</h2>
            <el-tag :type="expenseConfirmed ? 'success' : 'warning'" size="small">{{
              expenseConfirmed ? '已确认' : '待补 / 草稿'
            }}</el-tag>
            <el-tooltip
              v-if="report.expense?.remark"
              :content="report.expense.remark"
              placement="top"
            >
              <span class="expense-remark" tabindex="0">费用备注</span>
            </el-tooltip>
          </div>
          <el-button
            v-if="canEditExpenses"
            type="primary"
            plain
            size="small"
            @click="openExpenses"
            >{{ report.expense ? '修改月度费用' : '录入月度费用' }}</el-button
          >
        </div>
        <div class="expense-values">
          <div v-for="field in expenseFields" :key="field.key" class="expense-item">
            <span class="expense-icon" :class="field.tone"
              ><el-icon><component :is="field.icon" /></el-icon
            ></span>
            <div class="expense-body">
              <span class="expense-label">{{ field.label }}</span>
              <div class="expense-amount">
                <strong
                  >{{
                    report.expense?.[field.key] === null ||
                    report.expense?.[field.key] === undefined
                      ? '待补'
                      : yuan(report.expense[field.key]!)
                  }}<small
                    v-if="
                      report.expense?.[field.key] !== null &&
                      report.expense?.[field.key] !== undefined
                    "
                  >
                    元</small
                  ></strong
                >
                <div class="expense-track" aria-hidden="true">
                  <i
                    :style="{ width: `${expenseShare(field.key) ?? 0}%`, background: field.color }"
                  />
                </div>
                <span class="expense-share">{{
                  expenseShare(field.key) === null ? '—' : `${expenseShare(field.key)!.toFixed(1)}%`
                }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="profit-section contracts-section" aria-label="本月合同毛利">
        <div class="section-heading contracts-heading">
          <div class="section-title">
            <h2>本月合同毛利</h2>
            <span class="profit-note">按合同号中的年月归属，不要求发货完成</span>
          </div>
          <form
            class="contract-search"
            role="search"
            aria-label="搜索本月合同"
            @submit.prevent="searchContracts"
          >
            <el-input
              v-model="search"
              aria-label="搜索合同编号、合同名称、客户"
              placeholder="搜索合同编号、合同名称、客户"
              :maxlength="200"
              clearable
              @clear="searchContracts"
            >
              <template #suffix
                ><button class="search-button" type="submit" aria-label="搜索本月合同">
                  <el-icon><Search /></el-icon></button
              ></template>
            </el-input>
          </form>
        </div>
        <ListTable
          table-id="monthly-profit"
          @update:active="tableViewActive = $event"
          :page-size="report.pageSize"
          :load-page="loadTablePage"
          :data="report.items"
          :empty-text="query ? '没有匹配的合同，请更换关键词' : '本月没有符合合同号月份的合同'"
          stripe
        >
          <ListTableColumn field="contractNo" label="合同编号" width="145">
            <template #default="{ row }"
              ><router-link
                v-if="auth.canView('contract')"
                class="contract-link"
                :to="`/contracts/${row.id}`"
                >{{ row.contractNo }}</router-link
              ><span v-else>{{ row.contractNo }}</span></template
            >
          </ListTableColumn>
          <ListTableColumn prop="title" label="合同名称" min-width="170" />
          <ListTableColumn
            field="buyerName" label="客户名称（买方）" min-width="170"
            ><template #default="{ row }">{{ row.buyerName ?? '—' }}</template></ListTableColumn
          >
          <ListTableColumn prop="recognitionMonth" label="合同号月份" width="125" />
          <ListTableColumn
            field="actualAmountCents"
            :value="(row) => row.actualAmountCents / 100" label="实际合同额（元）" min-width="145" align="right"
            ><template #default="{ row }"
              ><span class="table-amount">{{ yuan(row.actualAmountCents) }}</span></template
            ></ListTableColumn
          >
          <ListTableColumn
            field="procurementCostCents"
            :value="(row) => inYuan(row.procurementCostCents)" label="采购成本（元）" min-width="135" align="right"
            ><template #default="{ row }"
              ><span class="table-amount">{{
                displayAmount(row.procurementCostCents)
              }}</span></template
            ></ListTableColumn
          >
          <ListTableColumn
            field="marginCents"
            :value="(row) => inYuan(row.marginCents)" label="毛利（元）" min-width="115" align="right"
            ><template #default="{ row }"
              ><span
                class="table-amount"
                :class="{ loss: row.marginCents !== null && row.marginCents < 0 }"
                >{{ displayAmount(row.marginCents) }}</span
              ></template
            ></ListTableColumn
          >
          <ListTableColumn field="accounting" :value="(row) => [row.problems, row.marginCents == null ? '待核对' : '已核算']" label="核算情况" min-width="105">
            <template #default="{ row }">
              <el-tag v-if="row.status === 'estimated'" type="info" size="small">预计毛利</el-tag>
              <el-tag v-else-if="row.marginCents !== null" type="success" size="small"
                >已核算</el-tag
              >
              <el-tooltip v-else :content="row.problems.join('；') || '成本待核对'" placement="top"
                ><router-link
                  v-if="auth.canView('contract')"
                  :to="`/contracts/${row.id}`"
                  class="pending-cost"
                  :aria-label="`${row.contractNo} 成本待核对，查看合同详情`"
                  ><el-tag type="warning" size="small">待核对</el-tag></router-link
                ><el-tag v-else type="warning" size="small">待核对</el-tag></el-tooltip
              >
            </template>
          </ListTableColumn>
          <el-table-column v-if="auth.canView('contract')" label="操作" width="95" fixed="right"
            ><template #default="{ row }"
              ><router-link class="detail-link" :to="`/contracts/${row.id}`"
                >查看详情<span aria-hidden="true"> ›</span></router-link
              ></template
            ></el-table-column
          >
          <RelatedQueryColumn v-if="auth.canView('contract')" entity-type="contract" />
        </ListTable>
        <div class="table-footer">
          <span class="profit-note">{{
            query
              ? `匹配 ${report.total} 份合同 · 搜索不改变上方全月统计`
              : `共 ${report.total} 份合同 · 采购成本含进货费用`
          }}</span>
          <el-pagination
            v-if="!tableViewActive && (report.total > report.pageSize)"
            :current-page="page"
            :page-size="report.pageSize"
            :total="report.total"
            layout="prev, pager, next, total"
            @current-change="selectPage"
          />
        </div>
      </section>
      <p class="profit-note page-note">
        合同按编号年月归属统计，成本不完整的合同显示待核对；毛利根据最新采购核算价计算。
      </p>
    </template>
    <el-dialog
      v-model="decompositionOpen"
      title="量、价、采购到岸成本拆解"
      fullscreen
      append-to-body
      destroy-on-close
      class="decomposition-dialog"
    >
      <el-alert
        v-if="decompositionError"
        :title="decompositionError"
        type="error"
        :closable="false"
      />
      <el-skeleton v-else-if="decompositionLoading" :rows="8" animated />
      <template v-else-if="decomposition">
        <div class="decomp-content">
          <div class="decomp-header">
            <div class="decomp-period-badge">
              <span class="period-chip prev">{{ decomposition.previousMonth }} (上期)</span>
              <span class="period-arrow">→</span>
              <span class="period-chip curr">{{ decomposition.month }} (本期)</span>
            </div>
            <span class="decomp-sub">环比经营异动归因分析 · 拆解销售额与利润为什么发生变动</span>
          </div>

          <div
            v-if="decomposition.note"
            class="decomp-note-banner"
            :class="{ 'has-warning': decomposition.note.includes('缺失') || decomposition.note.includes('暂停') }"
          >
            <el-icon class="note-icon">
              <component :is="decomposition.note.includes('缺失') ? WarningFilled : InfoFilled" />
            </el-icon>
            <div class="note-content">
              <span class="note-text">{{ decomposition.note }}</span>
              <p v-if="decomposition.note.includes('缺失')" class="note-tip">
                💡 <strong>汇报速记</strong>：销售额已全额核准对平；由于本月部分合同采购成本或进货运费尚在补齐，系统严格防止以零成本虚报利润，故暂停毛利拆解，待采购录齐后自动恢复。
              </p>
            </div>
          </div>

          <section class="decomp-equation-section" aria-label="销售额异动核心等式拆解">
            <div class="decomp-section-title">
              <h3>核心等式：销售额异动拆解</h3>
              <span class="formula-tag">
                销售额变化 = 价格影响 + 销量影响 + 新产品与非标 + 整单打包差额
              </span>
            </div>

            <div class="equation-flow">
              <div class="eq-card result-card">
                <div class="eq-card-header">
                  <span class="eq-card-tag">本期变动</span>
                  <span class="eq-label">总销售额变化</span>
                </div>
                <strong class="eq-amount" :class="amountTone(decomposition.salesChangeCents)">
                  {{ formatDiffAmount(decomposition.salesChangeCents) }}
                </strong>
                <div class="eq-card-footer">
                  <span class="audit-check">
                    拆解对平：<span class="exact-audit-amount">{{ yuan(decomposition.salesChangeCents) }} / {{ yuan(decomposition.explainedSalesChangeCents) }} 元</span>
                  </span>
                  <span class="eq-hint">实际合同额较上期差额</span>
                </div>
              </div>

              <div class="eq-operator">=</div>

              <div class="eq-card factor-card">
                <div class="eq-card-header">
                  <span class="eq-card-num">① 价差</span>
                  <span class="eq-label">价格影响（同款单价）</span>
                  <el-tooltip
                    content="同款同配置产品单价涨跌带来的销售额变化：本期销量 × (本期单价 − 上期单价)。正数表示提价增收，负数表示降价让利。"
                    placement="top"
                  >
                    <el-icon class="help-icon"><InfoFilled /></el-icon>
                  </el-tooltip>
                </div>
                <strong class="eq-amount" :class="amountTone(decompositionTotalPriceEffect)">
                  {{ formatDiffAmount(decompositionTotalPriceEffect) }}
                </strong>
                <div class="eq-card-footer">
                  <span class="eq-hint">同款产品卖贵 / 便宜</span>
                </div>
              </div>

              <div class="eq-operator">+</div>

              <div class="eq-card factor-card">
                <div class="eq-card-header">
                  <span class="eq-card-num">② 量差</span>
                  <span class="eq-label">销量影响（同款数量）</span>
                  <el-tooltip
                    content="同款同配置产品销量增减带来的销售额变化：上期单价 × (本期数量 − 上期数量)。正数表示销量增长拉动收入。"
                    placement="top"
                  >
                    <el-icon class="help-icon"><InfoFilled /></el-icon>
                  </el-tooltip>
                </div>
                <strong class="eq-amount" :class="amountTone(decompositionTotalQuantityEffect)">
                  {{ formatDiffAmount(decompositionTotalQuantityEffect) }}
                </strong>
                <div class="eq-card-footer">
                  <span class="eq-hint">同款产品多卖 / 少卖</span>
                </div>
              </div>

              <div class="eq-operator">+</div>

              <div class="eq-card factor-card">
                <div class="eq-card-header">
                  <span class="eq-card-num">③ 组合</span>
                  <span class="eq-label">新产品与非标业务</span>
                  <el-tooltip
                    content="两期销售的产品型号不同、或属于定制/非标/技术服务，无法做同款单价对比，直接归入组合变化。"
                    placement="top"
                  >
                    <el-icon class="help-icon"><InfoFilled /></el-icon>
                  </el-tooltip>
                </div>
                <strong class="eq-amount" :class="amountTone(decomposition.mixEffectCents)">
                  {{ formatDiffAmount(decomposition.mixEffectCents) }}
                </strong>
                <div class="eq-card-footer">
                  <span class="eq-detail">{{ yuan(decomposition.previousNonComparableCents) }} → {{ yuan(decomposition.currentNonComparableCents) }} 元</span>
                  <span class="eq-hint">新产品或定制业务变动</span>
                </div>
              </div>

              <div class="eq-operator">+</div>

              <div class="eq-card factor-card">
                <div class="eq-card-header">
                  <span class="eq-card-num">④ 对平</span>
                  <span class="eq-label">整单打包差额</span>
                  <el-tooltip
                    content="销售最终签定的合同总金额，与明细（单价×数量）加总之间的差额。例如整单折扣或打包款。"
                    placement="top"
                  >
                    <el-icon class="help-icon"><InfoFilled /></el-icon>
                  </el-tooltip>
                </div>
                <strong class="eq-amount" :class="amountTone(decomposition.reconciliationEffectCents)">
                  {{ formatDiffAmount(decomposition.reconciliationEffectCents) }}
                </strong>
                <div class="eq-card-footer">
                  <span class="eq-detail">{{ yuan(decomposition.previousReconciliationCents) }} → {{ yuan(decomposition.currentReconciliationCents) }} 元</span>
                  <span class="eq-hint">合同总额与明细加总差额</span>
                </div>
              </div>
            </div>
          </section>

          <div class="decomp-cost-card">
            <div class="cost-card-left">
              <span class="cost-badge">采购端监控</span>
              <div class="cost-info">
                <strong>采购到岸成本变动：{{ formatDiffAmount(decompositionTotalCostEffect) }}</strong>
                <span class="cost-sub">同款产品采购进货到岸成本（含进货运杂费）的波动。正数表示进货变贵（挤压毛利），负数表示进货更便宜。</span>
              </div>
            </div>
            <span class="cost-tag">独立监控 · 不计入销售额</span>
          </div>

          <section class="decomp-details-section">
            <div class="decomp-section-title">
              <h3>同款同配置比对明细</h3>
              <span class="section-hint">仅针对两期均有销售的相同型号与配置标准品，逐一分析量、价、成本</span>
            </div>

            <el-table
              :data="decomposition.items"
              stripe
              border
              class="decomp-table"
            >
              <template #empty>
                <div class="decomp-empty-guide">
                  <el-icon class="guide-icon"><InfoFilled /></el-icon>
                  <div class="guide-text">
                    <strong>暂无两期完全同款、同配置的可比标准品明细</strong>
                    <p>
                      上期（{{ decomposition.previousMonth }}）与本期（{{ decomposition.month }}）出单的产品属于不同型号、新产品或定制非标项目。
                      这类交易的金额变动已全部清晰归入上方<strong>【③ 新产品与非标业务】</strong>与<strong>【④ 整单打包差额】</strong>中，整体变动已完全核准对平。
                    </p>
                  </div>
                </div>
              </template>
              <el-table-column prop="label" label="产品 / 配置" min-width="220" show-overflow-tooltip />
              <el-table-column label="上期数量" width="100" align="right">
                <template #default="{ row }">
                  <span class="table-num">{{ row.previousQuantity }} <small>台/套</small></span>
                </template>
              </el-table-column>
              <el-table-column label="本期数量" width="100" align="right">
                <template #default="{ row }">
                  <span class="table-num">{{ row.currentQuantity }} <small>台/套</small></span>
                </template>
              </el-table-column>
              <el-table-column label="价格差异（元）" min-width="140" align="right">
                <template #default="{ row }">
                  <span class="table-num" :class="amountTone(row.priceEffectCents)">
                    {{ formatDiffAmount(row.priceEffectCents) }}
                  </span>
                </template>
              </el-table-column>
              <el-table-column label="数量差异（元）" min-width="140" align="right">
                <template #default="{ row }">
                  <span class="table-num" :class="amountTone(row.quantityEffectCents)">
                    {{ formatDiffAmount(row.quantityEffectCents) }}
                  </span>
                </template>
              </el-table-column>
              <el-table-column label="成本差异（元）" min-width="150" align="right">
                <template #default="{ row }">
                  <span class="table-num" :class="amountTone(-row.costEffectCents)">
                    {{ formatDiffAmount(row.costEffectCents) }}
                  </span>
                </template>
              </el-table-column>
            </el-table>
          </section>

          <div class="decomp-footer-notes">
            <div class="footer-note-item">
              <span class="note-bullet">📐</span>
              <div>
                <strong>核算公式与守恒：</strong>
                <span>价格差异 + 数量差异 + 组合与非标变化 + 对平差额变化 = 销售额变化。财务严格对平，不遗漏任何差额。</span>
              </div>
            </div>
            <div class="footer-note-item">
              <span class="note-bullet">📦</span>
              <div>
                <strong>采购成本与月度费用：</strong>
                <span>采购成本差异单独展示，不计入销售额变化；月度公共经营费用（房租、工资、运费等）全月扣除，不分摊到单件产品。</span>
              </div>
            </div>
          </div>
        </div>
      </template>
    </el-dialog>

    <el-dialog
      v-if="canEditExpenses"
      v-model="dialog"
      :title="`${editMonth} 月度费用`"
      width="min(520px, calc(100vw - 24px))"
      :close-on-click-modal="false"
      :close-on-press-escape="!saving"
      :show-close="!saving"
    >
      <el-form label-position="top" :disabled="saving" @submit.prevent>
        <el-form-item
          v-for="field in expenseFields"
          :key="field.key"
          :label="`${field.label}（元）`"
        >
          <el-input
            v-model="amounts[field.key]"
            :aria-label="`${field.label}（元）`"
            placeholder="未核对可留空，无费用请填 0"
            inputmode="decimal"
          />
          <small class="profit-note">{{ field.help }}</small>
        </el-form-item>
        <el-form-item label="备注"
          ><el-input
            v-model="remark"
            type="textarea"
            :rows="2"
            :maxlength="2000"
            aria-label="费用备注"
        /></el-form-item>
      </el-form>
      <el-alert v-if="saveError" :title="saveError" type="error" :closable="false" show-icon />
      <template #footer
        ><el-button :disabled="saving" @click="dialog = false">取消</el-button
        ><el-button :loading="saving" @click="save('draft')">保存草稿</el-button
        ><el-button type="primary" :loading="saving" @click="save('confirmed')"
          >确认费用</el-button
        ></template
      >
    </el-dialog>
  </main>
</template>

<style>
.el-dialog.decomposition-dialog.is-fullscreen {
  width: 100% !important;
  height: 100dvh;
  max-height: none;
  margin: 0 !important;
  padding: 0;
  border: 0;
  border-radius: 0;
}
.decomposition-dialog .el-dialog__header {
  margin: 0;
  padding: 18px 56px 18px 24px;
  border-bottom: 1px solid var(--rd-line);
}
.decomposition-dialog .el-dialog__body {
  flex: 1;
  max-height: none;
  padding: 20px 24px 30px;
  background: var(--rd-paper);
}
@media (max-width: 700px) {
  .decomposition-dialog .el-dialog__header {
    padding-left: 16px;
  }
  .decomposition-dialog .el-dialog__body {
    padding: 16px;
  }
}
</style>

<style scoped>
.profit-page {
  display: grid;
  gap: 16px;
  min-width: 0;
  width: 100%;
  max-width: 1600px;
  margin: 0 auto;
}
.profit-page > * {
  min-width: 0;
}
.profit-heading,
.profit-actions,
.section-heading,
.section-title {
  display: flex;
  align-items: center;
  gap: 12px;
}
.profit-heading {
  justify-content: space-between;
  padding: 5px 0 4px;
}
h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.025em;
}
.profit-heading p {
  margin: 7px 0 0;
  color: var(--rd-ink-soft);
  font-size: 13px;
  line-height: 1.7;
}
.profit-actions {
  flex-shrink: 0;
  flex-wrap: wrap;
  max-width: 100%;
}
.profit-actions :deep(.el-date-editor) {
  width: 174px;
}
.profit-actions :deep(.el-button) {
  margin-left: 0;
  height: 34px;
  color: var(--rd-accent);
}
.profit-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.metric-card,
.profit-section {
  background: var(--rd-paper-raised);
  border: 1px solid #e3eaf3;
  border-radius: var(--rd-radius-lg);
}
.metric-card {
  display: flex;
  align-items: flex-start;
  gap: 15px;
  padding: 22px 20px 18px;
  min-width: 0;
}
.metric-icon,
.expense-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  border-radius: 12px;
  flex-shrink: 0;
  font-size: 23px;
}
.metric-icon.blue,
.expense-icon.blue {
  color: #1468dc;
  background: #e6f1ff;
}
.metric-icon.green,
.expense-icon.green {
  color: #07965b;
  background: #e4f8ee;
}
.metric-icon.orange,
.expense-icon.orange {
  color: #c96a08;
  background: #fff0de;
}
.expense-icon.purple {
  color: #7660cf;
  background: #f0ebff;
}
.metric-icon.result {
  background: var(--rd-accent);
  color: white;
}
.metric-content {
  min-width: 0;
  flex: 1;
}
.metric-label {
  font-size: 13px;
  font-weight: 550;
  color: var(--rd-ink);
}
.metric-content strong {
  display: block;
  margin-top: 9px;
  font-size: 28px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
  letter-spacing: -0.025em;
  line-height: 1.2;
}
.metric-content small {
  font-size: 12px;
  font-weight: 400;
  letter-spacing: normal;
}
.metric-card.result {
  background: #f3f8ff;
  border-color: #c5ddff;
}
.metric-card.result strong {
  color: var(--rd-accent);
}
.metric-change {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin: 11px 0 0;
  font-size: 12px;
  color: var(--rd-muted);
}
.metric-change > span:last-child {
  display: inline-flex;
  gap: 5px;
  align-items: center;
}
.metric-change .favorable {
  color: var(--rd-success-ink);
}
.metric-change .unfavorable {
  color: var(--rd-danger-ink);
}
.metric-note {
  color: var(--rd-muted);
  font-size: 11px;
  line-height: 1.6;
  margin: 6px 0 0;
}
.profit-charts {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}
.profit-section {
  padding: 20px 22px;
  min-width: 0;
}
.profit-charts .profit-section {
  padding-top: 16px;
  padding-bottom: 16px;
}
.section-heading {
  justify-content: space-between;
  margin-bottom: 18px;
}
.section-title {
  flex-wrap: wrap;
}
h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
}
.expense-values {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}
.expense-section {
  padding-top: 14px;
  padding-bottom: 14px;
}
.expense-section .section-heading {
  margin-bottom: 10px;
}
.expense-item {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 0 20px;
  border-left: 1px solid #e4ebf4;
  min-width: 0;
}
.expense-item:first-child {
  border-left: 0;
  padding-left: 0;
}
.expense-item:last-child {
  padding-right: 0;
}
.expense-body {
  flex: 1;
  min-width: 0;
}
.expense-label {
  color: var(--rd-ink-soft);
  font-size: 12px;
}
.expense-amount {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 6px;
  flex-wrap: wrap;
}
.expense-amount strong {
  font-size: 17px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.expense-amount small {
  font-size: 12px;
  font-weight: 400;
}
.expense-track {
  height: 7px;
  background: #eef3fa;
  border-radius: 4px;
  overflow: hidden;
  flex: 1;
  min-width: 40px;
}
.expense-track i {
  display: block;
  height: 100%;
  border-radius: inherit;
}
.expense-share {
  font-size: 12px;
  color: var(--rd-muted);
  font-variant-numeric: tabular-nums;
}
.profit-note {
  font-size: 12px;
  color: var(--rd-muted);
  line-height: 1.7;
  margin: 0;
}
.expense-remark {
  color: var(--rd-muted);
  font-size: 12px;
  cursor: help;
  border-bottom: 1px dotted currentColor;
}
.contract-search {
  width: 320px;
  flex-shrink: 0;
}
.search-button {
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0;
  background: none;
  color: var(--rd-muted);
  cursor: pointer;
  width: 28px;
  height: 26px;
  padding: 0;
  font-size: 17px;
}
.search-button:hover {
  color: var(--rd-accent);
}
.contract-link,
.detail-link {
  color: var(--rd-accent);
  text-decoration: none;
  font-size: 13px;
}
.contract-link:hover,
.detail-link:hover {
  text-decoration: underline;
}
.pending-cost {
  text-decoration: none;
}
.table-amount {
  font-variant-numeric: tabular-nums;
  font-size: 13px;
}
.loss,
.metric-card .loss {
  color: var(--rd-danger-ink);
}
.table-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 14px;
}
.page-note {
  padding: 0 3px;
}
@media (max-width: 1450px) {
  .metric-card {
    padding: 20px 16px 16px;
    gap: 12px;
  }
  .metric-content strong {
    font-size: 25px;
  }
  .metric-icon {
    width: 40px;
    height: 40px;
    font-size: 21px;
  }
  .expense-item {
    padding: 0 14px;
    gap: 10px;
  }
  .expense-track {
    flex-basis: 45px;
  }
}
@media (max-width: 1200px) {
  .profit-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .profit-charts {
    grid-template-columns: 1fr;
  }
  .expense-values {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 20px 0;
  }
  .expense-item:nth-child(3) {
    border-left: 0;
    padding-left: 0;
  }
  .expense-item:nth-child(2) {
    padding-right: 0;
  }
  .contracts-heading {
    align-items: flex-start;
    flex-wrap: wrap;
  }
}
@media (max-width: 700px) {
  .profit-page {
    gap: 12px;
  }
  .profit-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 14px;
  }
  h1 {
    font-size: 18px;
  }
  .profit-heading p {
    font-size: 12px;
  }
  .profit-section {
    padding: 16px;
  }
  .metric-card {
    padding: 14px;
    gap: 9px;
  }
  .metric-icon {
    width: 32px;
    height: 32px;
    font-size: 18px;
    border-radius: 9px;
  }
  .metric-content strong {
    font-size: 22px;
  }
  .metric-label {
    font-size: 12px;
  }
  .profit-summary {
    gap: 10px;
  }
  .metric-change {
    gap: 5px;
  }
  .section-heading {
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
  }
  h2 {
    font-size: 16px;
  }
  .section-title {
    gap: 8px;
  }
  .contract-search {
    width: 100%;
  }
  .expense-icon {
    width: 34px;
    height: 34px;
    font-size: 19px;
    border-radius: 9px;
  }
  .expense-item {
    gap: 9px;
    padding: 0 12px;
  }
  .expense-amount {
    gap: 8px;
  }
  .expense-amount strong {
    width: 100%;
  }
  .expense-share {
    font-size: 11px;
  }
}
@media (max-width: 420px) {
  .metric-card {
    display: block;
  }
  .metric-icon {
    margin-bottom: 10px;
  }
  .metric-content strong {
    font-size: 23px;
  }
}

/* Decomposition content */
.decomp-content {
  display: flex;
  flex-direction: column;
  gap: 18px;
}
.decomp-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.decomp-period-badge {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}
.period-chip {
  display: inline-flex;
  align-items: center;
  padding: 4px 12px;
  border-radius: 20px;
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.period-chip.prev {
  background: #edf2f7;
  color: var(--rd-ink-soft);
  border: 1px solid var(--rd-line);
}
.period-chip.curr {
  background: var(--rd-accent-soft);
  color: var(--rd-accent-strong);
  border: 1px solid color-mix(in srgb, var(--rd-accent) 30%, #fff);
}
.period-arrow {
  color: var(--rd-muted);
  font-weight: bold;
}
.decomp-sub {
  font-size: 13px;
  color: var(--rd-muted);
}

.decomp-note-banner {
  display: flex;
  gap: 12px;
  padding: 12px 16px;
  border-radius: var(--rd-radius-lg);
  background: #ffffff;
  border: 1px solid #e2e8f0;
  box-shadow: 0 1px 3px rgba(19, 32, 53, 0.04);
}
.decomp-note-banner.has-warning {
  border-color: #fde68a;
  background: #fffdf5;
}
.decomp-note-banner .note-icon {
  font-size: 20px;
  color: var(--rd-accent);
  flex-shrink: 0;
  margin-top: 2px;
}
.decomp-note-banner.has-warning .note-icon {
  color: #d97706;
}
.decomp-note-banner .note-content {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13px;
  color: var(--rd-ink-soft);
  line-height: 1.6;
}
.decomp-note-banner .note-text {
  font-weight: 500;
}
.decomp-note-banner .note-tip {
  margin: 0;
  font-size: 12px;
  color: #92400e;
  background: #fef3c7;
  padding: 8px 12px;
  border-radius: 6px;
}

.decomp-equation-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.decomp-section-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}
.decomp-section-title h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--rd-ink);
}
.formula-tag {
  font-size: 12px;
  color: var(--rd-muted);
  background: #ffffff;
  padding: 3px 10px;
  border-radius: 4px;
  border: 1px dashed var(--rd-line);
}
.section-hint {
  font-size: 12px;
  color: var(--rd-muted);
}

.equation-flow {
  display: grid;
  grid-template-columns: minmax(180px, 1.25fr) auto minmax(140px, 1fr) auto minmax(140px, 1fr) auto minmax(165px, 1.1fr) auto minmax(165px, 1.1fr);
  align-items: stretch;
  gap: 6px;
}
.eq-operator {
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  font-weight: 700;
  color: #94a3b8;
  padding: 0 2px;
}
.eq-card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: var(--rd-radius-lg);
  padding: 14px 14px 12px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
  box-shadow: 0 1px 3px rgba(19, 32, 53, 0.03);
  transition: transform 0.15s ease, box-shadow 0.15s ease;
}
.eq-card:hover {
  box-shadow: 0 4px 12px rgba(19, 32, 53, 0.06);
}
.eq-card.result-card {
  background: linear-gradient(135deg, #f0f7ff 0%, #e6efff 100%);
  border-color: #bfdbfe;
}
.eq-card-header {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.eq-card-tag {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--rd-accent);
  color: #ffffff;
  font-weight: 600;
}
.eq-card-num {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #475569;
  font-weight: 600;
}
.eq-label {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
}
.help-icon {
  font-size: 14px;
  color: #94a3b8;
  cursor: help;
  margin-left: auto;
}
.help-icon:hover {
  color: var(--rd-accent);
}
.eq-amount {
  font-size: 20px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1.2;
}
.result-card .eq-amount {
  font-size: 22px;
}
.eq-amount.is-favorable {
  color: var(--rd-success-ink);
}
.eq-amount.is-unfavorable {
  color: var(--rd-danger-ink);
}
.eq-amount.is-zero {
  color: var(--rd-muted);
}
.eq-card-footer {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.audit-check {
  font-size: 11px;
  color: var(--rd-accent-strong);
  font-weight: 600;
}
.exact-audit-amount {
  font-variant-numeric: tabular-nums;
}
.eq-detail {
  font-size: 11px;
  color: var(--rd-ink-soft);
  font-variant-numeric: tabular-nums;
}
.eq-hint {
  font-size: 11px;
  color: var(--rd-muted);
}

.decomp-cost-card {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: var(--rd-radius-lg);
  padding: 12px 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.cost-card-left {
  display: flex;
  align-items: center;
  gap: 12px;
}
.cost-badge {
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #475569;
}
.cost-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cost-info strong {
  font-size: 14px;
  color: var(--rd-ink);
  font-variant-numeric: tabular-nums;
}
.cost-sub {
  font-size: 12px;
  color: var(--rd-muted);
}
.cost-tag {
  font-size: 12px;
  color: var(--rd-muted);
  background: #f8fafc;
  padding: 4px 8px;
  border-radius: 4px;
  border: 1px solid #e2e8f0;
  white-space: nowrap;
}

.decomp-details-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.decomp-empty-guide {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 20px;
  background: #ffffff;
  border-radius: var(--rd-radius-lg);
  border: 1px dashed var(--rd-line-strong);
}
.guide-icon {
  font-size: 24px;
  color: var(--rd-accent);
  margin-top: 2px;
  flex-shrink: 0;
}
.guide-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.guide-text strong {
  font-size: 14px;
  color: var(--rd-ink);
}
.guide-text p {
  margin: 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--rd-ink-soft);
}

.decomp-table {
  border-radius: var(--rd-radius);
  overflow: hidden;
}
.table-num {
  font-variant-numeric: tabular-nums;
  font-weight: 550;
  font-size: 13px;
}
.table-num.is-favorable {
  color: var(--rd-success-ink);
}
.table-num.is-unfavorable {
  color: var(--rd-danger-ink);
}
.table-num.is-zero {
  color: var(--rd-muted);
}

.decomp-footer-notes {
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: var(--rd-radius-lg);
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.footer-note-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--rd-ink-soft);
}
.note-bullet {
  font-size: 14px;
  line-height: 1.4;
}

@media (max-width: 1100px) {
  .equation-flow {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .eq-operator {
    display: none;
  }
}
@media (max-width: 700px) {
  .decomp-content {
    gap: 14px;
  }
  .decomp-cost-card {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>

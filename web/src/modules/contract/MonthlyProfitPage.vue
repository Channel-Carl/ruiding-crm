<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  beijingToday,
  monthlyExpenseInputSchema,
  parseCurrencyAmount,
  type MonthlyExpenseInput,
  type MonthlyProfit,
} from '@ruiding/shared';
import { getMonthlyProfit, saveMonthlyExpense } from '@/api/monthly-profit';
import { yuan } from '@/utils/format';

const route = useRoute();
const router = useRouter();
const month = computed(() => String(route.query.month ?? beijingToday().slice(0, 7)));
const page = computed(() => Number(route.query.page ?? 1));
const report = ref<MonthlyProfit | null>(null);
const loading = ref(false);
const error = ref('');
let request = 0;
const dialog = ref(false);
const saving = ref(false);
const saveError = ref('');
const editMonth = ref('');
const rowVersion = ref(0);
const remark = ref('');
const expenseFields = [
  {
    key: 'outboundFreightCents',
    label: '对外运费',
    help: '从公司发给客户的运费，不含采购进货运费',
  },
  { key: 'laborCents', label: '人工', help: '当月人工费用合计' },
  { key: 'rentCents', label: '房租', help: '归属当月的房租' },
  { key: 'otherCents', label: '其他费用', help: '其余费用合计，可在备注中说明' },
] as const;
type ExpenseKey = (typeof expenseFields)[number]['key'];
const amounts = ref<Record<ExpenseKey, string>>({
  outboundFreightCents: '',
  laborCents: '',
  rentCents: '',
  otherCents: '',
});
const expenseConfirmed = computed(() => report.value?.expense?.status === 'confirmed');
function displayAmount(value: number | null | undefined) {
  return value === null || value === undefined ? '—' : yuan(value);
}

async function load() {
  const current = ++request;
  loading.value = true;
  error.value = '';
  report.value = null;
  try {
    const result = await getMonthlyProfit(month.value, page.value);
    if (current === request) report.value = result;
  } catch (cause) {
    if (current === request)
      error.value = cause instanceof Error ? cause.message : '月度利润加载失败';
  } finally {
    if (current === request) loading.value = false;
  }
}
watch([month, page], load, { immediate: true });
onBeforeUnmount(() => {
  request += 1;
});

function selectMonth(value: string) {
  void router.replace({ query: { month: value } });
}
function selectPage(value: number) {
  void router.replace({ query: { month: month.value, page: value } });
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
</script>

<template>
  <main class="profit-page">
    <header class="profit-heading">
      <div>
        <h1>月度利润</h1>
        <p>整单发完的合同毛利，扣除当月经营费用。</p>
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
        <el-button :loading="loading" @click="load">刷新</el-button>
      </div>
    </header>
    <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
    <el-skeleton v-else-if="loading" :rows="6" animated />
    <template v-else-if="report">
      <section class="profit-summary" aria-label="月度经营汇总">
        <article>
          <span>实际合同额</span
          ><strong>{{ yuan(report.summary.actualAmountCents) }}<small> 元</small></strong>
          <p>{{ report.summary.contractCount }} 份合同整单发完</p>
        </article>
        <article>
          <span>合同毛利合计</span
          ><strong>{{ displayAmount(report.summary.marginCents) }}<small> 元</small></strong>
          <p v-if="report.summary.pendingCostCount">
            {{ report.summary.pendingCostCount }} 份成本待核对 · 已核算毛利
            {{ yuan(report.summary.knownMarginCents) }} 元
          </p>
          <p v-else>已扣商品采购及进货费用</p>
        </article>
        <article>
          <span>月度费用合计</span
          ><strong>{{ displayAmount(report.summary.expenseCents) }}<small> 元</small></strong>
          <p>{{ expenseConfirmed ? '费用已确认' : '费用待补齐或确认' }}</p>
        </article>
        <article class="profit-result">
          <span>经营利润</span
          ><strong
            :class="{ loss: report.summary.profitCents !== null && report.summary.profitCents < 0 }"
            >{{ displayAmount(report.summary.profitCents) }}<small> 元</small></strong
          >
          <p>
            {{
              report.summary.profitCents === null
                ? '成本及费用完整后计算'
                : '合同毛利合计 − 月度费用'
            }}
          </p>
        </article>
      </section>

      <section class="profit-section" aria-label="当月经营费用">
        <div class="section-heading">
          <div>
            <h2>当月经营费用</h2>
            <el-tag :type="expenseConfirmed ? 'success' : 'warning'" size="small">{{
              expenseConfirmed ? '已确认' : '待补 / 草稿'
            }}</el-tag>
          </div>
          <el-button type="primary" plain @click="openExpenses">{{
            report.expense ? '修改月度费用' : '录入月度费用'
          }}</el-button>
        </div>
        <div class="expense-values">
          <div v-for="field in expenseFields" :key="field.key">
            <span>{{ field.label }}</span
            ><strong>{{
              report.expense?.[field.key] === null || report.expense?.[field.key] === undefined
                ? '待补'
                : `${yuan(report.expense[field.key]!)} 元`
            }}</strong>
          </div>
        </div>
        <p v-if="report.expense?.remark" class="expense-remark">{{ report.expense.remark }}</p>
        <p class="profit-note">
          留空表示待补，无此项费用请填 0。采购进货运费已计入合同成本，不要在这里重复填写。
        </p>
      </section>

      <section class="profit-section" aria-label="本月合同毛利">
        <div class="section-heading">
          <h2>本月合同毛利</h2>
          <span class="profit-note">按整单最后一次有效发货月份归属</span>
        </div>
        <el-table :data="report.items" empty-text="本月没有整单发货完成的合同" stripe>
          <el-table-column label="合同" min-width="230"
            ><template #default="{ row }"
              ><el-link type="primary" @click="router.push(`/contracts/${row.id}`)">{{
                row.contractNo
              }}</el-link>
              <div class="contract-title">{{ row.title }}</div></template
            ></el-table-column
          >
          <el-table-column prop="lastShippedDate" label="整单发完日期" width="130" />
          <el-table-column label="实际合同额（元）" min-width="145" align="right"
            ><template #default="{ row }">{{
              yuan(row.actualAmountCents)
            }}</template></el-table-column
          >
          <el-table-column label="采购费用（元）" min-width="140" align="right"
            ><template #default="{ row }">{{
              displayAmount(row.procurementCostCents)
            }}</template></el-table-column
          >
          <el-table-column label="毛利（元）" min-width="130" align="right"
            ><template #default="{ row }">{{
              displayAmount(row.marginCents)
            }}</template></el-table-column
          >
          <el-table-column label="核算情况" min-width="200"
            ><template #default="{ row }"
              ><span v-if="row.marginCents !== null">已核算</span
              ><span v-else class="pending-cost">{{
                row.problems.join('；') || '成本待核对'
              }}</span></template
            ></el-table-column
          >
        </el-table>
        <el-pagination
          v-if="report.total > report.pageSize"
          :current-page="page"
          :page-size="report.pageSize"
          :total="report.total"
          layout="prev, pager, next, total"
          @current-change="selectPage"
        />
      </section>
      <p class="profit-note">
        未发完的合同暂不计入。毛利按当前采购核算价计算，补录进货费用或修改采购价会更新原归属月份；本页为经营统计，未做期间封账。
      </p>
    </template>

    <el-dialog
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

<style scoped>
.profit-page {
  display: grid;
  gap: 18px;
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
.section-heading > div {
  display: flex;
  align-items: center;
  gap: 12px;
}
.profit-heading,
.section-heading {
  justify-content: space-between;
}
h1 {
  margin: 0;
  font-size: 26px;
  letter-spacing: -0.5px;
}
.profit-heading p {
  margin: 6px 0 0;
  color: var(--rd-ink-soft);
  font-size: 13px;
}
.profit-actions :deep(.el-date-editor) {
  width: 170px;
}
.profit-summary {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.profit-summary article,
.profit-section {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  padding: 18px;
}
.profit-summary article {
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.profit-summary article > span,
.expense-values span {
  color: var(--rd-ink-soft);
  font-size: 13px;
}
.profit-summary strong {
  font-size: 25px;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.profit-summary small {
  font-size: 12px;
  font-weight: 400;
}
.profit-summary p {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--rd-ink-soft);
}
.profit-summary .profit-result {
  background: #edf4ff;
  border-color: #c9dcf7;
}
.profit-result strong {
  color: var(--rd-accent);
}
.profit-result strong.loss {
  color: var(--el-color-danger);
}
h2 {
  margin: 0;
  font-size: 16px;
}
.section-heading {
  margin-bottom: 18px;
}
.expense-values {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 16px;
}
.expense-values > div {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.expense-values strong {
  font-size: 18px;
  overflow-wrap: anywhere;
}
.profit-note {
  font-size: 12px;
  color: var(--rd-ink-soft);
  line-height: 1.8;
  margin: 12px 0 0;
}
.section-heading .profit-note {
  margin: 0;
}
.expense-remark {
  margin-bottom: 0;
  font-size: 13px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.contract-title {
  font-size: 12px;
  color: var(--rd-ink-soft);
  margin-top: 4px;
}
.pending-cost {
  font-size: 12px;
  color: var(--el-color-warning-dark-2);
}
.el-pagination {
  margin-top: 18px;
  justify-content: flex-end;
}
@media (max-width: 1100px) {
  .profit-summary {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 700px) {
  .profit-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .expense-values {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .profit-summary article,
  .profit-section {
    padding: 14px;
  }
  .profit-summary strong {
    font-size: 21px;
  }
  .section-heading {
    align-items: flex-start;
    flex-wrap: wrap;
  }
}
</style>

<script setup lang="ts">
import RelatedQueryColumn from '../../../components/RelatedQueryColumn.vue';
import { computed, ref } from 'vue';
import { Money } from '@element-plus/icons-vue';
import type { InstallmentWithDerived, PaymentMethod, ReceiptPublic } from '@ruiding/shared';
import { PAYMENT_METHOD_LABELS, labelOf } from '@ruiding/shared';
import { beijingToday } from '../../../lib/beijing-time';
import { yuan } from '@/utils/format';

const props = defineProps<{
  amountCents: number;
  receivedTotalCents: number;
  outstandingCents: number;
  receipts: ReceiptPublic[];
  payableInstallments: InstallmentWithDerived[];
  canRegister: boolean;
  saving: boolean;
  error: string;
  loading?: boolean;
  loadError?: string;
}>();

const emit = defineEmits<{
  (
    e: 'register',
    payload: {
      installmentId: number;
      amountYuan: string;
      method: PaymentMethod;
      receivedDate: string;
      idempotencyKey: string;
    },
  ): void;
  (e: 'retry'): void;
}>();

const METHOD_OPTIONS = (
  Object.entries(PAYMENT_METHOD_LABELS) as Array<[PaymentMethod, string]>
).map(([value, label]) => ({ value, label }));

const dialogOpen = ref(false);
const selectedInstallmentId = ref<number>(0);
// Stable per dialog session: reused on retry after a failed submit (the server
// may have committed without the response reaching us), regenerated only when a
// new registration starts.
const idempotencyKey = ref('');
const form = ref<{ receivedDate: string; amountYuan: string; method: PaymentMethod }>({
  receivedDate: '',
  amountYuan: '',
  method: 'bank_transfer',
});

const reversedOriginalIds = computed(
  () =>
    new Set(
      props.receipts
        .filter((receipt) => receipt.reversalOfReceiptId !== null && !receipt.voidedAt)
        .map((receipt) => receipt.reversalOfReceiptId!),
    ),
);

function receiptAmountCents(receipt: ReceiptPublic): number {
  return receipt.reversalOfReceiptId ? -receipt.amountCents : receipt.amountCents;
}

function receiptNature(receipt: ReceiptPublic): string {
  if (receipt.reversalOfReceiptId) return '冲正记录';
  if (reversedOriginalIds.value.has(receipt.id)) return '已冲正';
  return '有效到款';
}

const paymentProgress = computed(() => {
  if (!props.amountCents) return 0;
  return Math.min(100, Math.round((props.receivedTotalCents / props.amountCents) * 100));
});

function openDialog() {
  form.value = {
    receivedDate: beijingToday(),
    amountYuan: '',
    method: 'bank_transfer',
  };
  selectedInstallmentId.value = props.payableInstallments[0]?.id ?? 0;
  idempotencyKey.value = crypto.randomUUID();
  dialogOpen.value = true;
}

function onSubmit() {
  emit('register', {
    installmentId: selectedInstallmentId.value,
    amountYuan: form.value.amountYuan,
    method: form.value.method,
    receivedDate: form.value.receivedDate,
    idempotencyKey: idempotencyKey.value,
  });
}

function closeDialog() {
  dialogOpen.value = false;
}

defineExpose({
  openDialog,
  closeDialog,
});
</script>

<template>
  <section id="contract-payments" class="detail-panel">
    <div class="panel-heading panel-heading--payment">
      <div>
        <span class="panel-heading__icon"><Money /></span>
        <h2>收款记录</h2>
      </div>
      <strong>{{ paymentProgress }}% <small>已回款</small></strong>
    </div>
    <div class="payment-summary">
      <span>应收（合同金额） {{ yuan(amountCents) }} 元</span>
      <span>已回 {{ yuan(receivedTotalCents) }} 元</span>
      <span>未收 {{ yuan(outstandingCents) }} 元</span>
    </div>
    <div class="payment-progress"><i :style="{ transform: `scaleX(${Math.min(100, Math.max(0, paymentProgress)) / 100})` }" /></div>
    <el-skeleton v-if="loading" :rows="2" animated />
    <el-alert
      v-else-if="loadError"
      :title="loadError"
      type="error"
      :closable="false"
      show-icon
    >
      <el-button link type="primary" size="small" @click="emit('retry')">重试</el-button>
    </el-alert>
    <template v-else>
      <el-table v-if="receipts.length" :data="receipts" size="small" class="detail-table">
        <el-table-column prop="receivedDate" label="日期" width="110" />
        <el-table-column label="金额（元）" min-width="110">
          <template #default="{ row }">{{ yuan(receiptAmountCents(row)) }}</template>
        </el-table-column>
        <el-table-column label="方式" min-width="100">
          <template #default="{ row }">{{ labelOf(PAYMENT_METHOD_LABELS, row.method) }}</template>
        </el-table-column>
        <el-table-column label="性质" min-width="100">
          <template #default="{ row }">{{ receiptNature(row) }}</template>
        </el-table-column>
        <RelatedQueryColumn entity-type="payment_receipt" />
      </el-table>
      <p v-else class="empty-copy">暂无到款记录</p>
      <div v-if="canRegister" class="panel-actions">
        <el-button size="small" type="primary" @click="openDialog">登记到款</el-button>
      </div>
    </template>

    <el-dialog v-model="dialogOpen" title="登记到款" width="400px" append-to-body>
      <el-alert
        v-if="error"
        :title="error"
        type="error"
        show-icon
        :closable="false"
        class="receipt-error"
      />
      <el-form label-position="top">
        <el-form-item v-if="payableInstallments.length" label="回款期次">
          <el-select v-model="selectedInstallmentId">
            <el-option
              v-for="item in payableInstallments"
              :key="item.id"
              :label="
                `${item.seqNo}. ${item.name}` +
                (item.outstandingCents > 0 ? ` · 未收 ${yuan(item.outstandingCents)} 元` : '')
              "
              :value="item.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="到款日期">
          <el-date-picker
            v-model="form.receivedDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择到款日期"
            popper-class="rd-date-popper"
            class="date-control"
          />
        </el-form-item>
        <el-form-item label="金额（元）">
          <el-input v-model="form.amountYuan" />
        </el-form-item>
        <el-form-item label="方式">
          <el-select v-model="form.method">
            <el-option
              v-for="item in METHOD_OPTIONS"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="dialogOpen = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="onSubmit">保存</el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
@import './contract-detail-shared.css';

.panel-heading--payment strong {
  color: var(--rd-accent);
  font-size: 13px;
  font-weight: 700;
}

.panel-heading--payment strong small {
  color: var(--rd-muted);
  font-size: 11px;
  font-weight: 500;
}

.payment-summary {
  display: flex;
  gap: 8px 18px;
  justify-content: space-between;
  padding: 9px 14px 7px;
  color: var(--rd-ink-soft);
  font-size: 12px;
  flex-wrap: wrap;
}

.payment-progress {
  height: 3px;
  margin: 0 14px 9px;
  overflow: hidden;
  border-radius: 999px;
  background: #e6edf7;
}

.payment-progress i {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--rd-accent), #418cf2);
  transform-origin: left;
  transition: transform 360ms ease;
}

.receipt-error {
  margin-bottom: 12px;
}

.date-control {
  width: 100%;
}
</style>

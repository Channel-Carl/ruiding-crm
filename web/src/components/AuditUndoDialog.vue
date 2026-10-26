<script setup lang="ts">
import { computed, ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import type {
  AuditLogPublic,
  AuditUndoPreview,
  AuditUndoResult,
  ContractUndoRequest,
  ContractUndoResult,
  DeliveryUndoResult,
  GoodsReceiptUndoResult,
} from '@ruiding/shared';
import {
  CONTRACT_STATUS_LABELS,
  DELIVERY_ORDER_STATUS_LABELS,
  GOODS_RECEIPT_STATUS_LABELS,
  labelOf,
} from '@ruiding/shared';
import { previewAuditUndo, executeAuditUndo } from '../api/foundation';
import { ApiClientError } from '../api/client';
import { parseContentLoadFailure } from '../lib/api-error';
import { yuan } from '../utils/format';
import { undoActionLabel } from '../lib/audit-undo';
const queryClient = useQueryClient();

const emit = defineEmits<{
  success: [result: AuditUndoResult];
  'view-record': [id: number];
}>();
// 撤销弹窗
const undoOpen = ref(false);
const undoSourceId = ref(0);
const undoSourceAction = ref('');
const undoIsPayment = computed(() => undoSourceAction.value === 'payment_receipt.create');
const undoIsDelivery = computed(() => undoSourceAction.value === 'delivery_order.created');
const undoIsGoodsReceipt = computed(() => undoSourceAction.value === 'goods_receipt.confirm');
const undoPreview = ref<AuditUndoPreview | null>(null);
const undoResult = ref<AuditUndoResult | null>(null);

function isContractUndoResult(result: AuditUndoResult): result is ContractUndoResult {
  return ['draft', 'signed', 'performing'].includes(result.applied.status);
}
function isDeliveryUndoResult(result: AuditUndoResult): result is DeliveryUndoResult {
  return result.applied.status === 'reversed' && 'deliveryId' in result.applied;
}
function isGoodsReceiptUndoResult(result: AuditUndoResult): result is GoodsReceiptUndoResult {
  return result.applied.status === 'reversed' && 'goodsReceiptId' in result.applied;
}
const contractUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isContractUndoResult(result) ? result : null;
});
const deliveryUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isDeliveryUndoResult(result) ? result : null;
});
const goodsReceiptUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isGoodsReceiptUndoResult(result) ? result : null;
});
const undoTitle = computed(() =>
  undoIsPayment.value
    ? '撤回到款'
    : undoIsDelivery.value
      ? '撤回发货'
      : undoIsGoodsReceipt.value
        ? '撤回收货'
        : undoActionLabel(undoSourceAction.value),
);
const undoSuccessTitle = computed(() =>
  undoIsPayment.value
    ? '该笔到款已作废'
    : undoIsDelivery.value
      ? '该次发货已撤回'
      : undoIsGoodsReceipt.value
        ? '该次收货已撤回'
        : undoSourceAction.value === 'contract.complete' ||
            undoSourceAction.value === 'contract.complete_override'
          ? '该次合同完成已撤销'
          : `${undoTitle.value}已完成`,
);
const undoReasonPlaceholder = computed(() =>
  undoIsPayment.value
    ? '说明这笔到款误录的原因'
    : undoIsDelivery.value
      ? '说明这次发货误录的原因'
      : undoIsGoodsReceipt.value
        ? '说明这次收货误录的原因'
        : `说明本次${undoTitle.value}的原因`,
);
const undoConfirmLabel = computed(() =>
  undoIsPayment.value
    ? '确认撤回到款'
    : undoIsDelivery.value
      ? '确认撤回发货'
      : undoIsGoodsReceipt.value
        ? '确认撤回收货'
        : `确认${undoTitle.value.replace('合同', '')}`,
);
const undoLoading = ref(false);
const undoSubmitting = ref(false);
const undoError = ref('');
const undoReason = ref('');
const undoKey = ref('');
const undoAttempt = ref<ContractUndoRequest | null>(null);
const undoReasonError = ref('');

async function openUndo(row: Pick<AuditLogPublic, 'id' | 'action'>) {
  const id = row.id;
  if (undoSourceId.value !== id || undoResult.value) {
    undoReason.value = '';
    undoKey.value = crypto.randomUUID();
    undoAttempt.value = null;
  }
  undoSourceId.value = id;
  undoSourceAction.value = row.action;
  undoOpen.value = true;
  undoResult.value = null;
  undoReasonError.value = '';
  await checkUndo();
}

async function checkUndo() {
  undoLoading.value = true;
  undoPreview.value = null;
  undoError.value = '';
  try {
    undoPreview.value = await previewAuditUndo(undoSourceId.value);
  } catch (error) {
    undoError.value = parseContentLoadFailure(error, '无法检查撤销资格').errorMessage;
  } finally {
    undoLoading.value = false;
  }
}

function closeUndo(done: () => void) {
  if (!undoSubmitting.value && !undoAttempt.value) done();
}

const undoContract = computed(() => {
  const p = undoPreview.value;
  return p && 'contract' in p && p.contract ? p.contract : null;
});
const undoSubmitRowVersion = computed<number | null>(() => {
  const p = undoPreview.value;
  if (!p) return null;
  if ('delivery' in p) return p.delivery?.rowVersion ?? null;
  if ('goodsReceipt' in p) return p.goodsReceipt?.rowVersion ?? null;
  return p.contract?.rowVersion ?? null;
});

async function submitUndo() {
  if (undoSubmitting.value) return;
  undoReasonError.value = '';
  if (!undoAttempt.value) {
    if (!undoReason.value.trim()) {
      undoReasonError.value = '请填写撤销原因';
      return;
    }
    const rowVersion = undoSubmitRowVersion.value;
    if (!undoPreview.value?.eligible || rowVersion == null) return;
    undoAttempt.value = {
      rowVersion,
      reason: undoReason.value.trim(),
      idempotencyKey: undoKey.value,
    };
  }
  undoSubmitting.value = true;
  undoError.value = '';
  try {
    undoResult.value = await executeAuditUndo(undoSourceId.value, undoAttempt.value);
    undoAttempt.value = null;
    await queryClient.cancelQueries();
    void queryClient.invalidateQueries();
    emit('success', undoResult.value);
  } catch (error) {
    undoError.value = parseContentLoadFailure(
      error,
      '撤销结果暂未确认，请使用原请求重试',
    ).errorMessage;
    if (error instanceof ApiClientError && error.status < 500) {
      undoAttempt.value = null;
      await checkUndo();
      undoError.value = error.message;
    }
  } finally {
    undoSubmitting.value = false;
  }
}

defineExpose({ openUndo });
</script>

<template>
  <!-- 撤销弹窗 -->
  <el-dialog
    v-model="undoOpen"
    :title="undoTitle"
    width="560px"
    append-to-body
    :before-close="closeUndo"
    :close-on-click-modal="false"
    :close-on-press-escape="!undoSubmitting && !undoAttempt"
  >
    <p v-if="undoIsPayment">
      作废这笔误录到款后，该笔金额不再计入有效到款。
      原登记记录和撤回记录会保留；如需重录，请前往合同详情登记。
    </p>
    <p v-else-if="undoIsDelivery">
      撤回这次误录发货会恢复本次发货的库存与设备状态。
      只处理本次发货自身的效果；如果已有签收、安装、验收、售后等有效下游，会明确拒绝。
    </p>
    <p v-else-if="undoIsGoodsReceipt">
      撤回这次收货确认会恢复本次入库的库存与采购单状态。
      如果本次入库已被有效交付、占用、设备链接或后续库存使用，会明确拒绝。
    </p>
    <p v-else-if="undoSourceAction === 'contract.start_performance'">
      将合同退回已签署，保留已有回款、发货、库存、设备和明细。请先撤销后续的合同状态操作。
    </p>
    <p v-else-if="undoSourceAction === 'contract.cancel'">
      将合同恢复到作废前的状态，并恢复本次释放的原库存占用。原库存已被使用、占用或数量不足时不能撤销。
    </p>
    <p v-else-if="['contract.sign', 'contract.sign_with_win'].includes(undoSourceAction)">
      将合同退回草稿，取消本次自动创建的回款计划，归档本次生成的设备及默认维护计划，释放本次新增占用，并恢复本次推进的商机状态。已有有效后续或关联内容已被修改时不能撤销。
    </p>
    <p v-else>将合同恢复为执行中，保留完成说明、回款、发货、库存、设备和明细。</p>
    <p v-if="!undoIsPayment && !undoIsDelivery && !undoIsGoodsReceipt" class="text-muted">
      启用前的历史合同不支持这些合同状态撤销。
    </p>
    <el-skeleton v-if="undoLoading" :rows="3" animated />
    <el-alert v-if="undoError" :title="undoError" type="error" :closable="false" show-icon />
    <template v-if="undoResult">
      <el-alert :title="undoSuccessTitle" type="success" :closable="false" show-icon />
      <p v-if="contractUndoResult">
        撤销时恢复为{{
          labelOf(CONTRACT_STATUS_LABELS, contractUndoResult.applied.status)
        }}；当前合同为{{ labelOf(CONTRACT_STATUS_LABELS, contractUndoResult.current.status) }}。
      </p>
      <p v-if="deliveryUndoResult">
        发货单 {{ deliveryUndoResult.current.deliveryNo }} 已撤回，发货库存与设备状态已恢复。
      </p>
      <p v-if="goodsReceiptUndoResult">
        收货单
        {{ goodsReceiptUndoResult.current.receiptNo }} 已撤回，本次入库库存与采购单状态已恢复。
      </p>
      <el-button
        link
        type="primary"
        @click="
          undoOpen = false;
          emit('view-record', undoResult.undoAuditLogId);
        "
      >
        查看撤销记录
      </el-button>
    </template>
    <template v-else>
      <template v-if="undoPreview">
        <p v-if="undoContract">
          {{ undoContract.contractNo }} · {{ undoContract.title }}<br />当前{{
            labelOf(CONTRACT_STATUS_LABELS, undoContract.status)
          }}
        </p>
        <p
          v-if="
            undoPreview.targetStatus === 'voided' && 'receipt' in undoPreview && undoPreview.receipt
          "
        >
          到款 · {{ undoPreview.receipt.receivedDate }} · ¥{{
            yuan(undoPreview.receipt.amountCents)
          }}
        </p>
        <p v-if="'delivery' in undoPreview && undoPreview.delivery">
          发货单 {{ undoPreview.delivery.deliveryNo }}
          <template v-if="undoPreview.delivery.contractNo">
            · {{ undoPreview.delivery.contractNo }}
          </template>
          <br />当前{{ labelOf(DELIVERY_ORDER_STATUS_LABELS, undoPreview.delivery.status) }}
        </p>
        <p v-if="'goodsReceipt' in undoPreview && undoPreview.goodsReceipt">
          收货单 {{ undoPreview.goodsReceipt.receiptNo }}
          <template v-if="undoPreview.goodsReceipt.purchaseOrderNo">
            · {{ undoPreview.goodsReceipt.purchaseOrderNo }}
          </template>
          <br />当前{{ labelOf(GOODS_RECEIPT_STATUS_LABELS, undoPreview.goodsReceipt.status) }}
        </p>
        <el-alert
          v-for="blocker in undoPreview.blockers"
          :key="blocker.code"
          :title="blocker.message"
          type="warning"
          :closable="false"
        />
        <el-button
          v-if="undoPreview.processedAuditLogId"
          link
          type="primary"
          @click="
            undoOpen = false;
            emit('view-record', undoPreview.processedAuditLogId);
          "
        >
          查看已撤销记录
        </el-button>
      </template>
      <el-form label-position="top" @submit.prevent="submitUndo">
        <el-form-item label="撤销原因" :error="undoReasonError">
          <el-input
            v-model="undoReason"
            type="textarea"
            :rows="3"
            maxlength="500"
            show-word-limit
            :disabled="undoSubmitting || !!undoAttempt"
            :placeholder="undoReasonPlaceholder"
            data-testid="undo-reason"
          />
        </el-form-item>
      </el-form>
      <p v-if="undoAttempt" class="text-muted">撤销结果尚未确认，请重试确认；重试不会重复撤销。</p>
    </template>
    <template #footer>
      <el-button :disabled="undoSubmitting || !!undoAttempt" @click="undoOpen = false">
        关闭
      </el-button>
      <el-button
        v-if="!undoResult && !undoAttempt"
        :loading="undoLoading"
        :disabled="undoSubmitting"
        @click="checkUndo"
      >
        重新检查
      </el-button>
      <el-button
        v-if="!undoResult"
        type="warning"
        :loading="undoSubmitting"
        :disabled="undoLoading || (!undoAttempt && !undoPreview?.eligible)"
        @click="submitUndo"
      >
        {{ undoAttempt && !undoSubmitting ? '重试确认撤销结果' : undoConfirmLabel }}
      </el-button>
    </template>
  </el-dialog>
</template>

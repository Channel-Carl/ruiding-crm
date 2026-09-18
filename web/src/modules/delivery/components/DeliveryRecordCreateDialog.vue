<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  beijingToday,
  type ContractListItem,
  type DeliveryContractOption,
  type DeliveryItemInput,
} from '@ruiding/shared';
import { listContracts } from '../../../api/contract';
import { createDeliveryOrder, getDeliveryOptions } from '../../../api/delivery';
import { formatApiError } from '../../../lib/api-error';

const props = defineProps<{
  modelValue: boolean;
  contractId?: number;
  contractLabel?: string;
}>();

const emit = defineEmits<{
  (event: 'update:modelValue', value: boolean): void;
  (event: 'created', value: { id: number; deliveryNo: string }): void;
}>();

interface FormLine {
  contractItemId: number | undefined;
  selectedAssetIds: number[];
  quantity: number;
}

const submitting = ref(false);
const loadingContracts = ref(false);
const loadingOptions = ref(false);
const optionsLoaded = ref(false);
const createIdempotencyKey = ref('');
const contractOptions = ref<ContractListItem[]>([]);
const deliveryOptions = ref<DeliveryContractOption[]>([]);

const createForm = ref({
  contractId: undefined as number | undefined,
  shippedDate: beijingToday(),
  carrierName: '',
  trackingNo: '',
  recipientName: '',
  recipientPhone: '',
  shippingAddress: '',
  remark: '',
  lines: [emptyLine()],
});

const dialogOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const fixedContract = computed(() => Boolean(props.contractId));
const fixedContractLabel = computed(
  () => props.contractLabel?.trim() || (props.contractId ? `合同 #${props.contractId}` : ''),
);

const availableContractItems = computed(() =>
  deliveryOptions.value.filter((opt) => opt.remainingQuantity > 0),
);

function emptyLine(): FormLine {
  return {
    contractItemId: undefined,
    selectedAssetIds: [],
    quantity: 1,
  };
}

function resetForm() {
  createIdempotencyKey.value = crypto.randomUUID();
  createForm.value = {
    contractId: props.contractId,
    shippedDate: beijingToday(),
    carrierName: '',
    trackingNo: '',
    recipientName: '',
    recipientPhone: '',
    shippingAddress: '',
    remark: '',
    lines: [emptyLine()],
  };
  deliveryOptions.value = [];
  optionsLoaded.value = false;
}

async function loadContractOptions() {
  if (contractOptions.value.length || loadingContracts.value) return;
  loadingContracts.value = true;
  try {
    const result = await listContracts({ page: 1, pageSize: 100, archived: 'false' });
    contractOptions.value = result.items.filter((c) => ['signed', 'performing'].includes(c.status));
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载合同选项失败'));
  } finally {
    loadingContracts.value = false;
  }
}

async function handleContractChange(contractId?: number) {
  deliveryOptions.value = [];
  optionsLoaded.value = false;
  createForm.value.lines = [emptyLine()];
  if (!contractId) return;

  loadingOptions.value = true;
  try {
    deliveryOptions.value = await getDeliveryOptions(contractId);
    optionsLoaded.value = true;
    if (availableContractItems.value.length > 0) {
      const first = availableContractItems.value[0]!;
      const autoIds = first.recommendedAssetIds ? [...first.recommendedAssetIds] : [];
      createForm.value.lines = [
        {
          contractItemId: first.contractItemId,
          selectedAssetIds: autoIds,
          quantity: first.createsCustomerAsset ? Math.max(autoIds.length, 1) : first.remainingQuantity,
        },
      ];
    }
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载可发货明细失败'));
  } finally {
    loadingOptions.value = false;
  }
}

function getOption(contractItemId?: number): DeliveryContractOption | undefined {
  if (!contractItemId) return undefined;
  return deliveryOptions.value.find((opt) => opt.contractItemId === contractItemId);
}

function handleContractItemChange(line: FormLine) {
  const opt = getOption(line.contractItemId);
  if (opt) {
    if (opt.createsCustomerAsset && opt.recommendedAssetIds && opt.recommendedAssetIds.length > 0) {
      line.selectedAssetIds = [...opt.recommendedAssetIds];
      line.quantity = opt.recommendedAssetIds.length;
    } else {
      line.selectedAssetIds = [];
      line.quantity = opt.createsCustomerAsset ? 1 : opt.remainingQuantity;
    }
  } else {
    line.selectedAssetIds = [];
    line.quantity = 1;
  }
}

function addLine() {
  const line = emptyLine();
  const unused = availableContractItems.value.find(
    (opt) => !createForm.value.lines.some((l) => l.contractItemId === opt.contractItemId),
  );
  if (unused) {
    line.contractItemId = unused.contractItemId;
    if (unused.createsCustomerAsset && unused.recommendedAssetIds && unused.recommendedAssetIds.length > 0) {
      line.selectedAssetIds = [...unused.recommendedAssetIds];
      line.quantity = unused.recommendedAssetIds.length;
    } else {
      line.quantity = unused.createsCustomerAsset ? 1 : unused.remainingQuantity;
    }
  }
  createForm.value.lines.push(line);
}

function removeLine(index: number) {
  if (createForm.value.lines.length > 1) {
    createForm.value.lines.splice(index, 1);
  }
}

async function submitCreate() {
  if (!createForm.value.contractId) {
    ElMessage.warning('请选择关联合同');
    return;
  }
  if (!createForm.value.shippedDate) {
    ElMessage.warning('请选择发货日期');
    return;
  }

  const items: DeliveryItemInput[] = [];

  for (let i = 0; i < createForm.value.lines.length; i++) {
    const line = createForm.value.lines[i]!;
    if (!line.contractItemId) {
      ElMessage.warning(`请选择第 ${i + 1} 行的发货产品`);
      return;
    }
    const opt = getOption(line.contractItemId);
    if (!opt) continue;

    if (opt.createsCustomerAsset) {
      if (line.selectedAssetIds.length === 0) {
        ElMessage.warning(`请选择「${opt.modelSnapshot || opt.description}」要发货的设备序列号`);
        return;
      }
      if (line.selectedAssetIds.length > opt.remainingQuantity) {
        ElMessage.warning(`「${opt.modelSnapshot}」所选设备数量 (${line.selectedAssetIds.length}) 超过待发数量 (${opt.remainingQuantity})`);
        return;
      }
      for (const assetKey of line.selectedAssetIds) {
        const matched = opt.assets.find((a) => a.id === assetKey || a.serialNo === String(assetKey));
        items.push({
          contractItemId: line.contractItemId,
          targetAssetId: matched?.assetId ?? (matched?.source === 'asset' ? matched.id : undefined),
          inventoryItemId: matched?.inventoryItemId ?? (matched?.source === 'inventory' ? matched.id : undefined),
          serialNo: matched?.serialNo,
          quantity: 1,
        });
      }
    } else {
      if (!line.quantity || line.quantity < 1) {
        ElMessage.warning(`请填写「${opt.modelSnapshot || opt.description}」的发货数量`);
        return;
      }
      if (line.quantity > opt.remainingQuantity) {
        ElMessage.warning(`「${opt.modelSnapshot}」发货数量 (${line.quantity}) 超过待发数量 (${opt.remainingQuantity})`);
        return;
      }
      items.push({
        contractItemId: line.contractItemId,
        quantity: line.quantity,
      });
    }
  }

  if (items.length === 0) {
    ElMessage.warning('至少需要添加一项发货明细');
    return;
  }

  submitting.value = true;
  try {
    const result = await createDeliveryOrder({
      contractId: createForm.value.contractId,
      shippedDate: createForm.value.shippedDate,
      carrierName: createForm.value.carrierName || undefined,
      trackingNo: createForm.value.trackingNo || undefined,
      recipientName: createForm.value.recipientName || undefined,
      recipientPhone: createForm.value.recipientPhone || undefined,
      shippingAddress: createForm.value.shippingAddress || undefined,
      isDirectShip: false,
      remark: createForm.value.remark || undefined,
      idempotencyKey: createIdempotencyKey.value,
      items,
    });
    ElMessage.success('发货记录已保存');
    dialogOpen.value = false;
    emit('created', result);
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存发货记录失败'));
  } finally {
    submitting.value = false;
  }
}

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    resetForm();
    if (props.contractId) {
      void handleContractChange(props.contractId);
    } else {
      void loadContractOptions();
    }
  },
);
</script>

<template>
  <el-dialog
    v-model="dialogOpen"
    title="新增发货记录"
    width="min(720px, calc(100vw - 24px))"
  >
    <el-form label-width="100px">
      <el-form-item label="关联合同" required>
        <el-input v-if="fixedContract" :model-value="fixedContractLabel" disabled />
        <el-select
          v-else
          v-model="createForm.contractId"
          v-loading="loadingContracts"
          filterable
          clearable
          placeholder="选择已签署合同"
          style="width: 100%"
          @change="handleContractChange"
        >
          <el-option
            v-for="contract in contractOptions"
            :key="contract.id"
            :label="`${contract.contractNo} · ${contract.title || '未填写主题'}`"
            :value="contract.id"
          />
        </el-select>
      </el-form-item>

      <el-form-item label="发货日期" required>
        <el-date-picker
          v-model="createForm.shippedDate"
          type="date"
          value-format="YYYY-MM-DD"
          placeholder="选择发货日期"
          style="width: 100%"
        />
      </el-form-item>

      <el-form-item label="收件人">
        <el-input v-model="createForm.recipientName" placeholder="收件人姓名" />
      </el-form-item>
      <el-form-item label="联系电话">
        <el-input v-model="createForm.recipientPhone" placeholder="收件人联系电话" />
      </el-form-item>
      <el-form-item label="收件地址">
        <el-input v-model="createForm.shippingAddress" placeholder="详细收件地址" />
      </el-form-item>
      <el-form-item label="物流承运商">
        <el-input v-model="createForm.carrierName" placeholder="例如：顺丰速运 / 德邦 / 专车送达" />
      </el-form-item>
      <el-form-item label="运单号">
        <el-input v-model="createForm.trackingNo" placeholder="物流单号（如有）" />
      </el-form-item>
      <el-form-item label="备注说明">
        <el-input v-model="createForm.remark" type="textarea" :rows="2" placeholder="发货备注信息" />
      </el-form-item>

      <div class="section-caption">发货明细</div>
      <div v-loading="loadingOptions">
        <el-alert
          v-if="createForm.contractId && optionsLoaded && availableContractItems.length === 0"
          title="当前合同的所有产品明细均已全部发货完成，暂无可发货项。"
          type="success"
          :closable="false"
          show-icon
          class="status-alert"
        />

        <div v-for="(line, index) in createForm.lines" :key="index" class="line-card">
          <div class="line-header">
            <span class="line-index">第 {{ index + 1 }} 项</span>
            <el-button
              v-if="createForm.lines.length > 1"
              type="danger"
              link
              size="small"
              @click="removeLine(index)"
            >
              删除该项
            </el-button>
          </div>

          <div class="line-body">
            <el-form-item label="产品型号" required label-width="80px">
              <el-select
                v-model="line.contractItemId"
                placeholder="选择发货产品"
                style="width: 100%"
                @change="handleContractItemChange(line)"
              >
                <el-option
                  v-for="opt in deliveryOptions"
                  :key="opt.contractItemId"
                  :label="`第 ${opt.seqNo} 行 · ${opt.brandSnapshot} ${opt.modelSnapshot} · 待发 ${opt.remainingQuantity}${opt.lockedQuantity ? ` (已锁定 ${opt.lockedQuantity})` : ''}`"
                  :value="opt.contractItemId"
                  :disabled="opt.remainingQuantity <= 0"
                />
              </el-select>
            </el-form-item>

            <!-- 设备类商品：选择已登记的序列号 -->
            <template v-if="getOption(line.contractItemId)?.createsCustomerAsset">
              <el-form-item label="设备序列号" required label-width="80px">
                <template v-if="getOption(line.contractItemId)?.assets.length === 0">
                  <el-alert
                    type="warning"
                    :closable="false"
                    show-icon
                    title="当前产品暂无可用的设备序列号（库存台账无在库实物，合同明细亦未填序列号）。请先在库存台账入库或在合同产品明细中填入序列号。"
                  />
                </template>
                <template v-else>
                  <el-select
                    v-model="line.selectedAssetIds"
                    multiple
                    collapse-tags
                    collapse-tags-tooltip
                    :disabled="getOption(line.contractItemId)?.isContractSerialFixed"
                    placeholder="多选本次发货的设备序列号"
                    style="width: 100%"
                  >
                    <el-option
                      v-for="asset in getOption(line.contractItemId)?.assets"
                      :key="asset.id"
                      :label="`${asset.serialNo}${asset.inboundDate ? ` (入库: ${asset.inboundDate})` : ''}${asset.isLocked ? ' · 已锁定' : (asset.inventoryItemId ? ' · 在库' : '')}`"
                      :value="asset.id"
                    />
                  </el-select>
                  <div v-if="getOption(line.contractItemId)?.isContractSerialFixed" class="asset-locked-hint">
                    已在合同明细中指定序列号，发货时严格锁定不可更改
                  </div>
                  <div class="asset-hint">
                    已选 {{ line.selectedAssetIds.length }} 台 / 待发 {{ getOption(line.contractItemId)?.remainingQuantity }} 台
                    <span v-if="getOption(line.contractItemId)?.lockedQuantity && !getOption(line.contractItemId)?.isContractSerialFixed" style="margin-left: 8px; color: var(--el-color-success);">
                      (已锁定 {{ getOption(line.contractItemId)?.lockedQuantity }} 台，先进先出推荐)
                    </span>
                  </div>
                </template>
              </el-form-item>
            </template>

            <!-- 非设备类商品：直接输入数量 -->
            <template v-else-if="getOption(line.contractItemId)">
              <el-form-item label="发货数量" required label-width="80px">
                <el-input-number
                  v-model="line.quantity"
                  :min="1"
                  :max="getOption(line.contractItemId)?.remainingQuantity"
                  style="width: 160px"
                />
                <span class="qty-hint">
                  （合同待发数量：{{ getOption(line.contractItemId)?.remainingQuantity }}）
                </span>
              </el-form-item>
            </template>
          </div>
        </div>

        <el-button
          v-if="createForm.contractId && availableContractItems.length > 0"
          size="small"
          class="add-row-button"
          @click="addLine"
        >
          + 添加产品明细
        </el-button>
      </div>
    </el-form>

    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button type="primary" :loading="submitting" @click="submitCreate">
        保存发货记录
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.section-caption {
  margin: 18px 0 10px;
  font-weight: 600;
  font-size: 14px;
}

.status-alert {
  margin-bottom: 12px;
}

.line-card {
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  padding: 12px 14px 4px;
  margin-bottom: 12px;
  background-color: var(--el-fill-color-blank);
}

.line-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 8px;
}

.line-index {
  font-weight: 600;
  font-size: 13px;
  color: var(--el-text-color-regular);
}

.asset-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-top: 4px;
}

.asset-locked-hint {
  font-size: 12px;
  color: var(--el-color-primary);
  margin-top: 4px;
  font-weight: 500;
}

.qty-hint {
  font-size: 12px;
  color: var(--el-text-color-secondary);
  margin-left: 8px;
}

.add-row-button {
  margin-top: 4px;
}
</style>

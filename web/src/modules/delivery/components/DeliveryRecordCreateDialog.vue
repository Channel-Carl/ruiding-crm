<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import type { ContractListItem } from '@ruiding/shared';
import { getContractSupplyOverview, type ContractItemSupplyOverview } from '../../../api/allocation';
import { listContracts } from '../../../api/contract';
import { createDeliveryOrder } from '../../../api/delivery';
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

const submitting = ref(false);
const loadingContracts = ref(false);
const loadingSupply = ref(false);
const supplyLoaded = ref(false);
const createIdempotencyKey = ref('');
const contractOptions = ref<ContractListItem[]>([]);
const supplyOverview = ref<ContractItemSupplyOverview[]>([]);
const createForm = ref(emptyForm());

type DeliveryFormItem = (typeof createForm.value.items)[number];

const dialogOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const fixedContract = computed(() => Boolean(props.contractId));
const fixedContractLabel = computed(
  () => props.contractLabel?.trim() || (props.contractId ? `合同 #${props.contractId}` : ''),
);

const deliveryContractItems = computed(() =>
  supplyOverview.value.filter((item) =>
    item.allocations.some(
      (allocation) =>
        allocation.allocationSourceType === 'on_hand_item' ||
        allocation.allocationSourceType === 'on_hand_batch',
    ),
  ),
);

function emptyItem(): {
  contractItemId: number | undefined;
  inventoryItemId: number | undefined;
  inventoryBatchId: number | undefined;
  sourceKey: string;
  quantity: number;
} {
  return {
    contractItemId: undefined,
    inventoryItemId: undefined,
    inventoryBatchId: undefined,
    sourceKey: '',
    quantity: 1,
  };
}

function emptyForm() {
  return {
    contractId: undefined as number | undefined,
    carrierName: '',
    trackingNo: '',
    recipientName: '',
    recipientPhone: '',
    shippingAddress: '',
    remark: '',
    items: [emptyItem()],
  };
}

function resetForm() {
  createIdempotencyKey.value = crypto.randomUUID();
  createForm.value = {
    ...emptyForm(),
    contractId: props.contractId,
  };
  supplyOverview.value = [];
  supplyLoaded.value = false;
}

async function loadContractOptions() {
  if (contractOptions.value.length || loadingContracts.value) return;
  loadingContracts.value = true;
  try {
    const result = await listContracts({ page: 1, pageSize: 100, archived: 'false' });
    contractOptions.value = result.items;
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载合同选项失败'));
  } finally {
    loadingContracts.value = false;
  }
}

async function handleContractChange(contractId?: number) {
  supplyOverview.value = [];
  supplyLoaded.value = false;
  createForm.value.items = [emptyItem()];
  if (!contractId) return;

  loadingSupply.value = true;
  try {
    supplyOverview.value = await getContractSupplyOverview(contractId);
    supplyLoaded.value = true;
  } catch (error) {
    ElMessage.error(formatApiError(error, '加载可发货明细失败'));
  } finally {
    loadingSupply.value = false;
  }
}

function handleContractItemChange(item: DeliveryFormItem) {
  item.inventoryItemId = undefined;
  item.inventoryBatchId = undefined;
  item.sourceKey = '';
  item.quantity = 1;
}

function sourceOptions(item: DeliveryFormItem) {
  const overview = supplyOverview.value.find(
    (entry) => entry.contractItemId === item.contractItemId,
  );
  if (!overview) return [];
  return overview.allocations
    .filter(
      (allocation) =>
        allocation.allocationSourceType === 'on_hand_item' ||
        allocation.allocationSourceType === 'on_hand_batch',
    )
    .map((allocation) => {
      const isSerial = allocation.allocationSourceType === 'on_hand_item';
      const id = isSerial ? allocation.inventoryItemId : allocation.inventoryBatchId;
      return {
        key: `${isSerial ? 'item' : 'batch'}:${id}`,
        inventoryItemId: isSerial ? id : undefined,
        inventoryBatchId: isSerial ? undefined : id,
        maxQuantity: allocation.allocatedQuantity,
        label: isSerial
          ? `序列号设备 #${id} · ${allocation.serialNo || '未录入序列号'}`
          : `库存批次 #${id} · ${allocation.batchNo || '未命名批次'}（已分配 ${allocation.allocatedQuantity}）`,
      };
    });
}

function handleSourceChange(item: DeliveryFormItem) {
  const selected = sourceOptions(item).find((option) => option.key === item.sourceKey);
  item.inventoryItemId = selected?.inventoryItemId;
  item.inventoryBatchId = selected?.inventoryBatchId;
  item.quantity = selected?.inventoryItemId
    ? 1
    : Math.min(item.quantity, selected?.maxQuantity ?? 1);
}

function selectedSource(item: DeliveryFormItem) {
  return sourceOptions(item).find((option) => option.key === item.sourceKey);
}

function addItemRow() {
  createForm.value.items.push(emptyItem());
}

function removeItemRow(index: number) {
  if (createForm.value.items.length > 1) {
    createForm.value.items.splice(index, 1);
  }
}

async function submitCreate() {
  if (!createForm.value.contractId) {
    ElMessage.warning('请选择关联合同');
    return;
  }
  for (const item of createForm.value.items) {
    if (
      !item.contractItemId ||
      !item.quantity ||
      Boolean(item.inventoryItemId) === Boolean(item.inventoryBatchId)
    ) {
      ElMessage.warning('请完整填写合同明细、数量，并且只选择一个已分配库存来源');
      return;
    }
  }

  submitting.value = true;
  try {
    const result = await createDeliveryOrder({
      contractId: createForm.value.contractId,
      carrierName: createForm.value.carrierName || undefined,
      trackingNo: createForm.value.trackingNo || undefined,
      recipientName: createForm.value.recipientName || undefined,
      recipientPhone: createForm.value.recipientPhone || undefined,
      shippingAddress: createForm.value.shippingAddress || undefined,
      isDirectShip: false,
      remark: createForm.value.remark || undefined,
      idempotencyKey: createIdempotencyKey.value,
      items: createForm.value.items.map((item) => ({
        contractItemId: item.contractItemId!,
        inventoryItemId: item.inventoryItemId || undefined,
        inventoryBatchId: item.inventoryBatchId || undefined,
        quantity: item.quantity,
      })),
    });
    dialogOpen.value = false;
    emit('created', result);
  } catch (error) {
    ElMessage.error(formatApiError(error, '新增发货记录失败'));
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
    width="min(680px, calc(100vw - 24px))"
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
          placeholder="选择关联合同"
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
        <el-input v-model="createForm.carrierName" placeholder="例如：顺丰速运 / 德邦" />
      </el-form-item>
      <el-form-item label="运单号">
        <el-input v-model="createForm.trackingNo" placeholder="物流单号" />
      </el-form-item>
      <el-form-item label="备注说明">
        <el-input v-model="createForm.remark" type="textarea" :rows="2" />
      </el-form-item>

      <div class="section-caption">发货明细</div>
      <div v-loading="loadingSupply">
        <el-alert
          v-if="createForm.contractId && supplyLoaded && deliveryContractItems.length === 0"
          title="当前合同暂无已分配且可发货的库存，请先在合同的供应情况中完成库存分配。"
          type="warning"
          :closable="false"
          show-icon
          class="supply-alert"
        />
        <div v-for="(item, index) in createForm.items" :key="index" class="item-form-row">
          <el-select
            v-model="item.contractItemId"
            placeholder="选择合同明细"
            style="width: 220px"
            @change="handleContractItemChange(item)"
          >
            <el-option
              v-for="contractItem in deliveryContractItems"
              :key="contractItem.contractItemId"
              :label="`第 ${contractItem.seqNo} 行 · ${contractItem.brandSnapshot} ${contractItem.modelSnapshot} · 待发 ${contractItem.openGapQuantity ?? 0}`"
              :value="contractItem.contractItemId"
            />
          </el-select>
          <el-select
            v-model="item.sourceKey"
            placeholder="选择已分配库存"
            :disabled="!item.contractItemId"
            style="width: 260px"
            @change="handleSourceChange(item)"
          >
            <el-option
              v-for="source in sourceOptions(item)"
              :key="source.key"
              :label="source.label"
              :value="source.key"
            />
          </el-select>
          <el-input-number
            v-model="item.quantity"
            :min="1"
            :max="selectedSource(item)?.maxQuantity"
            :disabled="!item.sourceKey"
            placeholder="数量"
            style="width: 110px"
          />
          <el-button type="danger" link @click="removeItemRow(index)">删除</el-button>
        </div>
        <el-button size="small" class="add-row-button" @click="addItemRow">
          + 添加发货行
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
  margin: 16px 0 8px;
  font-weight: 600;
}

.supply-alert {
  margin-bottom: 12px;
}

.item-form-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.add-row-button {
  margin-top: 8px;
}

@media (max-width: 760px) {
  .item-form-row {
    align-items: stretch;
    flex-direction: column;
  }

  .item-form-row :deep(.el-select),
  .item-form-row :deep(.el-input-number) {
    width: 100% !important;
  }
}
</style>

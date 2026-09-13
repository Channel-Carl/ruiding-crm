<script setup lang="ts">
import { computed, ref, onMounted, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  listDeliveryOrders,
  createDeliveryOrder,
  type DeliveryOrderListItem,
} from '../../api/delivery';
import { DELIVERY_ORDER_STATUS_LABELS, type ContractListItem } from '@ruiding/shared';
import { useAuthStore } from '../../stores/auth';
import { listContracts } from '../../api/contract';
import { getContractSupplyOverview, type ContractItemSupplyOverview } from '../../api/allocation';

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();

const loading = ref(false);
const items = ref<DeliveryOrderListItem[]>([]);
const total = ref(0);

const page = ref(1);
const pageSize = ref(20);
const searchQuery = ref('');
const statusFilter = ref('');
const contractIdFilter = ref<number | undefined>(
  route.query.contractId ? Number(route.query.contractId) : undefined,
);

// 新建弹窗
const showCreateDialog = ref(false);
const submitting = ref(false);
const createIdempotencyKey = ref('');
const contractOptions = ref<ContractListItem[]>([]);
const supplyOverview = ref<ContractItemSupplyOverview[]>([]);
const createForm = ref({
  contractId: undefined as number | undefined,
  carrierName: '',
  trackingNo: '',
  recipientName: '',
  recipientPhone: '',
  shippingAddress: '',
  remark: '',
  items: [
    {
      contractItemId: undefined as number | undefined,
      inventoryItemId: undefined as number | undefined,
      inventoryBatchId: undefined as number | undefined,
      sourceKey: '',
      quantity: 1,
    },
  ],
});

type DeliveryFormItem = typeof createForm.value.items[number];

const deliveryContractItems = computed(() =>
  supplyOverview.value.filter((item) =>
    item.allocations.some((allocation) =>
      allocation.allocationSourceType === 'on_hand_item' || allocation.allocationSourceType === 'on_hand_batch',
    ),
  ),
);

async function loadContractOptions() {
  try {
    const result = await listContracts({ page: 1, pageSize: 100, archived: 'false' });
    contractOptions.value = result.items;
  } catch (err: any) {
    ElMessage.error(err.message || '加载合同选项失败');
  }
}

async function handleContractChange(contractId?: number) {
  supplyOverview.value = [];
  createForm.value.items.forEach((item) => {
    item.contractItemId = undefined;
    item.inventoryItemId = undefined;
    item.inventoryBatchId = undefined;
    item.sourceKey = '';
    item.quantity = 1;
  });
  if (!contractId) return;

  try {
    supplyOverview.value = await getContractSupplyOverview(contractId);
  } catch (err: any) {
    ElMessage.error(err.message || '加载可交付明细失败');
  }
}

function handleContractItemChange(item: DeliveryFormItem) {
  item.inventoryItemId = undefined;
  item.inventoryBatchId = undefined;
  item.sourceKey = '';
  item.quantity = 1;
}

function sourceOptions(item: DeliveryFormItem) {
  const overview = supplyOverview.value.find((entry) => entry.contractItemId === item.contractItemId);
  if (!overview) return [];
  return overview.allocations
    .filter((allocation) => allocation.allocationSourceType === 'on_hand_item' || allocation.allocationSourceType === 'on_hand_batch')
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
  item.quantity = selected?.inventoryItemId ? 1 : Math.min(item.quantity, selected?.maxQuantity ?? 1);
}

function selectedSource(item: DeliveryFormItem) {
  return sourceOptions(item).find((option) => option.key === item.sourceKey);
}

async function loadData() {
  loading.value = true;
  try {
    const res = await listDeliveryOrders({
      page: page.value,
      pageSize: pageSize.value,
      contractId: contractIdFilter.value,
      status: (statusFilter.value as any) || undefined,
      q: searchQuery.value || undefined,
    });
    items.value = res.items;
    total.value = res.total;
  } catch (err: any) {
    ElMessage.error(err.message || '加载交付单失败');
  } finally {
    loading.value = false;
  }
}

watch(
  () => route.query.contractId,
  (newVal) => {
    contractIdFilter.value = newVal ? Number(newVal) : undefined;
    loadData();
  },
);

function openCreate() {
  createIdempotencyKey.value = crypto.randomUUID();
  createForm.value = {
    contractId: contractIdFilter.value,
    carrierName: '',
    trackingNo: '',
    recipientName: '',
    recipientPhone: '',
    shippingAddress: '',
    remark: '',
    items: [
      {
        contractItemId: undefined,
        inventoryItemId: undefined,
        inventoryBatchId: undefined,
        sourceKey: '',
        quantity: 1,
      },
    ],
  };
  if (createForm.value.contractId) void handleContractChange(createForm.value.contractId);
  showCreateDialog.value = true;
}

function addItemRow() {
  createForm.value.items.push({
    contractItemId: undefined,
    inventoryItemId: undefined,
    inventoryBatchId: undefined,
    sourceKey: '',
    quantity: 1,
  });
}

function removeItemRow(index: number) {
  if (createForm.value.items.length > 1) {
    createForm.value.items.splice(index, 1);
  }
}

async function submitCreate() {
  if (!createForm.value.contractId) {
    ElMessage.warning('请输入关联合同ID');
    return;
  }
  for (const it of createForm.value.items) {
    if (!it.contractItemId || !it.quantity || Boolean(it.inventoryItemId) === Boolean(it.inventoryBatchId)) {
      ElMessage.warning('请完整填写合同明细、数量，并且只选择一个库存实物或批次');
      return;
    }
  }

  submitting.value = true;
  try {
    const res = await createDeliveryOrder({
      contractId: createForm.value.contractId,
      carrierName: createForm.value.carrierName || undefined,
      trackingNo: createForm.value.trackingNo || undefined,
      recipientName: createForm.value.recipientName || undefined,
      recipientPhone: createForm.value.recipientPhone || undefined,
      shippingAddress: createForm.value.shippingAddress || undefined,
      isDirectShip: false,
      remark: createForm.value.remark || undefined,
      idempotencyKey: createIdempotencyKey.value,
      items: createForm.value.items.map((it) => ({
        contractItemId: it.contractItemId!,
        inventoryItemId: it.inventoryItemId || undefined,
        inventoryBatchId: it.inventoryBatchId || undefined,
        quantity: it.quantity,
      })),
    });
    ElMessage.success('交付单创建成功');
    showCreateDialog.value = false;
    router.push(`/deliveries/${res.id}`);
  } catch (err: any) {
    ElMessage.error(err.message || '创建交付单失败');
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  loadData();
  loadContractOptions();
});
</script>

<template>
  <div class="delivery-page">
    <div class="header-section">
      <div>
        <h2 class="title">交付履约管理</h2>
        <p class="subtitle">管理合同交付单、发货出库核销、签收事实与设备自动绑定</p>
      </div>
      <div v-if="authStore.canEdit('delivery')">
        <el-button type="primary" @click="openCreate">新建交付单</el-button>
      </div>
    </div>

    <!-- 筛选 -->
    <div class="filter-bar">
      <el-input
        v-model="searchQuery"
        placeholder="搜索交付单号/快递单号/收件人"
        clearable
        style="width: 260px"
        @keyup.enter="loadData"
        @clear="loadData"
      />
      <el-select
        v-model="statusFilter"
        placeholder="状态筛选"
        clearable
        style="width: 140px"
        @change="loadData"
      >
        <el-option
          v-for="(label, val) in DELIVERY_ORDER_STATUS_LABELS"
          :key="val"
          :label="label"
          :value="val"
        />
      </el-select>
      <el-input-number
        v-model="contractIdFilter"
        placeholder="合同ID"
        :controls="false"
        style="width: 140px"
        @change="loadData"
      />
      <el-button @click="loadData">查询</el-button>
    </div>

    <!-- 表格 -->
    <el-table v-loading="loading" :data="items" border stripe style="width: 100%">
      <el-table-column prop="delivery_no" label="交付单号" min-width="140">
        <template #default="{ row }">
          <router-link :to="`/deliveries/${row.id}`" class="link">
            {{ row.delivery_no }}
          </router-link>
        </template>
      </el-table-column>
      <el-table-column label="关联关联合同" min-width="180">
        <template #default="{ row }">
          <router-link :to="`/contracts/${row.contract_id}`" class="link">
            {{ row.contract_no || `#${row.contract_id}` }}
          </router-link>
          <div v-if="row.contract_title" style="font-size: 12px; color: #6b7280">
            {{ row.contract_title }}
          </div>
        </template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag
            :type="
              row.status === 'delivered'
                ? 'success'
                : row.status === 'shipped'
                  ? 'primary'
                  : row.status === 'reversed' || row.status === 'cancelled'
                    ? 'info'
                    : 'warning'
            "
            size="small"
          >
            {{ DELIVERY_ORDER_STATUS_LABELS[row.status] || row.status }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="shipped_date" label="发货日期" width="120">
        <template #default="{ row }">{{ row.shipped_date || '—' }}</template>
      </el-table-column>
      <el-table-column label="物流运单" min-width="150">
        <template #default="{ row }">
          <div v-if="row.tracking_no">
            {{ row.carrier_name ? `${row.carrier_name}: ` : '' }}{{ row.tracking_no }}
          </div>
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column label="收件人" min-width="140">
        <template #default="{ row }">
          <div>{{ row.recipient_name || '—' }}</div>
          <div v-if="row.recipient_phone" style="font-size: 12px; color: #6b7280">
            {{ row.recipient_phone }}
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="shipping_address" label="收件地址" min-width="180" show-overflow-tooltip />
      <el-table-column prop="created_at" label="创建时间" width="150">
        <template #default="{ row }">{{ row.created_at.slice(0, 16) }}</template>
      </el-table-column>
    </el-table>

    <!-- 分页 -->
    <div class="pagination-bar">
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[10, 20, 50]"
        layout="total, sizes, prev, pager, next"
        @size-change="loadData"
        @current-change="loadData"
      />
    </div>

    <!-- 新建交付单弹窗 -->
    <el-dialog v-model="showCreateDialog" title="新建交付单" width="680px">
      <el-form label-width="100px">
        <el-form-item label="关联合同" required>
          <el-select
            v-model="createForm.contractId"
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

        <div style="font-weight: 600; margin: 16px 0 8px">交付明细</div>
        <div v-for="(it, idx) in createForm.items" :key="idx" class="item-form-row">
          <el-select
            v-model="it.contractItemId"
            placeholder="选择合同明细"
            style="width: 220px"
            @change="handleContractItemChange(it)"
          >
            <el-option
              v-for="contractItem in deliveryContractItems"
              :key="contractItem.contractItemId"
              :label="`第 ${contractItem.seqNo} 行 · ${contractItem.brandSnapshot} ${contractItem.modelSnapshot} · 待履约 ${contractItem.openGapQuantity ?? 0}`"
              :value="contractItem.contractItemId"
            />
          </el-select>
          <el-select
            v-model="it.sourceKey"
            placeholder="选择已分配库存"
            :disabled="!it.contractItemId"
            style="width: 260px"
            @change="handleSourceChange(it)"
          >
            <el-option
              v-for="source in sourceOptions(it)"
              :key="source.key"
              :label="source.label"
              :value="source.key"
            />
          </el-select>
          <el-input-number
            v-model="it.quantity"
            :min="1"
            :max="selectedSource(it)?.maxQuantity"
            :disabled="!it.sourceKey"
            placeholder="数量"
            style="width: 110px"
          />
          <el-button type="danger" link @click="removeItemRow(idx)">删除</el-button>
        </div>
        <el-button size="small" @click="addItemRow" style="margin-top: 8px">+ 添加交付行</el-button>
      </el-form>
      <template #footer>
        <el-button @click="showCreateDialog = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">
          立即创建
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.delivery-page {
  padding: 24px;
}
.header-section {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}
.title {
  font-size: 20px;
  font-weight: 600;
  margin: 0;
  color: #111827;
}
.subtitle {
  font-size: 13px;
  color: #6b7280;
  margin: 4px 0 0 0;
}
.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 16px;
  align-items: center;
}
.link {
  color: #2563eb;
  text-decoration: none;
}
.link:hover {
  text-decoration: underline;
}
.pagination-bar {
  display: flex;
  justify-content: flex-end;
  margin-top: 16px;
}
.item-form-row {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 8px;
}
</style>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getContractSupplyOverview,
  createSupplyAllocation,
  releaseSupplyAllocation,
  type ContractItemSupplyOverview,
} from '../../../api/allocation';
import { listInventoryItems } from '../../../api/inventory';
import { SUPPLY_ALLOCATION_SOURCE_TYPE_LABELS } from '@ruiding/shared';
import { useAuthStore } from '../../../stores/auth';

const props = defineProps<{
  contractId: number;
}>();

const authStore = useAuthStore();
const loading = ref(false);
const items = ref<ContractItemSupplyOverview[]>([]);

// 仅跟踪可按库存管理的明细行；培训、服务等不产生库存的行不参与供应保障
const trackedItems = computed(() =>
  items.value.filter((it) => it.hasConfiguredProduct || it.allocations.length > 0),
);

interface AllocationRow {
  id: number;
  itemLabel: string;
  allocationSourceType: string;
  allocatedQuantity: number;
  serialNo?: string;
  batchNo?: string;
  purchaseOrderNo?: string;
}

const allAllocations = computed<AllocationRow[]>(() =>
  trackedItems.value.flatMap((it) =>
    it.allocations.map((a) => ({
      id: a.id,
      itemLabel: `#${it.seqNo} ${it.brandSnapshot} ${it.modelSnapshot}`,
      allocationSourceType: a.allocationSourceType,
      allocatedQuantity: a.allocatedQuantity,
      serialNo: a.serialNo,
      batchNo: a.batchNo,
      purchaseOrderNo: a.purchaseOrderNo,
    })),
  ),
);

// 锁定现货弹窗
const showLockDialog = ref(false);
const lockSubmitting = ref(false);
const availableItems = ref<any[]>([]);
const lockForm = ref({
  contractItemId: 0,
  inventoryItemId: undefined as number | undefined,
});

async function loadData() {
  loading.value = true;
  try {
    const res = await getContractSupplyOverview(props.contractId);
    items.value = res;
  } catch (err: any) {
    ElMessage.error(err.message || '加载合同供应状况失败');
  } finally {
    loading.value = false;
  }
}

async function openLockDialog(item: ContractItemSupplyOverview) {
  lockForm.value = {
    contractItemId: item.contractItemId,
    inventoryItemId: undefined,
  };
  // 查找可用现货
  try {
    const res = await listInventoryItems({
      q: item.modelSnapshot,
      custodyStatus: 'company',
      qualityStatus: 'qualified',
      sort: 'inbound_asc',
      page: 1,
      pageSize: 50,
    });
    // 过滤出可售且未被占用的
    availableItems.value = res.items.filter((i) => i.isSellable);
    showLockDialog.value = true;
  } catch (err: any) {
    ElMessage.error(err.message || '查询可用现货失败');
  }
}

async function submitLock() {
  if (!lockForm.value.inventoryItemId) {
    ElMessage.warning('请选择要锁定的现货设备');
    return;
  }

  lockSubmitting.value = true;
  try {
    await createSupplyAllocation({
      contractItemId: lockForm.value.contractItemId,
      allocationSourceType: 'on_hand_item',
      inventoryItemId: lockForm.value.inventoryItemId,
      allocatedQuantity: 1,
    });
    ElMessage.success('现货锁定成功');
    showLockDialog.value = false;
    loadData();
  } catch (err: any) {
    ElMessage.error(err.message || '现货锁定失败');
  } finally {
    lockSubmitting.value = false;
  }
}

async function handleRelease(allocationId: number) {
  try {
    const { value: reason } = await ElMessageBox.prompt('请输入释放占用的原因：', '释放供应占用', {
      inputPattern: /\S+/,
      inputErrorMessage: '原因不能为空',
    });
    await releaseSupplyAllocation(allocationId, { reason });
    ElMessage.success('占用已释放');
    loadData();
  } catch (err: any) {
    if (err !== 'cancel') ElMessage.error(err.message || '释放失败');
  }
}

onMounted(() => {
  loadData();
});
</script>

<template>
  <div v-loading="loading" class="supply-section">
    <div class="section-header">
      <h3 class="section-title">供应保障与履约缺口</h3>
      <el-button size="small" @click="loadData">刷新供应状态</el-button>
    </div>

    <div v-if="trackedItems.length === 0" class="empty-text">
      本合同明细尚未关联按库存管理的产品，暂无供应需要跟踪
    </div>

    <template v-else>
      <el-table :data="trackedItems" size="small" border>
        <el-table-column label="产品行" min-width="150">
          <template #default="{ row }">
            <div class="item-title">#{{ row.seqNo }} {{ row.brandSnapshot }} {{ row.modelSnapshot }}</div>
            <div v-if="row.description" class="item-desc">{{ row.description }}</div>
          </template>
        </el-table-column>
        <el-table-column prop="contractQuantity" label="合同" width="60" align="right" />
        <el-table-column prop="deliveredQuantity" label="已交付" width="70" align="right" />
        <el-table-column prop="activeOnHandAllocated" label="现货锁定" width="80" align="right" />
        <el-table-column label="未落实缺口" width="92" align="right">
          <template #default="{ row }">
            <span v-if="row.openGapQuantity === null">-</span>
            <span v-else-if="row.openGapQuantity > 0" class="gap-open">{{ row.openGapQuantity }}</span>
            <span v-else class="gap-done">已落实</span>
          </template>
        </el-table-column>
        <el-table-column v-if="authStore.canEdit('inventory')" label="操作" width="100">
          <template #default="{ row }">
            <el-button
              v-if="(row.openGapQuantity ?? 0) > 0"
              type="primary"
              link
              size="small"
              @click="openLockDialog(row)"
            >
              锁定现货
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div v-if="allAllocations.length > 0" class="allocations-block">
        <div class="block-title">已锁定供应</div>
        <el-table :data="allAllocations" size="small" border>
          <el-table-column prop="itemLabel" label="产品行" min-width="140" />
          <el-table-column label="来源" width="90">
            <template #default="{ row }">
              <el-tag size="small">
                {{
                  SUPPLY_ALLOCATION_SOURCE_TYPE_LABELS[row.allocationSourceType] ||
                  row.allocationSourceType
                }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="序列号 / 采购单" min-width="140">
            <template #default="{ row }">
              <span v-if="row.serialNo" class="mono">{{ row.serialNo }}</span>
              <span v-else-if="row.batchNo">批次: {{ row.batchNo }}</span>
              <span v-else-if="row.purchaseOrderNo">采购单: {{ row.purchaseOrderNo }}</span>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column prop="allocatedQuantity" label="数量" width="60" align="right" />
          <el-table-column v-if="authStore.canEdit('inventory')" label="操作" width="70">
            <template #default="{ row }">
              <el-button type="danger" link size="small" @click="handleRelease(row.id)">
                释放
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </template>

    <!-- 锁定现货弹窗 -->
    <el-dialog v-model="showLockDialog" title="锁定可用现货" width="600px">
      <el-form label-width="100px">
        <el-form-item label="现货设备" required>
          <el-select
            v-model="lockForm.inventoryItemId"
            placeholder="请选择在库合格设备"
            style="width: 100%"
          >
            <el-option
              v-for="inv in availableItems"
              :key="inv.id"
              :label="`入库 ${inv.inboundDate}｜[${inv.serialNo}] ${inv.brand} ${inv.model}`"
              :value="inv.id"
            />
          </el-select>
          <div class="lock-hint">候选已按入库日期由早到晚排列（先进先出），可自由选择任意一台。</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showLockDialog = false">取消</el-button>
        <el-button type="primary" :loading="lockSubmitting" @click="submitLock">确认锁定</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.supply-section {
  margin-top: 24px;
}
.section-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.section-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #1f2937;
}
.empty-text {
  color: #9ca3af;
  font-size: 13px;
  padding: 8px 0;
}
.item-title {
  font-weight: 600;
  color: #111827;
}
.item-desc {
  font-size: 12px;
  color: #6b7280;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gap-open {
  color: #ef4444;
  font-weight: 700;
}
.gap-done {
  color: #10b981;
}
.mono {
  font-family: monospace;
  font-weight: 700;
}
.allocations-block {
  margin-top: 16px;
}
.block-title {
  font-size: 13px;
  font-weight: 600;
  color: #374151;
  margin-bottom: 6px;
}
.lock-hint {
  width: 100%;
  font-size: 12px;
  color: #9ca3af;
  line-height: 1.5;
}
</style>

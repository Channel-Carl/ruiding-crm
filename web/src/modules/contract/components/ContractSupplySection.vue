<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  getContractSupplyOverview,
  createSupplyAllocation,
  releaseSupplyAllocation,
  type ContractItemSupplyOverview,
} from '../../../api/allocation';
import { listInventoryItems } from '../../../api/inventory';
import {
  SUPPLY_ALLOCATION_SOURCE_TYPE_LABELS,
} from '@ruiding/shared';
import { useAuthStore } from '../../../stores/auth';

const props = defineProps<{
  contractId: number;
}>();

const authStore = useAuthStore();
const loading = ref(false);
const items = ref<ContractItemSupplyOverview[]>([]);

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

    <div v-if="items.length === 0" class="empty-text">
      暂无合同明细
    </div>

    <div v-for="it in items" :key="it.contractItemId" class="item-card">
      <div class="item-card-header">
        <div>
          <span class="item-title">#{{ it.seqNo }} {{ it.brandSnapshot }} {{ it.modelSnapshot }}</span>
          <span class="item-desc">{{ it.description }}</span>
        </div>
        <div class="header-tags">
          <el-tag v-if="!it.hasConfiguredProduct" type="danger" size="small">产品未配置</el-tag>
          <el-tag
            v-if="it.openGapQuantity !== null"
            :type="it.openGapQuantity === 0 ? 'success' : 'danger'"
            size="small"
          >
            {{ it.openGapQuantity === 0 ? '供应已落实' : `未落实缺口: ${it.openGapQuantity}` }}
          </el-tag>
        </div>
      </div>

      <!-- 数据指标 -->
      <div class="metrics-row">
        <div class="metric-box">
          <div class="m-lbl">合同总数量</div>
          <div class="m-val">{{ it.contractQuantity }}</div>
        </div>
        <div class="metric-box">
          <div class="m-lbl">已发货交付</div>
          <div class="m-val">{{ it.deliveredQuantity }}</div>
        </div>
        <div class="metric-box">
          <div class="m-lbl">待履约净数量</div>
          <div class="m-val">{{ it.pendingFulfillmentQuantity }}</div>
        </div>
        <div class="metric-box">
          <div class="m-lbl">现货锁定</div>
          <div class="m-val" style="color: #2563eb">{{ it.activeOnHandAllocated }}</div>
        </div>
        <div class="metric-box">
          <div class="m-lbl">采购在途</div>
          <div class="m-val" style="color: #7c3aed">{{ it.activePurchaseAllocated }}</div>
        </div>
        <div class="metric-box highlight">
          <div class="m-lbl">未落实缺口</div>
          <div class="m-val" :style="{ color: it.openGapQuantity && it.openGapQuantity > 0 ? '#ef4444' : '#10b981' }">
            {{ it.openGapQuantity }}
          </div>
        </div>
      </div>

      <!-- 操作工具栏 -->
      <div class="item-actions">
        <el-button
          v-if="(it.openGapQuantity ?? 0) > 0 && authStore.canEdit('inventory')"
          type="primary"
          size="small"
          @click="openLockDialog(it)"
        >
          锁定可用现货
        </el-button>
      </div>

      <!-- 已分配供应列表 -->
      <div v-if="it.allocations.length > 0" class="allocations-table">
        <div style="font-size: 13px; font-weight: 600; margin-bottom: 6px; color: #374151">
          已锁定供应清单
        </div>
        <el-table :data="it.allocations" size="small" border stripe>
          <el-table-column label="分配来源" width="140">
            <template #default="{ row }">
              <el-tag size="small">
                {{ SUPPLY_ALLOCATION_SOURCE_TYPE_LABELS[row.allocationSourceType] || row.allocationSourceType }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="标识 / 序列号 / 采购单" min-width="180">
            <template #default="{ row }">
              <span v-if="row.serialNo" style="font-family: monospace; font-weight: bold">
                {{ row.serialNo }}
              </span>
              <span v-else-if="row.batchNo">批次: {{ row.batchNo }}</span>
              <span v-else-if="row.purchaseOrderNo">采购单: {{ row.purchaseOrderNo }}</span>
              <span v-else>-</span>
            </template>
          </el-table-column>
          <el-table-column prop="allocatedQuantity" label="锁定数量" width="90" align="right" />
          <el-table-column prop="createdAt" label="锁定时间" width="140">
            <template #default="{ row }">{{ row.createdAt.slice(0, 16) }}</template>
          </el-table-column>
          <el-table-column v-if="authStore.canEdit('inventory')" label="操作" width="90">
            <template #default="{ row }">
              <el-button type="danger" link size="small" @click="handleRelease(row.id)">
                释放
              </el-button>
            </template>
          </el-table-column>
        </el-table>
      </div>
    </div>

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
              :label="`[${inv.serialNo}] ${inv.brand} ${inv.model}`"
              :value="inv.id"
            />
          </el-select>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="showLockDialog = false">取消</el-button>
        <el-button type="primary" :loading="lockSubmitting" @click="submitLock">
          确认锁定
        </el-button>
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
  margin-bottom: 16px;
}
.section-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: #1f2937;
}
.empty-text {
  color: #9ca3af;
  padding: 20px;
  text-align: center;
}
.item-card {
  background: #f9fafb;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  padding: 16px;
  margin-bottom: 16px;
}
.item-card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 12px;
}
.item-title {
  font-size: 15px;
  font-weight: 600;
  color: #111827;
  margin-right: 8px;
}
.item-desc {
  font-size: 13px;
  color: #6b7280;
}
.header-tags {
  display: flex;
  gap: 6px;
}
.metrics-row {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 8px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 10px;
  margin-bottom: 12px;
}
.metric-box {
  text-align: center;
}
.metric-box.highlight {
  background: #fef2f2;
  border-radius: 4px;
}
.m-lbl {
  font-size: 12px;
  color: #6b7280;
  margin-bottom: 2px;
}
.m-val {
  font-size: 16px;
  font-weight: 700;
  color: #111827;
}
.item-actions {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
}
.allocations-table {
  margin-top: 8px;
  background: #fff;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 10px;
}
</style>

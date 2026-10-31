<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Edit } from '@element-plus/icons-vue';
import { ElMessage } from 'element-plus';
import type {
  InventoryItemPublic,
  InventoryMovementPublic,
} from '@ruiding/shared';
import {
  beijingCalendarDate,
  formatBeijingDateTime,
  INVENTORY_CUSTODY_STATUS_LABELS,
  INVENTORY_INTENDED_USE_LABELS,
  INVENTORY_MOVEMENT_TYPE_LABELS,
  INVENTORY_OWNERSHIP_LABELS,
  INVENTORY_QUALITY_STATUS_LABELS,
  INVENTORY_REFERENCE_TYPE_LABELS,
  labelOf,
} from '@ruiding/shared';
import {
  correctItemSerial,
  getInventoryItem,
  listInventoryMovements,
} from '../../api/inventory';
import { formatApiError } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const canEdit = computed(() => auth.canEdit('inventory'));
const canViewCost = computed(() => auth.isAdmin || auth.canView('procurement'));
const itemId = computed(() => Number(route.params.id));

const item = ref<InventoryItemPublic | null>(null);
const serialHistory = ref<
  Array<{
    id: number;
    previousSerialNo: string;
    newSerialNo: string;
    reason: string;
    changedByAccountId: number;
    changedByAccountName?: string;
    createdAt: string;
  }>
>([]);
const movements = ref<InventoryMovementPublic[]>([]);

const loading = ref(false);
const errorMessage = ref('');
const movementsLoading = ref(false);
const movementsError = ref('');
const serialHistoryRefreshing = ref(false);
const serialHistoryError = ref('');
let detailToken = 0;
let movementsToken = 0;
let serialHistoryToken = 0;

// Serial Correction dialog
const correctVisible = ref(false);
const correctSubmitting = ref(false);
const correctForm = ref({
  newSerialNo: '',
  reason: '',
});

async function loadItem() {
  const id = itemId.value;
  if (!id) return;
  const token = ++detailToken;
  loading.value = true;
  errorMessage.value = '';
  try {
    const res = await getInventoryItem(id);
    if (token !== detailToken || itemId.value !== id) return;
    item.value = res.item;
    serialHistory.value = res.serialHistory;
  } catch (error) {
    if (token !== detailToken || itemId.value !== id) return;
    item.value = null;
    serialHistory.value = [];
    errorMessage.value = formatApiError(error, '加载实物设备详情失败');
  } finally {
    if (token === detailToken) loading.value = false;
  }
}

async function loadMovements() {
  const id = itemId.value;
  if (!id) return;
  const token = ++movementsToken;
  movementsLoading.value = true;
  movementsError.value = '';
  try {
    const res = await listInventoryMovements({
      page: 1,
      inventoryItemId: id,
      pageSize: 50,
    });
    if (token !== movementsToken || itemId.value !== id) return;
    movements.value = res.items;
  } catch (error) {
    if (token !== movementsToken || itemId.value !== id) return;
    movementsError.value = formatApiError(error, '无法加载库存流转明细');
  } finally {
    if (token === movementsToken) movementsLoading.value = false;
  }
}

async function refreshSerialHistory(expectedId = item.value?.id) {
  if (!expectedId || item.value?.id !== expectedId) return;
  const id = expectedId;
  const token = ++serialHistoryToken;
  serialHistoryRefreshing.value = true;
  serialHistoryError.value = '';
  try {
    const res = await getInventoryItem(id);
    if (token !== serialHistoryToken || item.value?.id !== id) return;
    serialHistory.value = res.serialHistory;
  } catch (error) {
    if (token !== serialHistoryToken || item.value?.id !== id) return;
    serialHistoryError.value = formatApiError(error, '序列号纠正历史刷新失败');
  } finally {
    if (token === serialHistoryToken) serialHistoryRefreshing.value = false;
  }
}

function loadPage() {
  item.value = null;
  serialHistory.value = [];
  movements.value = [];
  errorMessage.value = '';
  movementsError.value = '';
  serialHistoryError.value = '';
  serialHistoryRefreshing.value = false;
  correctVisible.value = false;
  void loadItem();
  void loadMovements();
}

watch(itemId, loadPage, { immediate: true });

function openCorrectDialog() {
  if (!item.value) return;
  correctForm.value = {
    newSerialNo: item.value.serialNo,
    reason: '',
  };
  correctVisible.value = true;
}

async function submitCorrect() {
  if (!item.value) return;
  if (!correctForm.value.newSerialNo.trim()) {
    ElMessage.warning('请输入新的序列号');
    return;
  }
  if (!correctForm.value.reason.trim()) {
    ElMessage.warning('请输入序列号更正原因');
    return;
  }
  const id = item.value.id;
  const rowVersion = item.value.rowVersion;
  correctSubmitting.value = true;
  try {
    const updated = await correctItemSerial(id, {
      newSerialNo: correctForm.value.newSerialNo.trim(),
      reason: correctForm.value.reason.trim(),
      rowVersion,
    });
    if (item.value?.id === id) {
      item.value = updated;
      correctVisible.value = false;
      void refreshSerialHistory(id);
    }
    ElMessage.success('序列号更正成功');
  } catch (err: any) {
    ElMessage.error(err.message || '序列号更正失败');
  } finally {
    correctSubmitting.value = false;
  }
}
</script>

<template>
  <div class="inventory-detail-page">
    <div class="top-nav">
      <el-button link :icon="ArrowLeft" @click="router.back()">返回库存台账</el-button>
    </div>

    <el-alert v-if="errorMessage" type="error" :title="errorMessage" show-icon style="margin-bottom: 16px">
      <el-button link type="primary" @click="loadItem">重新加载</el-button>
    </el-alert>

    <div v-if="item" v-loading="loading" class="detail-container">
      <MotionReveal :content-key="item ? `item-head-${item.id}` : 'loading'">
        <div class="head-card">
          <div class="head-info">
            <div class="title-row">
              <h1>{{ item.brand }} {{ item.model }}</h1>
              <el-tag size="large" effect="dark">{{ item.serialNo }}</el-tag>
              <el-tag :type="item.isSellable ? 'success' : item.isAllocated ? 'warning' : 'info'">
                {{ item.isSellable ? '可售现货' : item.isAllocated ? '已锁定' : '不可售' }}
              </el-tag>
              <el-tag
                :type="
                  item.qualityStatus === 'qualified'
                    ? 'success'
                    : item.qualityStatus === 'repair'
                      ? 'warning'
                      : 'danger'
                "
              >
                品质：{{ labelOf(INVENTORY_QUALITY_STATUS_LABELS, item.qualityStatus) }}
              </el-tag>
            </div>
            <div class="meta-row">
              <span>产品名称：{{ item.productName || '-' }}</span>
              <span>归属：{{ labelOf(INVENTORY_OWNERSHIP_LABELS, item.ownership) }}</span>
              <span>逻辑保管位置：{{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, item.custodyStatus) }}</span>
              <span>用途：{{ labelOf(INVENTORY_INTENDED_USE_LABELS, item.intendedUse) }}</span>
              <span>入库日期：{{ item.inboundDate || '-' }}</span>
              <span v-if="canViewCost && item.inboundCostCents !== undefined" style="color: var(--rd-ink); font-weight: 600">
                进货成本：¥{{ (item.inboundCostCents / 100).toFixed(2) }}
              </span>
              <span v-if="item.isAllocated && item.allocatedContractId">
                锁定合同：
                <el-link type="warning" @click="router.push(`/contracts/${item.allocatedContractId}`)">
                  {{ item.allocatedContractNo }}
                </el-link>
              </span>
              <span>录入时间：{{ beijingCalendarDate(item.createdAt) }}</span>
            </div>
          </div>

          <div class="actions">
            <el-button v-if="canEdit" :icon="Edit" @click="openCorrectDialog">
              更正序列号
            </el-button>
          </div>
        </div>
      </MotionReveal>

      <!-- Contract Stock Allocation Info -->
      <MotionReveal v-if="item.isAllocated && item.allocatedContractId" :content-key="`item-alloc-${item.id}`" :delay="25">
        <el-card shadow="never" header="关联合同锁定" style="margin-top: 16px">
          <p>
            当前设备已被关联合同锁定：
            <el-link
              type="warning"
              style="font-weight: 600"
              @click="router.push(`/contracts/${item.allocatedContractId}`)"
            >
              {{ item.allocatedContractNo }} · {{ item.allocatedContractTitle || '未命名合同' }}
            </el-link>
          </p>
        </el-card>
      </MotionReveal>

      <!-- Customer Asset Link Info -->
      <MotionReveal :content-key="`item-link-${item.id}`" :delay="30">
        <el-card shadow="never" header="客户现场与设备关联" style="margin-top: 16px">
          <div v-if="item.activeAssetId" class="asset-linked-info">
            <p>
              当前已交付并绑定至客户设备台账：
              <el-link type="primary" style="font-weight: 600" @click="router.push(`/assets/${item.activeAssetId}`)">
                设备台账 #{{ item.activeAssetId }}
              </el-link>
            </p>
            <p v-if="item.activeAssetCustomerName" style="color: var(--rd-ink-soft)">
              使用机构：{{ item.activeAssetCustomerName }}
            </p>
          </div>
          <div v-else style="color: var(--rd-muted)">
            当前实物设备处于公司在库状态，尚未交付并绑定任何客户现场设备台账。
          </div>
        </el-card>
      </MotionReveal>

      <!-- Serial Correction History -->
      <MotionReveal :content-key="`item-serial-hist-${item.id}`" :delay="60">
        <el-card shadow="never" header="序列号纠正历史" style="margin-top: 16px">
          <el-alert
            v-if="serialHistoryError"
            type="error"
            :title="serialHistoryError"
            :closable="false"
            show-icon
            style="margin-bottom: 12px"
          >
            <el-button link type="primary" @click="refreshSerialHistory()">重试</el-button>
          </el-alert>
          <el-table
            v-else
            v-loading="serialHistoryRefreshing"
            :data="serialHistory"
            empty-text="无更正记录（出厂原始序列号）"
            style="width: 100%"
          >
            <el-table-column prop="previousSerialNo" label="更正前序列号" min-width="160" />
            <el-table-column prop="newSerialNo" label="更正后序列号" min-width="160">
              <template #default="{ row }">
                <strong>{{ row.newSerialNo }}</strong>
              </template>
            </el-table-column>
            <el-table-column prop="reason" label="更正原因说明" min-width="200" />
            <el-table-column prop="changedByAccountName" label="操作人" width="140" />
            <el-table-column prop="createdAt" label="更正时间" width="180">
              <template #default="{ row }">
                {{ formatBeijingDateTime(row.createdAt) }}
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </MotionReveal>

      <!-- Movement Ledger for Item -->
      <MotionReveal :content-key="`item-movements-${item.id}`" :delay="90">
        <el-card shadow="never" header="不可变库存流转明细" style="margin-top: 16px">
          <el-alert
            v-if="movementsError"
            type="error"
            :title="movementsError"
            :closable="false"
            show-icon
            style="margin-bottom: 12px"
          >
            <el-button link type="primary" @click="loadMovements">重试</el-button>
          </el-alert>
          <el-table
            v-else
            v-loading="movementsLoading"
            :data="movements"
            empty-text="暂无流转记录"
            style="width: 100%"
          >
            <el-table-column prop="id" label="流水号" width="90" />
            <el-table-column label="动作类型" width="110">
              <template #default="{ row }">
                <el-tag size="small">
                  {{ labelOf(INVENTORY_MOVEMENT_TYPE_LABELS, row.movementType) }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="流转状态" min-width="180">
              <template #default="{ row }">
                {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.fromCustodyStatus) }}
                &rarr;
                {{ labelOf(INVENTORY_CUSTODY_STATUS_LABELS, row.toCustodyStatus) }}
              </template>
            </el-table-column>
            <el-table-column label="单据依据" min-width="180">
              <template #default="{ row }">
                {{ labelOf(INVENTORY_REFERENCE_TYPE_LABELS, row.referenceType) }} #{{ row.referenceId }}
              </template>
            </el-table-column>
            <el-table-column prop="createdByAccountName" label="经办人" width="120" />
            <el-table-column prop="createdAt" label="发生时间" width="170">
              <template #default="{ row }">
                {{ formatBeijingDateTime(row.createdAt) }}
              </template>
            </el-table-column>
          </el-table>
        </el-card>
      </MotionReveal>
    </div>

    <!-- Serial Correction Dialog -->
    <el-dialog
      v-model="correctVisible"
      title="更正设备序列号"
      width="480px"
      :close-on-click-modal="false"
    >
      <el-alert
        title="更正序列号不会新建第二台实物，原序列号及操作原因将永久记录在审计更正历史中。"
        type="info"
        show-icon
        :closable="false"
        style="margin-bottom: 16px"
      />
      <el-form :model="correctForm" label-width="90px">
        <el-form-item label="原序列号">
          <el-input :model-value="item?.serialNo" disabled />
        </el-form-item>
        <el-form-item label="新序列号" required>
          <el-input v-model="correctForm.newSerialNo" placeholder="请输入正确的设备序列号" />
        </el-form-item>
        <el-form-item label="更正原因" required>
          <el-input
            v-model="correctForm.reason"
            type="textarea"
            :rows="3"
            placeholder="例如：原厂铭牌喷码勘误、原厂换货保持内部档等"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="correctVisible = false">取消</el-button>
        <el-button type="primary" :loading="correctSubmitting" @click="submitCorrect">
          确认更正
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.inventory-detail-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.top-nav {
  margin-bottom: -4px;
}

.head-card {
  background: var(--rd-paper-raised);
  border-radius: 8px;
  border: 1px solid var(--rd-line);
  padding: 20px 24px;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 12px;
}

.title-row {
  display: flex;
  align-items: center;
  margin-bottom: 10px;
  flex-wrap: wrap;
  gap: 12px;
}

.title-row h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--rd-ink);
}

.meta-row {
  display: flex;
  flex-wrap: wrap;
  gap: 20px;
  font-size: 13px;
  color: var(--rd-ink-soft);
}

.asset-linked-info p {
  margin: 4px 0;
}
</style>


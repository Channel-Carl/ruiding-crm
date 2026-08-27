<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  changeAssetStatus,
  getAsset,
  recordAssetAcceptance,
  recordAssetDelivery,
  recordAssetInstallation,
} from '../../api/asset';
import { getOrg } from '../../api/organization';
import {
  ASSET_HISTORY_EVENT_LABELS,
  ASSET_LIFECYCLE_LABELS,
  labelOf,
} from '@ruiding/shared';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));

const SOURCE_LABELS: Record<string, string> = {
  our_contract: '我方合同',
  competitor: '竞品',
  customer_reported: '客户口述',
  unknown: '未知',
};

const STATUS_LABELS: Record<string, string> = {
  planned: '计划中',
  delivering: '交付中',
  installing: '安装中',
  active: '在用',
  repairing: '维修中',
  idle: '闲置',
  transferred: '已调拨',
  retired: '已退役',
};

const detail = ref<Awaited<ReturnType<typeof getAsset>> | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const notFound = ref(false);
const activeTab = ref('info');
const ownerOrgLabel = ref('');
const installedOrgLabel = ref('');

async function loadOrgLabel(id: number): Promise<string> {
  try {
    const org = await getOrg(id);
    return org.path.join(' / ') || org.name;
  } catch {
    return '';
  }
}

async function load() {
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  ownerOrgLabel.value = '';
  installedOrgLabel.value = '';
  try {
    detail.value = await getAsset(Number(route.params.id));
    const ownerId = detail.value.ownerOrganizationUnitId;
    const installedId = detail.value.installedOrganizationUnitId;
    const [owner, installed] = await Promise.all([
      ownerId ? loadOrgLabel(ownerId) : Promise.resolve(''),
      installedId && installedId !== ownerId ? loadOrgLabel(installedId) : Promise.resolve(''),
    ]);
    ownerOrgLabel.value = owner;
    installedOrgLabel.value = installedId === ownerId ? owner : installed;
  } catch (error) {
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else
      errorMessage.value =
        error instanceof ApiClientError ? error.envelope.error.message : '无法加载设备详情';
  } finally {
    loading.value = false;
  }
}

onMounted(load);

async function run(action: () => Promise<unknown>, successText: string) {
  try {
    await action();
    ElMessage.success(successText);
    await load();
  } catch (error) {
    ElMessage.error(error instanceof ApiClientError ? error.envelope.error.message : '操作失败');
  }
}

async function promptDate(title: string): Promise<string | null> {
  const { value } = await ElMessageBox.prompt('日期（YYYY-MM-DD）', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    inputPattern: /^\d{4}-\d{2}-\d{2}$/,
    inputErrorMessage: '格式不正确',
  });
  return value;
}

async function onRecordDelivery() {
  if (!detail.value) return;
  const date = await promptDate('记录交付');
  if (date === null) return;
  await run(
    () =>
      recordAssetDelivery(detail.value!.id, {
        date,
        rowVersion: detail.value!.rowVersion,
      }),
    '已记录交付',
  );
}

async function onRecordInstallation() {
  if (!detail.value) return;
  const date = await promptDate('记录安装');
  if (date === null) return;
  await run(
    () =>
      recordAssetInstallation(detail.value!.id, {
        date,
        rowVersion: detail.value!.rowVersion,
      }),
    '已记录安装',
  );
}

async function onRecordAcceptance() {
  if (!detail.value) return;
  const date = await promptDate('记录验收');
  if (date === null) return;
  await run(
    () =>
      recordAssetAcceptance(detail.value!.id, {
        date,
        rowVersion: detail.value!.rowVersion,
      }),
    '已记录验收',
  );
}

async function onChangeStatus() {
  if (!detail.value) return;
  const { value: lifecycleStatus } = await ElMessageBox.prompt('新状态', '变更设备状态', {
    confirmButtonText: '下一步',
    cancelButtonText: '取消',
    inputPlaceholder: Object.values(STATUS_LABELS).join(' / '),
  });
  if (!lifecycleStatus) return;
  const parsedStatus =
    Object.entries(STATUS_LABELS).find(([, label]) => label === lifecycleStatus.trim())?.[0] ??
    lifecycleStatus.trim();
  const { value: reason } = await ElMessageBox.prompt('变更原因', '变更设备状态', {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
  });
  if (reason === null) return;
  await run(
    () =>
      changeAssetStatus(detail.value!.id, {
        lifecycleStatus: parsedStatus,
        reason,
        rowVersion: detail.value!.rowVersion,
      }),
    '状态已更新',
  );
}

function goCreateServiceCase() {
  if (!detail.value) return;
  void router.push({ path: '/service-cases', query: { createForAsset: String(detail.value.id) } });
}
</script>

<template>
  <div>
    <el-button link @click="router.push('/assets')">← 返回列表</el-button>
    <el-alert v-if="notFound" title="设备不存在" type="warning" :closable="false" show-icon />
    <el-alert v-else-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="8" animated />
    <template v-else-if="detail">
      <el-card>
        <template #header>
          <div class="header-row">
            <span>{{ detail.brand }} {{ detail.model }}</span>
            <div v-if="canEdit" class="actions">
              <el-button size="small" @click="onRecordDelivery">记录交付</el-button>
              <el-button size="small" @click="onRecordInstallation">记录安装</el-button>
              <el-button size="small" @click="onRecordAcceptance">记录验收</el-button>
              <el-button size="small" @click="onChangeStatus">变更状态</el-button>
              <el-button size="small" type="primary" @click="goCreateServiceCase">新建售后</el-button>
            </div>
          </div>
        </template>
        <el-tabs v-model="activeTab">
          <el-tab-pane label="基本信息" name="info">
            <el-descriptions :column="2" border>
              <el-descriptions-item label="序列号">{{ detail.serialNo ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="来源">
                {{ SOURCE_LABELS[detail.sourceType] ?? detail.sourceType }}
              </el-descriptions-item>
              <el-descriptions-item label="设备状态">
                {{ STATUS_LABELS[detail.lifecycleStatus] ?? detail.lifecycleStatus }}
              </el-descriptions-item>
              <el-descriptions-item label="数量">{{ detail.quantity }}</el-descriptions-item>
              <el-descriptions-item label="产权单位">
                <el-button
                  v-if="detail.ownerOrganizationUnitId"
                  link
                  type="primary"
                  @click="router.push({ path: '/customer-map', query: { id: String(detail.ownerOrganizationUnitId) } })"
                >
                  {{ ownerOrgLabel || '查看机构' }}
                </el-button>
                <span v-else>—</span>
              </el-descriptions-item>
              <el-descriptions-item label="安装单位">
                <el-button
                  v-if="detail.installedOrganizationUnitId"
                  link
                  type="primary"
                  @click="router.push({ path: '/customer-map', query: { id: String(detail.installedOrganizationUnitId) } })"
                >
                  {{ installedOrgLabel || '查看机构' }}
                </el-button>
                <span v-else>—</span>
              </el-descriptions-item>
              <el-descriptions-item label="交付日期">{{ detail.deliveryDate ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="安装日期">{{ detail.installDate ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="验收日期">{{ detail.acceptanceDate ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="保修起">{{ detail.warrantyStartDate ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="保修至">{{ detail.warrantyUntil ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="最近服务">{{ detail.lastServiceDate ?? '—' }}</el-descriptions-item>
              <el-descriptions-item label="备注" :span="2">{{ detail.remark ?? '—' }}</el-descriptions-item>
            </el-descriptions>
          </el-tab-pane>
          <el-tab-pane label="历史记录" name="history">
            <el-empty v-if="!detail.history.length" description="暂无历史" />
            <el-table v-else :data="detail.history">
              <el-table-column prop="eventDate" label="日期" width="120" />
              <el-table-column label="类型" width="140">
                <template #default="{ row }">{{ labelOf(ASSET_HISTORY_EVENT_LABELS, row.eventType) }}</template>
              </el-table-column>
              <el-table-column prop="description" label="说明" min-width="240" />
              <el-table-column label="状态变更" width="160">
                <template #default="{ row }">
                  <span v-if="row.fromStatus || row.toStatus">
                    {{ labelOf(ASSET_LIFECYCLE_LABELS, row.fromStatus) }} → {{ labelOf(ASSET_LIFECYCLE_LABELS, row.toStatus) }}
                  </span>
                  <span v-else>—</span>
                </template>
              </el-table-column>
            </el-table>
          </el-tab-pane>
        </el-tabs>
      </el-card>
    </template>
  </div>
</template>

<style scoped>
.header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
</style>

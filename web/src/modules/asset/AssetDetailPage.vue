<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  archiveAsset,
  changeAssetStatus,
  getAsset,
  recordAssetAcceptance,
  recordAssetDelivery,
  recordAssetInstallation,
  restoreAsset,
} from '../../api/asset';
import { getOrg } from '../../api/organization';
import { ASSET_HISTORY_EVENT_LABELS, ASSET_LIFECYCLE_LABELS, labelOf } from '@ruiding/shared';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));
const canArchive = computed(
  () =>
    auth.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'asset' && item.canArchive),
);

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
const forbiddenEmpty = ref(false);
const notFound = ref(false);
const activeTab = ref('info');
const ownerOrgLabel = ref('');
const installedOrgLabel = ref('');
const recordDateOpen = ref(false);
const recordDateSaving = ref(false);
const recordDateAction = ref<'delivery' | 'installation' | 'acceptance'>('delivery');
const recordDate = ref('');
const recordDateTitle = computed(() => {
  const labels = { delivery: '记录交付', installation: '记录安装', acceptance: '记录验收' };
  return labels[recordDateAction.value];
});
const isArchived = computed(() => Boolean(detail.value?.archivedAt));

function todayInShanghai(): string {
  return new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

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
  forbiddenEmpty.value = false;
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
    else {
      const failure = parseContentLoadFailure(error, '无法加载设备详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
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
    ElMessage.error(formatApiError(error, '操作失败'));
  }
}

function openRecordDate(action: 'delivery' | 'installation' | 'acceptance') {
  recordDateAction.value = action;
  recordDate.value = todayInShanghai();
  recordDateOpen.value = true;
}

async function confirmRecordDate() {
  if (!detail.value || !recordDate.value) {
    ElMessage.warning('请选择日期');
    return;
  }
  recordDateSaving.value = true;
  try {
    const input = { date: recordDate.value, rowVersion: detail.value.rowVersion };
    if (recordDateAction.value === 'delivery') {
      await recordAssetDelivery(detail.value.id, input);
    } else if (recordDateAction.value === 'installation') {
      await recordAssetInstallation(detail.value.id, input);
    } else {
      await recordAssetAcceptance(detail.value.id, input);
    }
    recordDateOpen.value = false;
    ElMessage.success(`已${recordDateTitle.value}`);
    await load();
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  } finally {
    recordDateSaving.value = false;
  }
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

async function onArchive() {
  if (!detail.value || !canArchive.value || isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('归档原因：', '归档设备', {
      confirmButtonText: '归档',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写归档原因',
    });
    detail.value = await archiveAsset(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已归档');
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '归档失败'));
    }
  }
}

async function onRestore() {
  if (!detail.value || !canArchive.value || !isArchived.value) return;
  try {
    const { value: reason } = await ElMessageBox.prompt('恢复原因：', '恢复设备', {
      confirmButtonText: '恢复',
      cancelButtonText: '取消',
      inputPattern: /.+/,
      inputErrorMessage: '必须填写恢复原因',
    });
    detail.value = await restoreAsset(detail.value.id, detail.value.rowVersion, reason);
    ElMessage.success('已恢复');
  } catch (error) {
    if (!(error instanceof Error && error.message === 'cancel')) {
      ElMessage.error(formatApiError(error, '恢复失败'));
    }
  }
}

function goCreateServiceCase() {
  if (!detail.value) return;
  void router.push({ path: '/service-cases', query: { createForAsset: String(detail.value.id) } });
}
</script>

<template>
  <div>
    <el-button link @click="router.push('/assets')">← 返回列表</el-button>
    <el-alert
      v-if="notFound"
      title="找不到这台设备，可能已归档或链接失效。请返回设备列表。"
      type="warning"
      :closable="false"
      show-icon
    />
    <el-alert
      v-else-if="errorMessage"
      :title="errorMessage"
      type="error"
      :closable="false"
      show-icon
    />
    <el-empty v-else-if="forbiddenEmpty" description="暂无" />
    <MotionReveal :content-key="loading ? 'loading' : (detail?.id ?? 'empty')">
      <el-skeleton v-if="loading" :rows="8" animated />
      <template v-else-if="detail">
        <el-card>
          <template #header>
            <div class="header-row">
              <span>{{ detail.brand }} {{ detail.model }}</span>
              <div v-if="canEdit || canArchive" class="actions">
                <el-tag v-if="isArchived" size="small" type="info">已归档</el-tag>
                <template v-if="canEdit && !isArchived">
                  <el-button size="small" @click="openRecordDate('delivery')">记录交付</el-button>
                  <el-button size="small" @click="openRecordDate('installation')"
                    >记录安装</el-button
                  >
                  <el-button size="small" @click="openRecordDate('acceptance')">记录验收</el-button>
                  <el-button size="small" @click="onChangeStatus">变更状态</el-button>
                  <el-button size="small" type="primary" @click="goCreateServiceCase"
                    >新建售后</el-button
                  >
                </template>
                <el-button
                  v-if="canArchive && !isArchived"
                  size="small"
                  type="danger"
                  plain
                  @click="onArchive"
                  >归档</el-button
                >
                <el-button v-else-if="canArchive" size="small" @click="onRestore">恢复</el-button>
              </div>
            </div>
          </template>
          <el-tabs v-model="activeTab">
            <el-tab-pane label="基本信息" name="info">
              <el-descriptions :column="2" border>
                <el-descriptions-item label="序列号">{{
                  detail.serialNo ?? '未填写'
                }}</el-descriptions-item>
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
                    @click="
                      router.push({
                        path: '/customer-map',
                        query: { id: String(detail.ownerOrganizationUnitId) },
                      })
                    "
                  >
                    {{ ownerOrgLabel || '查看机构' }}
                  </el-button>
                  <span v-else>未关联</span>
                </el-descriptions-item>
                <el-descriptions-item label="安装单位">
                  <el-button
                    v-if="detail.installedOrganizationUnitId"
                    link
                    type="primary"
                    @click="
                      router.push({
                        path: '/customer-map',
                        query: { id: String(detail.installedOrganizationUnitId) },
                      })
                    "
                  >
                    {{ installedOrgLabel || '查看机构' }}
                  </el-button>
                  <span v-else>未关联</span>
                </el-descriptions-item>
                <el-descriptions-item label="交付日期">{{
                  detail.deliveryDate ?? '未填写'
                }}</el-descriptions-item>
                <el-descriptions-item label="安装日期">{{
                  detail.installDate ?? '未填写'
                }}</el-descriptions-item>
                <el-descriptions-item label="验收日期">{{
                  detail.acceptanceDate ?? '未填写'
                }}</el-descriptions-item>
                <el-descriptions-item label="保修起">{{
                  detail.warrantyStartDate ?? '未填写'
                }}</el-descriptions-item>
                <el-descriptions-item label="保修至">{{
                  detail.warrantyUntil ?? '未填写'
                }}</el-descriptions-item>
                <el-descriptions-item label="最近服务">{{
                  detail.lastServiceDate ?? '暂无记录'
                }}</el-descriptions-item>
                <el-descriptions-item label="备注" :span="2">{{
                  detail.remark ?? '未填写'
                }}</el-descriptions-item>
              </el-descriptions>
            </el-tab-pane>
            <el-tab-pane label="历史记录" name="history">
              <el-empty v-if="!detail.history.length" description="暂无历史" />
              <el-table v-else :data="detail.history">
                <el-table-column prop="eventDate" label="日期" width="120" />
                <el-table-column label="类型" width="140">
                  <template #default="{ row }">{{
                    labelOf(ASSET_HISTORY_EVENT_LABELS, row.eventType)
                  }}</template>
                </el-table-column>
                <el-table-column prop="description" label="说明" min-width="240" />
                <el-table-column label="状态变更" width="160">
                  <template #default="{ row }">
                    <span v-if="row.fromStatus || row.toStatus">
                      {{ labelOf(ASSET_LIFECYCLE_LABELS, row.fromStatus) }} →
                      {{ labelOf(ASSET_LIFECYCLE_LABELS, row.toStatus) }}
                    </span>
                    <span v-else>未关联</span>
                  </template>
                </el-table-column>
              </el-table>
            </el-tab-pane>
          </el-tabs>
        </el-card>
      </template>
    </MotionReveal>
    <el-dialog v-model="recordDateOpen" :title="recordDateTitle" width="420px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="日期">
          <el-date-picker
            v-model="recordDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="recordDateOpen = false">取消</el-button>
        <el-button type="primary" :loading="recordDateSaving" @click="confirmRecordDate">
          确定
        </el-button>
      </template>
    </el-dialog>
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

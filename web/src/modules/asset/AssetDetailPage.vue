<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, MoreFilled } from '@element-plus/icons-vue';
import {
  archiveAsset,
  changeAssetStatus,
  getAsset,
  recordAssetAcceptance,
  recordAssetDelivery,
  recordAssetInstallation,
  restoreAsset,
  transferAsset,
} from '../../api/asset';
import { getOrg } from '../../api/organization';
import { listContacts } from '../../api/contact';
import { ASSET_HISTORY_EVENT_LABELS, ASSET_LIFECYCLE_LABELS, labelOf } from '@ruiding/shared';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { beijingToday } from '../../lib/beijing-time';
import { useResponsive } from '../../composables/useResponsive';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import AssetMaintenancePlans from '../../components/AssetMaintenancePlans.vue';
import { fetchOrganizationSuggestions } from '../../lib/org-search';

const { isMobile } = useResponsive();
const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('asset'));
const canViewCustomerMap = computed(() => auth.canView('customer_map'));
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
const activeTab = ref(route.query.tab === 'maintenance' ? 'maintenance' : 'info');
const ownerOrgLabel = ref('');
const installedOrgLabel = ref('');
const orgLabelsLoading = ref(false);
const orgLabelsError = ref('');
let loadGeneration = 0;
let orgLabelRequest = 0;
const recordDateOpen = ref(false);
const recordDateSaving = ref(false);
const recordDateAction = ref<'delivery' | 'installation' | 'acceptance'>('delivery');
const recordDate = ref('');
const transferOpen = ref(false);
const transferSaving = ref(false);
const transferDate = ref('');
const transferOrgId = ref(0);
const transferOrgLabel = ref('');
const transferSelectedOrgLabel = ref('');
const transferCustodianContactId = ref(0);
const transferCustodianLabel = ref('');
const transferSelectedCustodianLabel = ref('');
const transferNote = ref('');
const recordDateTitle = computed(() => {
  const labels = { delivery: '记录交付', installation: '记录安装', acceptance: '记录验收' };
  return labels[recordDateAction.value];
});
const isArchived = computed(() => Boolean(detail.value?.archivedAt));

function todayInShanghai(): string {
  return beijingToday();
}

async function fetchOrgLabel(id: number): Promise<string> {
  const org = await getOrg(id);
  return org.path.join(' / ') || org.name;
}

async function loadOrgLabels(asset: Awaited<ReturnType<typeof getAsset>>, generation: number) {
  const ownerId = asset.ownerOrganizationUnitId;
  const installedId = asset.installedOrganizationUnitId;
  const request = ++orgLabelRequest;
  ownerOrgLabel.value = '';
  installedOrgLabel.value = '';
  if (!ownerId && !installedId) {
    orgLabelsLoading.value = false;
    orgLabelsError.value = '';
    return;
  }
  orgLabelsLoading.value = true;
  orgLabelsError.value = '';
  try {
    const [owner, installed] = await Promise.all([
      ownerId ? fetchOrgLabel(ownerId) : Promise.resolve(''),
      installedId && installedId !== ownerId ? fetchOrgLabel(installedId) : Promise.resolve(''),
    ]);
    if (request !== orgLabelRequest || generation !== loadGeneration) return;
    ownerOrgLabel.value = owner;
    installedOrgLabel.value = installedId === ownerId ? owner : installed;
  } catch (error) {
    if (request !== orgLabelRequest || generation !== loadGeneration) return;
    orgLabelsError.value = formatApiError(error, '无法加载机构名称');
  } finally {
    if (request === orgLabelRequest && generation === loadGeneration) {
      orgLabelsLoading.value = false;
    }
  }
}

async function load(id: number) {
  const generation = ++loadGeneration;
  loading.value = true;
  notFound.value = false;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  detail.value = null;
  ownerOrgLabel.value = '';
  installedOrgLabel.value = '';
  orgLabelsLoading.value = false;
  orgLabelsError.value = '';
  try {
    const asset = await getAsset(id);
    if (generation !== loadGeneration) return;
    detail.value = asset;
    void loadOrgLabels(asset, generation);
  } catch (error) {
    if (generation !== loadGeneration) return;
    if (error instanceof ApiClientError && error.status === 404) notFound.value = true;
    else {
      const failure = parseContentLoadFailure(error, '无法加载设备详情');
      errorMessage.value = failure.errorMessage;
      forbiddenEmpty.value = failure.forbiddenEmpty;
    }
  } finally {
    if (generation === loadGeneration) loading.value = false;
  }
}

watch(
  () => route.params.id,
  (value) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id) || id <= 0) {
      loadGeneration += 1;
      loading.value = false;
      detail.value = null;
      notFound.value = true;
      return;
    }
    void load(id);
  },
  { immediate: true },
);

function retryOrgLabels() {
  if (detail.value) void loadOrgLabels(detail.value, loadGeneration);
}

function applyUpdatedDetail(updated: Awaited<ReturnType<typeof getAsset>>): boolean {
  if (detail.value?.id !== updated.id) return false;
  detail.value = updated;
  return true;
}

function invalidateAssetViews() {
  queryClient.removeQueries({ queryKey: ['assets'] });
  queryClient.removeQueries({ queryKey: ['dashboard'] });
}

function refreshAssetViewsInBackground() {
  invalidateAssetViews();
}

async function run(
  action: () => Promise<Awaited<ReturnType<typeof getAsset>>>,
  successText: string,
) {
  try {
    const updated = await action();
    applyUpdatedDetail(updated);
    ElMessage.success(successText);
    refreshAssetViewsInBackground();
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
    const updated =
      recordDateAction.value === 'delivery'
        ? await recordAssetDelivery(detail.value.id, input)
        : recordDateAction.value === 'installation'
          ? await recordAssetInstallation(detail.value.id, input)
          : await recordAssetAcceptance(detail.value.id, input);
    recordDateOpen.value = false;
    applyUpdatedDetail(updated);
    ElMessage.success(`已${recordDateTitle.value}`);
    refreshAssetViewsInBackground();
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
    const updated = await archiveAsset(detail.value.id, detail.value.rowVersion, reason);
    applyUpdatedDetail(updated);
    ElMessage.success('已归档');
    refreshAssetViewsInBackground();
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
    const updated = await restoreAsset(detail.value.id, detail.value.rowVersion, reason);
    applyUpdatedDetail(updated);
    ElMessage.success('已恢复');
    refreshAssetViewsInBackground();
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

function openTransfer() {
  transferDate.value = todayInShanghai();
  transferOrgId.value = 0;
  transferOrgLabel.value = '';
  transferSelectedOrgLabel.value = '';
  transferCustodianContactId.value = 0;
  transferCustodianLabel.value = '';
  transferSelectedCustodianLabel.value = '';
  transferNote.value = '';
  transferOpen.value = true;
}

function onPickTransferOrg(item: { id: number; value: string }) {
  transferOrgId.value = item.id;
  transferOrgLabel.value = item.value;
  transferSelectedOrgLabel.value = item.value;
  transferCustodianContactId.value = 0;
  transferCustodianLabel.value = '';
  transferSelectedCustodianLabel.value = '';
}

function onTransferOrgInput(value: string) {
  transferOrgLabel.value = value;
  if (value !== transferSelectedOrgLabel.value) {
    transferOrgId.value = 0;
    transferSelectedOrgLabel.value = '';
    transferCustodianContactId.value = 0;
    transferCustodianLabel.value = '';
    transferSelectedCustodianLabel.value = '';
  }
}

async function searchTransferCustodian(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
  if (!query.trim() || !transferOrgId.value) {
    cb([]);
    return;
  }
  try {
    const data = await listContacts({
      q: query,
      organizationUnitId: String(transferOrgId.value),
      limit: '10',
    });
    cb(
      data.items.map((item) => ({
        value: [item.name, item.title].filter(Boolean).join(' · '),
        id: item.id,
      })),
    );
  } catch {
    cb([]);
  }
}

function onPickTransferCustodian(item: { id: number; value: string }) {
  transferCustodianContactId.value = item.id;
  transferCustodianLabel.value = item.value;
  transferSelectedCustodianLabel.value = item.value;
}

function onTransferCustodianInput(value: string) {
  transferCustodianLabel.value = value;
  if (value !== transferSelectedCustodianLabel.value) {
    transferCustodianContactId.value = 0;
    transferSelectedCustodianLabel.value = '';
  }
}

async function confirmTransfer() {
  if (!detail.value || !transferOrgId.value || !transferDate.value) {
    ElMessage.warning('请选择目标机构和调拨日期');
    return;
  }
  transferSaving.value = true;
  try {
    const current = detail.value;
    const updated = await transferAsset(current.id, {
      toOrganizationUnitId: transferOrgId.value,
      ...(transferCustodianContactId.value
        ? { custodianContactId: transferCustodianContactId.value }
        : {}),
      date: transferDate.value,
      note: transferNote.value.trim() || undefined,
      rowVersion: current.rowVersion,
    });
    transferOpen.value = false;
    if (applyUpdatedDetail(updated)) {
      void loadOrgLabels(updated, loadGeneration);
    }
    ElMessage.success('设备已调拨');
    refreshAssetViewsInBackground();
  } catch (error) {
    ElMessage.error(formatApiError(error, '调拨失败'));
  } finally {
    transferSaving.value = false;
  }
}
</script>

<template>
  <div class="asset-detail-page">
    <button type="button" class="back-link" @click="router.back()">
      <el-icon><ArrowLeft /></el-icon>
      返回设备台账
    </button>
    <el-alert
      v-if="notFound"
      title="找不到这台设备，可能已归档或链接失效。请返回设备列表。"
      type="warning"
      :closable="false"
      show-icon
    />
    <div v-else-if="errorMessage" class="detail-load-error">
      <el-alert :title="errorMessage" type="error" :closable="false" show-icon />
      <el-button @click="load(Number(route.params.id))">重新加载</el-button>
    </div>
    <el-empty v-else-if="forbiddenEmpty" description="暂无" />
    <MotionReveal :content-key="loading ? 'loading' : (detail?.id ?? 'empty')">
      <el-skeleton v-if="loading" :rows="8" animated />
      <template v-else-if="detail">
        <header class="asset-hero">
          <div class="asset-hero__identity">
            <div class="asset-hero__title-row">
              <h1>{{ detail.brand }} {{ detail.model }}</h1>
              <el-tag
                :type="
                  detail.lifecycleStatus === 'active'
                    ? 'success'
                    : detail.lifecycleStatus === 'repairing'
                      ? 'danger'
                      : detail.lifecycleStatus === 'delivering' ||
                          detail.lifecycleStatus === 'installing'
                        ? 'warning'
                        : 'info'
                "
                effect="light"
              >
                {{ STATUS_LABELS[detail.lifecycleStatus] ?? detail.lifecycleStatus }}
              </el-tag>
              <el-tag v-if="isArchived" type="info" effect="plain">已归档</el-tag>
            </div>
            <p class="asset-hero__sub">
              序列号：<span class="mono-num">{{ detail.serialNo || '未填写' }}</span> · 数量：{{
                detail.quantity
              }}
              台
            </p>
          </div>

          <div v-if="canEdit || canArchive" class="header-actions">
            <template v-if="canEdit && !isArchived">
              <el-button type="primary" @click="goCreateServiceCase">新建售后</el-button>
              <el-button @click="openTransfer">调拨</el-button>
              <el-button @click="onChangeStatus">变更状态</el-button>
              <el-dropdown trigger="click">
                <el-button :icon="MoreFilled" title="更多操作" />
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item @click="openRecordDate('delivery')"
                      >记录交付</el-dropdown-item
                    >
                    <el-dropdown-item @click="openRecordDate('installation')"
                      >记录安装</el-dropdown-item
                    >
                    <el-dropdown-item @click="openRecordDate('acceptance')"
                      >记录验收</el-dropdown-item
                    >
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </template>
            <el-button v-if="canArchive && !isArchived" type="danger" plain @click="onArchive"
              >归档</el-button
            >
            <el-button v-else-if="canArchive" @click="onRestore">恢复</el-button>
          </div>
        </header>

        <section class="summary-strip" aria-label="设备关键指标">
          <div class="summary-card">
            <span class="summary-card__label">序列号</span>
            <strong class="summary-card__value mono-num">{{ detail.serialNo || '未填写' }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">设备状态</span>
            <strong class="summary-card__value">{{
              STATUS_LABELS[detail.lifecycleStatus] ?? detail.lifecycleStatus
            }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">产权单位</span>
            <strong v-if="orgLabelsLoading" class="summary-card__value text-truncate"
              >加载中…</strong
            >
            <strong
              v-else-if="orgLabelsError"
              class="summary-card__value summary-card__error text-truncate"
            >
              机构名加载失败
              <el-button link type="primary" size="small" @click="retryOrgLabels"
                >重试</el-button
              >
            </strong>
            <strong v-else class="summary-card__value text-truncate">{{
              ownerOrgLabel || '未关联'
            }}</strong>
          </div>
          <div class="summary-card">
            <span class="summary-card__label">保修期至</span>
            <strong class="summary-card__value mono-num">{{
              detail.warrantyUntil || '未填写'
            }}</strong>
          </div>
        </section>

        <el-card class="detail-card">
          <el-tabs v-model="activeTab">
            <el-tab-pane label="基本信息" name="info">
              <el-descriptions :column="isMobile ? 1 : 2" border>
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
                  <template v-if="detail.ownerOrganizationUnitId">
                    <el-button v-if="orgLabelsLoading" link disabled>加载中…</el-button>
                    <el-button
                      v-else-if="orgLabelsError"
                      link
                      type="danger"
                      @click="retryOrgLabels"
                      >机构名加载失败，点击重试</el-button
                    >
                    <el-button
                      v-else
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
                  </template>
                  <span v-else>未关联</span>
                </el-descriptions-item>
                <el-descriptions-item label="安装单位">
                  <template v-if="detail.installedOrganizationUnitId">
                    <el-button v-if="orgLabelsLoading" link disabled>加载中…</el-button>
                    <el-button
                      v-else-if="orgLabelsError"
                      link
                      type="danger"
                      @click="retryOrgLabels"
                      >机构名加载失败，点击重试</el-button
                    >
                    <el-button
                      v-else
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
                  </template>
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
                <el-descriptions-item label="备注" :span="isMobile ? 1 : 2">{{
                  detail.remark ?? '未填写'
                }}</el-descriptions-item>
              </el-descriptions>
            </el-tab-pane>
            <el-tab-pane label="维护计划" name="maintenance">
              <AssetMaintenancePlans
                v-if="activeTab === 'maintenance'"
                :asset-id="detail.id"
                :warranty-start-date="detail.warrantyStartDate"
                :readonly="isArchived"
              />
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
    <el-dialog v-model="transferOpen" title="设备调拨" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="目标安装机构">
          <el-autocomplete
            :model-value="transferOrgLabel"
            :fetch-suggestions="fetchOrganizationSuggestions"
            placeholder="搜索机构"
            style="width: 100%"
            @update:model-value="onTransferOrgInput"
            @select="onPickTransferOrg"
          />
        </el-form-item>
        <el-form-item v-if="canViewCustomerMap" label="新保管人（可选）">
          <el-autocomplete
            :model-value="transferCustodianLabel"
            :fetch-suggestions="searchTransferCustodian"
            :disabled="!transferOrgId"
            clearable
            placeholder="先选择目标机构，再搜索联系人"
            style="width: 100%"
            @update:model-value="onTransferCustodianInput"
            @select="onPickTransferCustodian"
          />
        </el-form-item>
        <el-form-item label="调拨日期">
          <el-date-picker
            v-model="transferDate"
            type="date"
            format="YYYY/MM/DD"
            value-format="YYYY-MM-DD"
            placeholder="选择日期"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="transferNote" maxlength="500" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="transferOpen = false">取消</el-button>
        <el-button type="primary" :loading="transferSaving" @click="confirmTransfer"
          >确认调拨</el-button
        >
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.asset-detail-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.back-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--rd-muted);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  transition: color 140ms ease;
}

.back-link:hover {
  color: var(--rd-accent);
}

.asset-hero {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 20px 24px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.asset-hero__identity {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.asset-hero__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.asset-hero__title-row h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: var(--rd-ink);
}

.asset-hero__sub {
  margin: 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.header-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.summary-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 18px;
  border-right: 1px solid var(--rd-line);
}

.summary-card:last-child {
  border-right: 0;
}

.summary-card__label {
  color: var(--rd-muted);
  font-size: 12px;
}

.summary-card__value {
  font-size: 20px;
  font-weight: 700;
  color: var(--rd-ink);
}

.summary-card__error {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--rd-danger-ink);
}

.mono-num {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
}

.text-truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 20px 24px;
}

@media (max-width: 768px) {
  .summary-strip {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .summary-card:nth-child(2) {
    border-right: 0;
  }

  .summary-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}
</style>

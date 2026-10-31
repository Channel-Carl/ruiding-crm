<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  MAINTENANCE_KIND_LABELS,
  MAINTENANCE_FOLLOWUP_LABELS,
  maintenanceSchedule,
  type MaintenanceFields,
  type MaintenancePlanPublic,
} from '@ruiding/shared';
import {
  archiveMaintenancePlan,
  completeMaintenancePlan,
  listMaintenancePlans,
  saveMaintenancePlan,
} from '../api/asset-maintenance';
import { listOpps } from '../api/opportunity';
import { listServiceCases } from '../api/service-case';
import { useAuthStore } from '../stores/auth';
import { beijingToday } from '../lib/beijing-time';
import { formatApiError } from '../lib/api-error';
import { useResponsive } from '../composables/useResponsive';

const props = defineProps<{
  assetId?: number;
  warrantyStartDate?: string | null;
  readonly?: boolean;
}>();
const auth = useAuthStore();
const { isMobile } = useResponsive();
const router = useRouter();
const queryClient = useQueryClient();
const page = ref(1);
const canEdit = computed(() => Boolean(props.assetId) && !props.readonly && auth.canEdit('asset'));
const canOpportunity = computed(() => auth.canView('opportunity') || auth.canView('research'));
const canService = computed(() => auth.canView('service'));
const canArchivePlan = computed(
  () => auth.isAdmin || auth.account?.permissions.some((p) => p.module === 'asset' && p.canArchive),
);
const filters = computed(() => ({
  assetId: props.assetId,
  dueOnly: props.assetId ? 'false' : 'true',
  page: page.value,
  pageSize: 20,
}));
const { data, isPending, error, refetch } = useQuery({
  queryKey: computed(() => ['asset-maintenance', filters.value]),
  queryFn: () => listMaintenancePlans(filters.value),
});
watch(
  () => props.assetId,
  () => {
    page.value = 1;
  },
);
const statusLabels = {
  unconfigured: '待配置',
  paused: '已暂停',
  upcoming: '未到提醒期',
  due: '30 天内到期',
  overdue: '已逾期',
};
const editorOpen = ref(false);
const saving = ref(false);
const editing = ref<MaintenancePlanPublic | null>(null);
const form = ref<MaintenanceFields>(emptyForm());
const opportunityOptions = ref<Array<{ id: number; title: string }>>([]);
const serviceOptions = ref<Array<{ id: number; caseNo: string }>>([]);
const linkLoading = ref(false);
const linkError = ref('');
const schedule = computed(() =>
  maintenanceSchedule(
    {
      ...form.value,
      warrantyStartDate: props.warrantyStartDate ?? null,
      completedCycles: editing.value?.completedCycles ?? 0,
    },
    beijingToday(),
  ),
);
const completionOpen = ref(false);
const completing = ref<MaintenancePlanPublic | null>(null);
const completedDate = ref(beijingToday());
const completedNote = ref('');

function emptyForm(): MaintenanceFields {
  return {
    title: '',
    kind: 'consumable',
    intervalMonths: null,
    enabled: true,
    followupStatus: 'pending',
    followupNote: null,
    deferredUntil: null,
    opportunityId: null,
    serviceCaseId: null,
  };
}
function openEditor(plan?: MaintenancePlanPublic) {
  editing.value = plan ?? null;
  form.value = plan
    ? {
        title: plan.title,
        kind: plan.kind,
        intervalMonths: plan.intervalMonths,
        enabled: plan.enabled,
        followupStatus: plan.followupStatus,
        followupNote: plan.followupNote,
        deferredUntil: plan.deferredUntil,
        opportunityId: plan.opportunityId,
        serviceCaseId: plan.serviceCaseId,
      }
    : emptyForm();
  opportunityOptions.value = plan?.opportunityId
    ? [{ id: plan.opportunityId, title: plan.opportunityTitle ?? '已关联商机' }]
    : [];
  serviceOptions.value = plan?.serviceCaseId
    ? [{ id: plan.serviceCaseId, caseNo: plan.serviceCaseNo ?? '已关联售后' }]
    : [];
  linkError.value = '';
  editorOpen.value = true;
}
async function searchOpportunities(q: string) {
  linkLoading.value = true;
  linkError.value = '';
  try {
    opportunityOptions.value = (await listOpps({ q, page: 1, pageSize: 20 })).items;
  } catch (error) {
    linkError.value = formatApiError(error, '无法加载商机，请重试');
  } finally {
    linkLoading.value = false;
  }
}
async function searchServices(q: string) {
  linkLoading.value = true;
  linkError.value = '';
  try {
    serviceOptions.value = (
      await listServiceCases({ q, assetId: props.assetId, page: 1, pageSize: 20 })
    ).items;
  } catch (error) {
    linkError.value = formatApiError(error, '无法加载售后，请重试');
  } finally {
    linkLoading.value = false;
  }
}
async function refresh() {
  await queryClient.invalidateQueries({ queryKey: ['asset-maintenance'] });
  await queryClient.invalidateQueries({ queryKey: ['notifications'] });
}
async function save() {
  if (!props.assetId || !form.value.title.trim()) {
    ElMessage.warning('请填写维护项目名称');
    return;
  }
  saving.value = true;
  try {
    await saveMaintenancePlan(
      props.assetId,
      {
        ...form.value,
        title: form.value.title.trim(),
        intervalMonths: form.value.intervalMonths || null,
        opportunityId: form.value.opportunityId || null,
        serviceCaseId: form.value.serviceCaseId || null,
        deferredUntil:
          form.value.followupStatus === 'deferred' ? form.value.deferredUntil || null : null,
      },
      editing.value ?? undefined,
    );
    editorOpen.value = false;
    await refresh();
    ElMessage.success('维护计划已保存');
  } catch (error) {
    ElMessage.error(formatApiError(error, '保存失败，请重试'));
  } finally {
    saving.value = false;
  }
}
function openCompletion(plan: MaintenancePlanPublic) {
  completing.value = plan;
  completedDate.value = beijingToday();
  completedNote.value = '';
  completionOpen.value = true;
}
async function complete() {
  if (!completing.value || !completedDate.value) {
    ElMessage.warning('请选择实际完成日期');
    return;
  }
  saving.value = true;
  try {
    await completeMaintenancePlan(completing.value, completedDate.value, completedNote.value);
    completionOpen.value = false;
    await refresh();
    ElMessage.success('已记录完成，并按原周期顺延下一轮');
  } catch (error) {
    ElMessage.error(formatApiError(error, '记录失败，请重试'));
  } finally {
    saving.value = false;
  }
}
async function archive(plan: MaintenancePlanPublic) {
  try {
    await ElMessageBox.confirm(`停用并归档“${plan.title}”？历史操作记录会保留。`, '归档维护计划', {
      type: 'warning',
    });
  } catch (reason) {
    if (reason === 'cancel' || reason === 'close') return;
    throw reason;
  }
  try {
    await archiveMaintenancePlan(plan);
    await refresh();
    ElMessage.success('维护计划已归档');
  } catch (error) {
    ElMessage.error(formatApiError(error, '归档失败，请重试'));
  }
}
function openOpportunity(plan: MaintenancePlanPublic) {
  void router.push({
    path: '/opportunities',
    query: {
      create: '1',
      organizationUnitId: String(plan.organizationId),
      ...(plan.contactId ? { primaryContactId: String(plan.contactId) } : {}),
    },
  });
}
</script>

<template>
  <section class="maintenance-panel" aria-label="设备维护计划">
    <div class="maintenance-toolbar">
      <div>
        <h3>{{ assetId ? '维护计划' : '维护到期跟进' }}</h3>
        <p>
          {{
            assetId
              ? '选填，不影响设备及其他业务办理。统一从现有质保起始日按周期计算。'
              : '汇总未来 30 天到期及已逾期项目；按需联系客户、跟进或安排服务。'
          }}
        </p>
      </div>
      <el-button v-if="canEdit" type="primary" @click="openEditor()">添加维护项目</el-button>
    </div>
    <p v-if="assetId" class="maintenance-hint">
      质保起始日：{{ warrantyStartDate || '未填写，暂不计算日期或提醒' }} · 提前 30
      天提醒合同负责人和管理员
    </p>
    <el-alert
      v-if="error"
      :title="formatApiError(error, '无法加载维护计划')"
      type="error"
      :closable="false"
      show-icon
    >
      <el-button link type="primary" @click="refetch()">重试</el-button>
    </el-alert>
    <el-skeleton v-else-if="isPending" :rows="4" animated />
    <el-empty
      v-else-if="!data?.items.length"
      :description="assetId ? '尚未添加维护项目，可按需配置' : '暂无需要跟进的维护项目'"
    />
    <el-table v-else :data="data.items" row-key="id">
      <el-table-column v-if="!assetId" label="客户 / 设备" min-width="220">
        <template #default="{ row }">
          <div>{{ row.organizationName }}</div>
          <el-button
            link
            type="primary"
            class="maintenance-device-link"
            @click="router.push(`/assets/${row.assetId}?tab=maintenance`)"
            >{{ row.brand }} {{ row.model }} {{ row.serialNo || '' }}</el-button
          >
          <div class="maintenance-hint">
            {{ row.contactName || '未设置联系人' }} · {{ row.ownerName || '无关联合同负责人' }}
          </div>
        </template>
      </el-table-column>
      <el-table-column label="项目" min-width="170">
        <template #default="{ row }"
          ><strong>{{ row.title }}</strong>
          <div class="maintenance-hint">
            {{ MAINTENANCE_KIND_LABELS[row.kind as keyof typeof MAINTENANCE_KIND_LABELS] }} · 第
            {{ row.completedCycles + 1 }} 轮
            <span v-if="row.sourceProductId"> · 型号配置带入（可单独调整）</span>
          </div></template
        >
      </el-table-column>
      <el-table-column label="周期" width="100"
        ><template #default="{ row }">{{
          row.intervalMonths ? `${row.intervalMonths} 个月` : '未填写'
        }}</template></el-table-column
      >
      <el-table-column label="下次更换 / 校准" width="150"
        ><template #default="{ row }">{{ row.nextDueDate || '待配置' }}</template></el-table-column
      >
      <el-table-column label="提醒状态" width="125"
        ><template #default="{ row }"
          ><el-tag
            :type="
              row.scheduleStatus === 'overdue'
                ? 'danger'
                : row.scheduleStatus === 'due'
                  ? 'warning'
                  : 'info'
            "
            >{{ statusLabels[row.scheduleStatus as keyof typeof statusLabels] }}</el-tag
          ></template
        ></el-table-column
      >
      <el-table-column label="跟进" min-width="165">
        <template #default="{ row }">
          <div>
            {{
              MAINTENANCE_FOLLOWUP_LABELS[
                row.followupStatus as keyof typeof MAINTENANCE_FOLLOWUP_LABELS
              ]
            }}
          </div>
          <div v-if="row.followupNote" class="maintenance-note">{{ row.followupNote }}</div>
          <div v-if="row.followupStatus === 'deferred'" class="maintenance-hint">
            {{ row.deferredUntil ? `暂缓至 ${row.deferredUntil}` : '暂缓，待手动恢复' }}
          </div>
          <el-button
            v-if="row.opportunityId && canOpportunity"
            link
            type="primary"
            @click="router.push(`/opportunities/${row.opportunityId}`)"
            >{{ row.opportunityTitle || '关联商机' }}</el-button
          >
          <el-button
            v-if="row.serviceCaseId && canService"
            link
            type="primary"
            @click="router.push(`/service-cases/${row.serviceCaseId}`)"
            >{{ row.serviceCaseNo || '关联售后' }}</el-button
          >
        </template>
      </el-table-column>
      <el-table-column label="操作" :width="assetId ? 240 : 160" :fixed="isMobile ? false : 'right'">
        <template #default="{ row }">
          <template v-if="assetId && canEdit">
            <el-button link type="primary" @click="openEditor(row)">编辑 / 跟进</el-button>
            <el-button link type="primary" :disabled="!row.nextDueDate" @click="openCompletion(row)"
              >记录完成</el-button
            >
            <el-dropdown trigger="click"
              ><el-button link>更多</el-button
              ><template #dropdown
                ><el-dropdown-menu>
                  <el-dropdown-item
                    v-if="
                      canOpportunity && (auth.canEdit('opportunity') || auth.canEdit('research'))
                    "
                    @click="openOpportunity(row)"
                    >发起商机</el-dropdown-item
                  >
                  <el-dropdown-item
                    v-if="canService && auth.canEdit('service')"
                    @click="
                      router.push({
                        path: '/service-cases',
                        query: { createForAsset: String(row.assetId) },
                      })
                    "
                    >发起售后</el-dropdown-item
                  >
                  <el-dropdown-item v-if="canArchivePlan" @click="archive(row)"
                    >归档计划</el-dropdown-item
                  >
                </el-dropdown-menu></template
              ></el-dropdown
            >
          </template>
          <el-button
            v-else-if="!assetId"
            link
            type="primary"
            @click="router.push(`/assets/${row.assetId}?tab=maintenance`)"
            >查看 / 跟进</el-button
          >
          <span v-else class="maintenance-hint">仅查看</span>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-if="data && data.total > 20"
      v-model:current-page="page"
      :page-size="20"
      :total="data.total"
      layout="total, prev, pager, next"
    />

    <el-dialog
      v-model="editorOpen"
      :title="editing ? '编辑维护计划 / 记录跟进' : '添加维护项目（可选）'"
      width="620px"
      append-to-body
      :close-on-click-modal="false"
    >
      <el-form label-position="top">
        <el-form-item label="维护项目名称"
          ><el-input
            v-model="form.title"
            maxlength="100"
            placeholder="例如：滤膜更换、硅胶更换、年度校准"
        /></el-form-item>
        <div class="maintenance-form-row">
          <el-form-item label="项目类型"
            ><el-select v-model="form.kind"
              ><el-option
                v-for="(label, value) in MAINTENANCE_KIND_LABELS"
                :key="value"
                :label="label"
                :value="value" /></el-select
          ></el-form-item>
          <el-form-item label="周期（月，选填）"
            ><el-input-number
              v-model="form.intervalMonths"
              :min="1"
              :max="240"
              :value-on-clear="null"
              placeholder="未填写"
          /></el-form-item>
        </div>
        <p class="maintenance-hint">
          起始日期：{{ warrantyStartDate || '未填写' }} · 下次{{
            form.kind === 'calibration' ? '校准' : '更换'
          }}日期：{{ schedule.nextDueDate || '待配置' }}。日期由现有质保起始日和周期计算。
        </p>
        <el-form-item label="启用提醒"
          ><el-switch v-model="form.enabled" /><span class="maintenance-hint"
            >关闭后保留计划，暂停提醒</span
          ></el-form-item
        >
        <el-form-item label="跟进结果（选填）"
          ><el-select v-model="form.followupStatus"
            ><el-option
              v-for="(label, value) in MAINTENANCE_FOLLOWUP_LABELS"
              :key="value"
              :label="label"
              :value="value" /></el-select
        ></el-form-item>
        <el-form-item
          v-if="form.followupStatus === 'deferred'"
          label="暂缓至（选填，留空则等待手动恢复）"
          ><el-date-picker
            v-model="form.deferredUntil"
            value-format="YYYY-MM-DD"
            type="date"
            clearable
        /></el-form-item>
        <el-form-item label="跟进备注（选填）"
          ><el-input v-model="form.followupNote" type="textarea" :rows="2" maxlength="1000"
        /></el-form-item>
        <el-alert v-if="linkError" :title="linkError" type="error" :closable="false" />
        <el-form-item v-if="canOpportunity" label="关联已有商机（选填）"
          ><el-select
            v-model="form.opportunityId"
            filterable
            remote
            clearable
            :remote-method="searchOpportunities"
            :loading="linkLoading"
            placeholder="搜索商机"
            @visible-change="$event && searchOpportunities('')"
            ><el-option
              v-for="item in opportunityOptions"
              :key="item.id"
              :value="item.id"
              :label="item.title" /></el-select
        ></el-form-item>
        <el-form-item v-if="canService" label="关联已有售后（选填，仅当前设备）"
          ><el-select
            v-model="form.serviceCaseId"
            filterable
            remote
            clearable
            :remote-method="searchServices"
            :loading="linkLoading"
            placeholder="搜索售后"
            @visible-change="$event && searchServices('')"
            ><el-option
              v-for="item in serviceOptions"
              :key="item.id"
              :value="item.id"
              :label="item.caseNo" /></el-select
        ></el-form-item>
      </el-form>
      <template #footer
        ><el-button :disabled="saving" @click="editorOpen = false">取消</el-button
        ><el-button type="primary" :loading="saving" @click="save">保存</el-button></template
      >
    </el-dialog>
    <el-dialog
      v-model="completionOpen"
      title="记录本轮维护完成（可选）"
      width="480px"
      append-to-body
      :close-on-click-modal="false"
    >
      <p>{{ completing?.title }} · 本轮计划日期 {{ completing?.nextDueDate }}</p>
      <p class="maintenance-hint">
        完成后进入下一轮，仍按原质保起始日和周期顺延。已联系、已读通知均不会自动续期。
      </p>
      <el-form label-position="top"
        ><el-form-item label="实际完成日期"
          ><el-date-picker
            v-model="completedDate"
            type="date"
            value-format="YYYY-MM-DD" /></el-form-item
        ><el-form-item label="完成说明（选填）"
          ><el-input v-model="completedNote" type="textarea" maxlength="1000" /></el-form-item
      ></el-form>
      <template #footer
        ><el-button :disabled="saving" @click="completionOpen = false">取消</el-button
        ><el-button type="primary" :loading="saving" @click="complete"
          >确认完成并顺延</el-button
        ></template
      >
    </el-dialog>
  </section>
</template>

<style scoped>
.maintenance-panel {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.maintenance-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
}
.maintenance-toolbar h3 {
  margin: 0 0 8px;
  font-size: 17px;
  color: var(--rd-ink);
}
.maintenance-toolbar p,
.maintenance-hint {
  margin: 4px 0;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 1.7;
}
.maintenance-note {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 12px;
  line-height: 1.7;
}
.maintenance-device-link {
  height: auto;
  max-width: 100%;
}
.maintenance-device-link :deep(span) {
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
}
.maintenance-form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
}
.el-select {
  width: 100%;
}
.el-switch + .maintenance-hint {
  margin-left: 12px;
}
@media (max-width: 767px) {
  .maintenance-toolbar {
    flex-wrap: wrap;
    gap: 12px;
  }

  .maintenance-form-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }
}
</style>

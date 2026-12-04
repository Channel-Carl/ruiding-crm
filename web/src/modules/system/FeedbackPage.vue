<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import { computed, reactive, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import {
  BUILD_ID,
  FEEDBACK_STATUS_LABELS,
  FEEDBACK_TYPE_LABELS,
  TRACE_ACTION_LABELS,
  TRACE_PAGE_LABELS,
  createFeedbackRequestSchema,
  patchFeedbackRequestSchema,
  type FeedbackDetail,
  type FeedbackListQuery,
  type FeedbackDiagnostics,
  type FeedbackTraceEvent,
  type CreateFeedbackRequest,
} from '@ruiding/shared';
import {
  listFeedback,
  getFeedback,
  createFeedback,
  patchFeedback,
  getFeedbackStats,
} from '../../api/feedback';
import { useAuthStore } from '../../stores/auth';
import { listAccounts } from '../../api/auth';
import { formatApiError } from '../../lib/api-error';
import { traceSnapshot } from '../../lib/feedback-trace';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';
import { getSystemTabs } from './system-tabs';
const auth = useAuthStore();
const client = useQueryClient();
const authors = useQuery({
  queryKey: ['feedback-authors'],
  queryFn: listAccounts,
  enabled: computed(() => auth.isAdmin),
});
function refresh() {
  void query.refetch();
  if (auth.isAdmin) void stats.refetch();
}
const filter = reactive<FeedbackListQuery>({
  page: 1,
  pageSize: 20,
  status: auth.isAdmin ? 'pending' : undefined,
});
watch(
  () => [filter.status, filter.type, filter.accountId],
  () => {
    filter.page = 1;
  },
);
const query = useQuery({
  queryKey: computed(() => ['feedback', auth.account?.id, { ...filter }]),
  queryFn: ({ signal }) => listFeedback({ ...filter }, signal),
});
const stats = useQuery({
  queryKey: ['feedback-stats'],
  queryFn: ({ signal }) => getFeedbackStats(signal),
  enabled: computed(() => auth.isAdmin),
  refetchInterval: 60_000,
});
const tabs = computed(() =>
  getSystemTabs(auth.isAdmin).map((tab) =>
    tab.path === '/system/feedback' && auth.isAdmin && stats.data.value
      ? { ...tab, label: `意见反馈 · 待评估 ${stats.data.value.pendingCount}` }
      : tab,
  ),
);
const createOpen = ref(false);
const attach = ref(true);
const form = reactive({ type: 'bug' as CreateFeedbackRequest['type'], title: '', description: '' });
let snapshot: FeedbackDiagnostics = { events: [] };
let requestId = '';
// Freeze the exact transmitted request after first attempt; ambiguous network failures retry it unchanged.
const submitted = ref<CreateFeedbackRequest | null>(null);
const saving = ref(false);
const createError = ref('');
const detailId = ref<number | null>(null);
const detailOpen = ref(false);
const detail = ref<FeedbackDetail | null>(null);
const loadingDetail = ref(false);
const detailError = ref('');
const handling = reactive({
  status: 'pending' as FeedbackDetail['status'],
  adminReply: '',
  rowVersion: 1,
});
const handlingError = ref('');
const handlingBusy = ref(false);
let detailGeneration = 0;
let detailController: AbortController | undefined;
function startCreate() {
  if (!requestId) {
    requestId = crypto.randomUUID();
    snapshot = traceSnapshot();
  }
  createOpen.value = true;
}
async function refreshLists() {
  await Promise.all([
    client.invalidateQueries({ queryKey: ['feedback'] }),
    client.invalidateQueries({ queryKey: ['feedback-stats'] }),
  ]);
}
async function showDetail(id: number, keepDraft = false) {
  detailController?.abort();
  detailController = new AbortController();
  const generation = ++detailGeneration;
  detailId.value = id;
  detailOpen.value = true;
  loadingDetail.value = true;
  detailError.value = '';
  if (!keepDraft) {
    detail.value = null;
    handlingError.value = '';
  }
  try {
    const value = await getFeedback(id, detailController.signal);
    if (generation !== detailGeneration) return;
    detail.value = value;
    if (!keepDraft) {
      handling.status = value.status;
      handling.adminReply = value.adminReply ?? '';
    }
    handling.rowVersion = value.rowVersion;
  } catch (error) {
    if (generation === detailGeneration)
      detailError.value = formatApiError(error, '反馈加载失败，请重试');
  } finally {
    if (generation === detailGeneration) loadingDetail.value = false;
  }
}
async function submit() {
  const result = createFeedbackRequestSchema.safeParse(
    submitted.value ?? {
      ...form,
      clientRequestId: requestId,
      clientBuildId: BUILD_ID,
      ...(attach.value && snapshot.events.length ? { diagnostics: snapshot } : {}),
    },
  );
  if (!result.success) {
    createError.value = result.error.issues[0]?.message ?? '请检查输入';
    return;
  }
  submitted.value = result.data;
  saving.value = true;
  createError.value = '';
  try {
    const value = await createFeedback(result.data);
    createOpen.value = false;
    submitted.value = null;
    requestId = '';
    form.title = '';
    form.description = '';
    form.type = 'bug';
    attach.value = true;
    ElMessage.success('反馈已提交，仅你和管理员可见');
    await refreshLists();
    await showDetail(value.id);
  } catch (error) {
    createError.value = formatApiError(error, '提交未确认成功，请重试；内容已保留');
  } finally {
    saving.value = false;
  }
}
function editAfterFailure() {
  // User explicitly starts a new submission, preserving the previous uncertain request on the server.
  submitted.value = null;
  requestId = crypto.randomUUID();
  createError.value = '将作为新的提交保存，请先在列表确认上次是否已成功。';
}
async function handle() {
  if (!detail.value) return;
  const result = patchFeedbackRequestSchema.safeParse(handling);
  if (!result.success) {
    handlingError.value = result.error.issues[0]?.message ?? '请检查处理答复';
    return;
  }
  handlingBusy.value = true;
  handlingError.value = '';
  try {
    detail.value = await patchFeedback(detail.value.id, result.data);
    handling.rowVersion = detail.value.rowVersion;
    ElMessage.success('处理结果已保存');
    await refreshLists();
  } catch (error) {
    handlingError.value = formatApiError(error, '保存失败，请重试');
  } finally {
    handlingBusy.value = false;
  }
}
function eventLabel(event: FeedbackTraceEvent) {
  if (event.kind === 'action') return TRACE_ACTION_LABELS[event.action];
  if (event.kind === 'page') return `进入页面：${TRACE_PAGE_LABELS[event.page]}`;
  if (event.kind === 'api_error')
    return `${event.method} ${TRACE_PAGE_LABELS[event.endpoint]} · 状态 ${event.status} ${event.errorCode ?? ''}${event.requestId ? ` · 错误编号 ${event.requestId}` : ''}`;
  return event.kind === 'runtime_error' ? '页面运行异常' : '未处理的异步异常';
}
watch(
  () => auth.account?.id,
  () => {
    detailGeneration++;
    detailController?.abort();
    detailOpen.value = false;
    detail.value = null;
    createOpen.value = false;
    submitted.value = null;
    requestId = '';
    snapshot = { events: [] };
    form.title = '';
    form.description = '';
  },
);

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listFeedback({ ...filter, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage(result);
}
</script>
<template>
  <section class="page feedback-page">
    <ModuleNavTabs :tabs="tabs" />
    <el-card>
      <div class="feedback-toolbar">
        <h2>{{ auth.isAdmin ? '意见反馈' : '我的反馈' }}</h2>
        <el-button type="primary" @click="startCreate">提意见 / 报问题</el-button>
      </div>
      <p>仅提交人和管理员可以查看反馈及处理答复。</p>
      <div class="feedback-toolbar">
        <el-select
          v-model="filter.status"
          clearable
          placeholder="全部状态"
          aria-label="反馈状态"
          style="width: 160px"
          ><el-option
            v-for="(label, value) in FEEDBACK_STATUS_LABELS"
            :key="value"
            :label="label"
            :value="value"
        /></el-select>
        <el-select
          v-model="filter.type"
          clearable
          placeholder="全部类型"
          aria-label="反馈类型"
          style="width: 160px"
          ><el-option
            v-for="(label, value) in FEEDBACK_TYPE_LABELS"
            :key="value"
            :label="label"
            :value="value"
        /></el-select>
        <el-select
          v-if="auth.isAdmin"
          v-model="filter.accountId"
          clearable
          filterable
          :loading="authors.isFetching.value"
          placeholder="全部提交人"
          aria-label="提交人"
          style="width: 160px"
          ><el-option
            v-for="author in authors.data.value ?? []"
            :key="author.id"
            :label="author.displayName"
            :value="author.id"
        /></el-select>
        <el-button @click="refresh">刷新</el-button>
        <el-alert
          v-if="auth.isAdmin && authors.isError.value"
          title="提交人列表加载失败"
          type="warning"
          :closable="false"
          ><el-button @click="authors.refetch()">重试</el-button></el-alert
        >
      </div>
      <el-alert
        v-if="stats.isError.value && auth.isAdmin"
        title="待评估数量更新失败，请刷新"
        type="warning"
        :closable="false"
      />
      <el-alert
        v-if="query.isError.value"
        :title="formatApiError(query.error.value, '反馈列表加载失败')"
        type="error"
        :closable="false"
      />
      <ListTable
        table-id="feedback"
        @update:active="tableViewActive = $event"
        :page-size="filter.pageSize"
        :load-page="loadTablePage"
        v-loading="query.isFetching.value"
        :data="query.data.value?.items ?? []"
        empty-text="暂无反馈"
      >
        <ListTableColumn
          field="title" label="标题" min-width="220"
          ><template #default="{ row }"
            ><el-button link type="primary" @click="showDetail(row.id)">{{
              row.title
            }}</el-button></template
          ></ListTableColumn
        >
        <ListTableColumn v-if="auth.isAdmin" prop="authorName" label="提交人" width="110" />
        <ListTableColumn
          field="type"
          :value="(row) => FEEDBACK_TYPE_LABELS[row.type as keyof typeof FEEDBACK_TYPE_LABELS]" label="类型" width="100"
          ><template #default="{ row }">{{
            FEEDBACK_TYPE_LABELS[row.type as keyof typeof FEEDBACK_TYPE_LABELS]
          }}</template></ListTableColumn
        >
        <ListTableColumn
          field="status"
          :value="(row) => FEEDBACK_STATUS_LABELS[row.status as keyof typeof FEEDBACK_STATUS_LABELS]" label="状态" width="110"
          ><template #default="{ row }"
            ><el-tag>{{
              FEEDBACK_STATUS_LABELS[row.status as keyof typeof FEEDBACK_STATUS_LABELS]
            }}</el-tag></template
          ></ListTableColumn
        >
        <ListTableColumn prop="replySummary" label="最新答复" min-width="180" />
        <ListTableColumn
          column-type="date"
          field="createdAt"
          :value="(row) => new Date(row.createdAt).toLocaleString('zh-CN')"
          :sort-value="(row) => row.createdAt" label="提交时间" width="180"
          ><template #default="{ row }">{{
            new Date(row.createdAt).toLocaleString('zh-CN')
          }}</template></ListTableColumn
        >
      </ListTable>
      <el-pagination
        v-if="!tableViewActive && (query.data.value)"
        v-model:current-page="filter.page"
        :total="query.data.value.total"
        :page-size="20"
        layout="total, prev, pager, next"
      />
    </el-card>
    <el-dialog
      v-model="createOpen"
      title="提意见 / 报问题"
      width="min(640px, 94vw)"
      :close-on-click-modal="false"
      :close-on-press-escape="!saving"
      :show-close="!saving"
    >
      <el-form label-position="top" :disabled="saving || !!submitted">
        <el-form-item label="类型"
          ><el-radio-group v-model="form.type"
            ><el-radio-button
              v-for="(label, value) in FEEDBACK_TYPE_LABELS"
              :key="value"
              :value="value"
              >{{ label }}</el-radio-button
            ></el-radio-group
          ></el-form-item
        >
        <el-form-item label="标题"
          ><el-input v-model="form.title" maxlength="100" show-word-limit
        /></el-form-item>
        <el-form-item label="详细说明"
          ><el-input
            v-model="form.description"
            type="textarea"
            :rows="6"
            maxlength="5000"
            show-word-limit
        /></el-form-item>
        <el-checkbox v-model="attach">附带最近操作记录</el-checkbox>
        <p>仅你和管理员可以查看；不记录输入内容；刷新前的记录可能已经丢失。</p>
        <p>
          {{
            snapshot.events.length
              ? `本次可附带 ${snapshot.events.length} 条安全记录`
              : '暂无可附带的操作记录'
          }}
        </p>
      </el-form>
      <el-alert v-if="createError" :title="createError" type="error" :closable="false" />
      <template #footer
        ><el-button v-if="submitted && !saving" @click="editAfterFailure">修改为新的提交</el-button
        ><el-button :disabled="saving" @click="createOpen = false">暂时关闭</el-button
        ><el-button type="primary" :loading="saving" @click="submit">{{
          submitted ? '重试提交' : '提交反馈'
        }}</el-button></template
      >
    </el-dialog>
    <el-drawer
      v-model="detailOpen"
      title="反馈详情"
      size="min(680px, 96vw)"
      :close-on-click-modal="!handlingBusy"
      :close-on-press-escape="!handlingBusy"
      :show-close="!handlingBusy"
    >
      <div v-loading="loadingDetail">
        <el-alert v-if="detailError" :title="detailError" type="error" :closable="false"
          ><el-button v-if="detailId" @click="showDetail(detailId, !!detail)"
            >重新加载</el-button
          ></el-alert
        >
        <template v-if="detail"
          ><h3>{{ detail.title }}</h3>
          <el-tag>{{ FEEDBACK_STATUS_LABELS[detail.status] }}</el-tag>
          <p class="feedback-text">{{ detail.description }}</p>
          <h4>最新答复</h4>
          <p class="feedback-text">{{ detail.adminReply || '管理员尚未填写答复' }}</p>
          <p>
            客户端版本 {{ detail.clientBuildId }} · 接收版本 {{ detail.serverBuildId }} ·
            {{ detail.environment }}
          </p>
          <el-collapse
            ><el-collapse-item title="最近操作记录（辅助排错）" name="trace"
              ><p v-if="!detail.diagnostics">
                {{ detail.diagnosticsClearedAt ? '操作记录已过保存期' : '提交时未附带操作记录' }}
              </p>
              <el-timeline v-else
                ><el-timeline-item
                  v-for="(event, index) in detail.diagnostics.events"
                  :key="index"
                  :timestamp="new Date(event.at).toLocaleString('zh-CN')"
                  >{{ eventLabel(event) }}</el-timeline-item
                ></el-timeline
              ></el-collapse-item
            ></el-collapse
          >
          <el-form v-if="auth.isAdmin" label-position="top" :disabled="handlingBusy"
            ><h4>处理反馈</h4>
            <el-form-item label="处理状态"
              ><el-select v-model="handling.status"
                ><el-option
                  v-for="(label, value) in FEEDBACK_STATUS_LABELS"
                  :key="value"
                  :label="label"
                  :value="value" /></el-select></el-form-item
            ><el-form-item label="答复或原因"
              ><el-input
                v-model="handling.adminReply"
                type="textarea"
                :rows="5"
                maxlength="3000"
                show-word-limit
            /></el-form-item>
            <el-alert v-if="handlingError" :title="handlingError" type="error" :closable="false"
              ><el-button @click="showDetail(detail.id, true)"
                >刷新记录，保留未提交答复</el-button
              ></el-alert
            >
            <el-button
              type="primary"
              :loading="handlingBusy"
              :disabled="loadingDetail"
              @click="handle"
              >保存处理结果</el-button
            >
          </el-form>
        </template>
      </div>
    </el-drawer>
  </section>
</template>
<style scoped>
.feedback-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 16px;
}
.feedback-toolbar h2 {
  flex: 1;
  margin: 0;
}
.feedback-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.8;
}
.el-pagination {
  margin-top: 16px;
}
p {
  color: var(--rd-ink-soft);
  line-height: 1.7;
}
</style>

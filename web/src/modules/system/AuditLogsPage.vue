<script setup lang="ts">
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import type { AuditLogPublic } from '@ruiding/shared';
import {
  ENTITY_TYPE_LABELS,
  auditActionLabel,
  auditActionTagType,
  formatAuditDiffValue,
  formatAuditFieldLabel,
  formatAuditSummary,
  formatBeijingDateTime,
  getActionEmptyDiffHint,
  labelOf,
} from '@ruiding/shared';
import { listAuditLogs } from '../../api/foundation';
import { contentEmptyDescription, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { resolveAuditEntityLink } from '../../lib/entity-link';

const route = useRoute();
const { setQuery } = useListRouteQuery();
const items = ref<AuditLogPublic[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const expandedRows = ref<Record<number, boolean>>({});
const activeDetail = ref<AuditLogPublic | null>(null);
const drawerOpen = ref(false);

const entityType = computed(() => String(route.query.entityType ?? ''));
const accountId = computed(() => String(route.query.accountId ?? ''));
const action = computed(() => String(route.query.action ?? ''));
const from = computed(() => String(route.query.from ?? ''));
const to = computed(() => String(route.query.to ?? ''));

const ENTITY_OPTIONS = [
  { label: '全部对象类型', value: '' },
  { label: '合同', value: 'contract' },
  { label: '机构 / 客户', value: 'organization_unit' },
  { label: '联系人', value: 'contact' },
  { label: '销售机会 / 商机', value: 'opportunity' },
  { label: '设备台账', value: 'asset' },
  { label: '售后工单', value: 'service_case' },
  { label: '发货记录', value: 'delivery_order' },
  { label: '采购订单', value: 'purchase_order' },
  { label: '供应商', value: 'supplier' },
  { label: '库存台账', value: 'inventory_item' },
  { label: '系统账号', value: 'account' },
  { label: '产品目录', value: 'product' },
  { label: '跟进记录', value: 'activity' },
  { label: '待办任务', value: 'task' },
];

function toggleExpand(id: number) {
  expandedRows.value[id] = !expandedRows.value[id];
}

function openDetail(row: AuditLogPublic) {
  activeDetail.value = row;
  drawerOpen.value = true;
}

async function load(cursor?: string) {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await listAuditLogs({
      entityType: entityType.value || undefined,
      accountId: accountId.value || undefined,
      action: action.value || undefined,
      from: from.value || undefined,
      to: to.value || undefined,
      cursor,
    });
    items.value = cursor ? [...items.value, ...data.items] : data.items;
    nextCursor.value = data.page.nextCursor;
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载操作记录');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void load();
});
watch([entityType, accountId, action, from, to], () => {
  void load();
});
</script>

<template>
  <div class="audit-page">
    <header class="page-head">
      <div>
        <h1>操作记录</h1>
        <p class="hint">全站关键数据变更、权限调整与业务执行的安全审计追踪</p>
      </div>
    </header>

    <el-card class="list-card">
      <div class="filters">
        <el-select
          :model-value="entityType"
          placeholder="对象类型筛选"
          clearable
          style="width: 100%"
          @update:model-value="setQuery({ entityType: $event || undefined })"
        >
          <el-option
            v-for="opt in ENTITY_OPTIONS"
            :key="opt.value"
            :label="opt.label"
            :value="opt.value"
          />
        </el-select>

        <el-input
          :model-value="accountId"
          placeholder="操作人编号"
          clearable
          @update:model-value="setQuery({ accountId: $event || undefined })"
        />

        <el-input
          :model-value="action"
          placeholder="操作动作（例如 contract.sign, merge）"
          data-testid="audit-action"
          clearable
          @update:model-value="setQuery({ action: $event || undefined })"
        />

        <div class="date-filters">
          <el-date-picker
            :model-value="from"
            type="datetime"
            format="YYYY/MM/DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            placeholder="开始时间"
            popper-class="rd-date-popper"
            style="width: 100%"
            @update:model-value="setQuery({ from: $event || undefined })"
          />
          <el-date-picker
            :model-value="to"
            type="datetime"
            format="YYYY/MM/DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            placeholder="结束时间"
            popper-class="rd-date-popper"
            style="width: 100%"
            @update:model-value="setQuery({ to: $event || undefined })"
          />
        </div>
      </div>

      <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />

      <MotionReveal
        :content-key="
          loading && items.length === 0 ? 'loading' : `${items.length}-${nextCursor ?? 'end'}`
        "
      >
        <el-skeleton v-if="loading && items.length === 0" :rows="6" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的操作记录')"
        />
        <div v-else>
          <el-table :data="items" data-testid="audit-table" class="audit-table" stripe>
            <!-- 1. 时间 -->
            <el-table-column prop="createdAt" label="时间" width="160">
              <template #default="{ row }">
                <span class="mono-date">{{ formatBeijingDateTime(row.createdAt) }}</span>
              </template>
            </el-table-column>

            <!-- 2. 操作人 -->
            <el-table-column label="操作人" width="130">
              <template #default="{ row }">
                <div class="actor-info">
                  <span class="actor-name">
                    {{ row.accountDisplayName || row.accountUsername || ('#' + (row.accountId ?? '系统')) }}
                  </span>
                  <span v-if="row.accountDisplayName && row.accountUsername" class="actor-sub">
                    @{{ row.accountUsername }}
                  </span>
                  <span v-else-if="row.accountId" class="actor-sub">#{{ row.accountId }}</span>
                </div>
              </template>
            </el-table-column>

            <!-- 3. 动作与语义摘要 -->
            <el-table-column label="动作与语义摘要" min-width="250">
              <template #default="{ row }">
                <div class="action-cell">
                  <div class="action-tag-wrap">
                    <el-tag size="small" :type="auditActionTagType(row.action)" effect="light">
                      {{ auditActionLabel(row.action) }}
                    </el-tag>
                  </div>
                  <div class="action-summary">
                    {{ formatAuditSummary(row) }}
                  </div>
                </div>
              </template>
            </el-table-column>

            <!-- 4. 关联对象（带跳转） -->
            <el-table-column label="关联对象" width="210">
              <template #default="{ row }">
                <div class="entity-cell">
                  <div class="entity-badge">
                    <el-tag size="small" type="info" effect="plain">
                      {{ labelOf(ENTITY_TYPE_LABELS, row.entityType) }}
                    </el-tag>
                    <span v-if="row.entityId" class="mono-id">#{{ row.entityId }}</span>
                  </div>
                  <div class="entity-title-row">
                    <router-link
                      v-if="resolveAuditEntityLink(row.entityType, row.entityId)"
                      :to="resolveAuditEntityLink(row.entityType, row.entityId)!"
                      class="entity-link"
                      :title="row.entityTitle || ''"
                    >
                      {{ row.entityTitle || ('#' + row.entityId) }}
                    </router-link>
                    <span
                      v-else
                      class="entity-title-text"
                      :title="row.entityTitle || ''"
                    >
                      {{ row.entityTitle || (row.entityId ? ('#' + row.entityId) : '—') }}
                    </span>
                  </div>
                </div>
              </template>
            </el-table-column>

            <!-- 5. 变更摘要 / 原因 -->
            <el-table-column label="变更摘要 / 原因" min-width="220">
              <template #default="{ row }">
                <div class="reason-and-brief">
                  <div v-if="row.reason" class="reason-box">
                    <span class="reason-label">原因：</span>
                    <span class="reason-text">{{ row.reason }}</span>
                  </div>
                  <div v-else-if="row.diffs.length === 0" class="empty-diff-hint">
                    {{ getActionEmptyDiffHint(row.action) }}
                  </div>
                  <div v-else class="brief-diff-summary">
                    <span class="brief-count">共 {{ row.diffs.length }} 项字段变更</span>
                  </div>
                </div>
              </template>
            </el-table-column>

            <!-- 6. 操作明细（展开/折叠） -->
            <el-table-column label="操作明细" min-width="280">
              <template #default="{ row }">
                <span v-if="row.diffs.length === 0" class="text-muted">无独立字段变化</span>
                <div v-else class="diff-block">
                  <ul class="diff-list">
                    <li
                      v-for="diff in (expandedRows[row.id] ? row.diffs : row.diffs.slice(0, 2))"
                      :key="diff.field"
                      class="diff-item"
                    >
                      <span class="diff-field">{{ formatAuditFieldLabel(diff.field) }}</span>：
                      <del class="diff-old">{{ formatAuditDiffValue(diff.field, diff.before) }}</del>
                      <span class="diff-arrow">→</span>
                      <ins class="diff-new">{{ formatAuditDiffValue(diff.field, diff.after) }}</ins>
                    </li>
                  </ul>
                  <div v-if="row.diffs.length > 2" class="diff-expand-btn">
                    <el-button link size="small" type="primary" @click="toggleExpand(row.id)">
                      {{ expandedRows[row.id] ? '收起明细' : `展开剩余 ${row.diffs.length - 2} 项变动` }}
                    </el-button>
                  </div>
                </div>
              </template>
            </el-table-column>

            <!-- 7. 操作入口 -->
            <el-table-column label="操作" width="70" fixed="right" align="center">
              <template #default="{ row }">
                <el-button link size="small" type="primary" @click="openDetail(row)">
                  详情
                </el-button>
              </template>
            </el-table-column>
          <RelatedQueryColumn entity-type="audit_log" />
          </el-table>

          <div v-if="nextCursor" class="table-more">
            <el-button :loading="loading" plain @click="load(nextCursor)">加载更多记录</el-button>
          </div>
        </div>
      </MotionReveal>
    </el-card>

    <!-- 审计明细完整抽屉 -->
    <el-drawer
      v-model="drawerOpen"
      title="操作记录审计详情"
      direction="rtl"
      size="480px"
      destroy-on-close
    >
      <div v-if="activeDetail" class="detail-drawer">
        <section class="drawer-section">
          <h3>事件基本信息</h3>
          <dl class="drawer-dl">
            <dt>时间</dt>
            <dd>{{ formatBeijingDateTime(activeDetail.createdAt) }}</dd>
            <dt>操作人</dt>
            <dd>
              <strong>{{ activeDetail.accountDisplayName || activeDetail.accountUsername || ('#' + activeDetail.accountId) }}</strong>
              <span v-if="activeDetail.accountId" class="mono-id"> (ID: {{ activeDetail.accountId }})</span>
            </dd>
            <dt>动作类型</dt>
            <dd>
              <el-tag size="small" :type="auditActionTagType(activeDetail.action)">
                {{ auditActionLabel(activeDetail.action) }}
              </el-tag>
              <code class="mono-code">{{ activeDetail.action }}</code>
            </dd>
            <dt>关联对象</dt>
            <dd>
              <span>{{ labelOf(ENTITY_TYPE_LABELS, activeDetail.entityType) }}</span>
              <span v-if="activeDetail.entityId" class="mono-id"> #{{ activeDetail.entityId }}</span>
              <div v-if="activeDetail.entityTitle" class="drawer-entity-title">
                {{ activeDetail.entityTitle }}
              </div>
              <div v-if="resolveAuditEntityLink(activeDetail.entityType, activeDetail.entityId)" class="drawer-link-wrap">
                <router-link :to="resolveAuditEntityLink(activeDetail.entityType, activeDetail.entityId)!">
                  前往对应详情页 &rarr;
                </router-link>
              </div>
            </dd>
            <dt v-if="activeDetail.reason">操作原因</dt>
            <dd v-if="activeDetail.reason" class="drawer-reason-highlight">
              {{ activeDetail.reason }}
            </dd>
            <dt>请求标识</dt>
            <dd><span class="mono-id">{{ activeDetail.requestId }}</span></dd>
          </dl>
        </section>

        <section class="drawer-section">
          <h3>变更字段明细 ({{ activeDetail.diffs.length }})</h3>
          <p v-if="activeDetail.diffs.length === 0" class="text-muted">
            {{ getActionEmptyDiffHint(activeDetail.action) }}
          </p>
          <div v-else class="drawer-diff-table">
            <div
              v-for="diff in activeDetail.diffs"
              :key="diff.field"
              class="drawer-diff-row"
            >
              <div class="drawer-diff-field">
                <strong>{{ formatAuditFieldLabel(diff.field) }}</strong>
                <span class="mono-code-sub">{{ diff.field }}</span>
              </div>
              <div class="drawer-diff-values">
                <div class="drawer-val-old">
                  <span class="val-label">旧值：</span>
                  <del>{{ formatAuditDiffValue(diff.field, diff.before) }}</del>
                </div>
                <div class="drawer-val-new">
                  <span class="val-label">新值：</span>
                  <ins>{{ formatAuditDiffValue(diff.field, diff.after) }}</ins>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.audit-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.page-head h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.hint {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.list-card {
  --el-card-border-color: var(--rd-line);
  --el-card-border-radius: var(--rd-radius-lg);
  --el-card-padding: 16px 20px;
}

.filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 10px;
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-surface-subtle);
}

.date-filters {
  display: flex;
  gap: 8px;
  grid-column: span 2;
}

@media (max-width: 768px) {
  .date-filters {
    grid-column: span 1;
    flex-direction: column;
  }
}

.audit-table {
  width: 100%;
}

.mono-date,
.mono-id {
  font-family: var(--rd-mono);
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}

.mono-id {
  color: var(--rd-ink-soft);
}

.mono-code {
  font-family: var(--rd-mono);
  font-size: 11px;
  color: var(--rd-muted);
  background: var(--rd-surface-subtle);
  padding: 1px 4px;
  border-radius: 3px;
  margin-left: 6px;
}

.mono-code-sub {
  font-family: var(--rd-mono);
  font-size: 11px;
  color: var(--rd-muted);
  display: block;
}

/* 操作人单元格 */
.actor-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.actor-name {
  font-weight: 600;
  color: var(--rd-ink);
  font-size: 13px;
}

.actor-sub {
  font-size: 11px;
  color: var(--rd-muted);
}

/* 动作与语义摘要单元格 */
.action-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.action-tag-wrap {
  display: flex;
  align-items: center;
  gap: 6px;
}

.action-summary {
  font-size: 13px;
  color: var(--rd-ink);
  line-height: 1.45;
  font-weight: 500;
}

/* 关联对象单元格 */
.entity-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.entity-badge {
  display: flex;
  align-items: center;
  gap: 6px;
}

.entity-title-row {
  max-width: 200px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entity-link {
  color: var(--rd-primary);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
}

.entity-link:hover {
  text-decoration: underline;
}

.entity-title-text {
  color: var(--rd-ink);
  font-size: 13px;
}

/* 原因说明与简述 */
.reason-and-brief {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.reason-box {
  padding: 4px 8px;
  background: color-mix(in srgb, #e6a23c 10%, transparent);
  border: 1px solid color-mix(in srgb, #e6a23c 30%, transparent);
  border-radius: var(--rd-radius-sm);
  font-size: 12px;
  line-height: 1.4;
  color: #b88230;
}

.reason-label {
  font-weight: 600;
}

.reason-text {
  word-break: break-all;
}

.empty-diff-hint {
  font-size: 12px;
  color: var(--rd-muted);
  line-height: 1.4;
}

.brief-diff-summary {
  font-size: 12px;
  color: var(--rd-ink-soft);
}

.brief-count {
  display: inline-block;
  padding: 1px 6px;
  background: var(--rd-surface-subtle);
  border-radius: 3px;
  font-size: 11px;
}

/* 变更明细 */
.diff-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.diff-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.diff-item {
  font-size: 12px;
  line-height: 1.5;
  background: var(--rd-surface-subtle);
  padding: 3px 6px;
  border-radius: var(--rd-radius-sm);
}

.diff-field {
  font-weight: 600;
  color: var(--rd-ink);
}

.diff-arrow {
  margin: 0 4px;
  color: var(--rd-muted);
}

.diff-old {
  color: var(--rd-danger-ink);
  background: color-mix(in srgb, var(--rd-alert) 10%, transparent);
  padding: 1px 4px;
  border-radius: 3px;
  text-decoration: line-through;
}

.diff-new {
  color: var(--rd-success-ink);
  background: color-mix(in srgb, #00b42a 10%, transparent);
  padding: 1px 4px;
  border-radius: 3px;
  text-decoration: none;
  font-weight: 500;
}

.diff-expand-btn {
  margin-top: 2px;
}

.text-muted {
  color: var(--rd-muted);
  font-size: 12px;
}

.table-more {
  display: flex;
  justify-content: center;
  margin-top: 16px;
}

/* 详情抽屉 */
.detail-drawer {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.drawer-section h3 {
  margin: 0 0 10px;
  font-size: 15px;
  font-weight: 600;
  border-bottom: 1px solid var(--rd-line);
  padding-bottom: 6px;
}

.drawer-dl {
  display: grid;
  grid-template-columns: 80px 1fr;
  gap: 8px 12px;
  font-size: 13px;
  margin: 0;
}

.drawer-dl dt {
  color: var(--rd-muted);
  font-weight: 500;
}

.drawer-dl dd {
  margin: 0;
  color: var(--rd-ink);
}

.drawer-entity-title {
  margin-top: 4px;
  font-weight: 600;
}

.drawer-link-wrap {
  margin-top: 4px;
  font-size: 12px;
}

.drawer-reason-highlight {
  background: color-mix(in srgb, #e6a23c 15%, transparent);
  padding: 6px 10px;
  border-radius: var(--rd-radius-sm);
  color: #b88230;
  font-weight: 500;
}

.drawer-diff-table {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.drawer-diff-row {
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  padding: 8px 10px;
  background: var(--rd-surface-subtle);
}

.drawer-diff-field {
  margin-bottom: 6px;
}

.drawer-diff-values {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}

.drawer-val-old del {
  color: var(--rd-danger-ink);
}

.drawer-val-new ins {
  color: var(--rd-success-ink);
  text-decoration: none;
  font-weight: 500;
}

.val-label {
  color: var(--rd-muted);
  display: inline-block;
  width: 40px;
}
</style>

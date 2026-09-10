<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { AuditLogPublic } from '@ruiding/shared';
import { ENTITY_TYPE_LABELS, auditActionLabel, formatDisplayValue, labelOf } from '@ruiding/shared';
import { listAuditLogs } from '../../api/foundation';
import { contentEmptyDescription, formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';

const route = useRoute();
const router = useRouter();
const items = ref<AuditLogPublic[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const entityType = computed(() => String(route.query.entityType ?? ''));
const accountId = computed(() => String(route.query.accountId ?? ''));
const action = computed(() => String(route.query.action ?? ''));
const from = computed(() => String(route.query.from ?? ''));
const to = computed(() => String(route.query.to ?? ''));

function setQuery(next: Record<string, string | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (!value) delete query[key];
  }
  void router.replace({ query });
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
        <el-input
          :model-value="entityType"
          placeholder="记录类型（例如 contract, asset）"
          clearable
          @update:model-value="setQuery({ entityType: $event || undefined })"
        />
        <el-input
          :model-value="accountId"
          placeholder="操作人编号"
          clearable
          @update:model-value="setQuery({ accountId: $event || undefined })"
        />
        <el-input
          :model-value="action"
          placeholder="操作动作（例如 create, update）"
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
          <el-table :data="items" data-testid="audit-table" class="audit-table">
            <el-table-column prop="createdAt" label="时间" width="180">
              <template #default="{ row }">
                <span class="mono-date">{{ row.createdAt?.replace('T', ' ').slice(0, 19) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="140">
              <template #default="{ row }">
                <el-tag size="small" effect="light">{{ auditActionLabel(row.action) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="对象类型" width="120">
              <template #default="{ row }">{{ labelOf(ENTITY_TYPE_LABELS, row.entityType) }}</template>
            </el-table-column>
            <el-table-column prop="entityId" label="编号" width="90">
              <template #default="{ row }">
                <span class="mono-id">#{{ row.entityId }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="accountId" label="操作人" width="100">
              <template #default="{ row }">
                <span class="text-secondary">{{ row.accountId }}</span>
              </template>
            </el-table-column>
            <el-table-column label="变更明细" min-width="260">
              <template #default="{ row }">
                <span v-if="row.diffs.length === 0" class="text-muted">无字段变化</span>
                <ul v-else class="diff-list">
                  <li v-for="diff in row.diffs" :key="diff.field">
                    <span class="diff-field">{{ diff.field }}</span>：
                    <del class="diff-old">{{ formatDisplayValue(diff.before) }}</del> →
                    <ins class="diff-new">{{ formatDisplayValue(diff.after) }}</ins>
                  </li>
                </ul>
              </template>
            </el-table-column>
          </el-table>
          <div v-if="nextCursor" class="table-more">
            <el-button :loading="loading" plain @click="load(nextCursor)">加载更多记录</el-button>
          </div>
        </div>
      </MotionReveal>
    </el-card>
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

.text-secondary {
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.text-muted {
  color: var(--rd-muted);
  font-size: 12px;
}

.diff-list {
  margin: 0;
  padding-left: 14px;
  font-size: 12px;
  line-height: 1.6;
}

.diff-field {
  font-weight: 600;
  color: var(--rd-ink);
}

.diff-old {
  color: var(--rd-danger-ink);
  background: color-mix(in srgb, var(--rd-alert) 8%, transparent);
  padding: 1px 4px;
  border-radius: 3px;
  text-decoration: line-through;
}

.diff-new {
  color: var(--rd-success-ink);
  background: color-mix(in srgb, #00b42a 8%, transparent);
  padding: 1px 4px;
  border-radius: 3px;
  text-decoration: none;
  font-weight: 500;
}

.table-more {
  display: flex;
  justify-content: center;
  margin-top: 16px;
}
</style>

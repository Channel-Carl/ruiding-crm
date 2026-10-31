<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  auditActionLabel,
  formatAuditSummary,
  formatBeijingDateTime,
  type AuditLogPublic,
  type RelationNode,
} from '@ruiding/shared';
import { listAuditLogs, getAuditLogDetail } from '../api/foundation';
import { formatApiError } from '../lib/api-error';
import { undoActionLabel } from '../lib/audit-undo';
import { useAuthStore } from '../stores/auth';
import AuditUndoDialog from './AuditUndoDialog.vue';

const props = defineProps<{ node?: RelationNode }>();
const emit = defineEmits<{ changed: [] }>();
const auth = useAuthStore();
const items = ref<AuditLogPublic[]>([]);
const cursor = ref<string | null>(null);
const loading = ref(false);
const error = ref('');
const unsupported = ref(false);
const detailId = ref<number | null>(null);
const undoDialog = ref<InstanceType<typeof AuditUndoDialog> | null>(null);
let requestNumber = 0;

async function load(nextCursor?: string) {
  const request = ++requestNumber;
  const node = props.node;
  error.value = '';
  unsupported.value = false;
  if (!nextCursor) {
    items.value = [];
    cursor.value = null;
  }
  loading.value = false;
  if (!node || !auth.isAdmin) return;
  if (!/^[1-9]\d*$/.test(node.id)) {
    unsupported.value = true;
    return;
  }
  loading.value = true;
  try {
    const data =
      detailId.value !== null || node.type === 'audit_log'
        ? {
            items: [await getAuditLogDetail(detailId.value ?? Number(node.id))],
            page: { nextCursor: null },
          }
        : await listAuditLogs({ entityType: node.type, entityId: node.id, cursor: nextCursor });
    if (request !== requestNumber) return;
    items.value = nextCursor ? [...items.value, ...data.items] : data.items;
    cursor.value = data.page.nextCursor;
  } catch (err) {
    if (request === requestNumber) error.value = formatApiError(err, '操作记录加载失败');
  } finally {
    if (request === requestNumber) loading.value = false;
  }
}

function changed() {
  void load();
  emit('changed');
}

function viewRecord(id: number | null) {
  detailId.value = id;
  void load();
}

watch(
  [() => props.node?.key, () => auth.isAdmin],
  () => {
    detailId.value = null;
    void load();
  },
  { immediate: true },
);
</script>

<template>
  <div class="entity-audit-records">
    <p v-if="!auth.isAdmin">仅管理员可查看操作记录和执行撤销。</p>
    <template v-else>
      <el-button v-if="detailId !== null" size="small" @click="viewRecord(null)"
        >返回全部操作记录</el-button
      >
      <p class="audit-hint">仅显示当前对象的操作。撤销前会检查当前状态及有效下游。</p>
      <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon />
      <el-button v-if="error" size="small" :loading="loading" @click="load()">重新加载</el-button>
      <p v-if="unsupported">此类对象暂不支持按对象查看操作记录。</p>
      <p v-else-if="!loading && !error && !items.length">暂无操作记录。</p>
      <ol v-if="items.length" class="audit-record-list">
        <li v-for="item in items" :key="item.id" class="audit-record" :data-audit-id="item.id">
          <div class="audit-record-title">{{ auditActionLabel(item.action) }}</div>
          <div class="audit-record-meta">
            {{ formatBeijingDateTime(item.createdAt) }} ·
            {{ item.accountDisplayName || item.accountUsername || '系统' }}
          </div>
          <p>{{ formatAuditSummary(item) }}</p>
          <p v-if="item.reason">原因：{{ item.reason }}</p>
          <el-button
            v-if="item.undo?.status === 'available'"
            size="small"
            type="warning"
            @click="undoDialog?.openUndo(item)"
          >
            {{ undoActionLabel(item.action) }}
          </el-button>
          <span v-else-if="item.undo?.status === 'processed'" class="audit-record-meta"
            >已撤销</span
          >
        </li>
      </ol>
      <el-skeleton v-if="loading" :rows="3" animated />
      <el-button v-if="cursor && !error" size="small" :loading="loading" @click="load(cursor!)"
        >加载更多</el-button
      >
    </template>
    <AuditUndoDialog ref="undoDialog" @success="changed" @view-record="viewRecord" />
  </div>
</template>

<style scoped>
.audit-hint,
.audit-record-meta {
  color: var(--rd-ink-soft);
  font-size: 12px;
  line-height: 1.6;
}
.audit-hint {
  margin: 0 0 16px;
}
.audit-record-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.audit-record {
  padding: 12px 0;
  border-bottom: 1px solid var(--rd-line);
  overflow-wrap: anywhere;
}
.audit-record:first-child {
  padding-top: 0;
}
.audit-record-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 4px;
}
.audit-record p {
  font-size: 13px;
  line-height: 1.6;
  margin: 8px 0;
}
</style>

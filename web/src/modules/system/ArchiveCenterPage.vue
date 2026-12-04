<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { ArchiveEntityType, ArchivedRecord } from '@ruiding/shared';
import { formatBeijingDateTime } from '@ruiding/shared';
import { listArchivedRecords } from '../../api/system';
import { contentEmptyDescription, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import ModuleNavTabs from '../../components/ModuleNavTabs.vue';

import { SYSTEM_TABS } from './system-tabs';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const items = ref<ArchivedRecord[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);

const type = computed(() => String(route.query.type ?? '') as ArchiveEntityType | '');
const q = computed(() => String(route.query.q ?? ''));
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));

const TYPE_LABELS: Record<ArchiveEntityType, string> = {
  organization_unit: '机构',
  contact: '联系人',
  opportunity: '销售机会',
  contract: '合同',
  asset: '设备',
  service_case: '售后工单',
  activity: '跟进记录',
  task: '待办',
  supplier: '供应商',
  purchase_order: '采购订单',
};

function entityTypeLabel(entityType: ArchiveEntityType): string {
  return TYPE_LABELS[entityType];
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;
  try {
    const data = await requestTableRows(page.value, pageSize.value);
    items.value = data.items;
    total.value = data.page.total;
    if (items.value.length === 0 && page.value > 1 && total.value > 0) {
      setQuery({ page: undefined });
    }
  } catch (error) {
    const failure = parseContentLoadFailure(error, '无法加载归档内容');
    errorMessage.value = failure.errorMessage;
    forbiddenEmpty.value = failure.forbiddenEmpty;
  } finally {
    loading.value = false;
  }
}

function resetFilters() {
  setQuery({ type: undefined, q: undefined, page: undefined, pageSize: undefined });
}

function openSource(row: ArchivedRecord) {
  const locations: Partial<Record<ArchiveEntityType, string>> = {
    organization_unit: `/customer-map?id=${row.entityId}`,
    contact: `/contacts?contactId=${row.entityId}&includeArchived=1`,
    opportunity: `/opportunities/${row.entityId}`,
    contract: `/contracts/${row.entityId}`,
    asset: `/assets/${row.entityId}`,
    service_case: `/service-cases/${row.entityId}`,
    task: `/workbench?tab=tasks&taskId=${row.entityId}&archived=true`,
    activity: `/workbench?tab=activities&activityId=${row.entityId}&archived=true`,
    supplier: `/suppliers/${row.entityId}`,
    purchase_order: `/purchase-orders/${row.entityId}`,
  };
  const path = locations[row.entityType];
  if (path) void router.push(path);
  else void router.push('/workbench');
}

onMounted(load);
watch([type, q, page, pageSize], load);

const tableViewActive = ref(false);
function requestTableRows(requestedPage: number, requestedSize: number) {
  return listArchivedRecords({
    type: type.value || undefined,
    q: q.value || undefined,
    page: requestedPage,
    pageSize: requestedSize,
  });
}
async function loadTablePage(page: number) {
  return tablePage(await requestTableRows(page, TABLE_FETCH_SIZE));
}
</script>

<template>
  <div class="archive-center-page">
    <ModuleNavTabs :tabs="SYSTEM_TABS" />
    <header class="archive-center-page__head">
      <div>
        <h1>归档中心</h1>
        <p>集中查看已归档的业务记录；恢复操作仍在原业务模块完成。</p>
      </div>
    </header>

    <section class="archive-center-page__filters">
      <el-select
        :model-value="type"
        placeholder="全部类型"
        clearable
        @update:model-value="setQuery({ type: $event || undefined, page: undefined })"
      >
        <el-option
          v-for="(label, value) in TYPE_LABELS"
          :key="value"
          :label="label"
          :value="value"
        />
      </el-select>
      <el-input
        :model-value="q"
        placeholder="搜索标题、编号或说明"
        clearable
        @update:model-value="setQuery({ q: $event || undefined, page: undefined })"
      />
      <el-button @click="resetFilters">重置</el-button>
    </section>

    <section class="archive-center-page__table">
      <el-alert
        v-if="errorMessage"
        :title="errorMessage"
        type="error"
        :closable="false"
        show-icon
      />
      <MotionReveal :content-key="loading ? 'loading' : `${page}-${total}`">
        <el-skeleton v-if="loading" :rows="6" animated />
        <el-empty
          v-else-if="items.length === 0"
          :description="contentEmptyDescription(forbiddenEmpty, '暂无归档内容')"
        />
        <ListTable
          table-id="archive-center"
          @update:active="tableViewActive = $event"
          :page-size="pageSize"
          :load-page="loadTablePage" v-else :data="items">
          <ListTableColumn field="entityType" :value="(row) => entityTypeLabel(row.entityType)" label="类型" width="115">
            <template #default="{ row }"
              ><el-tag size="small" type="info">{{
                entityTypeLabel(row.entityType)
              }}</el-tag></template
            >
          </ListTableColumn>
          <ListTableColumn prop="title" label="内容" min-width="260" />
          <ListTableColumn field="subtitle" label="补充信息" min-width="150">
            <template #default="{ row }">{{ row.subtitle || '—' }}</template>
          </ListTableColumn>
          <ListTableColumn column-type="date" :value="(row) => formatBeijingDateTime(row.archivedAt)" :sort-value="(row) => row.archivedAt" prop="archivedAt" label="归档时间" width="190">
            <template #default="{ row }">
              {{ formatBeijingDateTime(row.archivedAt) }}
            </template>
          </ListTableColumn>
          <ListTableColumn field="archivedByName" label="归档人" width="120">
            <template #default="{ row }">{{ row.archivedByName || '系统记录缺失' }}</template>
          </ListTableColumn>
          <el-table-column label="操作" width="110" fixed="right">
            <template #default="{ row }"
              ><el-button link type="primary" @click="openSource(row)"
                >查看原记录</el-button
              ></template
            >
          </el-table-column>
        <RelatedQueryColumn type-field="entityType" id-field="entityId" />
        </ListTable>
        <div class="archive-center-page__foot">
          <span>共 {{ total }} 条</span>
          <el-pagination
            v-if="!tableViewActive"
            :current-page="page"
            :page-size="pageSize"
            :page-sizes="[10, 20, 50]"
            :total="total"
            background
            layout="sizes, prev, pager, next, jumper"
            @current-change="setQuery({ page: $event > 1 ? $event : undefined })"
            @size-change="setQuery({ pageSize: $event, page: undefined })"
          />
        </div>
      </MotionReveal>
    </section>
  </div>
</template>

<style scoped>
.archive-center-page {
  display: grid;
  gap: 16px;
}
.archive-center-page__head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}
.archive-center-page__head p {
  margin: 6px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}
.archive-center-page__filters {
  display: flex;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-surface-subtle);
}
.archive-center-page__filters .el-select {
  width: 150px;
  flex: none;
}
.archive-center-page__filters .el-input {
  max-width: 360px;
}
.archive-center-page__table {
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}
.archive-center-page__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px;
  color: var(--rd-muted);
  font-size: 13px;
}
@media (max-width: 720px) {
  .archive-center-page__filters {
    flex-wrap: wrap;
  }
  .archive-center-page__filters .el-input {
    max-width: none;
    width: 100%;
  }
  .archive-center-page__foot {
    align-items: flex-start;
    flex-direction: column;
  }
}
</style>

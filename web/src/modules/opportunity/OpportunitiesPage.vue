<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { OpportunityPublic } from '@ruiding/shared';
import { TRACKING_STATUS_PRESETS } from '@ruiding/shared';
import { createOpp, listOpps } from '../../api/opportunity';
import { getContact } from '../../api/contact';
import { getOrg, searchOrgs } from '../../api/organization';
import { ApiClientError } from '../../api/client';
import { useAuthStore } from '../../stores/auth';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
// slice-06 §2.4: legacy `research` permission keeps working for sales opportunities.
const canEdit = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));

const items = ref<OpportunityPublic[]>([]);
const total = ref(0);
const loading = ref(false);
const errorMessage = ref('');
const editorOpen = ref(false);
const prefillOrgLabel = ref('');
const prefillContactLabel = ref('');
const form = ref({
  title: '',
  organizationUnitId: 0,
  organizationLabel: '',
  primaryContactId: '',
  sourceChannel: '',
  amountYuan: '',
  expectedCloseDate: '',
});

const SOURCE_PRESETS = ['展会', '转介绍', '主动开发', '老客户', '官网'] as const;

const SOURCE_ENUM_BY_LABEL: Record<string, string> = {
  展会: 'exhibition',
  转介绍: 'referral',
  主动开发: 'outbound',
  老客户: 'existing_customer',
  官网: 'website',
};

function sourcePayload(label: string): { source?: string; sourceLabel?: string | null } {
  const trimmed = label.trim();
  if (!trimmed) return {};
  if (SOURCE_ENUM_BY_LABEL[trimmed]) {
    return { source: SOURCE_ENUM_BY_LABEL[trimmed] };
  }
  return { source: 'other', sourceLabel: trimmed };
}

function sourceText(row: OpportunityPublic): string {
  const labelByEnum: Record<string, string> = {
    exhibition: '展会',
    referral: '转介绍',
    outbound: '主动开发',
    existing_customer: '老客户',
    website: '官网',
  };
  if (row.sourceLabel) return row.sourceLabel;
  return labelByEnum[row.source] ?? '—';
}

const q = computed(() => String(route.query.q ?? ''));
const trackingFilter = computed(() => String(route.query.tracking ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const page = computed(() => Number(route.query.page ?? '1') || 1);

function setQuery(next: Record<string, string | number | undefined>) {
  const query = { ...route.query, ...next };
  for (const [key, value] of Object.entries(query)) {
    if (value === '' || value === undefined) delete query[key];
  }
  void router.replace({ query });
}

async function load() {
  loading.value = true;
  errorMessage.value = '';
  try {
    const data = await listOpps({
      q: q.value || undefined,
      trackingStatus: trackingFilter.value || undefined,
      status: statusFilter.value || undefined,
      page: page.value,
      pageSize: 20,
    });
    items.value = data.items;
    total.value = data.total;
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '无法加载销售机会';
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  if (route.query.create === '1') {
    form.value.organizationUnitId = Number(route.query.organizationUnitId ?? 0) || 0;
    form.value.primaryContactId = String(route.query.primaryContactId ?? '');
    if (form.value.organizationUnitId) {
      try {
        const org = await getOrg(form.value.organizationUnitId);
        prefillOrgLabel.value = org.path.join(' / ');
        form.value.organizationLabel = prefillOrgLabel.value;
      } catch {
        prefillOrgLabel.value = '';
      }
    }
    if (form.value.primaryContactId) {
      try {
        const contact = await getContact(Number(form.value.primaryContactId));
        prefillContactLabel.value = contact.name;
      } catch {
        prefillContactLabel.value = '';
      }
    }
    if (canEdit.value) editorOpen.value = true;
  }
  await load();
});
watch([q, trackingFilter, statusFilter, page], load);

async function searchOrganization(query: string, cb: (items: Array<{ value: string; id: number }>) => void) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await searchOrgs({ q: query, limit: '10' });
    cb(data.items.map((item) => ({ value: item.path.join(' / '), id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickOrganization(item: { id: number; value: string }) {
  form.value.organizationUnitId = item.id;
  form.value.organizationLabel = item.value;
}

function yuanToCents(input: string): number | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

async function onCreate() {
  try {
    let organizationUnitId = form.value.organizationUnitId || undefined;
    if (!organizationUnitId && form.value.organizationLabel.trim()) {
      const hits = await searchOrgs({ q: form.value.organizationLabel.trim(), limit: '5' });
      organizationUnitId = hits.items[0]?.id;
    }
    const created = await createOpp({
      title: form.value.title || undefined,
      organizationUnitId,
      primaryContactId: form.value.primaryContactId ? Number(form.value.primaryContactId) : null,
      ...sourcePayload(form.value.sourceChannel),
      amountCents: yuanToCents(form.value.amountYuan),
      expectedCloseDate: form.value.expectedCloseDate || null,
    });
    editorOpen.value = false;
    void router.push(`/opportunities/${created.id}`);
  } catch (error) {
    errorMessage.value =
      error instanceof ApiClientError ? error.envelope.error.message : '创建失败，请重试';
  }
}
</script>

<template>
  <el-card>
    <template #header>
      <div class="header-row">
        <span>销售机会</span>
        <el-button v-if="canEdit" type="primary" @click="editorOpen = true">新建机会</el-button>
      </div>
    </template>
    <div class="filters">
      <el-input
        :model-value="q"
        placeholder="搜索机会、课题、机构或老师"
        @update:model-value="setQuery({ q: $event, page: 1 })"
      />
      <el-select
        :model-value="trackingFilter"
        placeholder="跟进状态"
        clearable
        @update:model-value="setQuery({ tracking: $event ?? '', page: 1 })"
      >
        <el-option v-for="item in TRACKING_STATUS_PRESETS" :key="item" :label="item" :value="item" />
      </el-select>
      <el-select
        :model-value="statusFilter"
        placeholder="阶段"
        clearable
        @update:model-value="setQuery({ status: $event ?? '', page: 1 })"
      >
        <el-option label="进行中" value="open" />
        <el-option label="已成交" value="won" />
        <el-option label="已丢单" value="lost" />
      </el-select>
    </div>
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <el-skeleton v-if="loading" :rows="5" animated />
    <el-empty v-else-if="items.length === 0" description="没有匹配的销售机会" />
    <el-table v-else :data="items" @row-click="(row: OpportunityPublic) => router.push(`/opportunities/${row.id}`)">
      <el-table-column prop="title" label="主题" min-width="200" />
      <el-table-column label="跟进状态" width="100">
        <template #default="{ row }">{{ row.currentBlocker || '—' }}</template>
      </el-table-column>
      <el-table-column label="来源" width="90">
        <template #default="{ row }">{{ sourceText(row) }}</template>
      </el-table-column>
      <el-table-column label="预计金额（元）" width="130">
        <template #default="{ row }">
          {{ row.amountCents === null || row.amountCents === 0 ? '—' : (row.amountCents / 100).toLocaleString() }}
        </template>
      </el-table-column>
      <el-table-column label="预计成交" width="120">
        <template #default="{ row }">{{ row.expectedCloseDate ?? '—' }}</template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-if="total > 20"
      layout="prev, pager, next"
      :total="total"
      :page-size="20"
      :current-page="page"
      @current-change="setQuery({ page: $event })"
    />

    <el-dialog v-model="editorOpen" title="新建销售机会" width="480px">
      <el-form label-position="top">
        <el-form-item label="主题"><el-input v-model="form.title" placeholder="例如：中国林科院 · 三四干" /></el-form-item>
        <el-form-item v-if="prefillOrgLabel" label="所属机构">
          <el-input :model-value="prefillOrgLabel" disabled />
        </el-form-item>
        <el-form-item v-else label="所属机构">
          <el-autocomplete
            v-model="form.organizationLabel"
            :fetch-suggestions="searchOrganization"
            placeholder="搜索机构名称"
            @select="onPickOrganization"
          />
        </el-form-item>
        <el-form-item v-if="prefillContactLabel" label="联系人">
          <el-input :model-value="prefillContactLabel" disabled />
        </el-form-item>
        <el-form-item label="来源渠道">
          <el-select v-model="form.sourceChannel" placeholder="可空" clearable allow-create filterable>
            <el-option v-for="item in SOURCE_PRESETS" :key="item" :label="item" :value="item" />
          </el-select>
        </el-form-item>
        <el-form-item label="预计金额（元）"><el-input v-model="form.amountYuan" placeholder="可空" /></el-form-item>
        <el-form-item label="预计成交时间"><el-input v-model="form.expectedCloseDate" placeholder="YYYY-MM-DD，可空" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>
  </el-card>
</template>

<style scoped>
.header-row,
.filters {
  display: flex;
  gap: 12px;
  align-items: center;
}
.header-row {
  justify-content: space-between;
  margin-bottom: 0;
}
.filters {
  margin-bottom: 12px;
  flex-wrap: wrap;
}
</style>

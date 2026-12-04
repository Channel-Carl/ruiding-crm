<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { TABLE_FETCH_SIZE, tablePage } from '../../lib/table-view';
import RelatedQueryColumn from '../../components/RelatedQueryColumn.vue';
import RelatedQueryButton from '../../components/RelatedQueryButton.vue';
import { useResponsive } from '../../composables/useResponsive';
import ListColumnSettingPopover from '../../components/ListColumnSettingPopover.vue';
import { useListColumns } from '../../composables/useListColumns';
import { getListDefaultColumns } from '../../lib/list-column-registry';

const {
  allColumns: contactColsAll,
  displayColumns: contactColsDisplay,
  savePersonalConfig: saveContactPersonal,
  saveDraggedWidth,
  resetPersonalToDefault: resetContactDefault,
  saveAsSystemDefault: saveContactSystem,
  isSavingSystem: isContactSavingSystem,
} = useListColumns('contact-list', getListDefaultColumns('contact-list'));
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  Box,
  DArrowRight,
  MoreFilled,
  Plus,
  Refresh,
  Search,
  User,
  UserFilled,
} from '@element-plus/icons-vue';
import type { ContactPublic, OrganizationUnitPublic } from '@ruiding/shared';
import {
  archiveContact,
  createContact,
  getContact,
  getContactStats,
  listContacts,
  mergeContact,
  patchContact,
  previewContactMerge,
  restoreContact,
  type ContactDetail,
} from '../../api/contact';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { getOrg } from '../../api/organization';
import { listOpps } from '../../api/opportunity';
import { createActivity } from '../../api/work';
import { ApiClientError } from '../../api/client';
import {
  contentEmptyDescription,
  formatApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import OrgQuickCreateDialog from '../../components/OrgQuickCreateDialog.vue';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { createAutocompleteSelection } from '../../lib/autocomplete-selection';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const { isMobile } = useResponsive();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('customer_map'));
const canViewContacts = computed(() => auth.canView('customer_map'));
const canArchive = computed(() =>
  Boolean(
    auth.account?.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'customer_map' && item.canArchive),
  ),
);
const detailDrawerOpen = ref(false);
const createOpen = ref(false);
const contactOwners = ref<AccountOption[]>([]);
watch(createOpen, async (open) => {
  if (!open) return;
  try {
    contactOwners.value = await listAccountOptions();
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法加载负责人'));
  }
});
const form = ref({
  name: '',
  title: '',
  wechat: '',
  ownerAccountId: null as number | null,
  phone: '',
  email: '',
  remark: '',
  organizationUnitId: Number(route.query.organizationUnitId || 0) || 0,
  organizationLabel: '',
});

const openContactId = computed(() => Number(route.query.contactId || 0) || null);
const orgFilterLabel = ref('');

const q = computed(() => String(route.query.q ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const includeDescendants = computed(() => route.query.includeDescendants === '1');
const includeArchived = computed(() => route.query.includeArchived === '1');
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));

const listFilters = computed(() => ({
  q: q.value || undefined,
  organizationUnitId: organizationUnitId.value || undefined,
  includeDescendants: includeDescendants.value ? 'true' : undefined,
  includeArchived: includeArchived.value ? 'true' : undefined,
  page: String(page.value),
  pageSize: String(pageSize.value),
}));

const {
  data: listResult,
  isPending: listPending,
  isFetching: listFetching,
  isPlaceholderData,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['contacts', listFilters.value]),
  queryFn: ({ signal }) => listContacts(listFilters.value, signal),
  placeholderData: keepPreviousData,
});

const { stableTotal: total } = useStablePageMeta(
  () => listResult.value?.page.total ?? listResult.value?.items.length,
);

const items = computed(() => listResult.value?.items ?? []);
const loading = computed(() => listPending.value);
const listFailure = computed(() => {
  if (!listIsError.value || !listError.value) {
    return { errorMessage: '', forbiddenEmpty: false };
  }
  return parseContentLoadFailure(listError.value, '无法加载联系人');
});
const errorMessage = computed(() => listFailure.value.errorMessage);
const forbiddenEmpty = computed(() => listFailure.value.forbiddenEmpty);

const listTableRef = ref<TableInstanceLike | null>(null);
const { onTableScroll } = useListScrollRestore({
  ready: () => !listPending.value && !!listResult.value,
  table: listTableRef,
});

const DETAIL_PREFETCH_DELAY_MS = 120;
let hoverPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
let hoverPrefetchId: number | null = null;

function cancelDetailPrefetch() {
  if (hoverPrefetchTimer !== null) {
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = null;
  }
  hoverPrefetchId = null;
}

function scheduleDetailPrefetch(row: ContactPublic) {
  if (!canViewContacts.value) return;
  if (hoverPrefetchTimer !== null && hoverPrefetchId === row.id) return;
  cancelDetailPrefetch();
  hoverPrefetchId = row.id;
  hoverPrefetchTimer = setTimeout(() => {
    hoverPrefetchTimer = null;
    const id = hoverPrefetchId;
    hoverPrefetchId = null;
    if (id === null) return;
    void queryClient
      .prefetchQuery({
        queryKey: ['contacts', 'detail', id],
        queryFn: ({ signal }) => getContact(id, signal),
        retry: false,
      })
      .catch(() => undefined);
  }, DETAIL_PREFETCH_DELAY_MS);
}

function onContactRowClick(row: ContactPublic) {
  cancelDetailPrefetch();
  void selectContact(row.id);
}

onBeforeRouteLeave(() => {
  cancelDetailPrefetch();
});

onUnmounted(() => {
  cancelDetailPrefetch();
});

watch([listResult, page], () => {
  if (isPlaceholderData.value) return;
  const data = listResult.value;
  if (data && data.items.length === 0 && page.value > 1 && (data.page.total ?? 0) > 0) {
    setQuery({ page: undefined });
  }
});

const { data: stats } = useQuery({
  queryKey: ['contacts', 'stats'],
  queryFn: ({ signal }) => getContactStats(signal),
});

const { data: detail, isPending: detailLoading } = useQuery({
  queryKey: computed(() => ['contacts', 'detail', openContactId.value]),
  queryFn: ({ signal }) => getContact(openContactId.value!, signal),
  enabled: computed(() => openContactId.value !== null),
});

function invalidateContacts() {
  return queryClient.invalidateQueries({ queryKey: ['contacts'] });
}

function reload() {
  void invalidateContacts();
}

async function resolveOrgLabel(orgId: number): Promise<string> {
  if (!orgId) return '';
  try {
    const org = await getOrg(orgId);
    return org.path.join(' / ');
  } catch {
    return `机构 #${orgId}`;
  }
}

const organizationSelection = createAutocompleteSelection(() => {
  form.value.organizationUnitId = 0;
});
const orgFilterSelection = createAutocompleteSelection(() => {
  setQuery({ organizationUnitId: undefined, page: undefined });
});

function onPickOrganization(item: { id: number; value: string }) {
  form.value.organizationUnitId = item.id;
  form.value.organizationLabel = item.value;
}

function onPageChange(newPage: number) {
  if (newPage === page.value) return;
  setQuery({ page: newPage > 1 ? String(newPage) : undefined });
}

function onSizeChange(newSize: number) {
  if (newSize === pageSize.value) return;
  setQuery({ pageSize: String(newSize), page: undefined });
}

onMounted(async () => {
  if (route.query.create === '1' && organizationUnitId.value) {
    form.value.organizationUnitId = Number(organizationUnitId.value);
    form.value.organizationLabel = await resolveOrgLabel(form.value.organizationUnitId);
    orgFilterLabel.value = form.value.organizationLabel;
    if (canEdit.value) {
      createOpen.value = true;
    }
  } else if (organizationUnitId.value) {
    orgFilterLabel.value = await resolveOrgLabel(Number(organizationUnitId.value));
  }
  if (openContactId.value) {
    detailDrawerOpen.value = true;
  }
});
watch(openContactId, (id) => {
  if (id) {
    detailDrawerOpen.value = true;
    return;
  }
  detailDrawerOpen.value = false;
});

async function selectContact(id: number) {
  setQuery({ contactId: String(id) });
  if (isMobile.value) {
    detailDrawerOpen.value = true;
  }
}

function closeDetail() {
  detailDrawerOpen.value = false;
}

function goToOrganization(orgId: number) {
  if (!orgId) return;
  closeDetail();
  void router.push({
    path: '/customer-map',
    query: { id: String(orgId) },
  });
}

function onDetailDrawerClosed() {
  if (openContactId.value) {
    setQuery({ contactId: undefined });
  }
}

const quickOrgOpen = ref(false);

function onOrgCreated(org: OrganizationUnitPublic) {
  form.value.organizationUnitId = org.id;
  form.value.organizationLabel = org.name;
}

async function createWithConfirm(confirmDuplicate = false) {
  return createContact({
    name: form.value.name || undefined,
    title: form.value.title || null,
    wechat: form.value.wechat || null,
    ownerAccountId: form.value.ownerAccountId ?? undefined,
    phone: form.value.phone || null,
    email: form.value.email || null,
    remark: form.value.remark || null,
    confirmDuplicate,
    affiliation: form.value.organizationUnitId
      ? {
          organizationUnitId: form.value.organizationUnitId,
          isPrimary: true,
        }
      : undefined,
  });
}

async function onCreate() {
  try {
    const created = await createWithConfirm(false);
    createOpen.value = false;
    form.value = {
      name: '',
      title: '',
      wechat: '',
      ownerAccountId: null,
      phone: '',
      email: '',
      remark: '',
      organizationUnitId: form.value.organizationUnitId,
      organizationLabel: form.value.organizationLabel,
    };
    await invalidateContacts();
    await selectContact(created.id);
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmDuplicate) {
      await ElMessageBox.confirm(
        `可能重复：${error.envelope.error.fields.similarNames}。仍要创建？`,
        '重复预警',
      );
      const created = await createWithConfirm(true);
      createOpen.value = false;
      await invalidateContacts();
      await selectContact(created.id);
    } else {
      ElMessage.error(formatApiError(error, '创建失败'));
    }
  }
}

const editOpen = ref(false);
const editForm = ref({ name: '', phone: '', email: '', remark: '' });

function onOpenEdit() {
  if (!detail.value) return;
  editForm.value = {
    name: detail.value.name ?? '',
    phone: detail.value.phone ?? '',
    email: detail.value.email ?? '',
    remark: detail.value.remark ?? '',
  };
  editOpen.value = true;
}

async function onSaveEdit() {
  if (!detail.value) return;
  try {
    await patchContact(detail.value.id, {
      name: editForm.value.name || undefined,
      phone: editForm.value.phone || null,
      email: editForm.value.email || null,
      remark: editForm.value.remark || null,
      rowVersion: detail.value.rowVersion,
    });
    editOpen.value = false;
    ElMessage.success('联系人已保存');
    await invalidateContacts();
  } catch (error) {
    if (error instanceof ApiClientError && error.envelope.error.fields?.confirmDuplicate) {
      try {
        await ElMessageBox.confirm(
          `可能重复：${error.envelope.error.fields.similarNames}。仍要保存？`,
          '重复预警',
        );
        await patchContact(detail.value.id, {
          name: editForm.value.name || undefined,
          phone: editForm.value.phone || null,
          email: editForm.value.email || null,
          remark: editForm.value.remark || null,
          rowVersion: detail.value.rowVersion,
          confirmDuplicate: true,
        });
        editOpen.value = false;
        await invalidateContacts();
      } catch (retryError) {
        if (retryError instanceof ApiClientError) {
          ElMessage.error(formatApiError(retryError, '保存失败'));
        }
      }
    } else {
      ElMessage.error(formatApiError(error, '保存失败'));
    }
  }
}

async function onArchive() {
  if (!detail.value) return;
  if (detail.value.archivedAt) {
    await restoreContact(detail.value.id, detail.value.rowVersion);
  } else {
    await ElMessageBox.confirm('归档后任职和研究方向历史仍会保留。确认归档？', '归档联系人');
    await archiveContact(detail.value.id, detail.value.rowVersion);
  }
  await invalidateContacts();
}

async function onMerge() {
  if (!detail.value || !auth.isAdmin) return;
  const { value } = await ElMessageBox.prompt(
    '搜索并输入要并入的联系人姓名后，请改用列表选择。先输入目标联系人姓名：',
    '合并联系人',
  );
  const hits = await listContacts({ q: value.trim() });
  const target = hits.items.find((item) => item.id !== detail.value!.id);
  if (!target) {
    ElMessage.error('没有找到可合并的联系人');
    return;
  }
  const preview = await previewContactMerge(detail.value.id, target.id);
  await ElMessageBox.confirm(
    `将 ${preview.sourceName} 合并入 ${preview.targetName}。任职 ${preview.affiliationCount}，研究方向 ${preview.topicCount}。组织负责人不会被改写。`,
    '确认合并',
  );
  await mergeContact(detail.value.id, {
    targetId: target.id,
    rowVersion: preview.sourceRowVersion,
    targetRowVersion: preview.targetRowVersion,
    previewHash: preview.previewHash,
    reason: '界面合并',
  });
  await invalidateContacts();
  await selectContact(target.id);
}

function onDetailCommand(command: string) {
  if (command === 'followup') void onOpenFollowUp();
  else if (command === 'need') onCreateNeed();
  else if (command === 'archive') void onArchive();
  else if (command === 'merge') void onMerge();
}

function primaryOrgPath(contact: ContactPublic | ContactDetail): string {
  return (contact.primaryOrganizationPath ?? []).join(' / ');
}

function primaryOrgId(contact: ContactDetail): number | null {
  const primary = contact.affiliations.find((item) => item.isPrimary && !item.endDate);
  return primary?.organizationUnitId ?? contact.affiliations[0]?.organizationUnitId ?? null;
}

function onCreateNeed() {
  if (!detail.value) return;
  const orgId = primaryOrgId(detail.value);
  void router.push({
    path: '/opportunities',
    query: {
      create: '1',
      primaryContactId: String(detail.value.id),
      ...(orgId ? { organizationUnitId: String(orgId) } : {}),
    },
  });
}

const AVATAR_COLORS = ['#4080ff', '#00b42a', '#ff7d00', '#722ed1', '#14c9c9', '#f53f3f'];

function avatarColor(name: string): string {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length] ?? '#4080ff';
}

type StatCardView = {
  key: string;
  label: string;
  value: number;
  delta: number;
  pct: string;
  arrow: string;
  tone: 'up' | 'down' | 'flat';
  icon: typeof User;
  color: string;
  bg: string;
};

const statCards = computed<StatCardView[]>(() => {
  const s = stats.value;
  const build = (
    key: string,
    label: string,
    card: { value: number; previousValue: number; deltaPct: number | null } | undefined,
    icon: typeof User,
    color: string,
    bg: string,
  ): StatCardView => {
    const value = card?.value ?? 0;
    const previousValue = card?.previousValue ?? 0;
    const delta = value - previousValue;
    const pct =
      card?.deltaPct === null || card?.deltaPct === undefined
        ? ''
        : `${Math.abs(card.deltaPct / 100).toFixed(1)}%`;
    return {
      key,
      label,
      value,
      delta: Math.abs(delta),
      pct,
      arrow: delta > 0 ? '↑' : delta < 0 ? '↓' : '持平',
      tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
      icon,
      color,
      bg,
    };
  };
  return [
    build('total', '联系人总数', s?.total, User, 'var(--rd-ink-soft)', 'var(--rd-surface-subtle)'),
    build(
      'active',
      '活跃联系人',
      s?.active,
      UserFilled,
      'var(--rd-ink-soft)',
      'var(--rd-surface-subtle)',
    ),
    build(
      'archived',
      '已归档联系人',
      s?.archived,
      Box,
      'var(--rd-ink-soft)',
      'var(--rd-surface-subtle)',
    ),
  ];
});

const followUpOpen = ref(false);
const followUpForm = ref({
  content: '',
  nextFollowUpAt: '',
  opportunityId: 0,
  opportunityLabel: '',
});
const followUpOppHits = ref<Array<{ id: number; title: string; organizationUnitId: number }>>([]);

async function onOpenFollowUp() {
  followUpForm.value = { content: '', nextFollowUpAt: '', opportunityId: 0, opportunityLabel: '' };
  followUpOppHits.value = [];
  followUpOpen.value = true;
  const orgId = detail.value ? primaryOrgId(detail.value) : null;
  if (!orgId) return;
  try {
    const data = await listOpps({
      organizationUnitId: orgId,
      status: 'open',
      pageSize: 5,
    });
    followUpOppHits.value = data.items.map((item) => ({
      id: item.id,
      title: item.title,
      organizationUnitId: item.organizationUnitId,
    }));
  } catch {
    followUpOppHits.value = [];
  }
}

async function onSaveFollowUp() {
  if (!detail.value) return;
  try {
    await createActivity({
      type: 'note',
      occurredAt: new Date().toISOString(),
      contactId: detail.value.id,
      organizationUnitId: primaryOrgId(detail.value) ?? undefined,
      opportunityId: followUpForm.value.opportunityId || undefined,
      subject: '跟踪记录',
      content: followUpForm.value.content.trim() || '未填写',
      createTask: followUpForm.value.nextFollowUpAt
        ? {
            title: `回访：${followUpForm.value.opportunityLabel || detail.value.name}`,
            dueAt: new Date(followUpForm.value.nextFollowUpAt).toISOString(),
          }
        : null,
    });
    followUpOpen.value = false;
    ElMessage.success('跟进已记录');
    await queryClient.invalidateQueries({
      queryKey: ['contacts', 'detail', detail.value!.id],
    });
  } catch (error) {
    ElMessage.error(formatApiError(error, '记录失败'));
  }
}

function resetFilters() {
  orgFilterLabel.value = '';
  setQuery({
    q: undefined,
    organizationUnitId: undefined,
    includeDescendants: undefined,
    includeArchived: undefined,
    page: undefined,
  });
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listContacts({ ...listFilters.value, page: String(page), pageSize: String(TABLE_FETCH_SIZE) }, signal);
  return tablePage(result);
}
</script>

<template>
  <div class="contacts-page">
    <header class="contacts-page__head">
      <div>
        <h1>联系人</h1>
        <p>统一查看与维护机构联系人信息</p>
      </div>
      <el-button
        v-if="canEdit"
        type="primary"
        data-testid="contact-create"
        @click="createOpen = true"
      >
        <el-icon class="btn-icon"><Plus /></el-icon>新建联系人
      </el-button>
    </header>

    <section class="stat-cards" data-testid="contact-stats">
      <div v-for="card in statCards" :key="card.key" class="stat-card">
        <span class="stat-card__icon" :style="{ color: card.color, background: card.bg }">
          <el-icon :size="22"><component :is="card.icon" /></el-icon>
        </span>
        <div class="stat-card__body">
          <span class="stat-card__label">{{ card.label }}</span>
          <strong class="stat-card__value">{{ card.value }}</strong>
          <span class="stat-card__delta">
            较上月
            <em :class="card.tone">{{ card.arrow }} {{ card.delta }}</em>
            <template v-if="card.pct">({{ card.pct }})</template>
          </span>
        </div>
      </div>
    </section>

    <section class="filter-bar">
      <el-input
        :model-value="q"
        class="filter-bar__search"
        placeholder="搜索姓名或所属机构"
        clearable
        :prefix-icon="Search"
        @update:model-value="setQuery({ q: $event || undefined, page: undefined })"
      />
      <div class="filter-bar__org">
        <span class="filter-bar__label">所属机构</span>
        <el-autocomplete
          v-model="orgFilterLabel"
          v-bind="orgFilterSelection.events"
          class="filter-bar__org-select"
          :fetch-suggestions="fetchOrganizationSuggestions"
          placeholder="全部机构"
          clearable
          @select="
            (item: { id: number; value: string }) =>
              setQuery({ organizationUnitId: String(item.id), page: undefined })
          "
        />
      </div>
      <el-checkbox
        :model-value="includeDescendants"
        @update:model-value="
          setQuery({ includeDescendants: $event ? '1' : undefined, page: undefined })
        "
        >含下级</el-checkbox
      >
      <el-checkbox
        :model-value="includeArchived"
        @update:model-value="
          setQuery({ includeArchived: $event ? '1' : undefined, page: undefined })
        "
        >含已归档</el-checkbox
      >
      <div class="filter-bar__spacer"></div>
      <ListColumnSettingPopover
        :all-columns="contactColsAll"
        :is-saving-system="isContactSavingSystem"
        @save-personal="saveContactPersonal"
        @reset-default="resetContactDefault"
        @save-system="saveContactSystem"
      />
      <el-button circle :icon="Refresh" title="刷新" @click="reload" />
      <el-button @click="resetFilters">重置筛选</el-button>
    </section>

    <div class="contacts-body">
      <section class="table-card">
        <div class="table-card__head">共 {{ total }} 条联系人</div>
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
            :description="contentEmptyDescription(forbiddenEmpty, '暂无联系人')"
          />
          <template v-else>
            <!-- 手机端联系人卡片列表 -->
            <div v-if="isMobile" class="contact-mobile-list" data-testid="contact-mobile-list">
              <div
                v-for="row in items"
                :key="row.id"
                class="contact-mobile-card"
                @click="selectContact(row.id)"
              >
                <div class="contact-card-top">
                  <div class="contact-card-user">
                    <span class="avatar" :style="{ background: avatarColor(row.name) }">
                      {{ row.name.charAt(0) }}
                    </span>
                    <div>
                      <strong class="contact-card-name">{{ row.name }}</strong>
                      <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
                    </div>
                  </div>
                  <div class="contact-card-actions" @click.stop>
                    <RelatedQueryButton entity-type="contact" :entity-id="row.id" size="small" />
                  </div>
                </div>

                <div class="contact-card-org">
                  {{ primaryOrgPath(row) || "未设置机构" }}
                </div>

                <div class="contact-card-comms">
                  <a v-if="row.phone" :href="'tel:' + row.phone" class="comm-link" @click.stop>
                    {{ row.phone }}
                  </a>
                  <a v-if="row.email" :href="'mailto:' + row.email" class="comm-link" @click.stop>
                    {{ row.email }}
                  </a>
                </div>
              </div>
            </div>

            <ListTable
              table-id="contacts"
              @update:active="tableViewActive = $event"
              :page-size="pageSize"
              :load-page="loadTablePage"
              :save-width="saveDraggedWidth"
              v-else
              ref="listTableRef"
              :data="items"
              v-loading="listFetching"
              data-testid="contact-table"
              row-key="id"
              :current-row-key="detail?.id"
              highlight-current-row
              class="table-card__table"
              @row-click="onContactRowClick"
              @cell-mouse-enter="scheduleDetailPrefetch"
              @cell-mouse-leave="cancelDetailPrefetch"
              @scroll="onTableScroll"
            >
              <template v-for="col in contactColsDisplay" :key="col.key">
                <ListTableColumn
                  field="name"
                  v-if="col.key === 'name'"
                  :label="col.title"
                  :width="col.draggedWidth"
                  :min-width="col.width || 140"
                  :resize-min-width="col.minWidth"
                >
                  <template #default="{ row }">
                    <span class="cell-name">
                      <span class="avatar" :style="{ background: avatarColor(row.name) }">{{
                        row.name.charAt(0)
                      }}</span>
                      <span class="cell-name__text">{{ row.name }}</span>
                      <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
                    </span>
                  </template>
                </ListTableColumn>
                <ListTableColumn
                  field="organization"
                  :value="(row) => primaryOrgPath(row)"
                  v-else-if="col.key === 'organization'"
                  :label="col.title"
                  :width="col.draggedWidth"
                  :min-width="col.width || 180"
                  :resize-min-width="col.minWidth"
                >
                  <template #default="{ row }">{{ primaryOrgPath(row) || '未填写' }}</template>
                </ListTableColumn>
                <ListTableColumn
                  v-else-if="col.key === 'phone'"
                  prop="phone"
                  :label="col.title"
                  :width="col.draggedWidth"
                  :min-width="col.width || 120"
                  :resize-min-width="col.minWidth"
                >
                  <template #default="{ row }">{{ row.phone || '未填写' }}</template>
                </ListTableColumn>
                <ListTableColumn
                  v-else-if="col.key === 'email'"
                  prop="email"
                  :label="col.title"
                  :width="col.draggedWidth"
                  :min-width="col.width || 180"
                  :resize-min-width="col.minWidth"
                >
                  <template #default="{ row }">{{ row.email || '未填写' }}</template>
                </ListTableColumn>
                <ListTableColumn
                  v-else-if="col.key === 'remark'"
                  prop="remark"
                  :label="col.title"
                  :width="col.draggedWidth"
                  :min-width="col.width || 160"
                  :resize-min-width="col.minWidth"
                >
                  <template #default="{ row }">{{ row.remark || '未填写' }}</template>
                </ListTableColumn>
              </template>
              <RelatedQueryColumn entity-type="contact" />
            </ListTable>
            <div class="table-card__foot">
              <span class="table-card__total">共 {{ total }} 条</span>
              <el-pagination
                v-if="!tableViewActive"
                :current-page="page"
                :page-size="pageSize"
                :page-sizes="[10, 20, 50]"
                :total="total"
                background
                layout="sizes, prev, pager, next, jumper"
                @current-change="onPageChange"
                @size-change="onSizeChange"
              />
            </div>
          </template>
        </MotionReveal>
      </section>
    </div>

    <el-drawer
      v-model="detailDrawerOpen"
      direction="rtl"
      size="400px"
      :show-close="false"
      :with-header="false"
      append-to-body
      class="contact-detail-drawer"
      data-testid="contact-detail"
      @closed="onDetailDrawerClosed"
    >
      <el-skeleton v-if="detailLoading" :rows="8" animated />
      <aside v-else-if="detail" class="detail-card">
        <button
          type="button"
          class="detail-drawer-close"
          data-testid="contact-detail-close"
          aria-label="收起详情"
          title="收起详情"
          @click="closeDetail"
        >
          <el-icon :size="16"><DArrowRight /></el-icon>
        </button>
        <div class="detail-card__head">
          <span class="avatar avatar--lg" :style="{ background: avatarColor(detail.name) }">{{
            detail.name.charAt(0)
          }}</span>
          <div class="detail-card__title">
            <strong>
              {{ detail.name }}
              <el-tag v-if="detail.archivedAt" size="small" type="info">已归档</el-tag>
            </strong>
            <p>{{ primaryOrgPath(detail) || '未设置所属机构' }}</p>
          </div>
          <div class="detail-card__actions">
            <el-button v-if="canEdit" type="primary" data-testid="contact-edit" @click="onOpenEdit"
              >编辑联系人</el-button
            >
            <el-dropdown trigger="click" @command="onDetailCommand">
              <el-button :icon="MoreFilled" title="更多操作" />
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item v-if="canArchive" command="archive">
                    {{ detail.archivedAt ? '恢复联系人' : '归档联系人' }}
                  </el-dropdown-item>
                  <el-dropdown-item v-if="auth.isAdmin" command="merge"
                    >合并联系人</el-dropdown-item
                  >
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </div>

        <div class="detail-card__quick">
          <el-button
            tag="a"
            :href="detail.phone ? `tel:${detail.phone}` : undefined"
            :disabled="!detail.phone"
          >
            打电话
          </el-button>
          <el-button
            tag="a"
            :href="detail.email ? `mailto:${detail.email}` : undefined"
            :disabled="!detail.email"
          >
            发邮件
          </el-button>
        </div>

        <dl class="detail-card__fields">
          <div class="detail-card__field">
            <dt>姓名</dt>
            <dd>{{ detail.name }}</dd>
          </div>
          <div class="detail-card__field">
            <dt>所属机构</dt>
            <dd>{{ primaryOrgPath(detail) || '未填写' }}</dd>
          </div>
          <div class="detail-card__field">
            <dt>电话</dt>
            <dd>{{ detail.phone || '未填写' }}</dd>
          </div>
          <div class="detail-card__field">
            <dt>邮箱</dt>
            <dd>{{ detail.email || '未填写' }}</dd>
          </div>
        </dl>

        <div class="detail-card__block">
          <span class="detail-card__block-label">备注</span>
          <p class="detail-card__remark">{{ detail.remark || '未填写' }}</p>
        </div>

        <div v-if="detail.affiliations.length" class="detail-card__block">
          <span class="detail-card__block-label">任职机构</span>
          <ul class="detail-card__affiliations">
            <li v-for="item in detail.affiliations" :key="item.id">
              <el-button
                link
                type="primary"
                class="detail-card__affiliation-link"
                @click="goToOrganization(item.organizationUnitId)"
              >
                {{ item.organizationPath.join(' / ') }}
              </el-button>
              <el-tag v-if="item.isPrimary && !item.endDate" size="small">主要</el-tag>
            </li>
          </ul>
        </div>

        <div v-if="canEdit" class="detail-card__follow-actions">
          <el-button data-testid="contact-log-followup" @click="onOpenFollowUp()">记跟进</el-button>
          <el-button
            v-if="auth.canEdit('opportunity') || auth.canEdit('research')"
            data-testid="contact-create-need"
            @click="onCreateNeed()"
          >
            新建销售机会
          </el-button>
        </div>
      </aside>
    </el-drawer>

    <el-dialog v-model="followUpOpen" title="记跟进" width="420px" append-to-body>
      <el-form label-position="top">
        <el-form-item v-if="followUpOppHits.length" label="关联销售机会（可空）">
          <el-select
            v-model="followUpForm.opportunityId"
            placeholder="仅本机构在跟机会"
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="item in followUpOppHits"
              :key="item.id"
              :label="item.title"
              :value="item.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="跟进内容"
          ><el-input
            v-model="followUpForm.content"
            type="textarea"
            :rows="3"
            placeholder="写几句话即可"
        /></el-form-item>
        <el-form-item label="下次跟踪日期（可空）">
          <el-date-picker
            v-model="followUpForm.nextFollowUpAt"
            type="datetime"
            placeholder="选择日期时间"
            format="YYYY-MM-DD HH:mm"
            value-format="YYYY-MM-DDTHH:mm:ss"
            style="width: 100%"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="followUpOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-followup-save" @click="onSaveFollowUp"
          >保存</el-button
        >
      </template>
    </el-dialog>
    <el-dialog v-model="editOpen" title="编辑联系人" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="姓名"
          ><el-input v-model="editForm.name" data-testid="contact-edit-name"
        /></el-form-item>
        <el-form-item label="电话"><el-input v-model="editForm.phone" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="editForm.email" /></el-form-item>
        <el-form-item label="备注"
          ><el-input v-model="editForm.remark" type="textarea" :rows="3"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-edit-save" @click="onSaveEdit"
          >保存</el-button
        >
      </template>
    </el-dialog>
    <el-dialog v-model="createOpen" title="新建联系人" width="480px" append-to-body>
      <el-form label-position="top">
        <el-form-item label="姓名"
          ><el-input v-model="form.name" data-testid="contact-name"
        /></el-form-item>
        <el-form-item label="所属机构">
          <div style="display: flex; gap: 8px; width: 100%">
            <el-autocomplete
              v-model="form.organizationLabel"
              v-bind="organizationSelection.events"
              :fetch-suggestions="fetchOrganizationSuggestions"
              placeholder="搜索机构名称"
              clearable
              style="flex: 1"
              @select="onPickOrganization"
            />
            <el-button link type="primary" @click="quickOrgOpen = true">新建机构</el-button>
          </div>
        </el-form-item>
        <el-form-item label="职称"><el-input v-model="form.title" /></el-form-item>
        <el-form-item label="负责人">
          <el-select
            v-model="form.ownerAccountId"
            clearable
            placeholder="默认当前登录账号"
            style="width: 100%"
          >
            <el-option
              v-for="owner in contactOwners"
              :key="owner.id"
              :label="owner.displayName"
              :value="owner.id"
            />
          </el-select>
        </el-form-item>
        <el-form-item label="电话"><el-input v-model="form.phone" /></el-form-item>
        <el-form-item label="微信"><el-input v-model="form.wechat" /></el-form-item>
        <el-form-item label="邮箱"><el-input v-model="form.email" /></el-form-item>
        <el-form-item label="备注"
          ><el-input v-model="form.remark" type="textarea" :rows="2"
        /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contact-save" @click="onCreate">保存</el-button>
      </template>
    </el-dialog>

    <OrgQuickCreateDialog
      v-model="quickOrgOpen"
      context="新建联系人"
      :initial-name="form.organizationLabel"
      @created="onOrgCreated"
    />
  </div>
</template>

<style scoped>
.contacts-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.contacts-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.contacts-page__head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.contacts-page__head p {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.stat-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.stat-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 18px;
  border: 0;
  border-right: 1px solid var(--rd-line);
  border-radius: 0;
  background: transparent;
  min-height: 62px;
}

.stat-card:last-child {
  border-right: 0;
}

.stat-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 36px;
  height: 36px;
  border-radius: var(--rd-radius);
  transition:
    background-color 160ms ease,
    color 160ms ease;
}

.stat-card__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.stat-card__label {
  color: var(--rd-muted);
  font-size: 13px;
}

.stat-card__value {
  font-size: 24px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  font-feature-settings: 'tnum' 1;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--rd-ink);
}

.stat-card__delta {
  color: var(--rd-muted);
  font-size: 12px;
}

.stat-card__delta em {
  font-style: normal;
  font-family: var(--rd-mono);
}

.stat-card__delta em.up {
  color: var(--rd-success-ink);
}

.stat-card__delta em.down {
  color: var(--rd-alert);
}

.stat-card__delta em.flat {
  color: var(--rd-muted);
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-surface-subtle);
  box-shadow: var(--rd-shadow-sm);
}

.filter-bar__search {
  width: 260px;
}

.filter-bar__org {
  display: flex;
  align-items: center;
  gap: 8px;
}

.filter-bar__label {
  color: var(--rd-ink-soft);
  font-size: 13px;
  white-space: nowrap;
}

.filter-bar__org-select {
  width: 220px;
}

.filter-bar__spacer {
  flex: 1;
}

.contacts-body {
  min-width: 0;
}

.table-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
  min-width: 0;
}

.table-card__head {
  color: var(--rd-ink-soft);
  font-size: 14px;
  font-weight: 600;
}

.table-card__table {
  width: 100%;
  cursor: pointer;
}

.table-card__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.table-card__total {
  color: var(--rd-muted);
  font-size: 13px;
}

.cell-name {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.cell-name__text {
  font-weight: 500;
}

.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.avatar--lg {
  width: 52px;
  height: 52px;
  font-size: 22px;
}

.detail-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  height: 100%;
}

.detail-drawer-close {
  position: absolute;
  top: 0;
  left: -14px;
  z-index: 2;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  padding: 0;
  border: 1px solid var(--rd-line);
  border-radius: 50%;
  background: var(--rd-paper-raised);
  color: var(--rd-muted);
  cursor: pointer;
  box-shadow: var(--rd-shadow-sm);
}

.detail-drawer-close:hover {
  color: var(--rd-ink);
  border-color: color-mix(in srgb, var(--rd-line) 70%, var(--rd-ink));
}

.detail-card__head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.detail-card__title {
  flex: 1;
  min-width: 0;
}

.detail-card__title strong {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 18px;
  letter-spacing: -0.02em;
}

.detail-card__title p {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
  word-break: break-all;
}

.detail-card__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}

.detail-card__quick {
  display: flex;
  gap: 8px;
}

.detail-card__quick .el-button {
  flex: 1;
  margin-left: 0;
}

.detail-card__fields {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
}

.detail-card__field {
  display: flex;
  gap: 12px;
}

.detail-card__field dt {
  flex: 0 0 64px;
  color: var(--rd-muted);
  font-size: 13px;
}

.detail-card__field dd {
  margin: 0;
  color: var(--rd-ink);
  font-size: 13px;
  word-break: break-all;
}

.detail-card__block {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.detail-card__block-label {
  color: var(--rd-muted);
  font-size: 13px;
}

.detail-card__remark {
  margin: 0;
  padding: 10px 12px;
  border-radius: var(--rd-radius);
  background: var(--rd-paper);
  color: var(--rd-ink-soft);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
  word-break: break-word;
}

.detail-card__affiliations {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.detail-card__affiliations li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--rd-ink-soft);
  font-size: 13px;
}

.detail-card__affiliation-link {
  flex: 1;
  min-width: 0;
  justify-content: flex-start;
  height: auto;
  padding: 0;
  font-size: 13px;
  line-height: 1.4;
  text-align: left;
  white-space: normal;
}

.detail-card__follow-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.detail-card__follow-actions .el-button {
  flex: 1;
  margin-left: 0;
}

@media (max-width: 1100px) {
  .stat-cards {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 640px) {
  .contacts-page__head h1 {
    font-size: 18px;
  }

  .stat-card {
    align-items: flex-start;
    padding: 12px;
  }

  .stat-card__icon {
    display: none;
  }

  .stat-card__label {
    font-size: 11px;
  }

  .stat-card__value {
    font-size: 20px;
  }

  .filter-bar__search,
  .filter-bar__org-select {
    width: 100%;
  }

  .filter-bar__org {
    width: 100%;
  }
}
</style>

<style>
.contact-detail-drawer.el-drawer {
  overflow: visible;
}

.contact-detail-drawer .el-drawer__body {
  padding: 16px 16px 24px;
  overflow: auto;
}

/* 手机端联系人卡片 */
.contact-mobile-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.contact-mobile-card {
  padding: 12px 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  cursor: pointer;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.contact-mobile-card:active {
  background: var(--rd-surface-subtle);
}

.contact-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.contact-card-user {
  display: flex;
  align-items: center;
  gap: 10px;
}

.contact-card-name {
  font-size: 15px;
  color: var(--rd-ink);
  margin-right: 6px;
}

.contact-card-org {
  margin-top: 8px;
  font-size: 13px;
  color: var(--rd-ink-soft);
}

.contact-card-comms {
  display: flex;
  gap: 14px;
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--rd-line);
  font-size: 12px;
}

.comm-link {
  color: var(--rd-accent);
  text-decoration: none;
}
</style>

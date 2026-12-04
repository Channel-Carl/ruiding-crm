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
  allColumns: contractColumnsAll,
  displayColumns: contractColumnsDisplay,
  savePersonalConfig: saveContractPersonalConfig,
  saveDraggedWidth,
  resetPersonalToDefault: resetContractPersonalDefault,
  saveAsSystemDefault: saveContractSystemDefault,
  isSavingSystem: isContractSavingSystem,
} = useListColumns('contract-list', getListDefaultColumns('contract-list'));

import ProductPicker from '../../components/ProductPicker.vue';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useListRouteQuery, useStablePageMeta } from '../../composables/useListRouteQuery';
import {
  useListScrollRestore,
  type TableInstanceLike,
} from '../../composables/useListScrollRestore';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import {
  Close,
  Document,
  Edit,
  Money,
  Plus,
  Refresh,
  Search,
  Timer,
  VideoPlay,
  View,
} from '@element-plus/icons-vue';
import type {
  ContractListItem,
  ContractPublic,
  OrganizationUnitPublic,
  ProductPublic,
} from '@ruiding/shared';
import {
  createContract,
  getContractStats,
  listContracts,
  putItems,
  putParties,
  putOpportunities,
  signContract,
  updateWarranty,
} from '../../api/contract';
import { prefetchContractDetail } from '../../lib/route-data-prefetch';
import { getOrg } from '../../api/organization';
import { listContacts, getContact, type ContactDetail } from '../../api/contact';
import { getOpp, listOpps } from '../../api/opportunity';
import { listProducts } from '../../api/catalog';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import {
  contentEmptyDescription,
  formatApiError,
  parseContentLoadFailure,
} from '../../lib/api-error';
import { useAuthStore } from '../../stores/auth';
import MotionReveal from '../../components/MotionReveal.vue';
import OrgQuickCreateDialog from '../../components/OrgQuickCreateDialog.vue';
import ContactQuickCreateDialog from '../../components/ContactQuickCreateDialog.vue';
import ProductQuickCreateDialog from '../../components/ProductQuickCreateDialog.vue';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { createAutocompleteSelection } from '../../lib/autocomplete-selection';
import { yuan as formatYuan } from '../../utils/format';

const route = useRoute();
const router = useRouter();
const { setQuery } = useListRouteQuery();
const { isMobile } = useResponsive();
const queryClient = useQueryClient();
const auth = useAuthStore();
const canEdit = computed(() => auth.canEdit('contract'));
const canViewAmount = computed(() => auth.canViewContractField('canViewAmount'));
const canViewActualAmount = computed(() => auth.canViewContractField('canViewActualAmount'));
const canViewBuyer = computed(() => auth.canViewContractField('canViewBuyer'));
const canViewPaymentStatus = computed(
  () => auth.canViewContractField('canViewPaymentStatus') || auth.canView('payment'),
);
const canArchive = computed(() =>
  Boolean(
    auth.account?.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'contract' && item.canArchive),
  ),
);
const canViewContacts = computed(() => auth.canView('research'));
const canViewContract = computed(() => auth.canView('contract'));

type EquipmentRow = {
  productId: number | null;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  quantity: number;
  unitPriceYuan: string;
};

const ownerOptions = ref<AccountOption[]>([]);
const orgFilterLabel = ref('');
const editorOpen = ref(false);
const form = ref({
  title: '',
  paymentTerms: '',
  amountCentsYuan: '',
  actualAmountCentsYuan: '',
  buyerOrgId: 0,
  buyerOrgLabel: '',
  endUserOrgId: 0,
  endUserOrgLabel: '',
  endUserContactId: 0,
  opportunityId: 0,
  opportunityLabel: '',
  warrantyStart: '',
  warrantyEnd: '',
});
const equipmentRows = ref<EquipmentRow[]>([]);
const buyerSelection = createAutocompleteSelection(() => {
  form.value.buyerOrgId = 0;
});
const endUserSelection = createAutocompleteSelection(() => {
  form.value.endUserContactId = 0;
  form.value.endUserOrgId = 0;
});
const opportunitySelection = createAutocompleteSelection(() => {
  form.value.opportunityId = 0;
});
const productPickerOpen = ref(false);
const productPickerRow = ref(-1);
const pickerAddsRow = ref(false);
const quickProductOpen = ref(false);

const q = computed(() => String(route.query.q ?? ''));
const statusFilter = computed(() => String(route.query.status ?? ''));
const organizationUnitId = computed(() => String(route.query.organizationUnitId ?? ''));
const opportunityId = computed(() => String(route.query.opportunityId ?? ''));
const ownerAccountId = computed(() => String(route.query.ownerAccountId ?? ''));
const signDateFrom = computed(() => String(route.query.signDateFrom ?? ''));
const signDateTo = computed(() => String(route.query.signDateTo ?? ''));
const includeArchived = computed(() => route.query.includeArchived === '1');
const progressSort = computed(() => (route.query.sort ?? 'statusProgress') === 'statusProgress');
const page = computed(() => Math.max(1, Number(route.query.page) || 1));
const pageSize = computed(() => Math.min(100, Math.max(1, Number(route.query.pageSize) || 20)));

const listFilters = computed(() => ({
  q: q.value || undefined,
  status: statusFilter.value || undefined,
  organizationUnitId: organizationUnitId.value || undefined,
  opportunityId: opportunityId.value || undefined,
  ownerAccountId: ownerAccountId.value || undefined,
  signDateFrom: signDateFrom.value || undefined,
  signDateTo: signDateTo.value || undefined,
  archived: includeArchived.value ? true : undefined,
  sort: progressSort.value ? 'statusProgress' : undefined,
  page: page.value,
  pageSize: pageSize.value,
}));

const {
  data: listResult,
  isPending: listPending,
  isFetching: listFetching,
  isPlaceholderData,
  isError: listIsError,
  error: listError,
} = useQuery({
  queryKey: computed(() => ['contracts', listFilters.value]),
  queryFn: ({ signal }) => listContracts(listFilters.value, signal),
  placeholderData: keepPreviousData,
});

const { total } = useStablePageMeta(() => listResult.value?.total);
const items = computed(() => listResult.value?.items ?? []);
const loading = computed(() => listPending.value);
const listFailure = computed(() => {
  if (!listIsError.value || !listError.value) {
    return { errorMessage: '', forbiddenEmpty: false };
  }
  return parseContentLoadFailure(listError.value, '无法加载合同');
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

function scheduleDetailPrefetch(row: ContractListItem) {
  if (!canViewContract.value) return;
  if (hoverPrefetchTimer !== null && hoverPrefetchId === row.id) return;
  cancelDetailPrefetch();
  hoverPrefetchId = row.id;
  hoverPrefetchTimer = setTimeout(() => {
    hoverPrefetchTimer = null;
    const id = hoverPrefetchId;
    hoverPrefetchId = null;
    if (id === null) return;
    void prefetchContractDetail(id);
  }, DETAIL_PREFETCH_DELAY_MS);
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
  if (data && data.items.length === 0 && page.value > 1 && data.total > 0) {
    setQuery({ page: undefined });
  }
});

const { data: stats } = useQuery({
  queryKey: ['contracts', 'stats'],
  queryFn: ({ signal }) => getContractStats(signal),
});

function invalidateContracts() {
  return queryClient.invalidateQueries({ queryKey: ['contracts'] });
}

function reload() {
  void invalidateContracts();
}

const signDateRange = computed({
  get: () => (signDateFrom.value || signDateTo.value ? [signDateFrom.value, signDateTo.value] : ''),
  set: (value: [string, string] | string | null) => {
    if (Array.isArray(value) && value.length === 2) {
      setQuery({ signDateFrom: value[0], signDateTo: value[1], page: undefined });
    } else {
      setQuery({ signDateFrom: undefined, signDateTo: undefined, page: undefined });
    }
  },
});

function onPageChange(newPage: number) {
  if (newPage === page.value) return;
  setQuery({ page: newPage > 1 ? newPage : undefined });
}

function onSizeChange(newSize: number) {
  if (newSize === pageSize.value) return;
  setQuery({ pageSize: newSize, page: undefined });
}

onMounted(async () => {
  const accountOptions = listAccountOptions()
    .then((data) => {
      ownerOptions.value = data;
    })
    .catch(() => {
      ownerOptions.value = [];
    });
  await accountOptions;
  if (route.query.create === '1' && canEdit.value) {
    if (opportunityId.value) {
      try {
        const opp = await getOpp(Number(opportunityId.value));
        form.value.opportunityId = opp.id;
        form.value.opportunityLabel = opp.title;
        form.value.title = form.value.title || opp.title;
        if (!form.value.buyerOrgId && opp.organizationUnitId) {
          const org = await getOrg(opp.organizationUnitId);
          form.value.buyerOrgId = org.id;
          form.value.buyerOrgLabel = org.path.join(' / ');
        }
      } catch {
        form.value.opportunityId = Number(opportunityId.value) || 0;
      }
    }
    if (organizationUnitId.value && !form.value.buyerOrgId) {
      try {
        const org = await getOrg(Number(organizationUnitId.value));
        form.value.buyerOrgId = org.id;
        form.value.buyerOrgLabel = org.path.join(' / ');
      } catch {
        form.value.buyerOrgId = Number(organizationUnitId.value) || 0;
      }
    }
    editorOpen.value = true;
  }
});
function yuan(cents: number): string {
  return formatYuan(cents, { minimumFractionDigits: 0 });
}

function equipmentLineTotalYuan(row: EquipmentRow): string {
  const unitPriceCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
  const quantity = row.quantity > 0 ? row.quantity : 1;
  const totalCents = unitPriceCents * quantity;
  return Number.isSafeInteger(totalCents) ? yuan(totalCents) : '—';
}

const STATUS_LABELS: Record<string, string> = {
  draft: '草稿',
  signed: '已签署',
  performing: '执行中',
  completed: '已完成',
  cancelled: '已作废',
};

const STATUS_TAG_TYPES: Record<string, string> = {
  draft: 'info',
  signed: 'primary',
  performing: 'success',
  completed: 'primary',
  cancelled: 'danger',
};

const orgFilterSelection = createAutocompleteSelection(() => {
  setQuery({ organizationUnitId: undefined, page: undefined });
});

function onPickOrgFilter(item: { id: number; value: string }) {
  orgFilterLabel.value = item.value;
  setQuery({ organizationUnitId: String(item.id), page: undefined });
}

function formatEndUserContactLabel(contact: {
  name: string;
  primaryOrganizationPath?: string[];
}): string {
  const org = (contact.primaryOrganizationPath ?? []).join(' / ');
  return org ? `${contact.name} — ${org}` : contact.name;
}

function primaryOrgIdFromContact(contact: ContactDetail): number | null {
  const primary = contact.affiliations.find((item) => item.isPrimary && !item.endDate);
  return primary?.organizationUnitId ?? contact.affiliations[0]?.organizationUnitId ?? null;
}

async function searchEndUserContact(
  query: string,
  cb: (items: Array<{ value: string; contactId: number }>) => void,
) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listContacts({ q: query, pageSize: '10' });
    cb(
      data.items.map((contact) => ({
        value: formatEndUserContactLabel(contact),
        contactId: contact.id,
      })),
    );
  } catch {
    cb([]);
  }
}

const quickBuyerOrgOpen = ref(false);
const quickEndUserOpen = ref(false);

function onBuyerOrgCreated(org: OrganizationUnitPublic) {
  form.value.buyerOrgId = org.id;
  form.value.buyerOrgLabel = org.name;
}

function onEndUserContactCreated(contact: ContactDetail) {
  endUserSelection.invalidate();
  const orgId = primaryOrgIdFromContact(contact) ?? form.value.buyerOrgId ?? 0;
  form.value.endUserContactId = contact.id;
  form.value.endUserOrgId = orgId;
  form.value.endUserOrgLabel = formatEndUserContactLabel(contact);
}

function onPickBuyer(item: { id: number; value: string }) {
  form.value.buyerOrgId = item.id;
  form.value.buyerOrgLabel = item.value;
}

async function onPickEndUser(item: { contactId: number; value: string }) {
  try {
    await endUserSelection.resolve(() => getContact(item.contactId), (contact) => {
      const orgId = primaryOrgIdFromContact(contact);
      if (!orgId) {
        ElMessage.warning('该联系人没有任职机构，无法设为实际使用者');
        form.value.endUserOrgLabel = '';
        return;
      }
      form.value.endUserContactId = contact.id;
      form.value.endUserOrgId = orgId;
      form.value.endUserOrgLabel = item.value;
    });
  } catch (error) {
    ElMessage.error(formatApiError(error, '读取联系人失败'));
  }
}

function openContact(id: number) {
  void router.push({ path: '/contacts', query: { contactId: String(id) } });
}

/** slice-06: link contracts directly to sales opportunities. */
async function searchOpportunity(
  query: string,
  cb: (items: Array<{ value: string; id: number }>) => void,
) {
  if (!query.trim()) {
    cb([]);
    return;
  }
  try {
    const data = await listOpps({ q: query, pageSize: 10 });
    cb(data.items.map((item) => ({ value: item.title, id: item.id })));
  } catch {
    cb([]);
  }
}

function onPickOpportunity(item: { id: number; value: string }) {
  form.value.opportunityId = item.id;
  form.value.opportunityLabel = item.value;
}

function resetFilters() {
  orgFilterLabel.value = '';
  setQuery({
    q: undefined,
    status: undefined,
    organizationUnitId: undefined,
    ownerAccountId: undefined,
    signDateFrom: undefined,
    signDateTo: undefined,
    includeArchived: undefined,
    sort: undefined,
    page: undefined,
  });
}

function emptyEquipmentRow(): EquipmentRow {
  return {
    productId: null,
    brandSnapshot: '',
    modelSnapshot: '',
    description: '',
    quantity: 1,
    unitPriceYuan: '',
  };
}

function removeEquipmentRow(index: number) {
  equipmentRows.value.splice(index, 1);
}

function openProductPicker(index: number, addsRow = false) {
  pickerAddsRow.value = addsRow;
  productPickerRow.value = index;
  productPickerOpen.value = true;
}

/** Picker opened from the section link: add a row and fill it right away. */
function openProductPickerForNewRow() {
  equipmentRows.value.push(emptyEquipmentRow());
  openProductPicker(equipmentRows.value.length - 1, true);
}

/** 取消选择时丢掉刚新增、还没选产品的空行。 */
function onProductPickerClosed() {
  const index = productPickerRow.value;
  const row = equipmentRows.value[index];
  if (pickerAddsRow.value && row && row.productId === null) {
    removeEquipmentRow(index);
  }
}


function pickProduct(product: ProductPublic) {
  const row = equipmentRows.value[productPickerRow.value];
  if (!row) return;
  row.productId = product.id;
  row.brandSnapshot = product.brand;
  row.modelSnapshot = product.model;
  row.description = [product.name,product.specification].filter(Boolean).join(' · ');
  productPickerOpen.value = false;
}

function warrantyMonthsFromDates(): number {
  if (!form.value.warrantyStart || !form.value.warrantyEnd) return 0;
  const start = new Date(form.value.warrantyStart);
  const end = new Date(form.value.warrantyEnd);
  const months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

/** 明细行必须来自产品库：手打品牌型号已不再接受。 */
function selectedEquipment(): Array<EquipmentRow & { productId: number }> {
  return equipmentRows.value.filter(
    (row): row is EquipmentRow & { productId: number } => row.productId !== null,
  );
}

async function onCreate() {
  try {
    const opportunityIds: number[] = [];
    if (form.value.opportunityId) {
      opportunityIds.push(form.value.opportunityId);
    }
    const equipment = selectedEquipment();
    if (equipment.length !== equipmentRows.value.length) {
      throw new Error('每一行产品明细都要先从产品库选择产品');
    }
    const itemTotalCents = equipment.reduce((sum, row) => {
      const unit = Math.round(Number(row.unitPriceYuan || 0) * 100);
      const qty = row.quantity > 0 ? row.quantity : 1;
      return sum + unit * qty;
    }, 0);
    const amountCents =
      canViewAmount.value && form.value.amountCentsYuan.trim()
        ? Math.round(Number(form.value.amountCentsYuan) * 100)
        : itemTotalCents;
    const actualAmountCents =
      canViewActualAmount.value && form.value.actualAmountCentsYuan.trim()
        ? Math.round(Number(form.value.actualAmountCentsYuan) * 100)
        : amountCents;
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
      throw new Error('合同总金额必须是有效的非负金额');
    }
    if (!Number.isSafeInteger(actualAmountCents) || actualAmountCents < 0) {
      throw new Error('实际合同额必须是有效的非负金额');
    }

    let created = await createContract({
      title: form.value.title.trim() || undefined,
      paymentTerms: form.value.paymentTerms.trim() || null,

      ...(canViewAmount.value ? { amountCents } : {}),
      ...(canViewActualAmount.value ? { actualAmountCents } : {}),
      opportunityIds,
    });

    if (form.value.buyerOrgId || form.value.endUserOrgId) {
      const parties = [];
      if (canViewBuyer.value && form.value.buyerOrgId) {
        const name = form.value.buyerOrgLabel.split(' / ').pop() ?? form.value.buyerOrgLabel;
        parties.push({
          organizationUnitId: form.value.buyerOrgId,
          role: 'buyer',
          nameSnapshot: name,
        });
      }
      if (form.value.endUserOrgId) {
        let nameSnapshot = form.value.endUserOrgLabel.split(' — ')[0] ?? form.value.endUserOrgLabel;
        let contactSnapshot: string | null = null;
        if (form.value.endUserContactId) {
          const contact = await getContact(form.value.endUserContactId);
          nameSnapshot = contact.name;
          contactSnapshot = contact.phone ?? contact.email ?? null;
        }
        parties.push({
          organizationUnitId: form.value.endUserOrgId,
          role: 'end_user',
          nameSnapshot,
          contactSnapshot,
        });
      }
      created = await putParties(created.id, parties, created.rowVersion);
    }

    if (equipment.length) {
      const months = warrantyMonthsFromDates();
      created = await putItems(
        created.id,
        equipment.map((row, index) => {
          const unitCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
          const qty = row.quantity > 0 ? row.quantity : 1;
          const brand = row.brandSnapshot.trim() || '未填品牌';
          const model = row.modelSnapshot.trim() || '未填型号';
          return {
            seqNo: index + 1,
            productId: row.productId,
            brandSnapshot: brand,
            modelSnapshot: model,
            description: row.description.trim() || `${brand} ${model}`,
            quantity: qty,
            unitPriceCents: unitCents,
            warrantyMonths: months,
            warrantyStartRule: form.value.warrantyStart
              ? ('specified' as const)
              : ('installation' as const),
            specifiedWarrantyStartDate: form.value.warrantyStart || null,
          };
        }),
        created.rowVersion,
      );
    }

    editorOpen.value = false;
    await invalidateContracts();
    void router.push(`/contracts/${created.id}`);
  } catch (error) {
    ElMessage.error(formatApiError(error, '创建失败'));
  }
}

function openCreate() {
  endUserSelection.invalidate();
  form.value = {
    title: '',
    paymentTerms: '',
    amountCentsYuan: '',
    actualAmountCentsYuan: '',
    buyerOrgId: 0,
    buyerOrgLabel: '',
    endUserOrgId: 0,
    endUserOrgLabel: '',
    endUserContactId: 0,
    opportunityId: 0,
    opportunityLabel: '',
    warrantyStart: '',
    warrantyEnd: '',
  };
  equipmentRows.value = [];
  editorOpen.value = true;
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
  display: string;
  deltaLabel: string;
  pct: string;
  arrow: string;
  tone: 'up' | 'down' | 'flat';
  icon: typeof Document;
  color: string;
  bg: string;
  showDelta: boolean;
};

const statCards = computed<StatCardView[]>(() => {
  const s = stats.value;
  const build = (
    key: string,
    label: string,
    card: { value: number; previousValue: number; deltaPct: number | null } | undefined,
    format: (value: number) => string,
    icon: typeof Document,
    color: string,
    bg: string,
  ): StatCardView => {
    const value = card?.value ?? 0;
    const previousValue = card?.previousValue ?? 0;
    const delta = value - previousValue;
    const pct =
      card?.deltaPct === null || card?.deltaPct === undefined
        ? ''
        : `(${Math.abs(card.deltaPct / 100).toFixed(1)}%)`;
    return {
      key,
      label,
      display: format(value),
      deltaLabel: format(Math.abs(delta)),
      pct,
      arrow: delta > 0 ? '↑' : delta < 0 ? '↓' : '持平',
      tone: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
      icon,
      color,
      bg,
      showDelta: true,
    };
  };
  const count = (value: number) => String(value);
  const money = (value: number) => `¥${yuan(value)}`;
  return [
    build('total', '合同总数', s?.total, count, Document, 'var(--rd-ink-soft)', 'var(--rd-surface-subtle)'),
    build('performing', '执行中合同', s?.performing, count, VideoPlay, 'var(--rd-ink-soft)', 'var(--rd-surface-subtle)'),
    build('monthSigned', '本月签约金额', s?.monthSignedCents, money, Money, 'var(--rd-ink-soft)', 'var(--rd-surface-subtle)'),
    {
      key: 'yearSigned',
      label: '本年已签实际合同额',
      display: money(s?.yearSignedActualCents ?? 0),
      deltaLabel: '',
      pct: '',
      arrow: '',
      tone: 'flat' as const,
      icon: Money,
      color: 'var(--rd-ink-soft)',
      bg: 'var(--rd-surface-subtle)',
      showDelta: false,
    },
    build(
      'warranty',
      '即将到期质保',
      undefined,
      count,
      Timer,
      s?.warrantyExpiringCount ? 'var(--rd-watch)' : 'var(--rd-ink-soft)',
      s?.warrantyExpiringCount ? '#fff3e8' : 'var(--rd-surface-subtle)',
    ),
  ]
    .filter((card) => {
      if (card.key === 'yearSigned') return canViewActualAmount.value;
      if (card.key === 'monthSigned') return canViewAmount.value;
      return true;
    })
    .map((card) => {
      if (card.key === 'warranty') {
        return {
          ...card,
          display: String(s?.warrantyExpiringCount ?? 0),
          deltaLabel: '',
          pct: '',
          arrow: '暂无对比',
          tone: 'flat' as const,
          showDelta: false,
        };
      }
      return card;
    });
});

function opportunityCell(row: ContractListItem): string {
  if (!row.opportunityTitle) return '未关联';
  return row.opportunityExtraCount > 0
    ? `${row.opportunityTitle} 等${row.opportunityExtraCount + 1}个`
    : row.opportunityTitle;
}

function openDetail(row: ContractPublic) {
  cancelDetailPrefetch();
  void router.push(`/contracts/${row.id}`);
}

const tableViewActive = ref(false);
async function loadTablePage(page: number, signal: AbortSignal) {
  const result = await listContracts({ ...listFilters.value, page, pageSize: TABLE_FETCH_SIZE }, signal);
  return tablePage(result);
}
</script>

<template>
  <div class="contracts-page">
    <header class="contracts-page__head">
      <div>
        <h1>合同</h1>
        <p>统一管理签约、执行、质保与回款关联</p>
      </div>
      <el-button v-if="canEdit" type="primary" data-testid="contract-create" @click="openCreate">
        <el-icon class="btn-icon"><Plus /></el-icon>新建合同
      </el-button>
    </header>

    <section class="stat-cards" data-testid="contract-stats">
      <div v-for="card in statCards" :key="card.key" class="stat-card">
        <span class="stat-card__icon" :style="{ color: card.color, background: card.bg }">
          <el-icon :size="22"><component :is="card.icon" /></el-icon>
        </span>
        <div class="stat-card__body">
          <span class="stat-card__label">{{ card.label }}</span>
          <strong class="stat-card__value">{{ card.display }}</strong>
          <span v-if="card.showDelta" class="stat-card__delta">
            较上月
            <em :class="card.tone">{{ card.arrow }} {{ card.deltaLabel }}</em>
            <template v-if="card.pct"> {{ card.pct }}</template>
          </span>
        </div>
      </div>
    </section>

    <section class="filter-bar">
      <el-input
        :model-value="q"
        class="filter-bar__search"
        :placeholder="canViewBuyer ? '搜索合同号 / 合同主题 / 客户机构' : '搜索合同号 / 合同主题'"
        clearable
        :prefix-icon="Search"
        @update:model-value="setQuery({ q: $event || undefined, page: undefined })"
      />
      <el-select
        :model-value="statusFilter"
        class="filter-bar__select"
        placeholder="状态"
        clearable
        @update:model-value="setQuery({ status: $event || undefined, page: undefined })"
      >
        <el-option v-for="(label, key) in STATUS_LABELS" :key="key" :label="label" :value="key" />
      </el-select>
      <el-autocomplete
        v-model="orgFilterLabel"
        v-bind="orgFilterSelection.events"
        class="filter-bar__org"
        :fetch-suggestions="fetchOrganizationSuggestions"
        placeholder="所属机构"
        clearable
        @select="onPickOrgFilter"
      />
      <el-select
        :model-value="ownerAccountId"
        class="filter-bar__select"
        placeholder="负责人"
        clearable
        @update:model-value="setQuery({ ownerAccountId: $event || undefined, page: undefined })"
      >
        <el-option
          v-for="option in ownerOptions"
          :key="option.id"
          :label="option.displayName"
          :value="String(option.id)"
        />
      </el-select>
      <el-date-picker
        :model-value="signDateRange"
        type="daterange"
        range-separator="至"
        start-placeholder="签约日期"
        end-placeholder="签约日期"
        value-format="YYYY-MM-DD"
        class="filter-bar__range"
        @update:model-value="signDateRange = $event"
      />
      <el-checkbox
        v-if="canArchive"
        :model-value="includeArchived"
        @update:model-value="
          setQuery({ includeArchived: $event ? '1' : undefined, page: undefined })
        "
        >含已归档</el-checkbox
      >
      <div class="filter-bar__spacer"></div>
      <el-button
        :type="progressSort ? 'primary' : 'default'"
        :plain="progressSort"
        @click="setQuery({ sort: progressSort ? 'signDate' : undefined, page: undefined })"
      >
        {{ progressSort ? '按时间排序' : '按进度排序' }}
      </el-button>
            <ListColumnSettingPopover
        :all-columns="contractColumnsAll"
        :is-saving-system="isContractSavingSystem"
        @save-personal="saveContractPersonalConfig"
        @reset-default="resetContractPersonalDefault"
        @save-system="saveContractSystemDefault"
      />
      <el-button circle :icon="Refresh" title="刷新" @click="reload" />
      <el-button @click="resetFilters">重置筛选</el-button>
    </section>

    <section class="table-card">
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
          :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的合同')"
        />
        <template v-else>
          <!-- 手机端紧凑卡片列表 -->
          <div v-if="isMobile" class="contract-card-list" data-testid="contract-mobile-list">
            <div
              v-for="row in items"
              :key="row.id"
              class="contract-card"
              @click="openDetail(row)"
            >
              <div class="contract-card__header">
                <span class="contract-card__no">{{ row.contractNo || "草稿" }}</span>
                <div class="contract-card__tags">
                  <el-tag
                    size="small"
                    :type="(STATUS_TAG_TYPES[row.status as string] ?? 'info') as 'info'"
                  >
                    {{ STATUS_LABELS[row.status as string] ?? row.status }}
                  </el-tag>
                  <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
                </div>
              </div>

              <div class="contract-card__title">{{ row.title || "未填写标题" }}</div>

              <div class="contract-card__meta">
                <div v-if="canViewBuyer && row.buyerName" class="meta-row">
                  <span class="meta-k">买方:</span>
                  <span class="meta-v">{{ row.buyerName }}</span>
                </div>
                <div v-if="row.endUserName" class="meta-row">
                  <span class="meta-k">最终用户:</span>
                  <span class="meta-v">{{ row.endUserName }}</span>
                </div>
                <div v-if="row.signDate" class="meta-row">
                  <span class="meta-k">签署日期:</span>
                  <span class="meta-v">{{ row.signDate }}</span>
                </div>
              </div>

              <div class="contract-card__footer">
                <div class="contract-card__amount">
                  <span v-if="canViewAmount" class="amount-val">{{ yuan(row.amountCents) }}</span>
                  <span v-if="canViewPaymentStatus && canViewAmount" class="pay-pct">
                    已回款 {{ row.receivedPct }}%
                  </span>
                </div>
                <div class="contract-card__actions" @click.stop>
                  <RelatedQueryButton entity-type="contract" :entity-id="row.id" size="small" />
                </div>
              </div>
            </div>
          </div>

          <ListTable
            table-id="contracts"
            @update:active="tableViewActive = $event"
            :page-size="pageSize"
            :load-page="loadTablePage"
            :save-width="saveDraggedWidth"
            v-else
            ref="listTableRef"
            :data="items"
            v-loading="listFetching"
            data-testid="contract-table"
            class="table-card__table"
            @row-click="openDetail"
            @cell-mouse-enter="scheduleDetailPrefetch"
            @cell-mouse-leave="cancelDetailPrefetch"
            @scroll="onTableScroll"
          >
            <template v-for="col in contractColumnsDisplay" :key="col.key">
              <ListTableColumn
                v-if="col.key === 'contractNo'"
                prop="contractNo"
                :label="col.title"
                :width="col.width || 130"
                :resize-min-width="col.minWidth"
              />
              <ListTableColumn
                v-else-if="col.key === 'title'"
                prop="title"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 170"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.title || '未填写' }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="buyerName"
                v-else-if="col.key === 'buyerName' && canViewBuyer"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 150"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.buyerName || '未填写' }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="endUserName"
                v-else-if="col.key === 'endUserName'"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 150"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span>{{ row.endUserName || '未填写' }}</span>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="opportunity"
                :value="(row) => opportunityCell(row)"
                v-else-if="col.key === 'opportunity'"
                :label="col.title"
                :width="col.draggedWidth"
                :min-width="col.width || 150"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ opportunityCell(row) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="status"
                :value="(row) => row.archivedAt ? '已归档' : STATUS_LABELS[row.status as string] ?? row.status"
                v-else-if="col.key === 'status'"
                :label="col.title"
                :width="col.width || 110"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span class="status-cell">
                    <el-tag
                      size="small"
                      :type="(STATUS_TAG_TYPES[row.status as string] ?? 'info') as 'info'"
                    >
                      {{ STATUS_LABELS[row.status as string] ?? row.status }}
                    </el-tag>
                    <el-tag v-if="row.archivedAt" size="small" type="info">已归档</el-tag>
                  </span>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="amount"
                :value="(row) => row.amountCents / 100"
                v-else-if="col.key === 'amount' && canViewAmount"
                :label="col.title"
                :width="col.width || 130"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ yuan(row.amountCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="actualAmount"
                :value="(row) => row.actualAmountCents / 100"
                v-else-if="col.key === 'actualAmount' && canViewActualAmount"
                :label="col.title"
                :width="col.width || 140"
                :resize-min-width="col.minWidth"
                align="right"
              >
                <template #default="{ row }">{{ yuan(row.actualAmountCents) }}</template>
              </ListTableColumn>
              <ListTableColumn
                column-type="date"
                field="signDate"
                v-else-if="col.key === 'signDate'"
                :label="col.title"
                :width="col.width || 110"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.signDate ?? '未签署' }}</template>
              </ListTableColumn>
              <ListTableColumn
                column-type="date"
                field="warrantyEnd"
                v-else-if="col.key === 'warrantyEnd'"
                :label="col.title"
                :width="col.width || 110"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">{{ row.warrantyEnd ?? '未填写' }}</template>
              </ListTableColumn>
              <ListTableColumn
                field="paymentProgress"
                :value="(row) => row.receivedPct"
                v-else-if="col.key === 'paymentProgress' && canViewPaymentStatus && canViewAmount"
                :label="col.title"
                :width="col.width || 130"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span class="pay-cell">
                    <el-progress
                      class="pay-cell__bar"
                      :percentage="row.receivedPct"
                      :stroke-width="6"
                      :show-text="false"
                    />
                    <span class="pay-cell__text">{{ row.receivedPct }}%</span>
                  </span>
                </template>
              </ListTableColumn>
              <ListTableColumn
                field="owner"
                :value="(row) => row.ownerName"
                v-else-if="col.key === 'owner'"
                :label="col.title"
                :width="col.width || 110"
                :resize-min-width="col.minWidth"
              >
                <template #default="{ row }">
                  <span class="cell-owner">
                    <span class="avatar" :style="{ background: avatarColor(row.ownerName) }">{{
                      row.ownerName.charAt(0)
                    }}</span>
                    {{ row.ownerName }}
                  </span>
                </template>
              </ListTableColumn>
            </template>
          <RelatedQueryColumn entity-type="contract" />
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

    <el-drawer v-model="editorOpen" title="新建合同" size="560px" data-testid="contract-drawer">
      <div class="drawer-body">
        <h4 class="section-title">基础信息</h4>
        <div class="form-grid">
          <div class="form-item">
            <label>合同主题</label>
            <el-input v-model="form.title" placeholder="可空" />
          </div>
          <div v-if="canViewBuyer" class="form-item">
            <div style="display: flex; justify-content: space-between; align-items: center">
              <label>合同甲方</label>
              <el-button link type="primary" size="small" @click="quickBuyerOrgOpen = true"
                >新建机构</el-button
              >
            </div>
            <el-autocomplete
              v-model="form.buyerOrgLabel"
              v-bind="buyerSelection.events"
              :fetch-suggestions="fetchOrganizationSuggestions"
              placeholder="搜索机构（可空）"
              style="width: 100%"
              clearable
              @select="onPickBuyer"
            />
          </div>
          <div class="form-item">
            <div style="display: flex; justify-content: space-between; align-items: center">
              <label>实际使用者</label>
              <el-button link type="primary" size="small" @click="quickEndUserOpen = true"
                >新建联系人</el-button
              >
            </div>
            <el-autocomplete
              v-model="form.endUserOrgLabel"
              v-bind="endUserSelection.events"
              :fetch-suggestions="searchEndUserContact"
              placeholder="搜索联系人姓名（可空）"
              style="width: 100%"
              clearable
              @select="onPickEndUser"
            />
            <el-button
              v-if="form.endUserContactId && canViewContacts"
              link
              type="primary"
              size="small"
              @click="openContact(form.endUserContactId)"
              >查看联系人</el-button
            >
          </div>
          <div class="form-item">
            <label>关联销售机会</label>
            <el-autocomplete
              v-model="form.opportunityLabel"
              v-bind="opportunitySelection.events"
              :fetch-suggestions="searchOpportunity"
              placeholder="搜索销售机会（可空）"
              clearable
              style="width: 100%"
              @select="onPickOpportunity"
            />
          </div>
          <div v-if="canViewAmount" class="form-item">
            <label>合同总金额（元）</label>
            <el-input
              v-model="form.amountCentsYuan"
              inputmode="decimal"
              placeholder="可空；不填则按设备行加总"
            />
          </div>
          <div v-if="canViewActualAmount" class="form-item">
            <label>实际合同额（元）</label>
            <el-input
              v-model="form.actualAmountCentsYuan"
              inputmode="decimal"
              placeholder="可空；不填则与合同总金额一致"
            />
          </div>
        </div>

        <div class="form-grid">
          <div class="form-item"><label>付款条件及其他</label><el-input v-model="form.paymentTerms" type="textarea" :rows="2" maxlength="2000" /></div>
        </div>

        <template v-if="canViewAmount">
          <h4 class="section-title">设备 / 产品</h4>
          <el-table :data="equipmentRows" size="small" class="drawer-table">
            <el-table-column label="产品名称" min-width="120">
              <template #default="{ row }">
                <span v-if="row.productId">{{ row.description }}</span>
                <span v-else class="empty-copy">还没选择产品</span>
              </template>
            </el-table-column>
            <el-table-column label="品牌" width="84">
              <template #default="{ row }">{{ row.brandSnapshot || '—' }}</template>
            </el-table-column>
            <el-table-column label="型号" width="84">
              <template #default="{ row }">{{ row.modelSnapshot || '—' }}</template>
            </el-table-column>
            <el-table-column label="数量" width="62">
              <template #default="{ row }">
                <el-input v-model.number="row.quantity" inputmode="numeric" size="small" type="number" />
              </template>
            </el-table-column>
            <el-table-column label="成交单价（元）" width="110">
              <template #default="{ row }">
                <el-input v-model="row.unitPriceYuan" inputmode="decimal" size="small" />
              </template>
            </el-table-column>
            <el-table-column label="成交总价（元）" width="110" align="right">
              <template #default="{ row }">{{ equipmentLineTotalYuan(row) }}</template>
            </el-table-column>
            <el-table-column label="" width="110">
              <template #default="{ row, $index }">
                <el-button link type="primary" @click="openProductPicker($index)">
                  {{ row.productId ? '更换' : '选择' }}
                </el-button>
                <el-button link type="danger" :icon="Close" @click="removeEquipmentRow($index)" />
              </template>
            </el-table-column>
          </el-table>
        </template>
        <div v-if="canViewAmount" class="drawer-links">
          <el-button link type="primary" :icon="Plus" @click="openProductPickerForNewRow"
            >从产品库选择</el-button
          >
        </div>

        <div class="warranty-panel">
          <h4 class="section-title">质保信息</h4>
          <div class="form-grid">
            <div class="form-item">
              <label>质保起始</label>
              <el-date-picker
                v-model="form.warrantyStart"
                type="date"
                placeholder="选择日期"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </div>
            <div class="form-item">
              <label>质保截止</label>
              <el-date-picker
                v-model="form.warrantyEnd"
                type="date"
                placeholder="选择日期"
                value-format="YYYY-MM-DD"
                style="width: 100%"
              />
            </div>
          </div>
        </div>
      </div>
      <template #footer>
        <el-button @click="editorOpen = false">取消</el-button>
        <el-button type="primary" data-testid="contract-save" @click="onCreate">创建</el-button>
      </template>
    </el-drawer>

    <el-dialog
      v-model="productPickerOpen"
      title="从产品库选择"
      width="520px"
      append-to-body
      @close="onProductPickerClosed"
    >
      <ProductPicker @selected="pickProduct" />
      <el-button class="mt" link type="primary" @click="quickProductOpen = true"
        >找不到？新建产品</el-button
      >
    </el-dialog>

    <ProductQuickCreateDialog
      v-model="quickProductOpen"
      context="合同产品"
      @created="pickProduct"
    />

    <OrgQuickCreateDialog
      v-model="quickBuyerOrgOpen"
      context="合同甲方"
      :initial-name="form.buyerOrgLabel"
      @created="onBuyerOrgCreated"
    />

    <ContactQuickCreateDialog
      v-model="quickEndUserOpen"
      context="合同实际使用者"
      :initial-name="form.endUserOrgLabel"
      :default-org-id="form.buyerOrgId || undefined"
      :default-org-label="form.buyerOrgLabel || undefined"
      @created="onEndUserContactCreated"
    />
  </div>
</template>

<style scoped>
.contracts-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.contracts-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.contracts-page__head h1 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.03em;
}

.contracts-page__head p {
  margin: 4px 0 0;
  color: var(--rd-muted);
  font-size: 13px;
}

.btn-icon {
  margin-right: 4px;
}

.stat-cards {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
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
  transition: background-color 160ms ease, color 160ms ease;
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
  color: #00b42a;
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
  width: 240px;
}

.filter-bar__select {
  width: 110px;
}

.filter-bar__org {
  width: 170px;
}

.filter-bar__range {
  width: 240px;
}

.filter-bar__spacer {
  flex: 1;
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

.status-cell {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
}

.pay-cell {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.pay-cell__bar {
  width: 56px;
}

.pay-cell__text {
  color: var(--rd-ink-soft);
  font-size: 12px;
  font-family: var(--rd-mono);
}

.cell-owner {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
}

.drawer-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.section-title {
  margin: 8px 0 2px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--rd-line);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.warranty-panel {
  margin-top: 4px;
  padding-top: 12px;
  border-top: 1px solid var(--rd-line);
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 12px;
}

.form-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.form-item label {
  color: var(--rd-ink-soft);
  font-size: 12px;
}

.drawer-table {
  width: 100%;
}

.drawer-links {
  display: flex;
  gap: 4px;
}

.drawer-links .el-button + .el-button {
  margin-left: 0;
}

.mt {
  margin-top: 8px;
}

@media (max-width: 1100px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(2) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }
}

@media (max-width: 767px) {
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 640px) {
  .stat-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .stat-card:nth-child(odd) {
    border-right: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(even) {
    border-right: 0;
  }

  .stat-card:nth-child(-n + 2) {
    border-bottom: 1px solid var(--rd-line);
  }

  .stat-card:nth-child(n + 3) {
    border-bottom: 0;
  }

  .stat-card__icon {
    display: none;
  }

  .filter-bar__search,
  .filter-bar__org,
  .filter-bar__range {
    width: 100%;
  }
}

/* 手机端卡片样式 */
.contract-card-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.contract-card {
  padding: 12px 14px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  cursor: pointer;
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.contract-card:active {
  background: var(--rd-surface-subtle);
}

.contract-card__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.contract-card__no {
  font-family: var(--rd-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
}

.contract-card__tags {
  display: flex;
  gap: 4px;
  align-items: center;
}

.contract-card__title {
  font-size: 14px;
  font-weight: 500;
  color: var(--rd-ink);
  line-height: 1.4;
  margin-bottom: 8px;
}

.contract-card__meta {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--rd-ink-soft);
  margin-bottom: 10px;
}

.meta-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.meta-k {
  color: var(--rd-muted);
  flex-shrink: 0;
}

.meta-v {
  color: var(--rd-ink-soft);
  word-break: break-all;
}

.contract-card__footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 8px;
  border-top: 1px dashed var(--rd-line);
}

.contract-card__amount {
  display: flex;
  align-items: baseline;
  gap: 8px;
}

.amount-val {
  font-size: 15px;
  font-weight: 650;
  color: var(--rd-ink);
  font-variant-numeric: tabular-nums;
}

.pay-pct {
  font-size: 11px;
  color: var(--rd-muted);
}
</style>

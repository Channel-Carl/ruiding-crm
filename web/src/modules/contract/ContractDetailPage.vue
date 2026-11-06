<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { ArrowLeft, CircleCheck, Document, FolderOpened, Headset } from '@element-plus/icons-vue';
import type {
  ContractCompletionCheck,
  ContractInvoiceType,
  InstallmentWithDerived,
  PaymentMethod,
  ReceiptPublic,
  ServiceCasePublic,
} from '@ruiding/shared';
import {
  CONTRACT_STATUS_LABELS,
  CONTRACT_INVOICE_TYPES,
  CONTRACT_INVOICE_TYPE_LABELS,
  SERVICE_CASE_TYPE_LABELS,
  SERVICE_STATUS_LABELS,
  labelOf,
  serviceCaseMethodLabel,
} from '@ruiding/shared';
import {
  archiveContract,
  cancelContract,
  completeContract,
  contractDetailQueryKey,
  createReceipt,
  ensureDefaultInstallmentPlan,
  getContract,
  getContractCompletionCheck,
  getContractPaymentFeed,
  patchContract,
  putItems,
  putOpportunities,
  putParties,
  restoreContract,
  signContract,
  startPerformance,
  updateWarranty,
  type ContractDetail,
} from '../../api/contract';
import { clearContractReads, type ContractChangeScope } from '../../api/contract-refresh';
import { listContacts, getContact, type ContactDetail } from '../../api/contact';
import { listServiceCases } from '../../api/service-case';
import { getOrg } from '../../api/organization';
import { listOpps, getOpp } from '../../api/opportunity';
import { ApiClientError } from '../../api/client';
import { formatApiError, parseContentLoadFailure } from '../../lib/api-error';
import { addMonthsToBusinessDate, beijingToday } from '../../lib/beijing-time';
import { serviceScheduleDisplay as serviceScheduledAt } from '../../lib/service-schedule';
import { useAuthStore } from '../../stores/auth';
import ServiceCaseCreateDialog from '../../components/ServiceCaseCreateDialog.vue';
import OrgQuickCreateDialog from '../../components/OrgQuickCreateDialog.vue';
import ContactQuickCreateDialog from '../../components/ContactQuickCreateDialog.vue';
import type { OrganizationUnitPublic } from '@ruiding/shared';
import EntityTimeline from '../../components/EntityTimeline.vue';
import ContractSummaryCards from './components/ContractSummaryCards.vue';
import ContractMarginPanel from './components/ContractMarginPanel.vue';
import ContractSignDialog from './components/ContractSignDialog.vue';
import ContractCompletionDialog from './components/ContractCompletionDialog.vue';
import ContractShipmentPanel, { type ShipmentRow } from './components/ContractShipmentPanel.vue';
import ContractWarrantyForm from './components/ContractWarrantyForm.vue';
import ContractProductSection from './components/ContractProductSection.vue';
import ContractPaymentSection from './components/ContractPaymentSection.vue';
import { yuan } from '@/utils/format';
import { fetchOrganizationSuggestions } from '../../lib/org-search';
import { createAutocompleteSelection } from '../../lib/autocomplete-selection';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const auth = useAuthStore();
const pageAccountId = auth.account?.id;
let pageActive = true;
const canEdit = computed(() => auth.canEdit('contract'));
const canViewAmount = computed(() => auth.canViewContractField('canViewAmount'));
const canViewActualAmount = computed(() => auth.canViewContractField('canViewActualAmount'));
const canViewBuyer = computed(() => auth.canViewContractField('canViewBuyer'));
const canViewPaymentStatus = computed(
  () => auth.canViewContractField('canViewPaymentStatus') || auth.canView('payment'),
);
const canViewPayment = computed(() => auth.canView('payment'));
const canEditPayment = computed(() => auth.canEdit('payment'));
const canArchive = computed(() =>
  Boolean(
    auth.account?.isAdmin ||
    auth.account?.permissions.some((item) => item.module === 'contract' && item.canArchive),
  ),
);
const canViewContacts = computed(() => auth.canView('research'));
const canViewAsset = computed(() => auth.canView('asset'));
const canEditAsset = computed(() => auth.canEdit('asset'));
const canViewService = computed(() => auth.canView('service'));
const canEditService = computed(() => auth.canEdit('service'));

const STATUS_LABELS = CONTRACT_STATUS_LABELS;

type ProductRow = {
  seqNo: number;
  productId: number | null;
  brandSnapshot: string;
  modelSnapshot: string;
  description: string;
  quantity: number;
  unitPriceYuan: string;
};

const contractId = computed(() => Number(route.params.id));
const {
  data: contractDetail,
  isPending: detailPending,
  error: detailError,
  refetch: refetchDetail,
} = useQuery({
  queryKey: computed(() => contractDetailQueryKey(contractId.value)),
  queryFn: ({ signal }) => getContract(contractId.value, signal),
});

const detail = computed(() => contractDetail.value ?? null);
const notFound = computed(
  () => detailError.value instanceof ApiClientError && detailError.value.status === 404,
);
const loadFailure = computed(() =>
  detailError.value
    ? parseContentLoadFailure(detailError.value, '无法加载合同详情')
    : { errorMessage: '', forbiddenEmpty: false },
);
const errorMessage = computed(() => loadFailure.value.errorMessage);
const forbiddenEmpty = computed(() => loadFailure.value.forbiddenEmpty);
let syncedContractId = 0;
const baselineEditSnapshot = ref('');

const editTitle = ref('');
const editPaymentTerms = ref('');

const editAmountYuan = ref('');
const editActualAmountYuan = ref('');
const buyerOrgId = ref(0);
const buyerOrgLabel = ref('');
const endUserOrgId = ref(0);
const endUserOrgLabel = ref('');
const endUserContactId = ref(0);
const linkedOpportunityId = ref<number | null>(null);
const linkedOpportunityLabel = ref('');
const productRows = ref<ProductRow[]>([]);
const draftSaving = ref(false);
const signing = ref(false);
let draftSavePromise: Promise<ContractDetail> | null = null;
let productSavePromise: Promise<ContractDetail> | null = null;
const contractAssetCount = ref(0);
const warrantyStart = ref('');
const warrantyEnd = ref('');
const invoiceDate = ref('');
const invoiceType = ref<ContractInvoiceType | ''>('');
const invoiceNumber = ref('');
const invoiceSaving = ref(false);
const shipmentRows = ref<ShipmentRow[]>([]);

const receipts = ref<ReceiptPublic[]>([]);
const installments = ref<InstallmentWithDerived[]>([]);
const receiptSaving = ref(false);
const receiptError = ref('');
const paymentSectionRef = ref<InstanceType<typeof ContractPaymentSection> | null>(null);
const signDialogOpen = ref(false);
const signDate = ref('');
const completionCheckOpen = ref(false);
const completionChecking = ref(false);
const completionSaving = ref(false);
const completionCheck = ref<ContractCompletionCheck | null>(null);
const completionNote = ref('');
const completionOverride = ref(false);
const warrantySaving = ref(false);
const activeSection = ref('basic');
const serviceCases = ref<ServiceCasePublic[]>([]);
const serviceCaseTotal = ref(0);
const serviceCaseLoading = ref(false);
const serviceCreateOpen = ref(false);

function shipmentHasContent(row: {
  trackingNo: string;
  shippedAt?: string;
  recipientAddress: string;
  recipientContact: string;
  remark?: string;
}): boolean {
  return Boolean(
    row.trackingNo.trim() ||
    row.shippedAt ||
    row.recipientAddress.trim() ||
    row.recipientContact.trim() ||
    row.remark?.trim(),
  );
}

const hasShipmentInfo = computed(() => shipmentRows.value.some(shipmentHasContent));

function displayDate(value: string | null | undefined): string {
  return value ? value.replaceAll('-', '/') : '—';
}

function scrollToSection(section: string) {
  activeSection.value = section;
  document.getElementById(`contract-${section}`)?.scrollIntoView({
    behavior: 'smooth',
    block: 'start',
  });
}

const payableInstallments = computed(() =>
  installments.value.filter(
    (item) => !item.cancelledAt && (!canViewAmount.value || item.outstandingCents > 0),
  ),
);

function todayInShanghai(): string {
  return beijingToday();
}

function syncFromDetail(current = detail.value) {
  if (!current) return;
  endUserSelection.invalidate();
  editTitle.value = current.title;
  editPaymentTerms.value = current.paymentTerms ?? '';
  invoiceDate.value = current.invoiceDate ?? '';
  invoiceType.value = current.invoiceType ?? '';
  invoiceNumber.value = current.invoiceNumber ?? '';

  editAmountYuan.value = current.amountCents ? String(current.amountCents / 100) : '';
  editActualAmountYuan.value = String(current.actualAmountCents / 100);
  const buyer = current.parties.find((p) => p.role === 'buyer');
  const endUser = current.parties.find((p) => p.role === 'end_user');
  buyerOrgId.value = buyer?.organizationUnitId ?? 0;
  buyerOrgLabel.value = buyer?.nameSnapshot ?? '';
  endUserOrgId.value = endUser?.organizationUnitId ?? 0;
  endUserOrgLabel.value = endUser?.nameSnapshot ?? '';
  endUserContactId.value = 0;
  const opportunityId = current.opportunityIds[0] ?? null;
  const opportunityChanged =
    syncedContractId !== current.id || linkedOpportunityId.value !== opportunityId;
  linkedOpportunityId.value = opportunityId;
  if (opportunityChanged) {
    linkedOpportunityLabel.value = '';
    void resolveLinkedOpportunity();
  }
  productRows.value = current.items.map((item) => ({
    seqNo: item.seqNo,
    productId: item.productId,
    brandSnapshot: item.brandSnapshot,
    modelSnapshot: item.modelSnapshot,
    description: item.description,
    quantity: item.quantity,
    unitPriceYuan: item.unitPriceCents ? String(item.unitPriceCents / 100) : '',
  }));
  const firstItem = current.items[0];
  warrantyStart.value = firstItem?.specifiedWarrantyStartDate ?? '';
  if (firstItem?.specifiedWarrantyStartDate && firstItem.warrantyMonths) {
    warrantyEnd.value = addMonthsToBusinessDate(
      firstItem.specifiedWarrantyStartDate,
      firstItem.warrantyMonths,
    );
  } else {
    warrantyEnd.value = '';
  }
  shipmentRows.value = (current.shipments ?? []).map((row) => ({
    id: row.id,
    deliveryNo: row.deliveryNo,
    status: row.status,
    carrierName: row.carrierName ?? '',
    trackingNo: row.trackingNo ?? '',
    shippedAt: row.shippedAt ?? '',
    recipientAddress: row.recipientAddress ?? '',
    recipientContact: row.recipientContact ?? '',
    recipientPhone: row.recipientPhone ?? '',
    remark: row.remark ?? '',
    rowVersion: row.rowVersion,
  }));
  syncedContractId = current.id;
  baselineEditSnapshot.value = currentEditSnapshot();
}

let paymentToken = 0;
let serviceToken = 0;
let opportunityToken = 0;
let backgroundRefreshToken = 0;

const paymentLoading = ref(false);
const paymentError = ref('');
const linkedOpportunityLoading = ref(false);
const linkedOpportunityError = ref('');
const serviceCaseError = ref('');
const backgroundRefreshError = ref('');

// These must exist before immediate detail watchers can consume prefetched data.
const buyerSelection = createAutocompleteSelection(() => {
  buyerOrgId.value = 0;
});
const endUserSelection = createAutocompleteSelection(() => {
  endUserContactId.value = 0;
  endUserOrgId.value = 0;
});
const opportunitySelection = createAutocompleteSelection(() => {
  opportunityToken += 1;
  linkedOpportunityId.value = null;
  linkedOpportunityLoading.value = false;
  linkedOpportunityError.value = '';
});

async function resolveLinkedOpportunity() {
  const id = contractId.value;
  const oppId = linkedOpportunityId.value;
  const token = ++opportunityToken;
  linkedOpportunityError.value = '';
  if (!oppId) {
    linkedOpportunityLoading.value = false;
    return;
  }
  linkedOpportunityLoading.value = true;
  try {
    const opp = await getOpp(oppId);
    if (
      token !== opportunityToken ||
      id !== contractId.value ||
      oppId !== linkedOpportunityId.value
    )
      return;
    linkedOpportunityLabel.value = opp.title;
  } catch (error) {
    if (
      token !== opportunityToken ||
      id !== contractId.value ||
      oppId !== linkedOpportunityId.value
    )
      return;
    linkedOpportunityError.value = formatApiError(error, '关联销售机会读取失败');
  } finally {
    if (token === opportunityToken) linkedOpportunityLoading.value = false;
  }
}

async function loadReceipts() {
  const current = detail.value;
  const token = ++paymentToken;
  if (!current || !canViewPayment.value) {
    installments.value = [];
    receipts.value = [];
    paymentLoading.value = false;
    paymentError.value = '';
    return;
  }
  paymentLoading.value = true;
  paymentError.value = '';
  try {
    const feed = await getContractPaymentFeed(current.id);
    if (token !== paymentToken) return;
    installments.value = feed.installments;
    receipts.value = feed.receipts.filter((receipt) => !receipt.voidedAt);
  } catch (error) {
    if (token !== paymentToken) return;
    installments.value = [];
    receipts.value = [];
    paymentError.value = formatApiError(error, '到款记录加载失败');
  } finally {
    if (token === paymentToken) paymentLoading.value = false;
  }
}

async function loadContractServiceCases() {
  const current = detail.value;
  const token = ++serviceToken;
  if (!current || !canViewService.value) {
    serviceCases.value = [];
    serviceCaseTotal.value = 0;
    serviceCaseLoading.value = false;
    serviceCaseError.value = '';
    return;
  }
  serviceCaseLoading.value = true;
  serviceCaseError.value = '';
  try {
    const feed = await listServiceCases({
      contractId: current.id,
      sort: 'contractRecent',
      page: 1,
      pageSize: 5,
    });
    if (token !== serviceToken) return;
    serviceCases.value = feed.items;
    serviceCaseTotal.value = feed.total;
  } catch (error) {
    if (token !== serviceToken) return;
    serviceCases.value = [];
    serviceCaseTotal.value = 0;
    serviceCaseError.value = formatApiError(error, '售后记录加载失败');
  } finally {
    if (token === serviceToken) serviceCaseLoading.value = false;
  }
}

watch(
  () => contractDetail.value?.id,
  (id) => {
    paymentToken += 1;
    serviceToken += 1;
    backgroundRefreshToken += 1;
    receipts.value = [];
    installments.value = [];
    serviceCases.value = [];
    serviceCaseTotal.value = 0;
    paymentError.value = '';
    serviceCaseError.value = '';
    backgroundRefreshError.value = '';
    if (!id) return;
    void loadReceipts();
    void loadContractServiceCases();
  },
  { immediate: true },
);

function currentEditSnapshot(): string {
  return JSON.stringify({
    title: editTitle.value,
    paymentTerms: editPaymentTerms.value,
    amountYuan: canViewAmount.value ? editAmountYuan.value : null,
    actualAmountYuan: canViewActualAmount.value ? editActualAmountYuan.value : null,
    buyerOrgId: buyerOrgId.value,
    endUserOrgId: endUserOrgId.value,
    opportunityId: linkedOpportunityId.value,
    warrantyStart: warrantyStart.value,
    warrantyEnd: warrantyEnd.value,
    invoiceDate: invoiceDate.value,
    invoiceType: invoiceType.value,
    invoiceNumber: invoiceNumber.value,
    products: productRows.value.map((row) => [
      row.seqNo,
      row.productId,
      row.brandSnapshot,
      row.modelSnapshot,
      row.description,
      row.quantity,
      row.unitPriceYuan,
    ]),
  });
}

const hasPendingEdits = computed(() => currentEditSnapshot() !== baselineEditSnapshot.value);

watch(
  contractDetail,
  (value) => {
    if (!value) return;
    if (value.id !== syncedContractId) {
      baselineEditSnapshot.value = '';
      syncFromDetail(value);
      return;
    }
    if (!hasPendingEdits.value) syncFromDetail(value);
  },
  { immediate: true },
);

function applyContractDetail(next: ContractDetail, syncEditable: boolean) {
  if (!pageActive || auth.account?.id !== pageAccountId) return;
  backgroundRefreshToken += 1;
  const queryKey = contractDetailQueryKey(next.id);
  // Cancellation is synchronous; use the default revert before setting the saved result.
  void queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData(queryKey, next);
  if (next.id !== contractId.value) return;
  if (syncEditable) syncFromDetail(next);
}

async function refreshDetailInBackground() {
  const id = contractId.value;
  if (!id) return;
  const token = ++backgroundRefreshToken;
  try {
    const next = await getContract(id);
    if (
      token !== backgroundRefreshToken ||
      id !== contractId.value ||
      !pageActive ||
      auth.account?.id !== pageAccountId
    )
      return;
    backgroundRefreshError.value = '';
    applyContractDetail(next, !hasPendingEdits.value);
  } catch (error) {
    if (
      token !== backgroundRefreshToken ||
      id !== contractId.value ||
      !pageActive ||
      auth.account?.id !== pageAccountId
    )
      return;
    backgroundRefreshError.value = formatApiError(error, '合同最新状态刷新失败');
  }
}

function retryBackgroundRefresh() {
  backgroundRefreshError.value = '';
  void refreshDetailInBackground();
  void loadReceipts();
  void loadContractServiceCases();
}

function onShipmentCreated() {
  void clearContractReads(queryClient, 'shipment');
  void refreshDetailInBackground();
}

function onShipmentUpdated() {
  void clearContractReads(queryClient, 'shipment');
  void refreshDetailInBackground();
}

/** 补挂产品后直接使用接口返回的权威详情，避免再次读取整页。 */
function onItemLinked(next: ContractDetail) {
  applyContractDetail(next, true);
  void clearContractReads(queryClient, 'item-link');
}

async function run(
  action: () => Promise<ContractDetail | null | undefined>,
  successText: string,
  scope: ContractChangeScope,
) {
  try {
    let next: ContractDetail | null | undefined;
    try {
      next = await action();
    } catch (error) {
      // Multi-step saves can persist earlier writes even if a later write fails.
      void clearContractReads(queryClient, scope);
      void refreshDetailInBackground();
      throw error;
    }
    if (next) applyContractDetail(next, true);
    ElMessage.success(successText);
    void clearContractReads(queryClient, scope);
  } catch (error) {
    ElMessage.error(formatApiError(error, '操作失败'));
  }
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
  buyerOrgId.value = org.id;
  buyerOrgLabel.value = org.name;
}

function onEndUserContactCreated(contact: ContactDetail) {
  endUserSelection.invalidate();
  const orgId = primaryOrgIdFromContact(contact) ?? buyerOrgId.value ?? 0;
  endUserContactId.value = contact.id;
  endUserOrgId.value = orgId;
  endUserOrgLabel.value = formatEndUserContactLabel(contact);
}

function onPickBuyer(item: { id: number; value: string }) {
  buyerOrgId.value = item.id;
  buyerOrgLabel.value = item.value;
}

async function onPickEndUser(item: { contactId: number; value: string }) {
  try {
    await endUserSelection.resolve(
      () => getContact(item.contactId),
      (contact) => {
        const orgId = primaryOrgIdFromContact(contact);
        if (!orgId) {
          ElMessage.warning('该联系人没有任职机构，无法设为实际使用者');
          endUserOrgLabel.value = '';
          return;
        }
        endUserContactId.value = contact.id;
        endUserOrgId.value = orgId;
        endUserOrgLabel.value = item.value;
      },
    );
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
  opportunitySelection.invalidate();
  linkedOpportunityId.value = item.id;
  linkedOpportunityLabel.value = item.value;
}

function warrantyMonthsFromDates(): number {
  if (!warrantyStart.value || !warrantyEnd.value) return 0;
  const start = new Date(warrantyStart.value);
  const end = new Date(warrantyEnd.value);
  const months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  return Math.max(0, months);
}

function productItemsForSave() {
  const months = warrantyMonthsFromDates();
  return productRows.value.map((row, index) => {
    if (row.productId === null) {
      throw new Error(`第 ${index + 1} 行还没从产品库选择产品，请选好后再保存`);
    }
    const unitCents = Math.round(Number(row.unitPriceYuan || 0) * 100);
    const qty = row.quantity > 0 ? row.quantity : 1;
    return {
      seqNo: index + 1,
      productId: row.productId,
      brandSnapshot: row.brandSnapshot.trim(),
      modelSnapshot: row.modelSnapshot.trim(),
      description: row.description.trim() || `${row.brandSnapshot} ${row.modelSnapshot}`,
      quantity: qty,
      unitPriceCents: unitCents,
      warrantyMonths: months,
      warrantyStartRule: warrantyStart.value ? ('specified' as const) : ('installation' as const),
      specifiedWarrantyStartDate: warrantyStart.value || null,
    };
  });
}

async function persistProductRows(): Promise<ContractDetail | null> {
  const current = detail.value;
  if (!current || !canViewAmount.value) return current;
  if (productSavePromise) return productSavePromise;

  const currentContractId = current.id;
  const rowVersion = current.rowVersion;
  const save = putItems(currentContractId, productItemsForSave(), rowVersion).then((next) => {
    applyContractDetail(next, true);
    return next;
  });
  productSavePromise = save;
  try {
    return await save;
  } finally {
    if (productSavePromise === save) productSavePromise = null;
  }
}

async function persistDraft(): Promise<ContractDetail> {
  if (!detail.value) throw new Error('合同尚未加载');
  if (draftSavePromise) return draftSavePromise;

  const save = (async () => {
    if (productSavePromise) await productSavePromise;
    const current = detail.value;
    if (!current) throw new Error('合同尚未加载');
    const actualAmountCents = Math.round(Number(editActualAmountYuan.value) * 100);
    if (
      canViewActualAmount.value &&
      (!Number.isSafeInteger(actualAmountCents) || actualAmountCents < 0)
    ) {
      throw new Error('实际合同额必须是有效的非负金额');
    }
    let next = await patchContract(current.id, {
      title: editTitle.value.trim() || '未命名合同',
      paymentTerms: editPaymentTerms.value.trim() || null,

      ...(canViewAmount.value
        ? {
            amountCents: editAmountYuan.value.trim()
              ? Math.round(Number(editAmountYuan.value) * 100)
              : 0,
          }
        : {}),
      ...(canViewActualAmount.value ? { actualAmountCents } : {}),
      rowVersion: current.rowVersion,
    });
    let rowVersion = next.rowVersion;

    const parties = next.parties
      .filter((party) => !['buyer', 'end_user', 'seller'].includes(party.role))
      .map((party) => ({
        organizationUnitId: party.organizationUnitId,
        role: party.role,
        nameSnapshot: party.nameSnapshot,
        addressSnapshot: party.addressSnapshot,
        contactSnapshot: party.contactSnapshot,
      }));
    if (canViewBuyer.value && buyerOrgId.value) {
      const org = await getOrg(buyerOrgId.value);
      const name = org.path[org.path.length - 1] ?? buyerOrgLabel.value;
      parties.push({
        organizationUnitId: buyerOrgId.value,
        role: 'buyer',
        nameSnapshot: name,
        addressSnapshot: null,
        contactSnapshot: null,
      });
    }
    if (endUserOrgId.value) {
      const contact = endUserContactId.value ? await getContact(endUserContactId.value) : null;
      const org = await getOrg(endUserOrgId.value);
      const name =
        contact?.name ??
        org.path[org.path.length - 1] ??
        endUserOrgLabel.value.split(' — ')[0] ??
        '';
      // 未重新选择联系人时保留已存的联系方式快照，避免保存时被清空。
      const existingEndUser = next.parties.find((p) => p.role === 'end_user');
      parties.push({
        organizationUnitId: endUserOrgId.value,
        role: 'end_user',
        nameSnapshot: name,
        addressSnapshot: null,
        contactSnapshot: contact
          ? (contact.phone ?? contact.email ?? null)
          : (existingEndUser?.contactSnapshot ?? null),
      });
    }
    next = await putParties(current.id, parties, rowVersion);
    rowVersion = next.rowVersion;

    next = await putOpportunities(
      current.id,
      linkedOpportunityId.value ? [linkedOpportunityId.value] : [],
      rowVersion,
    );
    rowVersion = next.rowVersion;

    if (canViewAmount.value) {
      next = await putItems(current.id, productItemsForSave(), rowVersion);
    }
    return next;
  })();
  draftSavePromise = save;
  draftSaving.value = true;
  try {
    return await save;
  } finally {
    if (draftSavePromise === save) {
      draftSavePromise = null;
      draftSaving.value = false;
    }
  }
}

async function onSaveBasics() {
  await run(persistDraft, '已保存', 'draft');
}

async function onSaveActualAmount() {
  if (!detail.value) return;
  await run(
    async () => {
      const actualAmountCents = Math.round(Number(editActualAmountYuan.value) * 100);
      if (!Number.isSafeInteger(actualAmountCents) || actualAmountCents < 0) {
        throw new Error('实际合同额必须是有效的非负金额');
      }
      return patchContract(detail.value!.id, {
        actualAmountCents,
        rowVersion: detail.value!.rowVersion,
      });
    },
    '实际合同额已保存',
    'actual-amount',
  );
}

async function onSaveInvoice() {
  if (!detail.value || invoiceSaving.value) return;
  invoiceSaving.value = true;
  try {
    await run(
      () =>
        patchContract(detail.value!.id, {
          invoiceDate: invoiceDate.value || null,
          invoiceType: invoiceType.value || null,
          invoiceNumber: invoiceNumber.value.trim() || null,
          rowVersion: detail.value!.rowVersion,
        }),
      '发票信息已保存',
      'invoice',
    );
  } finally {
    invoiceSaving.value = false;
  }
}

async function onUpdateWarranty() {
  if (!detail.value || warrantySaving.value) return;
  warrantySaving.value = true;
  try {
    await run(
      () =>
        updateWarranty(detail.value!.id, {
          warrantyStart: warrantyStart.value || null,
          warrantyEnd: warrantyEnd.value || null,
          rowVersion: detail.value!.rowVersion,
        }),
      '质保信息已更新',
      'warranty',
    );
  } finally {
    warrantySaving.value = false;
  }
}

async function ensureDefaultInstallment(): Promise<number> {
  if (!detail.value) throw new Error('no contract');
  const feed = await ensureDefaultInstallmentPlan(detail.value.id);
  installments.value = feed.items;
  const active = feed.items.filter((item) => !item.cancelledAt);
  // 重试前服务端可能已入账成功（首次请求超时），此时没有未收金额的期次；
  // 仍返回一个期次，让幂等键得以重放而不是在这里直接失败。
  const target = active.find((item) => item.outstandingCents > 0) ?? active[0];
  if (!target) throw new Error('无法生成回款计划');
  return target.id;
}

async function onRegisterReceipt(payload: {
  installmentId?: number;
  amountYuan: string;
  method: PaymentMethod;
  receivedDate: string;
  idempotencyKey: string;
}) {
  if (!detail.value || receiptSaving.value) return;
  const amountCents = Math.round(Number(payload.amountYuan) * 100);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    receiptError.value = '请填写有效到款金额';
    return;
  }
  receiptSaving.value = true;
  receiptError.value = '';
  try {
    const installmentId = payload.installmentId || (await ensureDefaultInstallment());
    await createReceipt(installmentId, {
      receivedDate: payload.receivedDate || undefined,
      amountCents,
      method: payload.method,
      idempotencyKey: payload.idempotencyKey,
    });
    paymentSectionRef.value?.closeDialog();
    ElMessage.success('到款已登记');
    void clearContractReads(queryClient, 'receipt');
    void refreshDetailInBackground();
    void loadReceipts();
  } catch (error) {
    void refreshDetailInBackground();
    void loadReceipts();
    receiptError.value = formatApiError(error, '登记失败');
  } finally {
    receiptSaving.value = false;
  }
}

async function promptInput(
  title: string,
  pattern?: RegExp,
  message?: string,
): Promise<string | null> {
  const { value } = await ElMessageBox.prompt(message ?? '请输入：', title, {
    confirmButtonText: '确定',
    cancelButtonText: '取消',
    ...(pattern ? { inputPattern: pattern, inputErrorMessage: '格式不正确' } : {}),
  });
  return value;
}

function openSignDialog() {
  signDate.value = todayInShanghai();
  signDialogOpen.value = true;
}

async function onSign(newSignDate: string | null) {
  if (!detail.value || signing.value) return;
  if (!newSignDate) {
    ElMessage.warning('请选择签署日期');
    return;
  }
  signing.value = true;
  try {
    // 产品明细在本地编辑，签署前必须先提交，并使用最新版本号。
    // 不顺带覆盖合同方、关联商机等其他编辑区，避免签署动作改写未编辑的关联数据。
    if (draftSavePromise) await draftSavePromise;
    const withProducts = await persistProductRows();
    if (!withProducts) return;
    const signed = await signContract(withProducts.id, {
      signDate: newSignDate,
      markLinkedOpportunitiesWon: true,
      rowVersion: withProducts.rowVersion,
    });
    signDialogOpen.value = false;
    applyContractDetail(signed, true);
    ElMessage.success('已签署');
    void clearContractReads(queryClient, 'sign');
  } catch (error) {
    void refreshDetailInBackground();
    ElMessage.error(formatApiError(error, '操作失败'));
  } finally {
    signing.value = false;
  }
}

async function onStart() {
  if (!detail.value) return;
  await run(
    () => startPerformance(detail.value!.id, detail.value!.rowVersion),
    '已开始执行',
    'start',
  );
}

async function onComplete() {
  if (!detail.value || completionChecking.value) return;
  completionChecking.value = true;
  try {
    completionCheck.value = await getContractCompletionCheck(detail.value.id);
    completionNote.value = '';
    completionOverride.value = false;
    completionCheckOpen.value = true;
  } catch (error) {
    ElMessage.error(formatApiError(error, '无法检查合同填写情况'));
  } finally {
    completionChecking.value = false;
  }
}

async function confirmCompletion(payload?: { note: string; override: boolean }) {
  if (!detail.value || !completionCheck.value || completionSaving.value) return;
  const { payment, rowVersion } = completionCheck.value;
  const note = (payload ? payload.note : completionNote.value).trim();
  const override = payload ? payload.override : completionOverride.value;
  if (!payment.settled) {
    if (!auth.isAdmin) {
      ElMessage.error('到款还没达到合同金额，暂不能完成。请先登记剩余到款。');
      return;
    }
    if (!override) {
      ElMessage.warning('请确认以管理员身份提前完成');
      return;
    }
    if (!note) {
      ElMessage.warning('提前完成必须填写说明');
      return;
    }
  }
  completionSaving.value = true;
  try {
    const completed = await completeContract(detail.value.id, {
      rowVersion,
      completionNote: note || undefined,
      ...(payment.settled ? {} : { overrideUnmetConditions: true }),
    });
    completionCheckOpen.value = false;
    applyContractDetail(completed, true);
    ElMessage.success('已完成');
    void clearContractReads(queryClient, 'complete');
  } catch (error) {
    ElMessage.error(formatApiError(error, '完成合同失败，请重新检查后再试'));
  } finally {
    completionSaving.value = false;
  }
}

async function onCancel() {
  if (!detail.value) return;
  const reason = await promptInput('作废原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  await run(
    async () => {
      try {
        return await cancelContract(detail.value!.id, {
          rowVersion: detail.value!.rowVersion,
          reason,
        });
      } catch (error) {
        const code = error instanceof ApiClientError ? error.envelope.error.code : '';
        if (!auth.isAdmin || code !== 'CONTRACT_HAS_EFFECTIVE_RECEIPTS') throw error;
        await ElMessageBox.confirm(
          '该合同已有有效到款。继续作废不会删除财务记录，确认以管理员身份强制作废？',
          '高风险操作确认',
          { type: 'warning', confirmButtonText: '确认强制作废' },
        );
        return cancelContract(detail.value!.id, {
          rowVersion: detail.value!.rowVersion,
          reason,
          forceWithOutstandingFinancialRecords: true,
        });
      }
    },
    '已作废',
    'cancel',
  );
}

async function onArchive() {
  if (!detail.value) return;
  const reason = await promptInput('归档原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  try {
    const archived = await archiveContract(detail.value.id, detail.value.rowVersion, reason);
    applyContractDetail(archived, true);
    ElMessage.success('已归档');
    void clearContractReads(queryClient, 'archive');
  } catch (error) {
    ElMessage.error(formatApiError(error, '归档失败'));
  }
}

async function onRestore() {
  if (!detail.value) return;
  const reason = await promptInput('恢复原因：', /.+/, '必须填写原因');
  if (reason === null) return;
  try {
    const restored = await restoreContract(detail.value.id, detail.value.rowVersion, reason);
    applyContractDetail(restored, true);
    ElMessage.success('已恢复');
    void clearContractReads(queryClient, 'archive');
  } catch (error) {
    ElMessage.error(formatApiError(error, '恢复失败'));
  }
}

const canArchiveContract = computed(
  () => canArchive.value && detail.value && !detail.value.archivedAt,
);

const isEditable = computed(
  () =>
    canEdit.value && detail.value && !detail.value.archivedAt && detail.value.status === 'draft',
);
const isActualAmountEditable = computed(
  () =>
    canViewActualAmount.value &&
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status),
);
const isProductEditable = computed(() => Boolean(isEditable.value && canViewAmount.value));
const canUpdateInvoice = computed(() =>
  Boolean(
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status),
  ),
);
const canUpdateWarranty = computed(() =>
  Boolean(
    canEdit.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status) &&
    detail.value.items.length > 0,
  ),
);
const canCreateShipment = computed(() =>
  Boolean(
    auth.canEdit('delivery') &&
    detail.value &&
    !detail.value.archivedAt &&
    ['signed', 'performing'].includes(detail.value.status),
  ),
);
// 物流与收件信息属于事后可更正的事实记录，合同完成后仍允许改；具体单据能否编辑由面板按状态判断。
const canEditShipment = computed(() =>
  Boolean(auth.canEdit('delivery') && detail.value && !detail.value.archivedAt),
);
const canRegisterPayment = computed(() =>
  Boolean(
    canEditPayment.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled'].includes(detail.value.status) &&
    // 未收金额对无合同金额权限的角色会被脱敏为 0，此时仍须可见；
    // 超收由服务端在登记时拦截。
    (canViewAmount.value ? detail.value.derived.outstandingCents > 0 : true),
  ),
);
const canEditAssetSerials = computed(() =>
  Boolean(
    canEditAsset.value &&
    detail.value &&
    !detail.value.archivedAt &&
    !['completed', 'cancelled', 'draft'].includes(detail.value.status),
  ),
);
const canCreateContractService = computed(
  () => canEditService.value && contractAssetCount.value > 0 && !detail.value?.archivedAt,
);

function onContractServiceCreated() {
  ElMessage.success('售后服务已创建');
  void clearContractReads(queryClient, 'service-case');
  void loadContractServiceCases();
}
const statusTagType = computed<'success' | 'warning' | 'info' | 'primary' | 'danger'>(() => {
  switch (detail.value?.status) {
    case 'completed':
      return 'success';
    case 'performing':
      return 'primary';
    case 'signed':
      return 'warning';
    case 'cancelled':
      return 'danger';
    default:
      return 'info';
  }
});
onUnmounted(() => {
  pageActive = false;
  backgroundRefreshToken += 1;
  opportunityToken += 1;
  paymentToken += 1;
  serviceToken += 1;
});
</script>

<template>
  <div v-loading="detailPending" class="contract-detail-page">
    <div v-if="notFound" class="page-state">
      <el-empty description="找不到这份合同，可能已归档或链接失效。请返回合同列表。" />
      <el-button @click="router.back()">返回合同列表</el-button>
    </div>
    <div v-else-if="forbiddenEmpty" class="page-state">
      <el-empty description="暂无" />
    </div>
    <div v-else-if="errorMessage" class="page-state">
      <el-alert :title="errorMessage" type="error" :closable="false" show-icon />
      <el-button @click="refetchDetail()">重新加载</el-button>
    </div>

    <template v-else-if="detail">
      <header class="contract-hero">
        <div class="contract-hero__identity">
          <div class="contract-hero__title-row">
            <h1>合同 {{ detail.contractNo }}</h1>
            <el-tag :type="statusTagType" effect="light">
              {{ STATUS_LABELS[detail.status] ?? detail.status }}
            </el-tag>
            <el-tag v-if="detail.archivedAt" type="info" effect="plain">已归档</el-tag>
          </div>
          <p>{{ editTitle || '未命名合同' }}</p>
        </div>

        <div class="header-actions">
          <template v-if="!detail.archivedAt">
            <template v-if="canEdit">
              <el-button
                v-if="detail.status === 'draft'"
                type="primary"
                :loading="draftSaving || signing"
                :disabled="draftSaving"
                @click="openSignDialog"
              >
                <el-icon><CircleCheck /></el-icon>签署
              </el-button>
              <el-button v-if="detail.status === 'signed'" type="primary" @click="onStart">
                开始执行
              </el-button>
              <el-button
                v-if="detail.status === 'performing' && canViewPaymentStatus"
                type="primary"
                plain
                :loading="completionChecking"
                @click="onComplete"
              >
                完成
              </el-button>
              <el-button
                v-if="!['completed', 'cancelled'].includes(detail.status)"
                type="danger"
                plain
                @click="onCancel"
              >
                作废
              </el-button>
            </template>
            <el-button v-if="canArchiveContract" plain @click="onArchive">
              <el-icon><FolderOpened /></el-icon>归档
            </el-button>
          </template>
          <el-button v-else-if="canArchive" @click="onRestore">恢复</el-button>
          <el-button @click="router.back()"
            ><el-icon><ArrowLeft /></el-icon>返回</el-button
          >
        </div>
      </header>

      <div v-if="detail.warnings.length" class="warning-stack">
        <el-alert
          v-for="(warning, index) in detail.warnings"
          :key="index"
          :title="warning"
          type="warning"
          :closable="false"
          show-icon
        />
      </div>

      <el-alert
        v-if="backgroundRefreshError"
        :title="backgroundRefreshError"
        type="warning"
        :closable="false"
        show-icon
        class="background-refresh-alert"
      >
        <el-button link type="primary" size="small" @click="retryBackgroundRefresh"
          >重试刷新</el-button
        >
      </el-alert>

      <ContractSummaryCards
        :amount-cents="detail.amountCents"
        :received-total-cents="detail.derived.receivedTotalCents"
        :outstanding-cents="detail.derived.outstandingCents"
        :warranty-end="warrantyEnd"
        :can-view-amount="canViewAmount"
        :can-view-payment-status="canViewPaymentStatus"
      />

      <ContractMarginPanel
        v-if="canViewActualAmount && auth.canView('procurement')"
        :contract-id="detail.id"
      />

      <nav class="section-nav" aria-label="合同详情分区">
        <button :class="{ active: activeSection === 'basic' }" @click="scrollToSection('basic')">
          基本信息
        </button>
        <button
          :class="{ active: activeSection === 'products' }"
          @click="scrollToSection('products')"
        >
          产品明细
        </button>
        <button
          v-if="canViewPayment"
          :class="{ active: activeSection === 'payments' }"
          @click="scrollToSection('payments')"
        >
          收款记录
        </button>
        <button
          :class="{ active: activeSection === 'shipments' }"
          @click="scrollToSection('shipments')"
        >
          发货与质保
        </button>
        <button
          v-if="canViewService"
          :class="{ active: activeSection === 'service' }"
          @click="scrollToSection('service')"
        >
          售后服务
        </button>
      </nav>

      <main class="detail-columns">
        <div class="detail-column">
          <section id="contract-basic" class="detail-panel basic-panel">
            <div class="panel-heading">
              <div>
                <span class="panel-heading__icon"><Document /></span>
                <h2>基本信息</h2>
              </div>
              <span v-if="isEditable" class="panel-heading__note">草稿可编辑</span>
            </div>

            <el-form label-position="top" class="basic-information-grid">
              <div class="info-group info-group--subject">
                <div class="info-group__grid">
                  <el-form-item label="合同主题" class="span-2">
                    <el-input v-if="isEditable" v-model="editTitle" placeholder="可空" />
                    <div v-else class="static-field static-field--read-only">
                      {{ editTitle || '未填写' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="状态">
                    <div class="static-field">
                      <el-tag :type="statusTagType" effect="light" size="small">
                        {{ STATUS_LABELS[detail.status] ?? detail.status }}
                      </el-tag>
                    </div>
                  </el-form-item>
                  <el-form-item label="签约日期">
                    <div class="static-field">
                      {{ detail.signDate ? displayDate(detail.signDate) : '未签署' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="关联销售机会" class="span-2">
                    <el-autocomplete
                      v-if="isEditable"
                      v-model="linkedOpportunityLabel"
                      v-bind="opportunitySelection.events"
                      :fetch-suggestions="searchOpportunity"
                      placeholder="搜索销售机会主题（可空）"
                      :disabled="!isEditable"
                      clearable
                      @select="onPickOpportunity"
                    />
                    <div v-else class="static-field static-field--read-only">
                      <template v-if="linkedOpportunityLoading">读取中…</template>
                      <template v-else-if="linkedOpportunityError">
                        <span class="field-error">{{ linkedOpportunityError }}</span>
                        <el-button
                          link
                          type="primary"
                          size="small"
                          @click="resolveLinkedOpportunity()"
                          >重试</el-button
                        >
                      </template>
                      <template v-else>{{ linkedOpportunityLabel || '未关联' }}</template>
                    </div>
                    <div v-if="isEditable && linkedOpportunityLoading">关联名称读取中…</div>
                    <div v-else-if="isEditable && linkedOpportunityError" class="field-error">
                      {{ linkedOpportunityError }}
                      <el-button
                        link
                        type="primary"
                        size="small"
                        @click="resolveLinkedOpportunity()"
                        >重试</el-button
                      >
                    </div>
                  </el-form-item>
                </div>
              </div>

              <div class="info-group info-group--party">
                <div class="info-group__grid info-group__grid--party">
                  <el-form-item v-if="canViewBuyer" label="合同甲方（机构）" class="span-2">
                    <div v-if="isEditable" style="display: flex; gap: 8px; width: 100%">
                      <el-autocomplete
                        v-model="buyerOrgLabel"
                        v-bind="buyerSelection.events"
                        :fetch-suggestions="fetchOrganizationSuggestions"
                        placeholder="搜索机构名称"
                        :disabled="!isEditable"
                        clearable
                        style="flex: 1"
                        @select="onPickBuyer"
                      />
                      <el-button link type="primary" @click="quickBuyerOrgOpen = true"
                        >新建机构</el-button
                      >
                    </div>
                    <div v-else class="static-field static-field--read-only">
                      {{ buyerOrgLabel || '未填写' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="实际使用者" class="span-2 end-user-field">
                    <div v-if="isEditable" style="display: flex; gap: 8px; width: 100%">
                      <el-autocomplete
                        v-model="endUserOrgLabel"
                        v-bind="endUserSelection.events"
                        :fetch-suggestions="searchEndUserContact"
                        placeholder="搜索联系人姓名（可空）"
                        :disabled="!isEditable"
                        clearable
                        style="flex: 1"
                        @select="onPickEndUser"
                      />
                      <el-button link type="primary" @click="quickEndUserOpen = true"
                        >新建联系人</el-button
                      >
                    </div>
                    <div v-else class="static-field static-field--read-only">
                      {{ endUserOrgLabel || '未填写' }}
                    </div>
                    <el-button
                      v-if="endUserContactId && canViewContacts"
                      link
                      type="primary"
                      size="small"
                      @click="openContact(endUserContactId)"
                      >查看联系人</el-button
                    >
                  </el-form-item>
                  <el-form-item v-if="canViewAmount" label="合同金额">
                    <el-input v-if="isEditable" v-model="editAmountYuan" placeholder="可空">
                      <template #append>元</template>
                    </el-input>
                    <div v-else class="static-field static-field--read-only amount-field">
                      {{ yuan(detail.amountCents) }} 元
                    </div>
                  </el-form-item>
                  <el-form-item v-if="canViewActualAmount" label="实际合同额">
                    <el-input
                      v-if="isActualAmountEditable"
                      v-model="editActualAmountYuan"
                      placeholder="默认与合同金额一致"
                    >
                      <template #append>元</template>
                    </el-input>
                    <div v-else class="static-field static-field--read-only amount-field">
                      {{ yuan(detail.actualAmountCents) }} 元
                    </div>
                  </el-form-item>
                  <el-form-item label="付款条件及其他" class="span-2">
                    <el-input
                      v-if="isEditable"
                      v-model="editPaymentTerms"
                      type="textarea"
                      :rows="2"
                      maxlength="2000"
                    />
                    <div v-else class="static-field static-field--read-only">
                      {{ detail.paymentTerms || '未填写' }}
                    </div>
                  </el-form-item>
                  <el-form-item label="币种" class="span-2">
                    <div class="static-field static-field--currency">人民币（CNY）</div>
                  </el-form-item>
                </div>
              </div>
            </el-form>
            <div v-if="isEditable" class="panel-actions">
              <el-button type="primary" size="small" :loading="draftSaving" @click="onSaveBasics"
                >保存基本信息与产品</el-button
              >
            </div>
            <div v-else-if="isActualAmountEditable" class="panel-actions">
              <el-button type="primary" size="small" @click="onSaveActualAmount">
                保存实际合同额
              </el-button>
            </div>
          </section>

          <ContractProductSection
            v-model="productRows"
            :contract="detail"
            :is-editable="isProductEditable"
            :can-view-amount="canViewAmount"
            :can-edit-contract="canEdit"
            :can-view-asset="canViewAsset"
            :can-edit-asset="canEditAssetSerials"
            @update:asset-count="contractAssetCount = $event"
            @linked="onItemLinked"
            @delivery-date-updated="applyContractDetail($event, false)"
          />

          <ContractPaymentSection
            v-if="canViewPayment && detail"
            ref="paymentSectionRef"
            :amount-cents="detail.amountCents"
            :received-total-cents="detail.derived.receivedTotalCents"
            :outstanding-cents="detail.derived.outstandingCents"
            :receipts="receipts"
            :payable-installments="payableInstallments"
            :can-register="canRegisterPayment"
            :saving="receiptSaving"
            :error="receiptError"
            :loading="paymentLoading"
            :load-error="paymentError"
            @register="onRegisterReceipt"
            @retry="loadReceipts"
          />
        </div>

        <div class="detail-column detail-column--secondary">
          <section id="contract-shipments" class="detail-panel delivery-card">
            <div class="delivery-meta-grid">
              <ContractShipmentPanel
                :model-value="shipmentRows"
                :contract-id="detail.id"
                :contract-label="`${detail.contractNo} · ${detail.title || '未填写主题'}`"
                :contract-status="detail.status"
                :parties="detail.parties"
                :can-create="canCreateShipment"
                :can-edit="canEditShipment"
                @created="onShipmentCreated"
                @updated="onShipmentUpdated"
              />

              <div class="contract-meta-column">
                <section class="invoice-pane" aria-labelledby="invoice-heading">
                  <div class="pane-heading">
                    <div>
                      <span class="pane-heading__icon"><Document /></span>
                      <h2 id="invoice-heading">发票信息</h2>
                    </div>
                  </div>
                  <el-form
                    v-if="canUpdateInvoice"
                    label-position="top"
                    class="invoice-form"
                    :disabled="invoiceSaving"
                    @submit.prevent="onSaveInvoice"
                  >
                    <el-form-item label="开票时间">
                      <el-date-picker
                        v-model="invoiceDate"
                        type="date"
                        format="YYYY/MM/DD"
                        value-format="YYYY-MM-DD"
                        placeholder="选择日期（选填）"
                        popper-class="rd-date-popper"
                        class="date-control"
                      />
                    </el-form-item>
                    <el-form-item label="发票类型">
                      <el-select v-model="invoiceType" placeholder="请选择（选填）" clearable>
                        <el-option
                          v-for="type in CONTRACT_INVOICE_TYPES"
                          :key="type"
                          :label="CONTRACT_INVOICE_TYPE_LABELS[type]"
                          :value="type"
                        />
                      </el-select>
                    </el-form-item>
                    <el-form-item label="发票号">
                      <el-input
                        v-model="invoiceNumber"
                        placeholder="填写发票号（选填）"
                        :maxlength="100"
                        clearable
                      />
                    </el-form-item>
                    <div class="invoice-actions">
                      <el-button
                        native-type="submit"
                        size="small"
                        type="primary"
                        :loading="invoiceSaving"
                        :disabled="invoiceSaving"
                        >保存发票信息</el-button
                      >
                    </div>
                  </el-form>
                  <dl v-else class="invoice-details">
                    <div>
                      <dt>开票时间</dt>
                      <dd>{{ displayDate(detail.invoiceDate) }}</dd>
                    </div>
                    <div>
                      <dt>发票类型</dt>
                      <dd>{{ labelOf(CONTRACT_INVOICE_TYPE_LABELS, detail.invoiceType) }}</dd>
                    </div>
                    <div>
                      <dt>发票号</dt>
                      <dd>{{ detail.invoiceNumber || '—' }}</dd>
                    </div>
                  </dl>
                </section>
                <ContractWarrantyForm
                  v-if="hasShipmentInfo"
                  v-model:warranty-start="warrantyStart"
                  v-model:warranty-end="warrantyEnd"
                  :can-update="canUpdateWarranty"
                  :saving="warrantySaving"
                  @save="onUpdateWarranty"
                />
              </div>
            </div>
          </section>

          <section v-if="canViewService" id="contract-service" class="detail-panel service-card">
            <div class="panel-heading service-card__heading">
              <div>
                <span class="panel-heading__icon panel-heading__icon--service"><Headset /></span>
                <h2>售后服务</h2>
                <span class="service-card__count">共 {{ serviceCaseTotal }} 条</span>
              </div>
              <div class="service-card__actions">
                <el-button
                  v-if="canEditService"
                  size="small"
                  type="primary"
                  :disabled="!canCreateContractService"
                  :title="
                    canCreateContractService ? '发起售后服务' : '合同签署并生成设备后可发起售后'
                  "
                  @click="serviceCreateOpen = true"
                >
                  发起售后
                </el-button>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="
                    router.push({
                      path: '/service-cases',
                      query: { contractId: String(detail.id) },
                    })
                  "
                >
                  查看全部
                </el-button>
              </div>
            </div>
            <el-skeleton
              v-if="serviceCaseLoading"
              :rows="3"
              animated
              class="service-card__loading"
            />
            <el-alert
              v-else-if="serviceCaseError"
              :title="serviceCaseError"
              type="error"
              :closable="false"
              show-icon
            >
              <el-button link type="primary" size="small" @click="loadContractServiceCases"
                >重试</el-button
              >
            </el-alert>
            <div v-else-if="serviceCases.length" class="service-case-list">
              <button
                v-for="item in serviceCases"
                :key="item.id"
                type="button"
                class="service-case-row"
                @click="router.push(`/service-cases/${item.id}`)"
              >
                <span class="service-case-row__main">
                  <strong>{{ item.caseNo }} · {{ item.subject }}</strong>
                  <span>
                    {{ labelOf(SERVICE_CASE_TYPE_LABELS, item.type) }} ·
                    {{ serviceCaseMethodLabel(item.isOnline) }} · {{ item.assets.length }} 台设备
                  </span>
                </span>
                <span class="service-case-row__side">
                  <span>{{ serviceScheduledAt(item.scheduledAt) }}</span>
                  <el-tag size="small" effect="plain">
                    {{ labelOf(SERVICE_STATUS_LABELS, item.status) }}
                  </el-tag>
                </span>
              </button>
            </div>
            <p v-else class="empty-copy service-card__empty">
              暂无售后记录，可从本合同直接发起服务
            </p>
          </section>

          <EntityTimeline
            v-if="detail"
            entity-type="contract"
            :entity-id="detail.id"
            title="相关动态"
            :exclude-event-types="['contract_receipt']"
            empty-text="暂无审计或状态变更记录"
          />
        </div>
      </main>
    </template>

    <ServiceCaseCreateDialog
      v-model="serviceCreateOpen"
      :initial-contract-id="detail?.id"
      @created="onContractServiceCreated"
    />

    <ContractCompletionDialog
      v-model="completionCheckOpen"
      :completion-check="completionCheck"
      :completion-saving="completionSaving"
      :is-admin="auth.isAdmin"
      @confirm="confirmCompletion"
    />

    <ContractSignDialog
      v-model="signDialogOpen"
      :initial-date="signDate"
      :loading="signing"
      @confirm="onSign"
    />

    <OrgQuickCreateDialog
      v-model="quickBuyerOrgOpen"
      context="合同甲方"
      :initial-name="buyerOrgLabel"
      @created="onBuyerOrgCreated"
    />

    <ContactQuickCreateDialog
      v-model="quickEndUserOpen"
      context="合同实际使用者"
      :initial-name="endUserOrgLabel"
      :default-org-id="buyerOrgId || undefined"
      :default-org-label="buyerOrgLabel || undefined"
      @created="onEndUserContactCreated"
    />
  </div>
</template>

<style scoped>
.contract-detail-page {
  min-height: 360px;
  color: var(--rd-ink);
}

.page-state {
  display: grid;
  place-items: center;
  padding: 48px 20px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
}

.contract-hero {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 24px;
  padding: 0 0 12px;
}

.contract-hero__identity {
  min-width: 0;
}

.contract-hero__title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.contract-hero h1 {
  margin: 0;
  color: #101c31;
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.025em;
}

.contract-hero p {
  margin: 4px 0 0;
  overflow: hidden;
  color: var(--rd-muted);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.header-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.warning-stack {
  display: grid;
  gap: 8px;
  margin-bottom: 14px;
}

.section-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-bottom: 10px;
  overflow-x: auto;
  border-bottom: 1px solid var(--rd-line);
  scrollbar-width: none;
}

.section-nav::-webkit-scrollbar {
  display: none;
}

.section-nav button {
  position: relative;
  flex: 0 0 auto;
  padding: 8px 16px 9px;
  border: 0;
  background: transparent;
  color: var(--rd-ink-soft);
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
}

.section-nav button::after {
  position: absolute;
  right: 12px;
  bottom: -1px;
  left: 12px;
  height: 2px;
  border-radius: 2px 2px 0 0;
  background: transparent;
  content: '';
}

.section-nav button:hover,
.section-nav button.active {
  color: var(--rd-accent);
}

.section-nav button.active::after {
  background: var(--rd-accent);
}

.detail-columns {
  display: grid;
  grid-template-columns: minmax(0, 0.96fr) minmax(0, 1.04fr);
  gap: 10px;
  align-items: start;
}

.detail-column {
  display: grid;
  min-width: 0;
  gap: 10px;
}

.detail-panel {
  min-width: 0;
  scroll-margin-top: 16px;
  overflow: hidden;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  background: var(--rd-paper-raised);
  box-shadow: var(--rd-shadow-sm);
}

.panel-heading {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.panel-heading > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.panel-heading__icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: var(--rd-accent-soft);
  color: var(--rd-accent);
}

.panel-heading__icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.panel-heading h2,
.pane-heading h2 {
  margin: 0;
  color: var(--rd-ink);
  font-size: 14px;
  font-weight: 680;
}

.panel-heading__note {
  color: var(--rd-muted);
  font-size: 12px;
  white-space: nowrap;
}

.basic-information-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.9fr) minmax(0, 1.1fr);
  gap: 12px;
  padding: 14px 10px 16px;
}

.info-group {
  min-width: 0;
  min-height: 236px;
  padding: 17px 15px 18px;
  border: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
  border-radius: 7px;
  background: #fcfdff;
}

.info-group--party {
  border-color: #d7e4f7;
  background: #f9fbff;
}

.info-group__grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px 18px;
}

.info-group__grid .span-2 {
  grid-column: span 2;
}

.basic-information-grid :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 13px;
}

.basic-information-grid :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}

.basic-information-grid :deep(.el-form-item__label) {
  margin-bottom: 6px;
  color: #5a6880;
  font-size: 12px;
  font-weight: 600;
  line-height: 18px;
}

.basic-information-grid :deep(.el-autocomplete),
.basic-information-grid :deep(.el-input) {
  width: 100%;
}

.static-field {
  display: flex;
  width: 100%;
  min-height: 30px;
  align-items: center;
  color: var(--rd-ink-soft);
  font-size: 14px;
}

.static-field--currency {
  padding: 0 10px;
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius);
  background: var(--rd-void);
}

.static-field--read-only {
  min-height: 30px;
  padding: 2px 0 5px;
  color: #1f2f48;
  font-weight: 520;
  line-height: 1.65;
}

.amount-field {
  color: #15243c;
  font-weight: 650;
}

.end-user-field :deep(.el-form-item__content) {
  flex-wrap: nowrap;
}

.end-user-field .el-button {
  flex: 0 0 auto;
  margin-left: 6px;
}

.detail-table {
  width: 100%;
}

.detail-table :deep(th.el-table__cell) {
  height: 36px;
  color: #42516a;
  font-size: 12px;
  font-weight: 650;
}

.detail-table :deep(td.el-table__cell) {
  height: 36px;
  color: #33435c;
  font-size: 12px;
}

.panel-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding: 8px 12px;
  border-top: 1px solid color-mix(in srgb, var(--rd-line) 62%, #fff);
  background: #fbfcfe;
}

.empty-copy {
  margin: 0;
  padding: 16px;
  color: var(--rd-muted);
  font-size: 12px;
  text-align: center;
}

.delivery-card {
  overflow: hidden;
}

.delivery-meta-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(220px, 0.75fr);
}

.delivery-pane,
.contract-meta-column {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.contract-meta-column {
  border-left: 1px solid var(--rd-line);
  background: #fcfdff;
}

.invoice-pane {
  border-bottom: 1px solid var(--rd-line);
}

.invoice-pane .pane-heading h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}

.invoice-form,
.invoice-details {
  display: grid;
  gap: 0;
  margin: 0;
  padding: 10px 14px;
}

.invoice-form :deep(.el-form-item) {
  min-width: 0;
  margin-bottom: 7px;
}

.invoice-form :deep(.el-form-item__label),
.invoice-details dt {
  margin-bottom: 3px;
  color: var(--rd-muted);
  font-size: 12px;
  line-height: 18px;
}

.invoice-details {
  gap: 12px;
}

.invoice-details dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--rd-ink);
  font-size: 13px;
}

.invoice-actions {
  display: flex;
  justify-content: flex-end;
  padding-top: 3px;
}

.pane-heading {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-bottom: 1px solid color-mix(in srgb, var(--rd-line) 72%, #fff);
}

.pane-heading > div {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 9px;
}

.pane-heading__icon {
  display: grid;
  flex: 0 0 24px;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 6px;
  background: #e9f2ff;
  color: var(--rd-accent);
}

.pane-heading__icon :deep(svg) {
  width: 15px;
  height: 15px;
}

.service-card__heading {
  align-items: center;
}

.panel-heading__icon--service {
  background: #e8f7f1;
  color: #11845b;
}

.service-card__count {
  color: var(--rd-muted);
  font-size: 12px;
}

.service-card__actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.service-card__loading {
  padding: 14px;
}

.service-case-list {
  display: grid;
}

.service-case-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  width: 100%;
  padding: 12px 14px;
  border: 0;
  border-bottom: 1px solid var(--rd-line);
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.service-case-row:last-child {
  border-bottom: 0;
}

.service-case-row:hover {
  background: color-mix(in srgb, var(--rd-accent) 4%, #fff);
}

.service-case-row__main,
.service-case-row__side {
  display: grid;
  gap: 4px;
}

.service-case-row__main {
  min-width: 0;
}

.service-case-row__main strong {
  overflow: hidden;
  color: var(--rd-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.service-case-row__main span,
.service-case-row__side > span {
  color: var(--rd-muted);
  font-size: 12px;
}

.service-case-row__side {
  flex: 0 0 auto;
  justify-items: end;
}

.service-card__empty {
  padding: 22px 14px;
}

.date-control {
  width: 100% !important;
}

.date-dialog-note {
  margin: -2px 0 18px;
  color: var(--rd-muted);
  font-size: 13px;
  line-height: 1.6;
}

.completion-check-list {
  display: grid;
  gap: 7px;
  max-height: 230px;
  margin: 14px 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.completion-check-list li {
  position: relative;
  padding: 8px 10px 8px 27px;
  border: 1px solid #f1dfba;
  border-radius: var(--rd-radius);
  background: #fffaf0;
  color: #73531c;
  font-size: 13px;
  line-height: 1.5;
}

.completion-check-list li::before {
  position: absolute;
  top: 10px;
  left: 11px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d28a11;
  content: '';
}

.completion-check-complete {
  margin: 14px 0;
  color: #197348;
  font-size: 13px;
}

.completion-payment-warning {
  margin: 14px 0 0;
}

.completion-check-form {
  margin-top: 14px;
}

.completion-check-form :deep(.el-form-item) {
  margin-bottom: 10px;
}
.mt {
  margin-top: 8px;
}

.receipt-error {
  margin-bottom: 12px;
}

@media (max-width: 1280px) {
  .detail-columns {
    grid-template-columns: 1fr;
  }

  .detail-column--secondary {
    grid-row: auto;
  }
}

@media (max-width: 760px) {
  .contract-hero {
    align-items: flex-start;
    flex-direction: column;
  }

  .header-actions {
    width: 100%;
    justify-content: flex-start;
  }

  .basic-information-grid {
    grid-template-columns: 1fr;
  }

  .info-group {
    min-height: 0;
  }

  .delivery-meta-grid {
    grid-template-columns: 1fr;
  }

  .contract-meta-column {
    border-top: 1px solid var(--rd-line);
    border-left: 0;
  }
}

@media (max-width: 520px) {
  .contract-hero h1 {
    font-size: 18px;
  }

  .section-nav button {
    padding-right: 12px;
    padding-left: 12px;
  }

  .basic-information-grid {
    padding: 10px;
  }

  .info-group__grid,
  .shipment-form {
    grid-template-columns: 1fr;
  }

  .info-group__grid .span-2,
  .shipment-form .span-2 {
    grid-column: auto;
  }
}
</style>

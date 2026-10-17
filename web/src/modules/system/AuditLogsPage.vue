<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import {
  Calendar,
  CopyDocument,
  MoreFilled,
  Document,
  Monitor,
  OfficeBuilding,
  User,
  UserFilled,
  Goods,
  ShoppingCart,
  Van,
  Service,
  TrendCharts,
  Box,
  Shop,
} from '@element-plus/icons-vue';
import type {
  AuditLogDetail,
  AuditLogPublic,
  AuditUndoPreview,
  AuditUndoResult,
  ContractUndoRequest,
  ContractUndoResult,
  DeliveryUndoResult,
  GoodsReceiptUndoResult,
} from '@ruiding/shared';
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
  CONTRACT_STATUS_LABELS,
  DELIVERY_ORDER_STATUS_LABELS,
  GOODS_RECEIPT_STATUS_LABELS,
  beijingCalendarDate,
  beijingDayStartUtc,
  beijingDayEndExclusiveUtc,
} from '@ruiding/shared';
import {
  getAuditLogDetail,
  getRelatedAuditLogs,
  listAuditLogs,
  previewAuditUndo,
  executeAuditUndo,
} from '../../api/foundation';
import { listAccountOptions, type AccountOption } from '../../api/auth';
import { ApiClientError } from '../../api/client';
import { contentEmptyDescription, parseContentLoadFailure } from '../../lib/api-error';
import MotionReveal from '../../components/MotionReveal.vue';
import { useListRouteQuery } from '../../composables/useListRouteQuery';
import { resolveAuditEntityLink } from '../../lib/entity-link';
import { useAuthStore } from '../../stores/auth';
import { yuan } from '../../utils/format';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const { setQuery } = useListRouteQuery();

const items = ref<AuditLogPublic[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const errorMessage = ref('');
const forbiddenEmpty = ref(false);
const accountOptions = ref<AccountOption[]>([]);

// 快捷筛选
type QuickFilterKey = 'all' | 'my' | 'contract' | 'asset' | 'permissions' | 'archive' | 'risk';
const activeQuickFilter = ref<QuickFilterKey>('all');

const QUICK_FILTERS: Array<{ key: QuickFilterKey; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'my', label: '仅看我的' },
  { key: 'contract', label: '合同相关' },
  { key: 'asset', label: '设备相关' },
  { key: 'permissions', label: '权限变更' },
  { key: 'archive', label: '归档操作' },
  { key: 'risk', label: '高风险操作' },
];

// 条件筛选表单
const filterForm = reactive({
  entityType: String(route.query.entityType ?? ''),
  accountId: String(route.query.accountId ?? ''),
  action: String(route.query.action ?? ''),
  dateRange: [] as string[],
});

// 初始化日期范围
if (route.query.from && route.query.to) {
  const fromDate = beijingCalendarDate(String(route.query.from));
  const toDate = beijingCalendarDate(String(route.query.to));
  filterForm.dateRange = [fromDate, toDate];
}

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

const ACTION_PRESETS = [
  { label: '全部操作动作', value: '' },
  { label: '签署合同 (contract.sign)', value: 'contract.sign' },
  { label: '开始履行合同 (contract.start_performance)', value: 'contract.start_performance' },
  { label: '完成合同履行 (contract.complete)', value: 'contract.complete' },
  { label: '撤销合同完成 (contract.undo_complete)', value: 'contract.undo_complete' },
  { label: '作废合同 (contract.cancel)', value: 'contract.cancel' },
  { label: '登记回款 (payment_receipt.create)', value: 'payment_receipt.create' },
  { label: '冲销回款 (payment_receipt.reverse)', value: 'payment_receipt.reverse' },
  { label: '创建设备 (asset.create)', value: 'asset.create' },
  { label: '创建发货单 (delivery_order.created)', value: 'delivery_order.created' },
  { label: '签收发货单 (delivery_order.received)', value: 'delivery_order.received' },
  { label: '冲销发货 (delivery_order.reversed)', value: 'delivery_order.reversed' },
  { label: '确认收货入库 (goods_receipt.confirm)', value: 'goods_receipt.confirm' },
  { label: '撤回收货入库 (goods_receipt.reverse)', value: 'goods_receipt.reverse' },
  { label: '客户机构合并 (organization.merge)', value: 'organization.merge' },
  { label: '权限配置调整 (account.permissions)', value: 'account.permissions' },
  { label: '重置登录密码 (account.reset_password)', value: 'account.reset_password' },
];

// 高风险操作识别
const HIGH_RISK_KEYWORDS = [
  'cancel',
  'void',
  'delete',
  'reverse',
  'archive',
  'reset_password',
  'permissions',
  'undo',
  'override',
];

function isHighRiskAction(action: string): boolean {
  const norm = action.toLowerCase();
  return HIGH_RISK_KEYWORDS.some((kw) => norm.includes(kw));
}

// 详情抽屉
const activeDetail = ref<AuditLogDetail | null>(null);
const detailLoading = ref(false);
const detailError = ref('');
const retryDetailId = ref(0);
let detailRequest = 0;
const relatedKind = ref<'operation' | 'entity'>('operation');
const relatedItems = ref<AuditLogPublic[]>([]);
const relatedCursor = ref<number | null>(null);
const relatedLoading = ref(false);
const relatedError = ref('');
let relatedRequest = 0;
const detailTrail = ref<number[]>([]);
const drawerOpen = ref(false);

// 撤销弹窗
const undoOpen = ref(false);
const undoSourceId = ref(0);
const undoSourceAction = ref('');
const undoIsPayment = computed(() => undoSourceAction.value === 'payment_receipt.create');
const undoIsDelivery = computed(() => undoSourceAction.value === 'delivery_order.created');
const undoIsGoodsReceipt = computed(() => undoSourceAction.value === 'goods_receipt.confirm');
const undoPreview = ref<AuditUndoPreview | null>(null);
const undoResult = ref<AuditUndoResult | null>(null);

function isContractUndoResult(result: AuditUndoResult): result is ContractUndoResult {
  return result.applied.status === 'performing';
}
function isDeliveryUndoResult(result: AuditUndoResult): result is DeliveryUndoResult {
  return result.applied.status === 'reversed' && 'deliveryId' in result.applied;
}
function isGoodsReceiptUndoResult(result: AuditUndoResult): result is GoodsReceiptUndoResult {
  return result.applied.status === 'reversed' && 'goodsReceiptId' in result.applied;
}
const contractUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isContractUndoResult(result) ? result : null;
});
const deliveryUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isDeliveryUndoResult(result) ? result : null;
});
const goodsReceiptUndoResult = computed(() => {
  const result = undoResult.value;
  return result && isGoodsReceiptUndoResult(result) ? result : null;
});
const undoTitle = computed(() =>
  undoIsPayment.value
    ? '撤回到款'
    : undoIsDelivery.value
      ? '撤回发货'
      : undoIsGoodsReceipt.value
        ? '撤回收货'
        : '撤销合同完成',
);
const undoSuccessTitle = computed(() =>
  undoIsPayment.value
    ? '该笔到款已作废'
    : undoIsDelivery.value
      ? '该次发货已撤回'
      : undoIsGoodsReceipt.value
        ? '该次收货已撤回'
        : '该次合同完成已撤销',
);
const undoReasonPlaceholder = computed(() =>
  undoIsPayment.value
    ? '说明这笔到款误录的原因'
    : undoIsDelivery.value
      ? '说明这次发货误录的原因'
      : undoIsGoodsReceipt.value
        ? '说明这次收货误录的原因'
        : '说明本次撤销合同完成的原因',
);
const undoConfirmLabel = computed(() =>
  undoIsPayment.value
    ? '确认撤回到款'
    : undoIsDelivery.value
      ? '确认撤回发货'
      : undoIsGoodsReceipt.value
        ? '确认撤回收货'
        : '确认撤销完成',
);
function undoCheckLabel(action: string) {
  if (action === 'payment_receipt.create') return '检查撤回到款';
  if (action === 'delivery_order.created') return '检查撤回发货';
  if (action === 'goods_receipt.confirm') return '检查撤回收货';
  return '检查撤销完成';
}
const undoLoading = ref(false);
const undoSubmitting = ref(false);
const undoError = ref('');
const undoReason = ref('');
const undoKey = ref('');
const undoAttempt = ref<ContractUndoRequest | null>(null);
const undoReasonError = ref('');

async function openUndo(row: Pick<AuditLogPublic, 'id' | 'action'>) {
  const id = row.id;
  if (undoSourceId.value !== id || undoResult.value) {
    undoReason.value = '';
    undoKey.value = crypto.randomUUID();
    undoAttempt.value = null;
  }
  undoSourceId.value = id;
  undoSourceAction.value = row.action;
  undoOpen.value = true;
  undoResult.value = null;
  undoReasonError.value = '';
  await checkUndo();
}

async function checkUndo() {
  undoLoading.value = true;
  undoPreview.value = null;
  undoError.value = '';
  try {
    undoPreview.value = await previewAuditUndo(undoSourceId.value);
  } catch (error) {
    undoError.value = parseContentLoadFailure(error, '无法检查撤销资格').errorMessage;
  } finally {
    undoLoading.value = false;
  }
}

function closeUndo(done: () => void) {
  if (!undoSubmitting.value && !undoAttempt.value) done();
}

const undoContract = computed(() => {
  const p = undoPreview.value;
  return p && 'contract' in p && p.contract ? p.contract : null;
});
const undoSubmitRowVersion = computed<number | null>(() => {
  const p = undoPreview.value;
  if (!p) return null;
  if ('delivery' in p) return p.delivery?.rowVersion ?? null;
  if ('goodsReceipt' in p) return p.goodsReceipt?.rowVersion ?? null;
  return p.contract?.rowVersion ?? null;
});

async function submitUndo() {
  if (undoSubmitting.value) return;
  undoReasonError.value = '';
  if (!undoAttempt.value) {
    if (!undoReason.value.trim()) {
      undoReasonError.value = '请填写撤销原因';
      return;
    }
    const rowVersion = undoSubmitRowVersion.value;
    if (!undoPreview.value?.eligible || rowVersion == null) return;
    undoAttempt.value = {
      rowVersion,
      reason: undoReason.value.trim(),
      idempotencyKey: undoKey.value,
    };
  }
  undoSubmitting.value = true;
  undoError.value = '';
  try {
    undoResult.value = await executeAuditUndo(undoSourceId.value, undoAttempt.value);
    undoAttempt.value = null;
    void load();
    if (activeDetail.value) void openDetail({ id: activeDetail.value.id }, false);
  } catch (error) {
    undoError.value = parseContentLoadFailure(
      error,
      '撤销结果暂未确认，请使用原请求重试',
    ).errorMessage;
    if (error instanceof ApiClientError && error.status < 500) {
      undoAttempt.value = null;
      await checkUndo();
      undoError.value = error.message;
    }
  } finally {
    undoSubmitting.value = false;
  }
}

async function openDetail(row: Pick<AuditLogPublic, 'id'>, remember = true) {
  retryDetailId.value = row.id;
  if (remember && drawerOpen.value && activeDetail.value && activeDetail.value.id !== row.id)
    detailTrail.value.push(activeDetail.value.id);
  if (!drawerOpen.value) detailTrail.value = [];
  const request = ++detailRequest;
  ++relatedRequest;
  drawerOpen.value = true;
  activeDetail.value = null;
  detailError.value = '';
  detailLoading.value = true;
  relatedItems.value = [];
  relatedCursor.value = null;
  relatedError.value = '';
  relatedKind.value = 'operation';
  try {
    const detail = await getAuditLogDetail(row.id);
    if (request !== detailRequest) return;
    activeDetail.value = detail;
    void loadRelated();
  } catch (error) {
    if (request === detailRequest)
      detailError.value = parseContentLoadFailure(error, '无法加载操作详情').errorMessage;
  } finally {
    if (request === detailRequest) detailLoading.value = false;
  }
}

function previousDetail() {
  const id = detailTrail.value.pop();
  if (id) void openDetail({ id }, false);
}

async function loadRelated(beforeId?: number) {
  const id = activeDetail.value?.id;
  if (!id) return;
  const request = ++relatedRequest;
  const kind = relatedKind.value;
  relatedLoading.value = true;
  relatedError.value = '';
  try {
    const data = await getRelatedAuditLogs(id, kind, beforeId);
    if (request !== relatedRequest || activeDetail.value?.id !== id) return;
    relatedItems.value = beforeId ? [...relatedItems.value, ...data.items] : data.items;
    relatedCursor.value = data.page.nextBeforeId;
  } catch (error) {
    if (request === relatedRequest)
      relatedError.value = parseContentLoadFailure(error, '无法加载关联记录').errorMessage;
  } finally {
    if (request === relatedRequest) relatedLoading.value = false;
  }
}

watch(relatedKind, () => {
  relatedItems.value = [];
  relatedCursor.value = null;
  void loadRelated();
});

watch(drawerOpen, (open) => {
  if (!open) {
    ++detailRequest;
    ++relatedRequest;
    detailLoading.value = false;
    relatedLoading.value = false;
  }
});

// 数据加载
async function load(cursor?: string) {
  loading.value = true;
  errorMessage.value = '';
  forbiddenEmpty.value = false;

  let fromUtc: string | undefined;
  let toUtc: string | undefined;
  if (
    filterForm.dateRange &&
    filterForm.dateRange.length === 2 &&
    filterForm.dateRange[0] &&
    filterForm.dateRange[1]
  ) {
    fromUtc = beijingDayStartUtc(filterForm.dateRange[0]);
    toUtc = beijingDayEndExclusiveUtc(filterForm.dateRange[1]);
  }

  try {
    const data = await listAuditLogs({
      entityType: filterForm.entityType || undefined,
      accountId: filterForm.accountId || undefined,
      action: filterForm.action || undefined,
      from: fromUtc,
      to: toUtc,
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

// 快捷筛选切换
function applyQuickFilter(key: QuickFilterKey) {
  activeQuickFilter.value = key;
  if (key === 'all') {
    filterForm.entityType = '';
    filterForm.accountId = '';
    filterForm.action = '';
    filterForm.dateRange = [];
    handleSearch();
  } else if (key === 'my') {
    filterForm.accountId = authStore.account?.id ? String(authStore.account.id) : '';
    filterForm.entityType = '';
    filterForm.action = '';
    handleSearch();
  } else if (key === 'contract') {
    filterForm.entityType = 'contract';
    filterForm.action = '';
    handleSearch();
  } else if (key === 'asset') {
    filterForm.entityType = 'asset';
    filterForm.action = '';
    handleSearch();
  } else if (key === 'permissions') {
    filterForm.action = 'account.permissions';
    filterForm.entityType = '';
    handleSearch();
  }
}

function handleSearch() {
  let fromUtc: string | undefined;
  let toUtc: string | undefined;
  if (
    filterForm.dateRange &&
    filterForm.dateRange.length === 2 &&
    filterForm.dateRange[0] &&
    filterForm.dateRange[1]
  ) {
    fromUtc = beijingDayStartUtc(filterForm.dateRange[0]);
    toUtc = beijingDayEndExclusiveUtc(filterForm.dateRange[1]);
  }
  setQuery({
    entityType: filterForm.entityType || undefined,
    accountId: filterForm.accountId || undefined,
    action: filterForm.action || undefined,
    from: fromUtc,
    to: toUtc,
  });
  void load();
}

function handleReset() {
  activeQuickFilter.value = 'all';
  filterForm.entityType = '';
  filterForm.accountId = '';
  filterForm.action = '';
  filterForm.dateRange = [];
  setQuery({
    entityType: undefined,
    accountId: undefined,
    action: undefined,
    from: undefined,
    to: undefined,
  });
  void load();
}

// 前端快速过滤（如高风险或归档操作筛选）
const filteredItems = computed(() => {
  if (activeQuickFilter.value === 'risk') {
    return items.value.filter((item) => isHighRiskAction(item.action));
  }
  if (activeQuickFilter.value === 'archive') {
    return items.value.filter(
      (item) => item.action.includes('archive') || item.entityType === 'archive',
    );
  }
  return items.value;
});

// 按日期分组结构
interface AuditGroup {
  dateKey: string;
  dateText: string;
  weekDay: string;
  count: number;
  items: AuditLogPublic[];
}

const WEEKDAY_NAMES = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function formatGroupHeader(dateKey: string) {
  const parts = dateKey.split('-').map(Number);
  const y = parts[0] ?? 2026;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  const weekDay = WEEKDAY_NAMES[dt.getUTCDay()] ?? '';
  return {
    dateText: `${y}年${m}月${d}日`,
    weekDay,
  };
}

function getItemTime(utcIso: string): string {
  const formatted = formatBeijingDateTime(utcIso, 'second');
  return formatted.slice(11, 19);
}

const groupedItems = computed<AuditGroup[]>(() => {
  const currentItems = filteredItems.value;
  const groupsMap = new Map<string, AuditLogPublic[]>();

  for (const item of currentItems) {
    const dateKey = beijingCalendarDate(item.createdAt);
    if (!groupsMap.has(dateKey)) {
      groupsMap.set(dateKey, []);
    }
    groupsMap.get(dateKey)!.push(item);
  }

  const result: AuditGroup[] = [];
  for (const [dateKey, list] of groupsMap.entries()) {
    const { dateText, weekDay } = formatGroupHeader(dateKey);
    result.push({
      dateKey,
      dateText,
      weekDay,
      count: list.length,
      items: list,
    });
  }
  return result;
});

// 头像与颜色
function getAvatarColor(name: string): string {
  const colors = [
    '#165dff', // 经典蓝
    '#722ed1', // 紫色
    '#00b42a', // 翠绿
    '#ff7d00', // 橙红
    '#0fc6c2', // 青色
    '#f5319d', // 洋红
    '#0077fa', // 蔚蓝
  ];
  if (!name) return colors[0]!;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash << 5) - hash + name.charCodeAt(i);
    hash |= 0;
  }
  const idx = Math.abs(hash) % colors.length;
  return colors[idx] ?? '#165dff';
}

function getAvatarText(name: string): string {
  if (!name) return '系';
  const trimmed = name.trim();
  if (!trimmed) return '系';
  if (/^[A-Za-z]/.test(trimmed)) {
    return trimmed.charAt(0).toUpperCase();
  }
  return trimmed.charAt(0);
}

// 动作标签与颜色类别
function getActionBadge(row: AuditLogPublic): {
  label: string;
  theme: 'success' | 'warning' | 'danger' | 'primary' | 'info';
} {
  const action = row.action;
  if (action === 'contract.undo_complete') {
    return { label: '撤销合同/完成', theme: 'success' };
  }
  if (action === 'contract.complete' || action === 'contract.complete_override') {
    return { label: '新增合同/完成', theme: 'success' };
  }
  if (action === 'contract.start_performance') {
    return { label: '重新发起合同', theme: 'warning' };
  }
  if (action === 'contract.sign' || action === 'contract.sign_with_win') {
    return { label: '签署合同', theme: 'success' };
  }
  if (action.includes('archive')) {
    return {
      label: row.entityType === 'contract' ? '归档合同' : '归档操作',
      theme: 'danger',
    };
  }
  if (action === 'contract.cancel') {
    return { label: '作废合同', theme: 'danger' };
  }
  if (action === 'payment_receipt.create') {
    return { label: '登记回款', theme: 'success' };
  }
  if (action === 'payment_receipt.reverse') {
    return { label: '撤销回款', theme: 'warning' };
  }
  if (action === 'asset.create') {
    return { label: '创建设备', theme: 'primary' };
  }
  if (action.includes('create')) {
    const entityName = labelOf(ENTITY_TYPE_LABELS, row.entityType);
    return { label: `创建${entityName}`, theme: 'primary' };
  }
  if (action.includes('permissions')) {
    return { label: '权限变更', theme: 'warning' };
  }
  if (action.includes('reset_password')) {
    return { label: '重置密码', theme: 'danger' };
  }
  if (action.includes('change_status')) {
    return { label: '状态流转', theme: 'primary' };
  }
  if (action.includes('change_stage')) {
    return { label: '推进阶段', theme: 'primary' };
  }
  const rawLabel = auditActionLabel(action);
  const tagType = auditActionTagType(action);
  return { label: rawLabel, theme: tagType === 'info' ? 'primary' : tagType };
}

// 关联对象图标
function getEntityIcon(type: string) {
  switch (type) {
    case 'contract':
      return Document;
    case 'asset':
      return Monitor;
    case 'organization_unit':
    case 'organization':
      return OfficeBuilding;
    case 'contact':
      return User;
    case 'account':
      return UserFilled;
    case 'delivery_order':
      return Van;
    case 'purchase_order':
    case 'goods_receipt':
      return ShoppingCart;
    case 'service_case':
      return Service;
    case 'opportunity':
      return TrendCharts;
    case 'inventory_item':
    case 'inventory_batch':
      return Box;
    case 'supplier':
      return Shop;
    case 'product':
      return Goods;
    default:
      return Document;
  }
}

// 原因与附加信息提取
function getReasonInfo(item: AuditLogPublic): {
  text: string;
  extraTimeLabel?: string;
  extraTimeValue?: string;
} {
  const text = item.reason && item.reason.trim() ? item.reason.trim() : '-';
  let extraTimeLabel: string | undefined;
  let extraTimeValue: string | undefined;

  const archivedAtDiff = item.diffs.find(
    (d) => d.field === 'archivedAt' || d.field === 'archived_at',
  );
  if (archivedAtDiff && archivedAtDiff.after) {
    extraTimeLabel = '归档时间';
    extraTimeValue = formatBeijingDateTime(String(archivedAtDiff.after));
  } else {
    const completedAtDiff = item.diffs.find(
      (d) => d.field === 'completedAt' || d.field === 'closedAt',
    );
    if (completedAtDiff && completedAtDiff.after) {
      extraTimeLabel = '办结时间';
      extraTimeValue = formatBeijingDateTime(String(completedAtDiff.after));
    }
  }

  return { text, extraTimeLabel, extraTimeValue };
}

// 状态流转提取
function getStatusTransition(item: AuditLogPublic): {
  hasTransition: boolean;
  from?: { label: string; theme: string };
  to?: { label: string; theme: string };
  single?: { label: string; theme: string };
} {
  const statusDiff = item.diffs.find(
    (d) =>
      d.field === 'status' ||
      d.field === 'lifecycleStatus' ||
      d.field === 'custodyStatus' ||
      d.field === 'stage' ||
      d.field.endsWith('.status'),
  );

  const getTheme = (statusVal: string) => {
    const val = statusVal.toLowerCase();
    if (
      ['completed', 'performing', 'won', 'active', 'resolved', 'confirmed', 'signed'].includes(val)
    ) {
      return 'success';
    }
    if (['cancelled', 'voided', 'lost', 'draft', 'defective'].includes(val)) {
      return 'danger';
    }
    if (['pending', 'in_progress', 'delivering', 'installing', 'diagnosing'].includes(val)) {
      return 'warning';
    }
    return 'primary';
  };

  if (statusDiff) {
    const beforeVal = statusDiff.before != null ? String(statusDiff.before) : '';
    const afterVal = statusDiff.after != null ? String(statusDiff.after) : '';

    if (beforeVal && afterVal && beforeVal !== afterVal) {
      const beforeLabel = formatAuditDiffValue(statusDiff.field, statusDiff.before);
      const afterLabel = formatAuditDiffValue(statusDiff.field, statusDiff.after);
      return {
        hasTransition: true,
        from: {
          label: beforeLabel,
          theme: getTheme(beforeVal) === 'success' ? 'danger' : 'warning',
        },
        to: { label: afterLabel, theme: getTheme(afterVal) },
      };
    } else if (afterVal) {
      const afterLabel = formatAuditDiffValue(statusDiff.field, statusDiff.after);
      return {
        hasTransition: true,
        single: { label: afterLabel, theme: getTheme(afterVal) },
      };
    }
  }

  if (item.action === 'contract.undo_complete') {
    return {
      hasTransition: true,
      from: { label: '已完成', theme: 'danger' },
      to: { label: '执行中', theme: 'success' },
    };
  }
  if (item.action === 'contract.complete' || item.action === 'contract.complete_override') {
    return {
      hasTransition: true,
      from: { label: '执行中', theme: 'danger' },
      to: { label: '已完成', theme: 'success' },
    };
  }
  if (item.action.includes('archive')) {
    return {
      hasTransition: true,
      single: { label: '已完成', theme: 'danger' },
    };
  }

  return { hasTransition: false };
}

// 时间轴圆点状态
function getNodeStatus(
  item: AuditLogPublic,
): 'completed' | 'performing' | 'pending' | 'failed' | 'reverted' {
  const norm = item.action.toLowerCase();
  if (
    norm.includes('undo') ||
    norm.includes('reverse') ||
    norm.includes('void') ||
    item.undo?.status === 'processed'
  ) {
    return 'reverted';
  }
  if (norm.includes('fail') || norm.includes('reject') || norm.includes('cancel')) {
    return 'failed';
  }
  if (norm.includes('pending') || norm.includes('wait') || norm.includes('hold')) {
    return 'pending';
  }
  if (
    norm.includes('complete') ||
    norm.includes('sign') ||
    norm.includes('finish') ||
    norm.includes('close')
  ) {
    return 'completed';
  }
  return 'performing';
}

// 复制功能
async function copyEntityInfo(text: string) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    ElMessage.success({ message: `已复制: ${text}`, duration: 1500 });
  } catch {
    ElMessage.info({ message: text, duration: 2000 });
  }
}

// 全局联查
function openRelatedQuery(item: AuditLogPublic) {
  if (!item.entityType || item.entityId == null) return;
  const targetType = item.entityType === 'organization' ? 'organization_unit' : item.entityType;
  void router.push({
    hash: `#relations/${targetType}/${encodeURIComponent(String(item.entityId))}`,
  });
}

onMounted(async () => {
  try {
    accountOptions.value = await listAccountOptions();
  } catch {
    // 忽略加载错误
  }
  void load();
});
</script>

<template>
  <div class="audit-page">
    <!-- 1. 顶部 Header -->
    <header class="page-head">
      <div>
        <h1 class="page-title">操作记录</h1>
        <p class="page-desc">
          记录系统内关键数据的变更、权限调整与业务执行的完整轨迹，支持按对象、操作人、时间等条件筛选。
        </p>
      </div>
    </header>

    <!-- 2. 状态说明横条 -->
    <div class="legend-card">
      <div class="legend-title">状态说明：</div>
      <div class="legend-items">
        <div class="legend-item">
          <span class="legend-dot dot-completed"></span>
          <span class="legend-name">已完成</span>
          <span class="legend-desc">业务已成功完成</span>
        </div>
        <div class="legend-item">
          <span class="legend-dot dot-performing"></span>
          <span class="legend-name">执行中</span>
          <span class="legend-desc">业务正在执行中</span>
        </div>
        <div class="legend-item">
          <span class="legend-dot dot-pending"></span>
          <span class="legend-name">待处理</span>
          <span class="legend-desc">待人工处理</span>
        </div>
        <div class="legend-item">
          <span class="legend-dot dot-failed"></span>
          <span class="legend-name">已失败</span>
          <span class="legend-desc">执行失败</span>
        </div>
        <div class="legend-item">
          <span class="legend-dot dot-reverted"></span>
          <span class="legend-name">已撤销</span>
          <span class="legend-desc">操作已撤销</span>
        </div>
      </div>
    </div>

    <!-- 3. 快捷筛选胶囊栏 -->
    <div class="quick-filters-card">
      <span class="quick-filters-title">快捷筛选：</span>
      <div class="quick-pills">
        <button
          v-for="pill in QUICK_FILTERS"
          :key="pill.key"
          type="button"
          class="quick-pill"
          :class="{ active: activeQuickFilter === pill.key }"
          @click="applyQuickFilter(pill.key)"
        >
          {{ pill.label }}
        </button>
      </div>
    </div>

    <!-- 4. 条件筛选卡片 -->
    <div class="filter-card">
      <div class="filter-grid">
        <!-- 对象类型 -->
        <div class="filter-col">
          <label class="filter-col-label">对象类型</label>
          <el-select
            v-model="filterForm.entityType"
            placeholder="全部对象类型"
            clearable
            style="width: 100%"
          >
            <el-option
              v-for="opt in ENTITY_OPTIONS"
              :key="opt.value"
              :label="opt.label"
              :value="opt.value"
            />
          </el-select>
        </div>

        <!-- 操作人 -->
        <div class="filter-col">
          <label class="filter-col-label">操作人</label>
          <el-select
            v-model="filterForm.accountId"
            placeholder="请选择操作人"
            clearable
            filterable
            style="width: 100%"
          >
            <el-option
              v-for="acc in accountOptions"
              :key="acc.id"
              :label="`${acc.displayName} (#${acc.id})`"
              :value="String(acc.id)"
            />
          </el-select>
        </div>

        <!-- 操作动作 -->
        <div class="filter-col">
          <label class="filter-col-label">操作动作</label>
          <el-select
            v-model="filterForm.action"
            placeholder="请选择操作动作"
            clearable
            filterable
            allow-create
            default-first-option
            style="width: 100%"
          >
            <el-option
              v-for="act in ACTION_PRESETS"
              :key="act.value"
              :label="act.label"
              :value="act.value"
            />
          </el-select>
        </div>

        <!-- 时间范围 -->
        <div class="filter-col date-col">
          <label class="filter-col-label">时间范围</label>
          <el-date-picker
            v-model="filterForm.dateRange"
            type="daterange"
            range-separator="→"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            format="YYYY-MM-DD"
            value-format="YYYY-MM-DD"
            popper-class="rd-date-popper"
            style="width: 100%"
          />
        </div>

        <!-- 按钮组 -->
        <div class="filter-actions">
          <el-button type="primary" class="search-btn" @click="handleSearch">查询</el-button>
          <el-button class="reset-btn" @click="handleReset">重置</el-button>
        </div>
      </div>
    </div>

    <!-- 错误警告提示 -->
    <el-alert v-if="errorMessage" :title="errorMessage" type="error" :closable="false" show-icon />
    <div v-if="errorMessage" class="error-retry-wrap">
      <el-button link type="primary" @click="load()">重试加载操作记录</el-button>
    </div>

    <!-- 5. 时间轴分组列表主体 -->
    <MotionReveal
      :content-key="
        loading && items.length === 0 ? 'loading' : `${items.length}-${nextCursor ?? 'end'}`
      "
    >
      <el-skeleton v-if="loading && items.length === 0" :rows="8" animated />
      <el-empty
        v-else-if="groupedItems.length === 0"
        :description="contentEmptyDescription(forbiddenEmpty, '没有匹配的操作记录')"
      />
      <div v-else class="timeline-container">
        <!-- 循环日期组 -->
        <div v-for="group in groupedItems" :key="group.dateKey" class="timeline-group">
          <!-- 组头：日历图标 + 日期 + 星期 + 统计条数 -->
          <div class="group-header">
            <div class="calendar-badge">
              <el-icon><Calendar /></el-icon>
            </div>
            <div class="group-title-row">
              <span class="group-date">{{ group.dateText }}</span>
              <span class="group-weekday">{{ group.weekDay }}</span>
              <span class="group-count">共 {{ group.count }} 条操作记录</span>
            </div>
          </div>

          <!-- 组内项列表 -->
          <div class="group-items-wrap">
            <!-- 纵向贯穿线 -->
            <div class="timeline-line"></div>

            <!-- 单行卡片 -->
            <div v-for="item in group.items" :key="item.id" class="timeline-item-row">
              <!-- 时间轴节点圆点 -->
              <div class="timeline-node" :class="`node-${getNodeStatus(item)}`"></div>

              <!-- 卡片内容体 -->
              <div class="item-card">
                <!-- 1. 时间 -->
                <div class="item-time">
                  {{ getItemTime(item.createdAt) }}
                </div>

                <!-- 2. 操作人信息 -->
                <div class="item-actor">
                  <div
                    class="actor-avatar"
                    :style="{
                      backgroundColor: getAvatarColor(
                        item.accountDisplayName || item.accountUsername || '系统',
                      ),
                    }"
                  >
                    {{ getAvatarText(item.accountDisplayName || item.accountUsername || '系统') }}
                  </div>
                  <div class="actor-meta">
                    <span class="actor-name">
                      {{ item.accountDisplayName || item.accountUsername || '系统' }}
                    </span>
                    <span class="actor-sub">
                      {{
                        item.accountUsername
                          ? `@${item.accountUsername}`
                          : item.accountId
                            ? `#${item.accountId}`
                            : ''
                      }}
                    </span>
                  </div>
                </div>

                <!-- 3. 操作类型与业务主体 -->
                <div class="item-main">
                  <div class="item-summary-line">
                    <span class="badge-pill" :class="`pill-${getActionBadge(item).theme}`">
                      {{ getActionBadge(item).label }}
                    </span>
                    <span class="summary-text">
                      {{ formatAuditSummary(item) }}
                    </span>
                  </div>

                  <div class="item-entity-line">
                    <div class="entity-pill">
                      <el-icon class="entity-icon">
                        <component :is="getEntityIcon(item.entityType)" />
                      </el-icon>
                      <span class="entity-type-label">
                        {{ labelOf(ENTITY_TYPE_LABELS, item.entityType) }}
                      </span>
                      <router-link
                        v-if="resolveAuditEntityLink(item.entityType, item.entityId)"
                        :to="resolveAuditEntityLink(item.entityType, item.entityId)!"
                        class="entity-link"
                      >
                        {{ item.entityTitle || '#' + item.entityId }}
                      </router-link>
                      <span v-else class="entity-title-text">
                        {{ item.entityTitle || (item.entityId ? '#' + item.entityId : '—') }}
                      </span>
                      <el-tooltip content="复制对象信息" placement="top">
                        <el-icon
                          v-if="item.entityTitle || item.entityId"
                          class="copy-icon"
                          @click.stop="copyEntityInfo(item.entityTitle || String(item.entityId))"
                        >
                          <CopyDocument />
                        </el-icon>
                      </el-tooltip>
                    </div>
                  </div>
                </div>

                <!-- 4. 原因与附加信息 -->
                <div class="item-reason-col">
                  <div class="reason-card">
                    <div v-if="getReasonInfo(item).extraTimeLabel" class="reason-extra-time">
                      <span class="extra-time-chip">
                        {{ getReasonInfo(item).extraTimeLabel }}：{{
                          getReasonInfo(item).extraTimeValue
                        }}
                      </span>
                    </div>
                    <div class="reason-content-row">
                      <span class="reason-prefix">原因：</span>
                      <span class="reason-text">{{ getReasonInfo(item).text }}</span>
                    </div>
                  </div>
                </div>

                <!-- 5. 状态流转 -->
                <div class="item-transition-col">
                  <template v-if="getStatusTransition(item).hasTransition">
                    <template v-if="getStatusTransition(item).from && getStatusTransition(item).to">
                      <span
                        class="status-chip chip-from"
                        :class="`chip-${getStatusTransition(item).from!.theme}`"
                      >
                        {{ getStatusTransition(item).from!.label }}
                      </span>
                      <span class="status-arrow">→</span>
                      <span
                        class="status-chip chip-to"
                        :class="`chip-${getStatusTransition(item).to!.theme}`"
                      >
                        {{ getStatusTransition(item).to!.label }}
                      </span>
                    </template>
                    <template v-else-if="getStatusTransition(item).single">
                      <span
                        class="status-chip"
                        :class="`chip-${getStatusTransition(item).single!.theme}`"
                      >
                        {{ getStatusTransition(item).single!.label }}
                      </span>
                    </template>
                  </template>
                  <span v-else class="no-transition">-</span>
                </div>

                <!-- 6. 操作区 -->
                <div class="item-actions-col">
                  <el-button link type="primary" class="detail-link" @click="openDetail(item)">
                    查看详情 &gt;
                  </el-button>
                  <el-dropdown trigger="click">
                    <el-button link class="more-btn">
                      <el-icon><MoreFilled /></el-icon>
                    </el-button>
                    <template #dropdown>
                      <el-dropdown-menu>
                        <el-dropdown-item @click="openDetail(item)"> 审计明细 </el-dropdown-item>
                        <el-dropdown-item
                          v-if="item.undo?.status === 'available'"
                          @click="openUndo(item)"
                        >
                          {{ undoCheckLabel(item.action) }}
                        </el-dropdown-item>
                        <el-dropdown-item v-if="item.entityId" @click="openRelatedQuery(item)">
                          全局关联联查
                        </el-dropdown-item>
                        <el-dropdown-item @click="copyEntityInfo(String(item.id))">
                          复制操作编号 #{{ item.id }}
                        </el-dropdown-item>
                      </el-dropdown-menu>
                    </template>
                  </el-dropdown>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- 加载更多 -->
        <div v-if="nextCursor" class="table-more">
          <el-button :loading="loading" plain @click="load(nextCursor)">加载更多记录</el-button>
        </div>
      </div>
    </MotionReveal>

    <!-- 审计明细完整抽屉 -->
    <el-drawer
      v-model="drawerOpen"
      title="操作记录审计详情"
      direction="rtl"
      size="min(680px, 100vw)"
      destroy-on-close
    >
      <el-button v-if="detailTrail.length" link type="primary" @click="previousDetail">
        返回上一条记录
      </el-button>
      <el-skeleton v-if="detailLoading" :rows="6" animated />
      <el-alert
        v-else-if="detailError"
        :title="detailError"
        type="error"
        :closable="false"
        show-icon
      />
      <el-button
        v-if="detailError"
        link
        type="primary"
        @click="openDetail({ id: retryDetailId }, false)"
      >
        重试加载操作详情
      </el-button>
      <div v-else-if="activeDetail" class="detail-drawer">
        <div class="drawer-header-actions">
          <el-button
            v-if="activeDetail.undo?.status === 'available'"
            type="warning"
            @click="openUndo(activeDetail)"
          >
            {{ undoCheckLabel(activeDetail.action) }}
          </el-button>
          <el-button
            v-else-if="activeDetail.undo?.auditLogId"
            type="info"
            @click="openDetail({ id: activeDetail.undo.auditLogId })"
          >
            已撤销，查看记录 #{{ activeDetail.undo.auditLogId }}
          </el-button>
          <el-button
            v-if="activeDetail.entityId"
            plain
            type="primary"
            @click="openRelatedQuery(activeDetail)"
          >
            全局关联联查
          </el-button>
        </div>

        <section class="drawer-section">
          <h3>事件基本信息</h3>
          <dl class="drawer-dl">
            <dt>时间</dt>
            <dd>{{ formatBeijingDateTime(activeDetail.createdAt) }}</dd>
            <dt>操作人</dt>
            <dd>
              <strong>{{
                activeDetail.accountDisplayName ||
                activeDetail.accountUsername ||
                (activeDetail.accountId ? '#' + activeDetail.accountId : '系统')
              }}</strong>
              <span v-if="activeDetail.accountId" class="mono-id">
                (ID: {{ activeDetail.accountId }})
              </span>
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
              <span v-if="activeDetail.entityId" class="mono-id">
                #{{ activeDetail.entityId }}
              </span>
              <div v-if="activeDetail.entityTitle" class="drawer-entity-title">
                {{ activeDetail.entityTitle }}
              </div>
              <div
                v-if="resolveAuditEntityLink(activeDetail.entityType, activeDetail.entityId)"
                class="drawer-link-wrap"
              >
                <router-link
                  :to="resolveAuditEntityLink(activeDetail.entityType, activeDetail.entityId)!"
                >
                  前往对应详情页 &rarr;
                </router-link>
              </div>
            </dd>
            <dt v-if="activeDetail.reason">操作原因</dt>
            <dd v-if="activeDetail.reason" class="drawer-reason-highlight">
              {{ activeDetail.reason }}
            </dd>
            <dt>请求标识</dt>
            <dd>
              <span class="mono-id">{{ activeDetail.requestId }}</span>
            </dd>
          </dl>
        </section>

        <section class="drawer-section">
          <h3>变更字段明细 ({{ activeDetail.diffs.length }})</h3>
          <p v-if="activeDetail.diffs.length === 0" class="text-muted">
            {{ getActionEmptyDiffHint(activeDetail.action) }}
          </p>
          <div v-else class="drawer-diff-table">
            <div v-for="diff in activeDetail.diffs" :key="diff.field" class="drawer-diff-row">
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

        <section class="drawer-section">
          <h3>关联操作</h3>
          <el-radio-group v-model="relatedKind" size="small" aria-label="关联操作范围">
            <el-radio-button value="operation">本次操作及来源</el-radio-button>
            <el-radio-button value="entity">同一对象历史</el-radio-button>
          </el-radio-group>
          <el-alert
            v-if="relatedError"
            :title="relatedError"
            type="error"
            :closable="false"
            show-icon
          />
          <el-button v-if="relatedError" link type="primary" @click="loadRelated()">
            重试加载关联记录
          </el-button>
          <el-skeleton v-if="relatedLoading && !relatedItems.length" :rows="3" animated />
          <el-empty
            v-else-if="!relatedItems.length && !relatedError"
            description="没有关联操作记录"
            :image-size="50"
          />
          <ul v-else class="related-logs">
            <li v-for="related in relatedItems" :key="related.id">
              <el-button link type="primary" @click="openDetail(related)">
                #{{ related.id }} {{ auditActionLabel(related.action) }}
              </el-button>
              <span>
                {{ labelOf(ENTITY_TYPE_LABELS, related.entityType) }}
                {{ related.entityId ? ' #' + related.entityId : '' }}
              </span>
              <p class="text-muted">
                {{ formatBeijingDateTime(related.createdAt) }} · {{ formatAuditSummary(related) }}
              </p>
            </li>
          </ul>
          <el-button
            v-if="relatedCursor"
            :loading="relatedLoading"
            @click="loadRelated(relatedCursor)"
          >
            加载更多关联记录
          </el-button>
        </section>

        <el-collapse>
          <el-collapse-item title="操作追踪信息" name="trace">
            <p v-if="!activeDetail.trace" class="text-muted">此历史记录未保存结构化操作关联。</p>
            <dl v-else class="drawer-dl">
              <dt>操作编号</dt>
              <dd class="mono-code">{{ activeDetail.trace.operationId }}</dd>
              <dt>执行来源</dt>
              <dd>{{ activeDetail.trace.actor.kind === 'system' ? '系统任务' : '登录用户' }}</dd>
              <dt>结果</dt>
              <dd>
                {{
                  { success: '成功', rejected: '已拒绝', failed: '失败' }[
                    activeDetail.trace.outcome
                  ]
                }}
              </dd>
              <template v-if="activeDetail.trace.jobRunId">
                <dt>任务运行</dt>
                <dd>#{{ activeDetail.trace.jobRunId }}</dd>
              </template>
              <template v-if="activeDetail.trace.causedByOperationId">
                <dt>父操作编号</dt>
                <dd class="mono-code">{{ activeDetail.trace.causedByOperationId }}</dd>
              </template>
              <template v-if="activeDetail.trace.sourceAuditLogId">
                <dt>来源记录</dt>
                <dd>
                  <el-button
                    link
                    type="primary"
                    @click="openDetail({ id: activeDetail.trace.sourceAuditLogId! })"
                  >
                    #{{ activeDetail.trace.sourceAuditLogId }}
                  </el-button>
                </dd>
              </template>
            </dl>
          </el-collapse-item>
        </el-collapse>
      </div>
    </el-drawer>

    <!-- 撤销弹窗 -->
    <el-dialog
      v-model="undoOpen"
      :title="undoTitle"
      width="560px"
      :before-close="closeUndo"
      :close-on-click-modal="false"
      :close-on-press-escape="!undoSubmitting && !undoAttempt"
    >
      <p v-if="undoIsPayment">
        来源操作记录 #{{ undoSourceId }}。作废这笔误录到款后，该笔金额不再计入有效到款。
        原登记记录和撤回记录会保留；如需重录，请前往合同详情登记。
      </p>
      <p v-else-if="undoIsDelivery">
        来源操作记录 #{{ undoSourceId }}。撤回这次误录发货会恢复本次发货的库存与设备状态。
        只处理本次发货自身的效果；如果已有签收、安装、验收、售后等有效下游，会明确拒绝。
      </p>
      <p v-else-if="undoIsGoodsReceipt">
        来源操作记录 #{{ undoSourceId }}。撤回这次收货确认会恢复本次入库的库存与采购单状态。
        如果本次入库已被有效交付、占用、设备链接或后续库存使用，会明确拒绝。
      </p>
      <p v-else>
        来源操作记录 #{{
          undoSourceId
        }}。本次仅将合同恢复为执行中，保留完成说明、回款、发货、库存、设备和明细。
      </p>
      <p v-if="!undoIsPayment && !undoIsDelivery && !undoIsGoodsReceipt" class="text-muted">
        启用前的历史合同不支持撤销完成。
      </p>
      <el-skeleton v-if="undoLoading" :rows="3" animated />
      <el-alert v-if="undoError" :title="undoError" type="error" :closable="false" show-icon />
      <template v-if="undoResult">
        <el-alert :title="undoSuccessTitle" type="success" :closable="false" show-icon />
        <p v-if="contractUndoResult">
          撤销时恢复为执行中（版本 {{ contractUndoResult.applied.rowVersion }}）；当前合同为{{
            labelOf(CONTRACT_STATUS_LABELS, contractUndoResult.current.status)
          }}（版本 {{ contractUndoResult.current.rowVersion }}）。
        </p>
        <p v-if="deliveryUndoResult">
          发货单 {{ deliveryUndoResult.current.deliveryNo }}（版本
          {{ deliveryUndoResult.current.rowVersion }}）已撤回，发货库存与设备状态已恢复。
        </p>
        <p v-if="goodsReceiptUndoResult">
          收货单 {{ goodsReceiptUndoResult.current.receiptNo }}（版本
          {{ goodsReceiptUndoResult.current.rowVersion }}）已撤回，本次入库库存与采购单状态已恢复。
        </p>
        <el-button
          link
          type="primary"
          @click="
            undoOpen = false;
            openDetail({ id: undoResult.undoAuditLogId });
          "
        >
          查看撤销记录 #{{ undoResult.undoAuditLogId }}
        </el-button>
      </template>
      <template v-else>
        <template v-if="undoPreview">
          <p v-if="undoContract">
            {{ undoContract.contractNo }} · {{ undoContract.title }}<br />当前{{
              labelOf(CONTRACT_STATUS_LABELS, undoContract.status)
            }}，版本 {{ undoContract.rowVersion }}
          </p>
          <p
            v-if="
              undoPreview.targetStatus === 'voided' &&
              'receipt' in undoPreview &&
              undoPreview.receipt
            "
          >
            到款 #{{ undoPreview.receipt.id }} · {{ undoPreview.receipt.receivedDate }} · ¥{{
              yuan(undoPreview.receipt.amountCents)
            }}
          </p>
          <p v-if="'delivery' in undoPreview && undoPreview.delivery">
            发货单 {{ undoPreview.delivery.deliveryNo }}
            <template v-if="undoPreview.delivery.contractNo">
              · {{ undoPreview.delivery.contractNo }}
            </template>
            <br />当前{{ labelOf(DELIVERY_ORDER_STATUS_LABELS, undoPreview.delivery.status) }}，版本
            {{ undoPreview.delivery.rowVersion }}
          </p>
          <p v-if="'goodsReceipt' in undoPreview && undoPreview.goodsReceipt">
            收货单 {{ undoPreview.goodsReceipt.receiptNo }}
            <template v-if="undoPreview.goodsReceipt.purchaseOrderNo">
              · {{ undoPreview.goodsReceipt.purchaseOrderNo }}
            </template>
            <br />当前{{
              labelOf(GOODS_RECEIPT_STATUS_LABELS, undoPreview.goodsReceipt.status)
            }}，版本 {{ undoPreview.goodsReceipt.rowVersion }}
          </p>
          <el-alert
            v-for="blocker in undoPreview.blockers"
            :key="blocker.code"
            :title="blocker.message"
            type="warning"
            :closable="false"
          />
          <el-button
            v-if="undoPreview.processedAuditLogId"
            link
            type="primary"
            @click="
              undoOpen = false;
              openDetail({ id: undoPreview.processedAuditLogId });
            "
          >
            查看已撤销记录 #{{ undoPreview.processedAuditLogId }}
          </el-button>
        </template>
        <el-form label-position="top" @submit.prevent="submitUndo">
          <el-form-item label="撤销原因" :error="undoReasonError">
            <el-input
              v-model="undoReason"
              type="textarea"
              :rows="3"
              maxlength="500"
              show-word-limit
              :disabled="undoSubmitting || !!undoAttempt"
              :placeholder="undoReasonPlaceholder"
              data-testid="undo-reason"
            />
          </el-form-item>
        </el-form>
        <p v-if="undoAttempt" class="text-muted">
          请求结果尚未确认，请重试确认结果；系统将使用相同请求编号，避免重复撤销。
        </p>
      </template>
      <template #footer>
        <el-button :disabled="undoSubmitting || !!undoAttempt" @click="undoOpen = false">
          关闭
        </el-button>
        <el-button
          v-if="!undoResult && !undoAttempt"
          :loading="undoLoading"
          :disabled="undoSubmitting"
          @click="checkUndo"
        >
          重新检查
        </el-button>
        <el-button
          v-if="!undoResult"
          type="warning"
          :loading="undoSubmitting"
          :disabled="undoLoading || (!undoAttempt && !undoPreview?.eligible)"
          @click="submitUndo"
        >
          {{ undoAttempt && !undoSubmitting ? '重试确认撤销结果' : undoConfirmLabel }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.audit-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 40px;
}

/* 1. Header */
.page-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
}

.page-title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  color: var(--rd-ink);
  letter-spacing: -0.02em;
}

.page-desc {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--rd-muted);
  line-height: 1.5;
}

/* 2. 状态说明横条 */
.legend-card {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 10px 16px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  font-size: 13px;
  flex-wrap: wrap;
}

.legend-title {
  font-weight: 700;
  color: var(--rd-ink);
}

.legend-items {
  display: flex;
  align-items: center;
  gap: 24px;
  flex-wrap: wrap;
}

.legend-item {
  display: flex;
  align-items: center;
  gap: 8px;
}

.legend-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  display: inline-block;
  flex-shrink: 0;
}

.dot-completed {
  background-color: #00b42a;
}
.dot-performing {
  background-color: #165dff;
}
.dot-pending {
  background-color: #ff7d00;
}
.dot-failed {
  background-color: #f53f3f;
}
.dot-reverted {
  background-color: #86909c;
}

.legend-name {
  font-weight: 600;
  color: var(--rd-ink);
}

.legend-desc {
  color: var(--rd-muted);
  font-size: 12px;
}

/* 3. 快捷筛选胶囊栏 */
.quick-filters-card {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  flex-wrap: wrap;
}

.quick-filters-title {
  font-weight: 700;
  color: var(--rd-ink);
  flex-shrink: 0;
}

.quick-pills {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.quick-pill {
  padding: 6px 18px;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: 20px;
  font-size: 13px;
  color: var(--rd-ink-soft);
  cursor: pointer;
  transition: all 0.2s ease;
  user-select: none;
  font-family: inherit;
}

.quick-pill:hover {
  border-color: #a0cfff;
  color: #165dff;
}

.quick-pill.active {
  background: #e8f3ff;
  border-color: #165dff;
  color: #165dff;
  font-weight: 600;
}

/* 4. 条件筛选表单卡片 */
.filter-card {
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  padding: 16px 20px;
}

.filter-grid {
  display: grid;
  grid-template-columns: 1.2fr 1.2fr 1.2fr 1.8fr auto;
  gap: 16px;
  align-items: flex-end;
}

@media (max-width: 1200px) {
  .filter-grid {
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  }
}

.filter-col {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.filter-col-label {
  font-size: 12px;
  color: var(--rd-muted);
  font-weight: 500;
}

.filter-actions {
  display: flex;
  gap: 10px;
}

.search-btn {
  background-color: #165dff;
  border-color: #165dff;
  padding: 8px 22px;
}

.reset-btn {
  padding: 8px 18px;
}

.error-retry-wrap {
  margin-top: -8px;
}

/* 5. 时间轴分组列表 */
.timeline-container {
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.timeline-group {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 组头部 */
.group-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.calendar-badge {
  width: 28px;
  height: 28px;
  background: #e8f3ff;
  color: #165dff;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 16px;
}

.group-title-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.group-date {
  font-size: 16px;
  font-weight: 700;
  color: var(--rd-ink);
}

.group-weekday {
  font-size: 14px;
  color: var(--rd-muted);
}

.group-count {
  font-size: 13px;
  color: var(--rd-muted);
}

/* 组内项目与贯穿线 */
.group-items-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-left: 28px;
}

.timeline-line {
  position: absolute;
  top: 6px;
  bottom: 12px;
  left: 13px;
  width: 2px;
  background-color: #d0e2ff;
}

.timeline-item-row {
  position: relative;
  display: flex;
  align-items: center;
}

/* 轴上节点圆点 */
.timeline-node {
  position: absolute;
  left: -20px;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1px #d0e2ff;
  z-index: 1;
}

.node-completed {
  background-color: #00b42a;
}
.node-performing {
  background-color: #165dff;
}
.node-pending {
  background-color: #ff7d00;
}
.node-failed {
  background-color: #f53f3f;
}
.node-reverted {
  background-color: #86909c;
}

/* 单行卡片 */
.item-card {
  flex: 1;
  background: var(--rd-paper-raised);
  border: 1px solid var(--rd-line);
  border-radius: var(--rd-radius-lg);
  padding: 14px 20px;
  display: grid;
  grid-template-columns: 80px 130px 1fr 260px 160px 110px;
  align-items: center;
  gap: 16px;
  box-shadow: var(--rd-shadow-sm);
  transition: all 0.2s ease;
}

.item-card:hover {
  border-color: #b2d5ff;
  box-shadow: 0 4px 14px rgba(22, 93, 255, 0.08);
}

@media (max-width: 1400px) {
  .item-card {
    grid-template-columns: 75px 120px 1fr 220px 140px 100px;
    gap: 12px;
  }
}

/* 1. 时间 */
.item-time {
  font-family: var(--rd-mono);
  font-size: 13px;
  color: var(--rd-ink);
  font-weight: 500;
}

/* 2. 操作人 */
.item-actor {
  display: flex;
  align-items: center;
  gap: 10px;
}

.actor-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
  flex-shrink: 0;
}

.actor-meta {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.actor-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.actor-sub {
  font-size: 11px;
  color: var(--rd-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 3. 主体与关联对象 */
.item-main {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.item-summary-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.badge-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.pill-success {
  background-color: #e8ffea;
  color: #00b42a;
}
.pill-warning {
  background-color: #fff7e8;
  color: #ff7d00;
}
.pill-danger {
  background-color: #ffece8;
  color: #f53f3f;
}
.pill-primary {
  background-color: #e8f3ff;
  color: #165dff;
}
.pill-info {
  background-color: #f2f3f5;
  color: #4e5969;
}

.summary-text {
  font-size: 13px;
  font-weight: 600;
  color: var(--rd-ink);
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.item-entity-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.entity-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #f7f8fa;
  border-radius: 4px;
  padding: 2px 8px;
  font-size: 12px;
  color: var(--rd-ink-soft);
  max-width: 100%;
}

.entity-icon {
  font-size: 13px;
  color: var(--rd-muted);
}

.entity-type-label {
  color: var(--rd-muted);
  font-weight: 500;
}

.entity-link {
  color: var(--rd-ink-soft);
  text-decoration: none;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.entity-link:hover {
  color: #165dff;
  text-decoration: underline;
}

.entity-title-text {
  color: var(--rd-ink-soft);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.copy-icon {
  font-size: 12px;
  color: var(--rd-muted);
  cursor: pointer;
  transition: color 0.15s;
}

.copy-icon:hover {
  color: #165dff;
}

/* 4. 原因与附加时间 */
.item-reason-col {
  display: flex;
  flex-direction: column;
}

.reason-card {
  background: #fff7e8;
  border-radius: 4px;
  padding: 6px 10px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: #b88230;
  line-height: 1.4;
}

.reason-extra-time {
  margin-bottom: 2px;
}

.extra-time-chip {
  background: #e8ffea;
  color: #00b42a;
  border-radius: 3px;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 500;
}

.reason-content-row {
  display: flex;
  align-items: flex-start;
  gap: 2px;
}

.reason-prefix {
  font-weight: 600;
  flex-shrink: 0;
}

.reason-text {
  word-break: break-all;
}

/* 5. 状态流转 */
.item-transition-col {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
}

.status-chip {
  padding: 3px 10px;
  border-radius: 4px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.status-chip.chip-success {
  background-color: #e8ffea;
  color: #00b42a;
}
.status-chip.chip-danger {
  background-color: #ffece8;
  color: #f53f3f;
}
.status-chip.chip-warning {
  background-color: #fff7e8;
  color: #ff7d00;
}
.status-chip.chip-primary {
  background-color: #e8f3ff;
  color: #165dff;
}

.status-arrow {
  color: var(--rd-muted);
  font-weight: bold;
}

.no-transition {
  color: var(--rd-muted);
  font-size: 14px;
}

/* 6. 操作 */
.item-actions-col {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.detail-link {
  font-size: 13px;
  font-weight: 500;
}

.more-btn {
  color: var(--rd-muted);
  font-size: 16px;
}

.more-btn:hover {
  color: #165dff;
}

.table-more {
  display: flex;
  justify-content: center;
  margin-top: 16px;
}

/* 抽屉样式 */
.detail-drawer {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.drawer-header-actions {
  display: flex;
  gap: 10px;
  margin-bottom: 8px;
  flex-wrap: wrap;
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
  overflow-wrap: anywhere;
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

.related-logs {
  padding-left: 18px;
  overflow-wrap: anywhere;
}

.related-logs li {
  margin: 12px 0;
}

.mono-id {
  font-family: var(--rd-mono);
  font-size: 12px;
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

.text-muted {
  color: var(--rd-muted);
  font-size: 12px;
}
</style>

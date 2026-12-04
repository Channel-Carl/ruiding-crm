<script setup lang="ts">
import ListTable from '../../components/ListTable.vue';
import ListTableColumn from '../../components/ListTableColumn.vue';
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  ArrowDown,
  Calendar,
  Close,
  Message,
  Phone,
  Search,
  Setting,
  Star,
  StarFilled,
  User,
} from '@element-plus/icons-vue';
import {
  acquisitionUploadSchema,
  hasAcquisitionOriginalLink,
  acquisitionClassificationConfigSchema,
  ACQUISITION_UPLOAD_MAX_BYTES,
  type AcquisitionOverview,
  type AcquisitionRecord,
  type AcquisitionUpload,
  type AcquisitionUploadCheck,
  type AcquisitionCandidate,
  type AcquisitionClassificationConfig,
  type InventoryProductAvailability,
} from '@ruiding/shared';
import {
  acquisitionOverview,
  acquisitionList,
  acquisitionSetWatched,
  acquisitionDetail,
  acquisitionRun,
  acquisitionResearchPack,
  acquisitionUpload,
  acquisitionCheckUpload,
  connectLocalAcquisitionMcp,
} from '../../api/acquisition';
import { useAuthStore } from '../../stores/auth';
import { inventoryProductAvailability } from '../../api/inventory';
import { inventoryProductLocation, matchesInventoryProduct } from './utils/inventory';
import {
  DEADLINE_FILTER_OPTIONS,
  deadlineDaysRemaining,
  isUtc8Today,
  matchesDeadlineBuckets,
  utc8DateKey,
  type DeadlineFilterBucket,
} from './utils/day';
import {
  acquisitionLedgerIsHandSearch,
  acquisitionOpsBadge,
  acquisitionOpsStatusTone,
} from './utils/ops-badge';
import { formatBudgetAmount } from './utils/budget';
import { downloadExportFile } from '../../lib/data-export-workbook';
import AcquisitionConfigDialog from './components/AcquisitionConfigDialog.vue';
import AcquisitionDetailDrawer from './components/AcquisitionDetailDrawer.vue';
import {
  classifyAcquisitionCandidate,
  cloneDefaultAcquisitionClassificationConfig,
  stripEmoji,
  type AcquisitionClassification,
} from './utils/classification';

type ClassifiedRecord = AcquisitionRecord & {
  classification: AcquisitionClassification;
  stockMatches: {
    demand: AcquisitionCandidate['demands'][number];
    products: InventoryProductAvailability[];
  }[];
};

const auth = useAuthStore(),
  overview = ref<AcquisitionOverview>(),
  items = ref<AcquisitionRecord[]>([]),
  total = ref(0),
  projects = ref(0),
  page = ref(1);

const qcDialog = ref(false);
const availableStock = ref<InventoryProductAvailability[]>([]);
const canViewInventory = computed(() => auth.canView('inventory'));
const qcTab = ref('coverage');
const scope = ref('latest');
const configDialog = ref(false);
const mcpSetupDialog = ref(false);
const mcpDirectory = 'D:/RD业务/CRM系统/services/acquisition-mcp';
const mcpAuthorizeCommand = `node "${mcpDirectory}/authorize.mjs"`;
const mcpClientConfig = JSON.stringify(
  {
    mcpServers: {
      'ruiding-acquisition': { command: 'node', args: [`${mcpDirectory}/server.mjs`] },
    },
  },
  null,
  2,
);
const mcpConnection = ref<{ port: number; code: string }>();
const mcpConnecting = ref(false);
const mcpConnected = ref(false);
const mcpConnectionError = ref('');

async function copyText(value: string) {
  try {
    await navigator.clipboard.writeText(value);
    ElMessage.success('已复制');
  } catch {
    ElMessage.warning('无法自动复制，请选中文本手动复制');
  }
}

async function connectMcp() {
  if (!mcpConnection.value) return;
  mcpConnecting.value = true;
  mcpConnectionError.value = '';
  try {
    await connectLocalAcquisitionMcp(mcpConnection.value.port, mcpConnection.value.code);
    mcpConnected.value = true;
    mcpConnection.value = undefined;
    if (URL.canParse(location.href)) {
      const url = new URL(location.href);
      url.searchParams.delete('mcp_port');
      url.hash = '';
      history.replaceState(history.state, '', url);
    }
  } catch (error) {
    mcpConnectionError.value = error instanceof Error ? error.message : '连接失败，请重试';
  } finally {
    mcpConnecting.value = false;
  }
}
const classificationConfig = ref<AcquisitionClassificationConfig>(
  cloneDefaultAcquisitionClassificationConfig(),
);

// 上传日期筛选：'all' | 'latest' | 'YYYY-MM-DD'
const selectedDate = ref<string>('latest');
const selectedDateInitialized = ref(false);

// 变动性质次级快筛：'all' | 'updated' | 'new'
const changeFilter = ref<'all' | 'updated' | 'new'>('all');
const watchFilter = ref<'all' | 'watched' | 'unwatched'>('all');
const canSetWatched = computed(() => auth.canEdit('opportunity') || auth.canEdit('research'));
const savingWatch = ref(new Set<number>());

// 全局搜索词
const searchKeyword = ref('');

// Excel 式列头筛选
const colFilters = ref({
  stage: [] as string[],
  position: [] as string[],
  province: [] as string[],
  buyer: [] as string[],
  coreOnly: false,
  inStockOnly: false,
  amountTier: [] as string[],
  reachability: [] as string[],
  deadlineBuckets: [] as DeadlineFilterBucket[],
});


const loading = ref(false),
  error = ref(''),
  busy = ref(false);
const fileInput = ref<HTMLInputElement>(),
  uploadDialog = ref(false),
  uploadError = ref(''),
  selectedFile = ref(''),
  uploadPreview = ref<AcquisitionUpload>();
const uploadCheck = ref<AcquisitionUploadCheck>();
let uploadCheckSequence = 0;
const uploadActions = {
  new: '新增', changed: '更新', evidence: '补证', reviewed: '仅记复查', needs_review: '待核对',
} as const;
const detail = ref<Awaited<ReturnType<typeof acquisitionDetail>>>(),
  runDetail = ref<Awaited<ReturnType<typeof acquisitionRun>>>(),
  showDetail = ref(false),
  showRun = ref(false);
const currentCandidateId = ref<number | null>(null);
const detailLoading = ref(false);
let detailRequestId = 0;

const latest = computed(() => overview.value?.runs[0]);
const gapCount = computed(
  () => runDetail.value?.gaps.reduce((count, g) => count + g.items.length, 0) ?? 0,
);

const classifiedItems = computed<ClassifiedRecord[]>(() =>
  items.value.map((item) => {
    const classification = classifyAcquisitionCandidate(item.payload, classificationConfig.value);
    return {
      ...item,
      stockMatches: item.payload.demands.map((demand) => ({
        demand,
        products: availableStock.value.filter((product) =>
          matchesInventoryProduct(demand.name, product),
        ),
      })),
      classification: {
        ...classification,
        position: {
          ...classification.position,
          name: stripEmoji(classification.position.name),
        },
      },
    };
  }),
);

const isUpdated = (item: AcquisitionRecord) => ['changed', 'evidence'].includes(item.lastChange);

// 提取所有有上传/更新记录的日期列表（倒序）
const availableDates = computed(() => {
  const map = new Map<string, { total: number; updatedCount: number; newCount: number }>();
  for (const item of items.value) {
    const d = item.lastSeenAt ? utc8DateKey(item.lastSeenAt) : '';
    if (!d) continue;
    let entry = map.get(d);
    if (!entry) {
      entry = { total: 0, updatedCount: 0, newCount: 0 };
      map.set(d, entry);
    }
    entry.total += 1;
    if (isUpdated(item)) {
      entry.updatedCount += 1;
    } else {
      entry.newCount += 1;
    }
  }
  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, counts]) => ({ date, ...counts }));
});

const latestDateKey = computed(() => availableDates.value[0]?.date ?? '');
const latestDateCount = computed(() => availableDates.value[0]?.total ?? 0);

// 实际生效的选中日期：'latest' 映射到具体最新日期
const effectiveSelectedDate = computed(() => {
  if (selectedDate.value === 'latest') {
    return latestDateKey.value || 'all';
  }
  return selectedDate.value;
});

// 判断当前条目在其所属或选定日期下是否属于“新收录”
function isItemNew(item: AcquisitionRecord, date?: string) {
  if (isUpdated(item)) return false;
  if (item.lastChange === 'new') return true;
  const targetDate = date || (effectiveSelectedDate.value !== 'all' ? effectiveSelectedDate.value : undefined);
  if (targetDate) {
    return utc8DateKey(item.firstSeenAt) === targetDate;
  }
  return isUtc8Today(item.firstSeenAt);
}

// 第一层时间分流（按选定日期或全部历史）
const dateFilteredItems = computed(() => {
  if (effectiveSelectedDate.value === 'all') {
    return classifiedItems.value;
  }
  return classifiedItems.value.filter(
    (item) => utc8DateKey(item.lastSeenAt) === effectiveSelectedDate.value,
  );
});

// 当前日期范围下的统计（全部/更新/新增）
const dateFilteredStats = computed(() => {
  let updatedCount = 0;
  let newCount = 0;
  const list = dateFilteredItems.value;
  for (const item of list) {
    if (isUpdated(item)) {
      updatedCount += 1;
    } else if (isItemNew(item)) {
      newCount += 1;
    }
  }
  return {
    total: list.length,
    updatedCount,
    newCount,
  };
});

// 采购生命周期排序权重（由早到晚，意向期最前）

// 商机定位优先级排序权重（高优跟进排前）
const positionPriorityOrder: Record<string, number> = {
  'golden-intent': 1,
  'urgent-tender': 2,
  'channel-partner': 3,
  'regular-watch': 4,
  'system-excluded': 99,
};

// 动态提取筛选候选项
const positionOptions = computed(() => [
  ...classificationConfig.value.rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({ id: rule.id, name: stripEmoji(rule.name) })),
  { id: 'system-excluded', name: '已排除/失效' },
]);

const buyerSearch = ref('');
const allBuyerOptions = computed(() => {
  const set = new Set<string>();
  for (const item of items.value) {
    if (item.payload?.buyer?.trim()) set.add(item.payload.buyer.trim());
  }
  return [...set].sort((a, b) => a.localeCompare(b, 'zh-CN'));
});
const displayedBuyerOptions = computed(() => {
  const kw = buyerSearch.value.trim().toLowerCase();
  if (!kw) return allBuyerOptions.value;
  return allBuyerOptions.value.filter((b) => b.toLowerCase().includes(kw));
});

const stageNames: Record<string, string> = {
  intention: '采购意向',
  open: '招标中',
  changed: '更正公告',
  terminated: '终止作废',
  failed: '流标/废标',
  retender: '重新采购',
  result: '中标/成交结果',
  contract: '合同公告',
  early: '早期立项',
  background: '背景信息',
};

const fact = (c: AcquisitionCandidate, field: string) =>
  c.facts.find((f) => f.field === field)?.value;

const isSnippetFact = (c: AcquisitionCandidate, field: string) => {
  const f = c.facts.find((item) => item.field === field);
  if (!f) return false;
  return !f.evidenceIds.some((id) => {
    const ev = c.evidence.find((e) => e.id === id);
    return ev && ['original', 'attachment'].includes(ev.kind);
  });
};

const stageThemeMap: Record<string, { label: string; theme: 'open' | 'result' | 'intention' | 'early' | 'failed' | 'muted' }> = {
  open: { label: '招标中', theme: 'open' },
  result: { label: '中标/成交结果', theme: 'result' },
  contract: { label: '合同公告', theme: 'result' },
  intention: { label: '采购意向', theme: 'intention' },
  early: { label: '早期立项', theme: 'early' },
  changed: { label: '更正公告', theme: 'intention' },
  retender: { label: '重新采购', theme: 'open' },
  terminated: { label: '终止作废', theme: 'muted' },
  failed: { label: '流标/废标', theme: 'failed' },
  background: { label: '背景信息', theme: 'muted' },
};

const stageMeta = (c: AcquisitionCandidate) => {
  const val = fact(c, 'stage') || '';
  return stageThemeMap[val] ?? { label: stageNames[val] || val || '待定', theme: 'muted' as const };
};

const PROVINCE_KEYS = [
  '北京', '天津', '上海', '重庆',
  '河北', '山西', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南', '广东', '海南',
  '四川', '贵州', '云南', '陕西', '甘肃', '青海', '台湾',
  '内蒙古', '广西', '西藏', '宁夏', '新疆',
  '香港', '澳门',
];

function normalizeProvince(raw: string): string {
  for (const key of PROVINCE_KEYS) {
    if (raw.includes(key)) {
      if (['北京', '天津', '上海', '重庆'].includes(key)) return `${key}市`;
      if (['内蒙古', '广西', '西藏', '宁夏', '新疆', '香港', '澳门'].includes(key)) return `${key}自治区`;
      return `${key}省`;
    }
  }
  return raw;
}

function resolveCandidateProvince(c: AcquisitionCandidate): string | undefined {
  if (c.region?.province) {
    return normalizeProvince(c.region.province);
  }
  if (c.judgment) {
    const match = c.judgment.match(/【(?:搜索线索[·\-])?地区】\s*([^\s。；，]+)/);
    if (match && match[1]) {
      return normalizeProvince(match[1]);
    }
  }
  if (c.buyer) {
    for (const key of PROVINCE_KEYS) {
      if (c.buyer.includes(key)) {
        return normalizeProvince(key);
      }
    }
  }
  return undefined;
}

const stageLabel = (c: AcquisitionCandidate) => stageMeta(c).label;
const regionLabel = (c: AcquisitionCandidate): string => {
  if (c.region?.province) {
    return `${[c.region.province, c.region.city].filter(Boolean).join(' · ')}${c.region.subject === 'project' ? '（项目地）' : ''}`;
  }
  const prov = resolveCandidateProvince(c);
  if (prov) {
    if (c.judgment) {
      const match = c.judgment.match(/【(?:搜索线索[·\-])?地区】\s*([^\s。；，]+)(?:\s+([^\s。；，]+))?/);
      if (match && match[2] && match[2] !== prov && !prov.includes(match[2])) {
        return `${prov} · ${match[2]}`;
      }
    }
    return prov;
  }
  return '-';
};

const provinceSearch = ref('');

const stageOptions = computed(() => {
  const presentStages = new Set(classifiedItems.value.map((item) => item.classification.stage));
  return Object.entries(stageNames)
    .filter(([key]) => presentStages.has(key))
    .map(([key, name]) => ({ id: key, name }));
});

const allProvinceOptions = computed(() => {
  const provinces = new Set<string>();
  for (const item of classifiedItems.value) {
    const p = resolveCandidateProvince(item.payload);
    if (p) provinces.add(p);
  }
  return Array.from(provinces).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
});

const displayedProvinceOptions = computed(() => {
  const q = provinceSearch.value.trim().toLowerCase();
  if (!q) return allProvinceOptions.value;
  return allProvinceOptions.value.filter((prov) => prov.toLowerCase().includes(q));
});

const amountTierOptions = computed(() => [
  { id: 'large', name: `大单（≥${classificationConfig.value.highAmountWan}万）` },
  {
    id: 'medium',
    name: `主力单（${classificationConfig.value.mediumAmountWan}-${classificationConfig.value.highAmountWan}万）`,
  },
  { id: 'small', name: '小单' },
  { id: 'unknown', name: '预算待核' },
]);

const reachabilityOptions = [
  { id: 'has_mobile', name: '有直接手机' },
  { id: 'has_phone', name: '仅座机/电话' },
  { id: 'email_only', name: '仅邮箱' },
  { id: 'missing', name: '缺联系人' },
];

const reachabilityNames: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'primary' | 'info' }
> = {
  has_mobile: { label: '有直接手机', tone: 'success' },
  has_phone: { label: '仅座机/电话', tone: 'warning' },
  email_only: { label: '仅邮箱', tone: 'primary' },
  missing: { label: '缺联系人', tone: 'info' },
};

const hasActiveFilters = computed(() => {
  return (
    watchFilter.value !== 'all' ||
    colFilters.value.stage.length > 0 ||
    colFilters.value.position.length > 0 ||
    colFilters.value.province.length > 0 ||
    colFilters.value.buyer.length > 0 ||
    colFilters.value.coreOnly ||
    colFilters.value.inStockOnly ||
    colFilters.value.amountTier.length > 0 ||
    colFilters.value.reachability.length > 0 ||
    colFilters.value.deadlineBuckets.length > 0
  );
});

function resetAllFilters() {
  colFilters.value.stage = [];
  colFilters.value.position = [];
  colFilters.value.province = [];
  colFilters.value.buyer = [];
  colFilters.value.coreOnly = false;
  colFilters.value.inStockOnly = false;
  colFilters.value.amountTier = [];
  colFilters.value.reachability = [];
  colFilters.value.deadlineBuckets = [];
  provinceSearch.value = '';
  buyerSearch.value = '';
  searchKeyword.value = '';
  changeFilter.value = 'all';
  watchFilter.value = 'all';
  selectedDate.value = latestDateKey.value || 'latest';
  acquisitionTable.value?.clear();
}

// 筛选当前候选范围
const filteredItems = computed(() => {
  // 1. 第一层：时间/日期分流
  let result = dateFilteredItems.value;
  const watchState = watchFilter.value;
  if (watchState !== 'all') {
    result = result.filter((item) => item.watched === (watchState === 'watched'));
  }

  // 2. 第二层：变动性质快筛
  if (changeFilter.value === 'updated') {
    result = result.filter((item) => isUpdated(item));
  } else if (changeFilter.value === 'new') {
    result = result.filter((item) => isItemNew(item));
  }

  // 3. 全局关键字模糊搜索
  const kw = searchKeyword.value.trim().toLowerCase();
  if (kw) {
    result = result.filter((item) => {
      const buyer = (item.payload.buyer || '').toLowerCase();
      const title = (item.payload.title || '').toLowerCase();
      const region = regionLabel(item.payload).toLowerCase();
      const demands = (item.payload.demands || [])
        .map((d) => `${d.name} ${d.group}`)
        .join(' ')
        .toLowerCase();
      const specs = (item.payload.keySpecs?.text || '').toLowerCase();
      return (
        buyer.includes(kw) ||
        title.includes(kw) ||
        region.includes(kw) ||
        demands.includes(kw) ||
        specs.includes(kw)
      );
    });
  }

  // 4. 列头筛选过滤
  if (colFilters.value.stage.length > 0) {
    result = result.filter((item) => colFilters.value.stage.includes(item.classification.stage));
  }
  if (colFilters.value.position.length > 0) {
    result = result.filter((item) => colFilters.value.position.includes(item.classification.position.id));
  }
  if (colFilters.value.province.length > 0) {
    result = result.filter((item) => {
      const p = resolveCandidateProvince(item.payload);
      if (!p) return false;
      return colFilters.value.province.some((selected) => {
        return p === selected || p.includes(selected) || selected.includes(p);
      });
    });
  }
  if (colFilters.value.buyer.length > 0) {
    result = result.filter((item) => colFilters.value.buyer.includes(item.payload.buyer));
  }
  if (colFilters.value.coreOnly) {
    result = result.filter((item) => item.classification.productFit === 'core_match');
  }
  if (colFilters.value.inStockOnly) {
    result = result.filter((item) => item.stockMatches.some((match) => match.products.length > 0));
  }
  if (colFilters.value.amountTier.length > 0) {
    result = result.filter((item) =>
      colFilters.value.amountTier.includes(item.classification.amountTier),
    );
  }
  if (colFilters.value.reachability.length > 0) {
    result = result.filter((item) =>
      colFilters.value.reachability.includes(item.classification.reachability),
    );
  }
  if (colFilters.value.deadlineBuckets.length > 0) {
    result = result.filter((item) => {
      const dl = item.payload.facts.find((f) => f.field === 'deadline');
      const days = deadlineDaysRemaining(
        item.classification.stage,
        dl && dl.field === 'deadline' ? dl.date : undefined,
      );
      return matchesDeadlineBuckets(days, colFilters.value.deadlineBuckets);
    });
  }

  // 5. 默认排序：有更新的放在上面
  return [...result].sort((a, b) => {
    const aUpdated = isUpdated(a) ? 1 : 0;
    const bUpdated = isUpdated(b) ? 1 : 0;
    if (aUpdated !== bUpdated) {
      return bUpdated - aUpdated; // 有更新优先排在上面
    }
    const timeDiff = Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return b.id - a.id;
  });
});

const pageSize = 20;
const pagedItems = computed(() =>
  filteredItems.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);

const currentCandidateIndex = computed(() => {
  if (currentCandidateId.value === null) return -1;
  return filteredItems.value.findIndex((item) => item.id === currentCandidateId.value);
});

const names: Record<string, string> = {
  queued: '等待开始',
  running: '正在搜索',
  success: '上传记录齐全',
  partial: '已上传，仍有缺口',
  failed: '运行失败',
  new: '首次发现',
  changed: '事实变化',
  evidence: '补充证据',
  unchanged: '已重核未变',
  unverified: '未核成',
  not_checked: '本轮未查',
  procurement: '采购线索',
  early: '早期需求',
  channel: '合作渠道',
  background: '背景观察',
};
const label = (v: string) => names[v] ?? v;

const contactRoles: Record<string, string> = {
  buyer: '采购人',
  project: '项目联系人',
  agency: '代理机构',
  supplier: '供货方',
  channel: '渠道',
  other: '其他联系方',
};
const supplierRoles: Record<string, string> = {
  winner: '中标/成交单位',
  supplier: '供货方',
  channel: '渠道',
};



function contactBrief(c: AcquisitionCandidate) {
  const contact = c.contacts?.[0];
  if (!contact) return '缺公开联系人';
  const roleName = contactRoles[contact.role] || contact.role;
  const nameOrDept = [contact.name, contact.department].filter(Boolean).join(' ');
  return [roleName, nameOrDept].filter(Boolean).join(' · ') || roleName;
}

function formatDeadlineDisplay(c: AcquisitionCandidate) {
  const stage = fact(c, 'stage');
  if (stage && ['result', 'contract', 'terminated'].includes(stage)) {
    return '不适用（已结案）';
  }
  const f = c.facts.find((item) => item.field === 'deadline');
  if (!f) return '未公布';
  if (!f.date) return f.value;

  // Only shorten a single, unambiguous date/time in the saved deadline text.
  const [date, anotherDate] = f.value.matchAll(/(\d{4})[-年](\d{1,2})[-月](\d{1,2})日?(?!\d)/g);
  if (!date || anotherDate) return f.value;
  const [matched, year, month = '', day = ''] = date;
  if ([year, month.padStart(2, '0'), day.padStart(2, '0')].join('-') !== f.date) return f.value;
  const [time, anotherTime] = f.value.matchAll(
    /(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d(?:[:：][0-5]\d)?\b(?![:：])/g,
  );
  if (!time) return /\d/.test(f.value.replace(matched, '')) ? f.value : f.date;
  const dateEnd = date.index + matched.length;
  const between = f.value.slice(dateEnd, time.index);
  return !anotherTime && time.index >= dateEnd && /^[\sT]*$/.test(between)
    ? `${f.date} ${time[0].replaceAll('：', ':')}`
    : f.value;
}

const candidateClick = (row: AcquisitionRecord) => openCandidate(row.id);

async function toggleWatched(row: AcquisitionRecord) {
  if (savingWatch.value.has(row.id)) return;
  savingWatch.value.add(row.id);
  try {
    const { watched } = await acquisitionSetWatched(row.id, !row.watched);
    const item = items.value.find((item) => item.id === row.id);
    if (item) item.watched = watched;
    page.value = Math.min(page.value, Math.max(1, Math.ceil(filteredItems.value.length / pageSize)));
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : '保存关注失败，请重试');
  } finally {
    savingWatch.value.delete(row.id);
  }
}
const when = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString('zh-CN', { hour12: false }) : '尚未检查';

let loadSequence = 0;
async function load() {
  const sequence = ++loadSequence;
  loading.value = true;
  error.value = '';
  try {
    const [o, stock] = await Promise.all([
      acquisitionOverview(),
      canViewInventory.value ? inventoryProductAvailability() : Promise.resolve([]),
    ]);
    const first = await acquisitionList(1, undefined, 100);
    const remainingPages = Math.ceil(first.total / first.pageSize);
    const rest = [];
    for (let nextPage = 2; nextPage <= remainingPages; nextPage += 1) {
      rest.push(await acquisitionList(nextPage, undefined, 100));
      if (sequence !== loadSequence) return;
    }
    if (sequence !== loadSequence) return;
    overview.value = o;
    availableStock.value = stock;
    items.value = [first, ...rest].flatMap((result) => result.items);
    total.value = first.total;
    projects.value = first.projects;
    if (!selectedDateInitialized.value && availableDates.value.length > 0) {
      selectedDate.value = availableDates.value[0]?.date ?? 'all';
      selectedDateInitialized.value = true;
    }
    if ((page.value - 1) * pageSize >= first.total) page.value = 1;
  } catch (e) {
    if (sequence === loadSequence) error.value = e instanceof Error ? e.message : '读取失败';
  } finally {
    if (sequence === loadSequence) loading.value = false;
  }
}

function saveClassificationConfig(value: AcquisitionClassificationConfig) {
  classificationConfig.value = value;
  const accountId = auth.account?.id;
  if (!accountId) return;
  try {
    localStorage.setItem(
      `crm:acquisition-classification-config:${accountId}`,
      JSON.stringify(value),
    );
    ElMessage.success('分级与标签规则已保存');
  } catch {
    ElMessage.warning('规则已在当前页面生效，但浏览器未能保存；刷新后可能丢失。');
  }
}

function loadClassificationConfig(accountId: number | undefined) {
  classificationConfig.value = cloneDefaultAcquisitionClassificationConfig();
  if (!accountId) return;
  try {
    const raw = localStorage.getItem(`crm:acquisition-classification-config:${accountId}`);
    if (!raw) return;
    const parsed = acquisitionClassificationConfigSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) throw new Error('invalid local classification config');
    classificationConfig.value = parsed.data;
  } catch {
    ElMessage.warning('本机保存的分级规则无法读取，当前已使用系统默认值。');
  }
}

async function downloadPack() {
  busy.value = true;
  try {
    const pack = await acquisitionResearchPack();
    downloadExportFile(
      new Blob([JSON.stringify(pack, null, 2)], { type: 'application/json;charset=utf-8' }),
      `获客研究资料_${pack.generatedAt.slice(0, 10)}_${pack.resultTemplate.requestId.slice(0, 8)}.json`,
    );
    ElMessage.success('完整研究资料已下载，以后在本机接着上轮继续研究，完成后上传新结果即可');
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '下载失败');
  } finally {
    busy.value = false;
  }
}

async function selectFile(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  input.value = '';
  if (!file) return;
  const checkSequence = ++uploadCheckSequence;
  uploadDialog.value = true;
  selectedFile.value = file.name;
  uploadError.value = '';
  uploadPreview.value = undefined;
  uploadCheck.value = undefined;
  try {
    if (file.size > ACQUISITION_UPLOAD_MAX_BYTES)
      throw new Error('结果文件不能超过4MB，请仅保留必要的公开证据短摘');
    let raw: unknown;
    try {
      raw = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
    } catch {
      throw new Error('文件不是有效的JSON结果，请让本机AI按研究资料中的格式重新生成');
    }
    const parsed = acquisitionUploadSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      if (!issue)
        throw new Error('结果文件不符合上传格式，请让本机AI按下载的研究资料重新生成JSON结果');
      let context = '';
      const path = issue.path;
      const rawObj = raw as AcquisitionUpload;
      if (path[0] === 'reports' && typeof path[1] === 'number') {
        const report = rawObj?.reports?.[path[1]];
        const group = report?.group ? `【${report.group}】` : '';
        if (path[2] === 'report' && path[3] === 'candidates' && typeof path[4] === 'number') {
          const cand = report?.report?.candidates?.[path[4]];
          const candName = cand?.buyer || cand?.title || `第${path[4] + 1}条`;
          const field = path.slice(5).join('.');
          context = `${group}候选“${candName}”的 ${field} 字段：`;
        } else if (path[2] === 'report' && path[3] === 'checks') {
          context = `${group}检查项：`;
        } else {
          context = `${group}：`;
        }
      } else if (path[0] === 'traces' && typeof path[1] === 'number') {
        context = `第${path[1] + 1}条工具记录：`;
      }
      let msg = issue.message;
      if (msg === 'Invalid URL' || msg.toLowerCase().includes('invalid url')) {
        msg = '来源链接须为有效的 HTTP 或 HTTPS 网页地址，且不能包含账号或密码';
      }
      throw new Error(context ? `格式错误（${context}${msg}）` : msg);
    }
    const check = await acquisitionCheckUpload(parsed.data);
    if (checkSequence !== uploadCheckSequence || !uploadDialog.value) return;
    uploadPreview.value = parsed.data;
    uploadCheck.value = check;
  } catch (e) {
    if (checkSequence === uploadCheckSequence && uploadDialog.value)
      uploadError.value = e instanceof Error ? e.message : '读取文件失败';
  }
}

async function uploadResult() {
  if (!uploadPreview.value || !uploadCheck.value || uploadCheck.value.items.some((i) => i.action === 'needs_review')) return;
  busy.value = true;
  uploadError.value = '';
  try {
    const receipt = await acquisitionUpload(uploadPreview.value);
    uploadDialog.value = false;
    scope.value = 'latest';
    page.value = 1;
    const message = receipt.duplicate
      ? '这个文件已上传，本次没有重复保存'
      : `已保存本轮${receipt.candidates}项研究候选`;
    if (receipt.status === 'partial') ElMessage.warning(`${message}；研究仍有缺口，详见本轮记录`);
    else ElMessage.success(message);
    await load();
    await openRun(receipt.id);
  } catch (e) {
    uploadError.value = e instanceof Error ? e.message : '上传失败，请保留文件后重试';
  } finally {
    busy.value = false;
  }
}

async function openCandidate(id: number) {
  currentCandidateId.value = id;
  showDetail.value = true;
  detailLoading.value = true;
  const requestId = ++detailRequestId;
  try {
    const res = await acquisitionDetail(id);
    if (requestId === detailRequestId) {
      detail.value = res;
    }
  } catch (e) {
    if (requestId === detailRequestId) {
      ElMessage.error(e instanceof Error ? e.message : '读取失败');
    }
  } finally {
    if (requestId === detailRequestId) {
      detailLoading.value = false;
    }
  }
}

function handleNavigateCandidate(direction: 'prev' | 'next') {
  const idx = currentCandidateIndex.value;
  if (idx === -1) return;
  const targetIdx = direction === 'prev' ? idx - 1 : idx + 1;
  if (targetIdx >= 0 && targetIdx < filteredItems.value.length) {
    const nextItem = filteredItems.value[targetIdx];
    if (nextItem) {
      void openCandidate(nextItem.id);
    }
  }
}

async function openRun(id: number) {
  try {
    runDetail.value = await acquisitionRun(id);
    showRun.value = true;
  } catch (e) {
    ElMessage.error(e instanceof Error ? e.message : '读取失败');
  }
}

function isValidUrl(raw?: string): boolean {
  if (!raw) return false;
  return URL.canParse(raw);
}

onMounted(() => {
  if (URL.canParse(location.href)) {
    const url = new URL(location.href);
    const port = Number(url.searchParams.get('mcp_port'));
    const code = new URLSearchParams(url.hash.slice(1)).get('mcp-pairing');
    if (
      Number.isInteger(port) &&
      port >= 1024 &&
      port <= 65535 &&
      code &&
      /^[a-f0-9]{64}$/.test(code)
    )
      mcpConnection.value = { port, code };
  }
  void load();
});

watch(
  () => auth.account?.id,
  (accountId) => loadClassificationConfig(accountId),
  { immediate: true },
);

watch(
  [selectedDate, changeFilter, watchFilter, searchKeyword, colFilters],
  () => {
    page.value = 1;
  },
  { deep: true },
);

const tableViewActive = ref(false);
const acquisitionTable = ref<{ clear: () => void }>();
function budgetForSort(row: ClassifiedRecord) {
  const budget = row.payload.facts.find((item) => item.field === 'budget');
  return budget && budget.field === 'budget' ? budget.amountWan : undefined;
}
function deadlineForSort(row: ClassifiedRecord) {
  const deadline = row.payload.facts.find((item) => item.field === 'deadline');
  return deadline && deadline.field === 'deadline' ? deadline.date || deadline.value : undefined;
}

const watchedInDateCount = computed(
  () => dateFilteredItems.value.filter((item) => item.watched).length,
);

const dynamicRulePulseItems = computed(() =>
  classificationConfig.value.rules
    .filter((rule) => rule.enabled && !rule.fallback)
    .map((rule) => ({
      id: rule.id,
      name: stripEmoji(rule.name),
      color: rule.color,
      count: dateFilteredItems.value.filter(
        (item) => item.classification.position.id === rule.id,
      ).length,
      active:
        colFilters.value.position.length === 1 && colFilters.value.position[0] === rule.id,
    })),
);

function toggleRulePulse(ruleId: string) {
  if (colFilters.value.position.length === 1 && colFilters.value.position[0] === ruleId) {
    colFilters.value.position = [];
  } else {
    colFilters.value.position = [ruleId];
  }
}

function toggleWatchPulse() {
  watchFilter.value = watchFilter.value === 'watched' ? 'all' : 'watched';
}

const activeFilterChips = computed(() => {
  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (changeFilter.value !== 'all') {
    chips.push({
      key: 'change',
      label: `变动: ${changeFilter.value === 'updated' ? '有更新' : '新收录'}`,
      clear: () => {
        changeFilter.value = 'all';
      },
    });
  }
  if (watchFilter.value !== 'all') {
    chips.push({
      key: 'watch',
      label: `关注: ${watchFilter.value === 'watched' ? '已关注' : '未关注'}`,
      clear: () => {
        watchFilter.value = 'all';
      },
    });
  }
  if (colFilters.value.stage.length > 0) {
    const namesText = colFilters.value.stage.map((s) => stageNames[s] || s).join('、');
    chips.push({
      key: 'stage',
      label: `阶段: ${namesText}`,
      clear: () => {
        colFilters.value.stage = [];
      },
    });
  }
  if (colFilters.value.position.length > 0) {
    const posMap = new Map(positionOptions.value.map((p) => [p.id, p.name]));
    const namesText = colFilters.value.position.map((p) => posMap.get(p) || p).join('、');
    chips.push({
      key: 'position',
      label: `定位: ${namesText}`,
      clear: () => {
        colFilters.value.position = [];
      },
    });
  }
  if (colFilters.value.province.length > 0) {
    chips.push({
      key: 'province',
      label: `地区: ${colFilters.value.province.join('、')}`,
      clear: () => {
        colFilters.value.province = [];
        provinceSearch.value = '';
      },
    });
  }
  if (colFilters.value.buyer.length > 0) {
    chips.push({
      key: 'buyer',
      label: `采购单位: ${colFilters.value.buyer.length} 家`,
      clear: () => {
        colFilters.value.buyer = [];
        buyerSearch.value = '';
      },
    });
  }
  if (colFilters.value.coreOnly) {
    chips.push({
      key: 'coreOnly',
      label: '仅看核心主力品',
      clear: () => {
        colFilters.value.coreOnly = false;
      },
    });
  }
  if (colFilters.value.inStockOnly) {
    chips.push({
      key: 'inStockOnly',
      label: '仅看有未锁定现货',
      clear: () => {
        colFilters.value.inStockOnly = false;
      },
    });
  }
  if (colFilters.value.amountTier.length > 0) {
    const tierMap = new Map(amountTierOptions.value.map((t) => [t.id, t.name]));
    chips.push({
      key: 'amountTier',
      label: `预算: ${colFilters.value.amountTier.map((t) => tierMap.get(t) || t).join('、')}`,
      clear: () => {
        colFilters.value.amountTier = [];
      },
    });
  }
  if (colFilters.value.reachability.length > 0) {
    chips.push({
      key: 'reachability',
      label: `触达: ${colFilters.value.reachability.map((r) => reachabilityNames[r]?.label || r).join('、')}`,
      clear: () => {
        colFilters.value.reachability = [];
      },
    });
  }
  if (colFilters.value.deadlineBuckets.length > 0) {
    const bucketMap = new Map(DEADLINE_FILTER_OPTIONS.map((b) => [b.id, b.label]));
    chips.push({
      key: 'deadlineBuckets',
      label: `时效: ${colFilters.value.deadlineBuckets.map((b) => bucketMap.get(b) || b).join('、')}`,
      clear: () => {
        colFilters.value.deadlineBuckets = [];
      },
    });
  }
  return chips;
});

function deadlineSummary(c: AcquisitionCandidate): {
  text: string;
  subText: string;
  urgency: 'urgent' | 'overdue' | 'closed' | 'normal' | 'none';
} {
  const stage = fact(c, 'stage');
  const published = fact(c, 'publishedAt') || '-';
  if (stage && ['result', 'contract', 'terminated'].includes(stage)) {
    return { text: '已结案', subText: `发布 ${published}`, urgency: 'closed' };
  }
  const f = c.facts.find((item) => item.field === 'deadline');
  if (!f) {
    return { text: '未公布', subText: `发布 ${published}`, urgency: 'none' };
  }
  const days = deadlineDaysRemaining(stage, f.field === 'deadline' ? f.date : undefined);
  if (days !== null) {
    if (days === 0) {
      return { text: '今日截止', subText: f.date || `发布 ${published}`, urgency: 'urgent' };
    }
    if (days > 0 && days <= 3) {
      return { text: `剩 ${days} 天`, subText: f.date || `发布 ${published}`, urgency: 'urgent' };
    }
    if (days > 3) {
      return { text: `剩 ${days} 天`, subText: f.date || `发布 ${published}`, urgency: 'normal' };
    }
    return {
      text: `已逾期 ${Math.abs(days)} 天`,
      subText: f.date || `发布 ${published}`,
      urgency: 'overdue',
    };
  }
  return {
    text: formatDeadlineDisplay(c),
    subText: `发布 ${published}`,
    urgency: 'normal',
  };
}

const priorityRuleIds = computed(
  () => new Set(classificationConfig.value.rules.filter((r) => r.enabled && !r.fallback).map((r) => r.id)),
);

function rowClassName({ row }: { row: ClassifiedRecord }) {
  if (row.classification.stage === 'failed') return 'acq-row acq-row--failed';
  if (
    row.classification.stage === 'terminated' ||
    row.classification.position.id === 'system-excluded'
  ) {
    return 'acq-row acq-row--muted';
  }
  if (priorityRuleIds.value.has(row.classification.position.id)) {
    return 'acq-row acq-row--priority';
  }
  return 'acq-row';
}

const coverageCompleteCount = computed(
  () => overview.value?.groups.filter((g) => g.lastComplete).length ?? 0,
);

const opsBadge = computed(() =>
  acquisitionOpsBadge({
    researchMode: latest.value?.researchMode,
    candidateCount: latest.value?.candidateCount,
    handSearchComplete: coverageCompleteCount.value,
  }),
);

const opsStatusTone = computed(() => acquisitionOpsStatusTone(latest.value?.status));

function handleOpsCommand(command: string) {
  if (command === 'qc') qcDialog.value = true;
  else if (command === 'mcp') mcpSetupDialog.value = true;
  else if (command === 'pack') void downloadPack();
  else if (command === 'latest-run' && latest.value) void openRun(latest.value.id);
}
</script>

<template>
  <section class="acquisition-page" aria-labelledby="acquisition-title">
    <header class="page-heading">
      <div class="heading-main">
        <h1 id="acquisition-title">每日公开信息获客</h1>
        <p class="heading-desc">发现新的使用单位、采购事项和合作渠道。</p>
      </div>
      <div class="controls">
        <el-dropdown v-if="overview" trigger="click" @command="handleOpsCommand">
          <el-button class="ops-menu-btn">
            <span class="ops-status-dot" :class="`tone-${opsStatusTone}`" />
            <span>数据与运维</span>
            <span class="ops-coverage-badge">{{ opsBadge.text }}</span>
            <el-icon class="el-icon--right"><ArrowDown /></el-icon>
          </el-button>
          <template #dropdown>
            <el-dropdown-menu class="ops-dropdown-menu">
              <div class="ops-summary-header">
                <div class="ops-summary-row">
                  <span class="ops-summary-label">最近上传</span>
                  <span class="ops-summary-val">{{ overview.lastUploadedAt ? when(overview.lastUploadedAt) : '尚未上传' }}</span>
                </div>
                <div class="ops-summary-row">
                  <span class="ops-summary-label">全库线索</span>
                  <span class="ops-summary-val">{{ total }} 项（{{ projects }} 个项目）</span>
                </div>
              </div>
              <el-dropdown-item v-if="latest" command="latest-run" divided>
                本轮记录（{{ latest.researchMode === 'elt' ? opsBadge.text : `${latest.groups.length} 组` }}{{ latest.status === 'partial' ? ' · 待补' : latest.status === 'failed' ? ' · 失败' : '' }}）
              </el-dropdown-item>
              <el-dropdown-item command="qc">运行与质检台账</el-dropdown-item>
              <template v-if="auth.isAdmin">
                <el-dropdown-item command="mcp" divided>连接 MCP</el-dropdown-item>
                <el-dropdown-item command="pack" :disabled="busy">下载研究资料</el-dropdown-item>
              </template>
            </el-dropdown-menu>
          </template>
        </el-dropdown>

        <el-button :icon="Setting" @click="configDialog = true">分级与标签规则</el-button>
        <el-button :loading="loading" @click="load">刷新</el-button>
        <template v-if="auth.isAdmin">
          <el-button type="primary" :loading="busy" @click="fileInput?.click()">上传结果</el-button>
          <input
            ref="fileInput"
            type="file"
            accept=".json,application/json"
            aria-label="选择本机研究结果JSON文件"
            hidden
            @change="selectFile"
          />
        </template>
      </div>
    </header>

    <el-dialog
      v-if="auth.isAdmin"
      v-model="mcpSetupDialog"
      title="连接获客 MCP"
      width="min(620px, 94vw)"
    >
      <p>首次连接或更换旧授权时，在本机终端运行下方命令，再到打开的 Preview 获客页确认。新授权不会自动到期。</p>
      <el-input :model-value="mcpAuthorizeCommand" readonly aria-label="本机授权命令" />
      <el-button link type="primary" @click="copyText(mcpAuthorizeCommand)">复制授权命令</el-button>
      <p>在同一 Windows 用户下运行的 Agent 可以共用授权。添加本地 MCP 时选择 stdio，命令填 node，参数填下方的 server.mjs 路径。支持 JSON 的客户端可直接复制这段配置。</p>
      <el-input
        :model-value="mcpClientConfig"
        type="textarea"
        :rows="9"
        readonly
        aria-label="Agent MCP 配置"
      />
      <el-button link type="primary" @click="copyText(mcpClientConfig)">复制 Agent 配置</el-button>
    </el-dialog>

    <el-alert
      v-if="mcpConnection && auth.isAdmin"
      title="连接本机获客MCP"
      type="info"
      :closable="false"
      show-icon
    >
      <p>
        允许本机 Agent 上传公开获客结果、查询回执、读取研究资料和重点库存清单。此授权不会自动到期，由 Windows 当前用户加密保存。修改 CRM 密码会撤销已有的本机授权。
      </p>
      <el-button type="primary" :loading="mcpConnecting" @click="connectMcp"
        >确认连接本机 MCP</el-button
      >
      <p v-if="mcpConnectionError">{{ mcpConnectionError }}</p>
    </el-alert>
    <el-alert
      v-if="mcpConnected"
      title="本机 MCP 已连接，同一 Windows 用户下的 Agent 可以使用获客工具"
      type="success"
      :closable="false"
      show-icon
    />

    <el-alert v-if="error" :title="error" type="error" show-icon :closable="false">
      <el-button @click="load">重试读取</el-button>
    </el-alert>

    <div v-loading="loading" class="work-surface">
      <!-- 1. 今日重点快筛条（不写死分级标签，动态读取规则） -->
      <div class="pulse-strip" role="region" aria-label="今日重点快筛">
        <div class="pulse-group">
          <button
            type="button"
            class="pulse-item"
            :class="{ 'is-active': changeFilter === 'all' && watchFilter === 'all' && colFilters.position.length === 0 }"
            @click="changeFilter = 'all'; watchFilter = 'all'; colFilters.position = []"
          >
            <span class="pulse-num">{{ dateFilteredStats.total }}</span>
            <span class="pulse-label">当前批次</span>
          </button>
          <button
            type="button"
            class="pulse-item"
            :class="{ 'is-active': changeFilter === 'updated' }"
            @click="changeFilter = changeFilter === 'updated' ? 'all' : 'updated'"
          >
            <span class="pulse-num is-warn">{{ dateFilteredStats.updatedCount }}</span>
            <span class="pulse-label">
              <span class="status-pulse-dot dot-changed inline-dot" />有更新
            </span>
          </button>
          <button
            type="button"
            class="pulse-item"
            :class="{ 'is-active': changeFilter === 'new' }"
            @click="changeFilter = changeFilter === 'new' ? 'all' : 'new'"
          >
            <span class="pulse-num is-success">{{ dateFilteredStats.newCount }}</span>
            <span class="pulse-label">
              <span class="status-pulse-dot dot-new inline-dot" />新收录
            </span>
          </button>
          <button
            type="button"
            class="pulse-item"
            :class="{ 'is-active': watchFilter === 'watched' }"
            @click="toggleWatchPulse"
          >
            <span class="pulse-num is-accent">{{ watchedInDateCount }}</span>
            <span class="pulse-label">已关注</span>
          </button>
        </div>

        <div v-if="dynamicRulePulseItems.length" class="pulse-divider" />

        <div v-if="dynamicRulePulseItems.length" class="pulse-rules">
          <button
            v-for="rule in dynamicRulePulseItems"
            :key="rule.id"
            type="button"
            class="pulse-rule-chip"
            :class="[`tone-${rule.color}`, { 'is-active': rule.active }]"
            @click="toggleRulePulse(rule.id)"
          >
            <span class="pulse-rule-name">{{ rule.name }}</span>
            <span class="pulse-rule-count">{{ rule.count }}</span>
          </button>
        </div>
      </div>

      <!-- 2. 顶部工作流工具栏：统一控件高度 -->
      <div class="toolbar-strip">
        <div class="time-filter-controls">
          <div class="date-filter-box">
            <span class="filter-group-label">日期</span>
            <el-radio-group v-model="selectedDate" class="clean-segmented-group" aria-label="上传日期">
              <el-radio-button :value="latestDateKey || 'latest'">
                最新批次 {{ latestDateKey ? `(${latestDateKey.slice(5)})` : '' }}
              </el-radio-button>
              <el-radio-button value="all">
                全部历史
              </el-radio-button>
            </el-radio-group>

            <el-select
              v-if="availableDates.length > 1"
              v-model="selectedDate"
              placeholder="指定日期"
              class="date-select-dropdown"
              style="width: 175px"
            >
              <template #prefix>
                <el-icon><Calendar /></el-icon>
              </template>
              <el-option
                value="all"
                :label="`全部历史 (共 ${items.length} 条)`"
              />
              <el-option
                v-for="d in availableDates"
                :key="d.date"
                :value="d.date"
                :label="`${d.date.slice(5)} (${d.total}条${d.updatedCount > 0 ? ' · ' + d.updatedCount + '更新' : ''})`"
              />
            </el-select>
          </div>
        </div>

        <div class="toolbar-actions">
          <el-select v-model="watchFilter" aria-label="关注状态" class="watch-filter">
            <el-option label="全部关注状态" value="all" />
            <el-option label="已关注" value="watched" />
            <el-option label="未关注" value="unwatched" />
          </el-select>
          <el-input
            v-model="searchKeyword"
            placeholder="搜索客户、项目、产品或地区..."
            clearable
            :prefix-icon="Search"
            class="table-search-input"
          />
          <el-button
            v-if="hasActiveFilters || searchKeyword || changeFilter !== 'all' || selectedDate !== (latestDateKey || 'latest')"
            plain
            @click="resetAllFilters"
          >
            重置筛选
          </el-button>
        </div>
      </div>

      <!-- 3. 活跃筛选条件条 -->
      <div v-if="activeFilterChips.length" class="active-filter-bar" aria-label="当前已选筛选条件">
        <span class="active-filter-label">已选条件</span>
        <div class="active-filter-chips">
          <button
            v-for="chip in activeFilterChips"
            :key="chip.key"
            type="button"
            class="active-filter-chip"
            :title="`移除 ${chip.label}`"
            @click="chip.clear()"
          >
            <span>{{ chip.label }}</span>
            <el-icon class="chip-close-icon"><Close /></el-icon>
          </button>
          <button type="button" class="active-filter-clear" @click="resetAllFilters">
            清空全部
          </button>
        </div>
      </div>

      <!-- 4. 数据表格 -->
      <ListTable
        table-id="acquisition"
        ref="acquisitionTable"
        :all-rows="filteredItems"
        :data="pagedItems"
        :row-class-name="rowClassName"
        empty-text="暂无匹配商机，请调整筛选或上传研究结果。"
        class="acquisition-table"
        @row-click="candidateClick"
      >
        <!-- 列 1：关注（52px 星标图标） -->
        <el-table-column label="关注" width="56" align="center">
          <template #default="{ row }">
            <button
              v-if="canSetWatched"
              type="button"
              class="watch-star-btn"
              :class="{ 'is-watched': row.watched }"
              :aria-pressed="row.watched"
              :aria-label="row.watched ? '取消团队关注' : '标记为团队关注'"
              :title="row.watched ? '取消团队关注' : '标记为团队关注'"
              :disabled="loading || savingWatch.has(row.id)"
              @click.stop="toggleWatched(row)"
            >
              <el-icon :size="16">
                <StarFilled v-if="row.watched" />
                <Star v-else />
              </el-icon>
            </button>
            <el-icon
              v-else-if="row.watched"
              :size="15"
              class="watch-star-readonly is-watched"
              title="团队已关注"
            >
              <StarFilled />
            </el-icon>
            <span v-else class="muted">-</span>
          </template>
        </el-table-column>

        <!-- 列 2：阶段与定位 -->
        <ListTableColumn
          field="position"
          label="阶段与定位"
          :width="150"
          filter-label="筛选阶段与定位"
          filter-width="420px"
          :extra-active="colFilters.stage.length > 0 || colFilters.position.length > 0"
          :sort-labels="{ asc: '优先级从高到低', desc: '优先级从低到高' }"
          :sort-value="(row) => positionPriorityOrder[row.classification.position.id] ?? 50"
        >
          <template #filter="{ close }">
            <div class="dual-filter-panel">
              <div class="dual-filter-columns">
                <div class="dual-filter-col">
                  <div class="dual-filter-col__head">
                    <span class="dual-filter-col__title">公告阶段</span>
                    <el-button
                      v-if="colFilters.stage.length > 0"
                      link
                      type="primary"
                      size="small"
                      @click="colFilters.stage = []"
                    >清空</el-button>
                  </div>
                  <el-checkbox-group v-model="colFilters.stage" class="dual-filter-col__list">
                    <el-checkbox
                      v-for="opt in stageOptions"
                      :key="opt.id"
                      :value="opt.id"
                      class="dual-filter-checkbox"
                    >{{ opt.name }}</el-checkbox>
                  </el-checkbox-group>
                </div>

                <div class="dual-filter-divider"></div>

                <div class="dual-filter-col">
                  <div class="dual-filter-col__head">
                    <span class="dual-filter-col__title">商机定位</span>
                    <el-button
                      v-if="colFilters.position.length > 0"
                      link
                      type="primary"
                      size="small"
                      @click="colFilters.position = []"
                    >清空</el-button>
                  </div>
                  <el-checkbox-group v-model="colFilters.position" class="dual-filter-col__list">
                    <el-checkbox
                      v-for="opt in positionOptions"
                      :key="opt.id"
                      :value="opt.id"
                      class="dual-filter-checkbox"
                    >{{ opt.name }}</el-checkbox>
                  </el-checkbox-group>
                </div>
              </div>

              <div class="dual-filter-footer">
                <el-button size="small" @click="close">关闭</el-button>
                <el-button type="primary" size="small" @click="close">确定</el-button>
              </div>
            </div>
          </template>

          <template #default="{ row }">
            <div class="composite-cell-col1">
              <div class="stage-badge-line" :class="`theme-${stageMeta(row.payload).theme}`">
                <span class="stage-status-dot" />
                <span class="stage-status-text">{{ stageMeta(row.payload).label }}</span>
              </div>
              <el-tooltip
                :content="`建议动作：${row.classification.position.suggestedAction}`"
                placement="top-start"
              >
                <div class="position-sub-pill" :class="`pos-${row.classification.position.id}`">
                  <span class="pos-text">{{ row.classification.position.name }}</span>
                </div>
              </el-tooltip>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 3：采购单位（独立列） -->
        <ListTableColumn
          field="buyer"
          label="采购单位"
          :min-width="190"
          :value="(row) => [row.payload.buyer, regionLabel(row.payload)]"
          filter-label="筛选地区与采购单位"
          filter-width="480px"
          :extra-active="colFilters.province.length > 0 || colFilters.buyer.length > 0"
        >
          <template #filter="{ close }">
            <div class="dual-filter-panel">
              <div class="dual-filter-columns">
                <div class="dual-filter-col">
                  <div class="dual-filter-col__head">
                    <span class="dual-filter-col__title">所属地区</span>
                    <el-button
                      v-if="colFilters.province.length > 0"
                      link
                      type="primary"
                      size="small"
                      @click="colFilters.province = []; provinceSearch = ''"
                    >清空</el-button>
                  </div>
                  <el-input
                    v-model="provinceSearch"
                    placeholder="搜索地区..."
                    size="small"
                    clearable
                    :prefix-icon="Search"
                    class="dual-filter-search"
                    @click.stop
                  />
                  <el-checkbox-group v-model="colFilters.province" class="dual-filter-col__list">
                    <el-checkbox
                      v-for="prov in displayedProvinceOptions"
                      :key="prov"
                      :value="prov"
                      class="dual-filter-checkbox"
                    >{{ prov }}</el-checkbox>
                    <div v-if="displayedProvinceOptions.length === 0" class="dual-filter-empty">
                      无匹配地区
                    </div>
                  </el-checkbox-group>
                </div>

                <div class="dual-filter-divider"></div>

                <div class="dual-filter-col">
                  <div class="dual-filter-col__head">
                    <span class="dual-filter-col__title">采购单位</span>
                    <el-button
                      v-if="colFilters.buyer.length > 0"
                      link
                      type="primary"
                      size="small"
                      @click="colFilters.buyer = []; buyerSearch = ''"
                    >清空</el-button>
                  </div>
                  <el-input
                    v-model="buyerSearch"
                    placeholder="搜索单位..."
                    size="small"
                    clearable
                    :prefix-icon="Search"
                    class="dual-filter-search"
                    @click.stop
                  />
                  <el-checkbox-group v-model="colFilters.buyer" class="dual-filter-col__list">
                    <el-checkbox
                      v-for="b in displayedBuyerOptions"
                      :key="b"
                      :value="b"
                      class="dual-filter-checkbox"
                      :title="b"
                    >{{ b }}</el-checkbox>
                    <div v-if="displayedBuyerOptions.length === 0" class="dual-filter-empty">
                      无匹配单位
                    </div>
                  </el-checkbox-group>
                </div>
              </div>

              <div class="dual-filter-footer">
                <el-button size="small" @click="close">关闭</el-button>
                <el-button type="primary" size="small" @click="close">确定</el-button>
              </div>
            </div>
          </template>

          <template #default="{ row }">
            <div class="buyer-cell">
              <strong class="buyer-name" :title="row.payload.buyer">{{ row.payload.buyer }}</strong>
              <span v-if="regionLabel(row.payload) !== '-'" class="buyer-region-text">
                {{ regionLabel(row.payload) }}
              </span>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 4：项目名称（独立列） -->
        <ListTableColumn
          field="project"
          label="项目名称"
          :min-width="250"
          :value="(row) => [row.payload.title, row.payload.projectNo]"
        >
          <template #default="{ row }">
            <div class="project-cell">
              <div class="project-line">
                <span
                  v-if="isUpdated(row)"
                  class="status-pulse-dot dot-changed"
                  aria-label="状态有更新"
                  title="状态有更新"
                ></span>
                <span
                  v-else-if="isItemNew(row)"
                  class="status-pulse-dot dot-new"
                  aria-label="新收录"
                  title="新收录"
                ></span>
                <button
                  type="button"
                  class="project-title-btn"
                  :title="row.payload.title"
                  @click.stop="openCandidate(row.id)"
                >
                  {{ row.payload.title }}
                </button>
              </div>
              <span v-if="row.payload.projectNo?.trim()" class="project-number">
                {{ row.payload.projectNo }}
              </span>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 5：匹配产品（核心主力品整合进产品行内） -->
        <ListTableColumn
          @clear-extra="colFilters.coreOnly = false; colFilters.inStockOnly = false"
          field="products"
          :value="(row) => row.stockMatches.map((match: ClassifiedRecord['stockMatches'][number]) => match.demand.name)"
          label="匹配产品"
          :extra-active="colFilters.coreOnly || colFilters.inStockOnly"
          min-width="210"
        >
          <template #filter-extra>
            <div class="excel-filter-panel">
              <div class="panel-head">
                <span>匹配要求</span>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="
                    colFilters.coreOnly = false;
                    colFilters.inStockOnly = false;
                  "
                >重置</el-button>
              </div>
              <div class="panel-options">
                <el-checkbox v-model="colFilters.coreOnly" class="panel-option">仅看核心主力品</el-checkbox>
                <el-checkbox
                  v-if="canViewInventory"
                  v-model="colFilters.inStockOnly"
                  class="panel-option"
                >仅看有未锁定现货</el-checkbox>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col3">
              <div v-if="row.stockMatches.length" class="product-rows">
                <div
                  v-for="(match, idx) in row.stockMatches"
                  :key="`${match.demand.group}:${match.demand.name}`"
                  class="product-row-item"
                >
                  <span
                    class="product-tag-capsule"
                    :class="{ 'is-core': row.classification.productFit === 'core_match' && idx === 0 }"
                    :title="row.classification.productFit === 'core_match' && idx === 0 ? `${match.demand.name}（核心主力品）` : match.demand.name"
                  >
                    <span
                      v-if="row.classification.productFit === 'core_match' && idx === 0"
                      class="core-inline-badge"
                    >核心</span>
                    <span class="product-capsule-name">{{ match.demand.name }}</span>
                  </span>
                  <router-link
                    v-for="product in match.products"
                    :key="`${product.productId}:${product.inventoryMode}`"
                    :to="inventoryProductLocation(product)"
                    class="stock-link-mini"
                    title="查看库存台账并展开该产品"
                    @click.stop
                  >
                    现货 {{ product.availableQuantity }}{{ product.unit || '件' }}
                  </router-link>
                </div>
              </div>
              <span v-else class="muted">-</span>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 6：预算（右对齐 + 档位字重分级） -->
        <ListTableColumn
          @clear-extra="colFilters.amountTier = []"
          column-type="number"
          :filter-value="(row) => budgetForSort(row)"
          field="budget"
          :value="(row) => formatBudgetAmount(row.payload)"
          :sort-value="(row) => budgetForSort(row)"
          label="预算"
          align="right"
          :extra-active="colFilters.amountTier.length > 0"
          width="128"
        >
          <template #filter-extra>
            <div class="excel-filter-panel">
              <div class="panel-head">
                <span>金额档次</span>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="colFilters.amountTier = []"
                >清空</el-button>
              </div>
              <el-checkbox-group v-model="colFilters.amountTier" class="panel-options">
                <el-checkbox
                  v-for="tier in amountTierOptions"
                  :key="tier.id"
                  :value="tier.id"
                  class="panel-option"
                >{{ tier.name }}</el-checkbox>
              </el-checkbox-group>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-budget">
              <template v-if="formatBudgetAmount(row.payload)">
                <div class="budget-value-row">
                  <span
                    v-if="isSnippetFact(row.payload, 'budget')"
                    class="evidence-tag-snippet"
                    title="来自公开搜索摘要"
                  >摘要</span>
                  <strong
                    class="budget-value"
                    :class="`tier-${row.classification.amountTier}`"
                  >
                    {{ formatBudgetAmount(row.payload) }}
                  </strong>
                </div>
              </template>
              <span v-else class="muted-budget">待核</span>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 7：触达状态（去胶囊，语义图标 + 紧凑文字） -->
        <ListTableColumn
          @clear-extra="colFilters.reachability = []"
          field="reachability"
          :value="(row) => [reachabilityNames[row.classification.reachability]?.label, contactBrief(row.payload)]"
          label="触达状态"
          :extra-active="colFilters.reachability.length > 0"
          width="140"
        >
          <template #filter-extra>
            <div class="excel-filter-panel">
              <div class="panel-head">
                <span>触达情况</span>
                <el-button
                  link
                  type="primary"
                  size="small"
                  @click="colFilters.reachability = []"
                >清空</el-button>
              </div>
              <el-checkbox-group v-model="colFilters.reachability" class="panel-options">
                <el-checkbox
                  v-for="r in reachabilityOptions"
                  :key="r.id"
                  :value="r.id"
                  class="panel-option"
                >{{ r.name }}</el-checkbox>
              </el-checkbox-group>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col4">
              <div class="reachability-line" :class="`tone-${reachabilityNames[row.classification.reachability]?.tone ?? 'info'}`">
                <el-icon class="reachability-icon" :size="13">
                  <Phone v-if="row.classification.reachability === 'has_mobile' || row.classification.reachability === 'has_phone'" />
                  <Message v-else-if="row.classification.reachability === 'email_only'" />
                  <User v-else />
                </el-icon>
                <span class="reachability-label">
                  {{ reachabilityNames[row.classification.reachability]?.label ?? '未知' }}
                </span>
              </div>
              <span class="contact-brief-text" :title="contactBrief(row.payload)">
                {{ contactBrief(row.payload) }}
              </span>
            </div>
          </template>
        </ListTableColumn>

        <!-- 列 8：截止时效（列表去掉原文链接，改按截止剩余天数分档筛选） -->
        <ListTableColumn
          column-type="date"
          field="deadline"
          :value="(row) => [deadlineSummary(row.payload).text, fact(row.payload, 'publishedAt')]"
          :sort-value="(row) => deadlineForSort(row)"
          label="截止时效"
          filter-label="按截止剩余天数筛选"
          filter-width="230px"
          :extra-active="colFilters.deadlineBuckets.length > 0"
          width="146"
        >
          <template #filter="{ close }">
            <div class="excel-filter-panel">
              <div class="panel-head">
                <span>截止剩余天数</span>
                <el-button
                  v-if="colFilters.deadlineBuckets.length > 0"
                  link
                  type="primary"
                  size="small"
                  @click="colFilters.deadlineBuckets = []"
                >清空</el-button>
              </div>
              <el-checkbox-group v-model="colFilters.deadlineBuckets" class="panel-options">
                <el-checkbox
                  v-for="bucket in DEADLINE_FILTER_OPTIONS"
                  :key="bucket.id"
                  :value="bucket.id"
                  class="panel-option"
                >{{ bucket.label }}</el-checkbox>
              </el-checkbox-group>
              <div class="dual-filter-footer" style="margin-top: 8px">
                <el-button size="small" @click="close">关闭</el-button>
                <el-button type="primary" size="small" @click="close">确定</el-button>
              </div>
            </div>
          </template>

          <template #default="{ row }">
            <div class="composite-cell-col5">
              <span
                class="deadline-val"
                :class="`urgency-${deadlineSummary(row.payload).urgency}`"
                :title="fact(row.payload, 'deadline') || deadlineSummary(row.payload).text"
              >
                {{ deadlineSummary(row.payload).text }}
              </span>
              <span class="published-time">
                {{ deadlineSummary(row.payload).subText }}
              </span>
            </div>
          </template>
        </ListTableColumn>
      </ListTable>

      <div class="table-footer-bar">
        <div class="table-stat-note">
          当前展示 <strong>{{ filteredItems.length }}</strong> 条商机
          <span v-if="filteredItems.length !== items.length" class="sub-stat-text">
            （当前批次 {{ dateFilteredStats.total }} 条 · 总计 {{ items.length }} 条）
          </span>
        </div>
        <el-pagination
          v-model:current-page="page"
          :page-size="pageSize"
          :total="filteredItems.length"
          layout="prev, pager, next"
        />
      </div>
    </div>

    <!-- 质检台账弹窗 -->
    <el-dialog
      v-model="qcDialog"
      title="获客运行与质检台账"
      width="min(980px, 96vw)"
      destroy-on-close
    >
      <el-tabs v-model="qcTab">
        <el-tab-pane
          :label="acquisitionLedgerIsHandSearch(latest?.researchMode) ? '33 组用途覆盖' : '本批 ELT'"
          name="coverage"
        >
          <template v-if="acquisitionLedgerIsHandSearch(latest?.researchMode)">
            <p class="muted" style="margin-bottom: 12px">全量 33 组仪器用途方向巡检状态台账：</p>
            <el-table :data="overview?.groups ?? []" empty-text="正在读取用途清单">
              <el-table-column prop="name" label="用途" min-width="240" />
              <el-table-column label="最近分配">
                <template #default="{ row }">{{ when(row.lastAssigned) }}</template>
              </el-table-column>
              <el-table-column label="最近上传的完整查询与复核" min-width="180">
                <template #default="{ row }">{{ when(row.lastComplete) }}</template>
              </el-table-column>
              <el-table-column label="接续状态">
                <template #default="{ row }">{{
                  !row.lastAssigned
                    ? '待轮换'
                    : !row.lastComplete
                      ? '已分配，仍待补查'
                      : '已查，继续轮换'
                }}</template>
              </el-table-column>
            </el-table>
          </template>
          <template v-else>
            <p class="muted" style="margin-bottom: 12px">本批按 ELT 模式入库，不按 33 组手搜覆盖计数。</p>
            <p>模式：ELT</p>
            <p>本批候选：{{ latest?.candidateCount ?? 0 }}</p>
            <p>运行状态：{{ label(latest?.status ?? '') }}</p>
          </template>
        </el-tab-pane>
        <el-tab-pane label="来源与读取健康" name="sources">
          <p class="muted" style="margin-bottom: 12px">公开招标与采购网数据源连通性及状态监控：</p>
          <el-table :data="overview?.sources ?? []">
            <el-table-column label="公开来源" min-width="240">
              <template #default="{ row }">
                <a v-if="isValidUrl(row.url)" :href="row.url" target="_blank" rel="noopener noreferrer">{{ row.url }}</a>
                <span v-else>{{ row.url }}</span>
                <p>{{ row.required ? '采购参考入口，按需查询' : '候选来源，持续观察' }}</p>
              </template>
            </el-table-column>
            <el-table-column prop="reason" label="保留原因" min-width="230" />
            <el-table-column label="最近原站读取成功">
              <template #default="{ row }">{{ when(row.lastSuccess) }}</template>
            </el-table-column>
            <el-table-column label="最近失败">
              <template #default="{ row }">{{ when(row.lastFailure) }}</template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
        <el-tab-pane label="历史运行记录" name="runs">
          <p class="muted" style="margin-bottom: 12px">本机研究上传批次与工具执行记录：</p>
          <el-table :data="overview?.runs ?? []" empty-text="尚未运行">
            <el-table-column label="开始时间">
              <template #default="{ row }">{{ when(row.startedAt) }}</template>
            </el-table-column>
            <el-table-column label="范围" min-width="240">
              <template #default="{ row }">{{ row.groups.join('、') }}</template>
            </el-table-column>
            <el-table-column label="状态">
              <template #default="{ row }">{{ label(row.status) }}<template v-if="row.researchMode === 'elt'"> · ELT {{ row.candidateCount ?? 0 }} 条</template></template>
            </el-table-column>
            <el-table-column label="查看">
              <template #default="{ row }">
                <el-button link type="primary" @click="openRun(row.id)">记录与缺口</el-button>
              </template>
            </el-table-column>
          </el-table>
        </el-tab-pane>
      </el-tabs>
    </el-dialog>

    <!-- 上传结果弹窗 -->
    <el-dialog
      v-model="uploadDialog"
      title="上传本机研究结果"
      width="min(640px, 96vw)"
      :close-on-click-modal="!busy"
      :show-close="!busy"
    >
      <p>{{ selectedFile }}</p>
      <el-alert v-if="uploadError" :title="uploadError" type="error" :closable="false" show-icon />
      <template v-if="uploadPreview">
        <p>研究时间：{{ when(uploadPreview.startedAt) }} 至 {{ when(uploadPreview.finishedAt) }}</p>
        <p>本轮范围：{{ uploadPreview.groups.join('、') }}</p>
        <p>
          {{ uploadPreview.reports.reduce((n, r) => n + r.report.candidates.length, 0) }}
          条候选记录，{{ uploadPreview.traces.length }} 条工具记录。
        </p>
        <p v-if="uploadCheck?.alreadySaved">该文件已有保存回执。</p>
        <div v-else-if="uploadCheck?.items.length" style="max-height: 260px; overflow-y: auto">
          <ul>
            <li v-for="(item, index) in uploadCheck.items" :key="index">
              {{ uploadActions[item.action] }} · {{ item.title }}
              <span v-if="item.candidateId"> #{{ item.candidateId }}</span>
              <span v-if="item.reason"> · {{ item.reason }}</span>
            </li>
          </ul>
        </div>
      </template>
      <template #footer>
        <el-button :disabled="busy" @click="uploadDialog = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!uploadPreview || uploadCheck?.items.some((i) => i.action === 'needs_review')" @click="uploadResult"
          >确认上传</el-button
        >
      </template>
    </el-dialog>

    <!-- 候选详情抽屉 -->
    <AcquisitionDetailDrawer
      v-model="showDetail"
      :candidate-id="currentCandidateId"
      :detail="detail || null"
      :loading="detailLoading"
      :current-index="currentCandidateIndex"
      :total-count="filteredItems.length"
      @navigate="handleNavigateCandidate"
      @select-candidate="openCandidate"
      @copy-text="copyText"
    />

    <!-- 运行轨迹弹窗 -->
    <el-dialog
      v-model="showRun"
      title="运行范围与实际轨迹"
      width="min(1080px, 96vw)"
      destroy-on-close
    >
      <div v-if="runDetail">
        <p>
          {{ label(runDetail.run.status) }} · {{ when(runDetail.run.startedAt) }} · 方法
          {{ runDetail.run.methodVersion }}
        </p>
        <details class="run-section">
          <summary>研究范围 · {{ runDetail.run.groups.length }} 组用途</summary>
          <p>{{ runDetail.run.groups.join('、') }}</p>
        </details>
        <el-alert
          v-if="runDetail.run.status === 'failed' && runDetail.run.error"
          :title="runDetail.run.error"
          type="error"
          :closable="false"
        />
        <section v-if="runDetail.gaps.length" class="run-section" aria-labelledby="run-gaps-title">
          <h2 id="run-gaps-title">
            {{ runDetail.gaps.length }} 组有待查事项 · 共 {{ gapCount }} 项
          </h2>
          <el-collapse>
            <el-collapse-item
              v-for="g in runDetail.gaps"
              :key="g.group"
              :title="`${g.group} · ${g.items.length} 项待查`"
            >
              <ul class="gap-list">
                <li v-for="item in g.items" :key="item">{{ item }}</li>
              </ul>
            </el-collapse-item>
          </el-collapse>
        </section>
        <details v-if="runDetail.run.summary" class="run-section">
          <summary>研究摘要</summary>
          <p class="run-text">{{ runDetail.run.summary }}</p>
        </details>
        <details
          v-if="runDetail.run.error && runDetail.run.status !== 'failed'"
          class="run-section"
        >
          <summary>查看上传时记录的提示</summary>
          <p class="run-text">{{ runDetail.run.error }}</p>
        </details>
        <details class="run-section">
          <summary>搜索与读取记录 · {{ runDetail.traces.length }} 条</summary>
          <el-collapse>
            <el-collapse-item
              v-for="t in runDetail.traces"
              :key="t.id"
              :title="
                t.tool === 'upload_manifest'
                  ? '本次上传回执'
                  : t.tool === 'review_report'
                    ? `${t.groupName} · 本机复核报告`
                    : `${t.id} · ${t.groupName} · ${label(t.direction)} · ${t.status === 'success' ? '上传记录为成功' : '上传记录为失败'} · ${t.phase === 'review' ? '独立复核' : '执行搜索'}`
              "
            >
              <pre>{{ t.input }}</pre>
              <pre>{{ t.output }}</pre>
            </el-collapse-item>
          </el-collapse>
        </details>
      </div>
    </el-dialog>

    <AcquisitionConfigDialog
      v-model="configDialog"
      :config="classificationConfig"
      @save="saveClassificationConfig"
    />
  </section>
</template>

<style scoped>
.acquisition-page {
  --acq-ink: var(--rd-ink, #132035);
  --acq-ink-soft: var(--rd-ink-soft, #46556d);
  --acq-muted: var(--rd-muted, #637087);
  --acq-surface: var(--rd-paper-raised, #ffffff);
  --acq-subtle: var(--rd-surface-subtle, #f7f9fc);
  --acq-line: var(--rd-line, #d8e0eb);
  --acq-line-soft: var(--el-border-color-light, #e6ecf4);
  --acq-accent: var(--rd-accent, #1468dc);
  --acq-accent-soft: var(--rd-accent-soft, #eaf2ff);
  --acq-success: var(--el-color-success, #00b42a);
  --acq-success-ink: var(--rd-success-ink, #0f7a2d);
  --acq-warn: var(--rd-watch, #ff7d00);
  --acq-warn-ink: var(--rd-warning-ink, #a34d00);
  --acq-danger: var(--rd-alert, #f53f3f);
  --acq-danger-ink: var(--rd-danger-ink, #c01b1b);

  display: flex;
  flex-direction: column;
  gap: 14px;
}

.page-heading {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
}

.heading-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.page-heading h1 {
  font-size: 20px;
  margin: 0;
  font-weight: 600;
  color: var(--acq-ink);
  line-height: 1.3;
}

.heading-desc,
.muted {
  color: var(--acq-muted);
  font-size: 13px;
  margin: 0;
}

.controls {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}

.ops-menu-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ops-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: var(--acq-success);
}
.ops-status-dot.tone-warn {
  background: var(--acq-warn);
}
.ops-status-dot.tone-fail {
  background: var(--acq-danger);
}

.ops-coverage-badge {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  color: var(--acq-muted);
  background: var(--acq-subtle);
  border: 1px solid var(--acq-line-soft);
  border-radius: 4px;
  padding: 0 5px;
  line-height: 1.4;
}

.ops-summary-header {
  padding: 8px 14px 6px;
  min-width: 230px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.ops-summary-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 12px;
  font-size: 12px;
}

.ops-summary-label {
  color: var(--acq-muted);
}

.ops-summary-val {
  color: var(--acq-ink);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.run-section {
  margin: 16px 0;
  overflow-wrap: anywhere;
}
.run-section summary {
  cursor: pointer;
  padding: 8px 0;
}
.run-section h2 {
  font-size: 16px;
  margin: 0;
}
.run-text {
  white-space: pre-line;
}
.gap-list {
  margin: 0;
  padding-left: 20px;
}
.gap-list li {
  margin: 8px 0;
}

.work-surface {
  background: var(--acq-surface);
  padding: 14px 16px 16px;
  border: 1px solid var(--acq-line-soft);
  border-radius: var(--rd-radius-lg, 8px);
}

/* 今日重点快筛条 */
.pulse-strip {
  display: flex;
  align-items: center;
  gap: 14px;
  flex-wrap: wrap;
  padding-bottom: 12px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--acq-line-soft);
}

.pulse-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.pulse-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 5px 10px;
  border-radius: var(--rd-radius, 6px);
  border: 1px solid transparent;
  background: var(--acq-subtle);
  color: var(--acq-ink-soft);
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.pulse-item:hover {
  background: var(--acq-accent-soft);
  color: var(--acq-ink);
}

.pulse-item.is-active {
  background: var(--acq-accent-soft);
  border-color: color-mix(in srgb, var(--acq-accent) 40%, #fff);
  color: var(--acq-accent);
}

.pulse-item:focus-visible,
.pulse-rule-chip:focus-visible,
.active-filter-chip:focus-visible,
.active-filter-clear:focus-visible,
.watch-star-btn:focus-visible,
.project-title-btn:focus-visible {
  outline: 2px solid var(--acq-accent);
  outline-offset: 2px;
}

.pulse-num {
  font-size: 16px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--acq-ink);
}
.pulse-num.is-warn {
  color: var(--acq-warn-ink);
}
.pulse-num.is-success {
  color: var(--acq-success-ink);
}
.pulse-num.is-accent {
  color: var(--acq-accent);
}
.pulse-item.is-active .pulse-num {
  color: var(--acq-accent);
}

.pulse-label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 500;
}

.pulse-divider {
  width: 1px;
  height: 20px;
  background: var(--acq-line);
}

.pulse-rules {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.pulse-rule-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 9999px;
  border: 1px solid var(--acq-line-soft);
  background: var(--acq-surface);
  color: var(--acq-ink-soft);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.pulse-rule-chip:hover {
  border-color: var(--acq-line);
  background: var(--acq-subtle);
}

.pulse-rule-chip.is-active {
  background: var(--acq-accent);
  border-color: var(--acq-accent);
  color: #fff;
}

.pulse-rule-count {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
  opacity: 0.85;
}

/* 顶部工作流工具栏 */
.toolbar-strip {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}

.time-filter-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.date-filter-box {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.filter-group-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--acq-ink-soft);
  white-space: nowrap;
}

.clean-segmented-group :deep(.el-radio-button__inner) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
}

.inline-dot {
  margin-top: 0 !important;
  margin-right: 1px !important;
}

.toolbar-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.watch-filter {
  width: 136px;
}

.table-search-input {
  width: 260px;
}

/* 活跃筛选条件条 */
.active-filter-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 6px 10px;
  margin-bottom: 10px;
  background: var(--acq-subtle);
  border: 1px solid var(--acq-line-soft);
  border-radius: var(--rd-radius, 6px);
}

.active-filter-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--acq-muted);
  white-space: nowrap;
}

.active-filter-chips {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.active-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 4px;
  border: 1px solid color-mix(in srgb, var(--acq-accent) 28%, #fff);
  background: var(--acq-accent-soft);
  color: var(--acq-accent);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.active-filter-chip:hover {
  background: color-mix(in srgb, var(--acq-accent) 16%, #fff);
}

.chip-close-icon {
  font-size: 11px;
}

.active-filter-clear {
  border: 0;
  background: transparent;
  color: var(--acq-muted);
  font-size: 12px;
  cursor: pointer;
  padding: 2px 6px;
}

.active-filter-clear:hover {
  color: var(--acq-ink);
  text-decoration: underline;
}

/* 底部状态与分页栏 */
.table-footer-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 14px;
  padding-top: 10px;
  border-top: 1px solid var(--acq-line-soft);
}
.table-stat-note {
  font-size: 12px;
  color: var(--acq-muted);
}
.table-stat-note strong {
  color: var(--acq-accent);
  font-variant-numeric: tabular-nums;
}
.sub-stat-text {
  color: var(--acq-muted);
}
.table-footer-bar :deep(.el-pagination) {
  margin-top: 0;
  padding: 0;
}

/* 漏斗筛选浮层面板 */
.excel-filter-panel {
  display: flex;
  flex-direction: column;
  max-height: 320px;
}
.panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--acq-line-soft);
  font-size: 12px;
  font-weight: 600;
}
.panel-options {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
  overflow-y: auto;
  max-height: 220px;
  padding-right: 4px;
}
.panel-option {
  margin-right: 0 !important;
  font-size: 13px;
}

/* 行级视觉权重：高优 / 流标红 / 降噪 */
.acquisition-table :deep(tr.acq-row > td.el-table__cell) {
  vertical-align: top;
  padding-top: 10px;
  padding-bottom: 10px;
}

.acquisition-table :deep(tr.acq-row--priority > td.el-table__cell:first-child) {
  box-shadow: inset 3px 0 0 var(--acq-accent);
}

.acquisition-table :deep(tr.acq-row--failed > td.el-table__cell:first-child) {
  box-shadow: inset 3px 0 0 var(--acq-danger);
}

.acquisition-table :deep(tr.acq-row--failed > td.el-table__cell) {
  background-color: color-mix(in srgb, var(--acq-danger) 3%, var(--acq-surface));
}

.acquisition-table :deep(tr.acq-row--muted > td.el-table__cell) {
  background-color: var(--acq-subtle);
  color: var(--acq-muted);
}

.acquisition-table :deep(tr.acq-row--muted .buyer-name),
.acquisition-table :deep(tr.acq-row--muted .project-title-btn),
.acquisition-table :deep(tr.acq-row--muted .budget-value) {
  color: var(--acq-muted);
  font-weight: 500;
}

/* 列 1：星标关注 */
.watch-star-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: var(--rd-radius, 6px);
  border: 1px solid transparent;
  background: transparent;
  color: var(--acq-muted);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.watch-star-btn:hover:not(:disabled) {
  background: var(--acq-subtle);
  color: var(--acq-warn);
}

.watch-star-btn.is-watched,
.watch-star-readonly.is-watched {
  color: var(--acq-warn);
}

.watch-star-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 列 2：阶段与定位 */
.composite-cell-col1 {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
}

.stage-badge-line {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
}

.stage-status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.theme-open .stage-status-dot { background: var(--acq-success); }
.theme-open .stage-status-text { color: var(--acq-success-ink); }
.theme-result .stage-status-dot { background: var(--acq-accent); }
.theme-result .stage-status-text { color: var(--acq-accent); }
.theme-intention .stage-status-dot { background: var(--acq-warn); }
.theme-intention .stage-status-text { color: var(--acq-warn-ink); }
.theme-early .stage-status-dot { background: #7c3aed; }
.theme-early .stage-status-text { color: #6d28d9; }
.theme-failed .stage-status-dot { background: var(--acq-danger); }
.theme-failed .stage-status-text { color: var(--acq-danger-ink); font-weight: 700; }
.theme-muted .stage-status-dot { background: var(--acq-muted); }
.theme-muted .stage-status-text { color: var(--acq-muted); font-weight: 500; }

.position-sub-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 1.35;
  user-select: none;
  font-weight: 500;
  background: var(--acq-subtle);
  color: var(--acq-ink-soft);
  border: 1px solid var(--acq-line-soft);
}

.position-sub-pill.pos-golden-intent {
  background: color-mix(in srgb, var(--acq-success) 10%, #fff);
  color: var(--acq-success-ink);
  border-color: color-mix(in srgb, var(--acq-success) 30%, #fff);
  font-weight: 600;
}
.position-sub-pill.pos-urgent-tender {
  background: var(--acq-accent-soft);
  color: var(--acq-accent);
  border-color: color-mix(in srgb, var(--acq-accent) 28%, #fff);
  font-weight: 600;
}
.position-sub-pill.pos-channel-partner {
  background: color-mix(in srgb, var(--acq-warn) 10%, #fff);
  color: var(--acq-warn-ink);
  border-color: color-mix(in srgb, var(--acq-warn) 28%, #fff);
}
.position-sub-pill.pos-regular-watch {
  background: var(--acq-subtle);
  color: var(--acq-muted);
  border-color: var(--acq-line-soft);
}
.position-sub-pill.pos-system-excluded {
  background: color-mix(in srgb, var(--acq-danger) 8%, #fff);
  color: var(--acq-danger-ink);
  border-color: color-mix(in srgb, var(--acq-danger) 24%, #fff);
}

/* 列 3：采购单位（独立列） */
.buyer-cell {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
}

.buyer-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--acq-ink);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  text-overflow: ellipsis;
}

.buyer-region-text {
  font-size: 11px;
  color: var(--acq-muted);
  line-height: 1.3;
}

/* 列 4：项目名称（独立列） */
.project-cell {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
}

.project-line {
  display: flex;
  align-items: flex-start;
  gap: 5px;
}

/* 呼吸动画 */
.status-pulse-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-top: 5px;
  flex-shrink: 0;
  animation: pulse-ring 3s cubic-bezier(0.215, 0.61, 0.355, 1) infinite;
}

.dot-new {
  background: var(--acq-success);
  box-shadow: 0 0 0 0 rgb(0 180 42 / 0.6);
}

.dot-changed {
  background: var(--acq-warn);
  box-shadow: 0 0 0 0 rgb(255 125 0 / 0.6);
}

@keyframes pulse-ring {
  0% {
    box-shadow: 0 0 0 0 rgb(0 180 42 / 0.55);
  }
  70% {
    box-shadow: 0 0 0 6px rgb(0 180 42 / 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgb(0 180 42 / 0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .status-pulse-dot {
    animation: none;
  }
}

.project-title-btn {
  white-space: normal;
  text-align: left;
  line-height: 1.4;
  height: auto;
  font-weight: 500;
  font-size: 13px;
  color: var(--acq-ink);
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
  transition: color 0.15s ease;
}

.project-title-btn:hover {
  color: var(--acq-accent);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.project-number {
  font-size: 11px;
  color: var(--acq-muted);
  font-family: var(--rd-mono, monospace);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 列 5：匹配产品 */
.composite-cell-col3 {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.product-rows {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.product-row-item {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 20px;
  flex-wrap: wrap;
}

.product-tag-capsule {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: var(--acq-subtle);
  color: var(--acq-ink);
  border: 1px solid var(--acq-line);
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 500;
  max-width: 100%;
  line-height: 1.4;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.product-tag-capsule.is-core {
  border-color: color-mix(in srgb, var(--acq-success) 38%, #fff);
  background: color-mix(in srgb, var(--acq-success) 8%, #fff);
}

.core-inline-badge {
  font-size: 10px;
  font-weight: 600;
  color: var(--acq-success-ink);
  background: color-mix(in srgb, var(--acq-success) 16%, #fff);
  padding: 0 4px;
  border-radius: 3px;
  line-height: 1.4;
  flex-shrink: 0;
}

.product-capsule-name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.stock-link-mini {
  display: inline-flex;
  align-items: center;
  padding: 0 5px;
  border-radius: 3px;
  background: var(--acq-accent-soft);
  color: var(--acq-accent);
  border: 1px solid color-mix(in srgb, var(--acq-accent) 28%, #fff);
  font-size: 11px;
  line-height: 1.35;
  text-decoration: none;
  font-weight: 500;
  white-space: nowrap;
}

.stock-link-mini:hover {
  text-decoration: underline;
}

/* 列 6：预算（右对齐 + 档位字重分级） */
.composite-cell-budget {
  display: flex;
  justify-content: flex-end;
  align-items: center;
}

.budget-value-row {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 5px;
}

.budget-value {
  color: var(--acq-ink);
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
}

.budget-value.tier-large {
  color: var(--acq-accent);
  font-weight: 700;
  font-size: 14px;
}

.budget-value.tier-medium {
  color: var(--acq-ink);
  font-weight: 600;
}

.budget-value.tier-small {
  color: var(--acq-ink-soft);
  font-weight: 400;
}

.evidence-tag-snippet {
  font-size: 10px;
  padding: 0 4px;
  height: 16px;
  line-height: 14px;
  background: var(--acq-subtle);
  color: var(--acq-muted);
  border: 1px solid var(--acq-line-soft);
  border-radius: 3px;
}

.muted-budget {
  font-size: 12px;
  color: var(--acq-muted);
}

/* 列 7：触达状态（去胶囊，语义图标 + 紧凑文字） */
.composite-cell-col4 {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.reachability-line {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--acq-muted);
}

.reachability-line.tone-success {
  color: var(--acq-success-ink);
}
.reachability-line.tone-warning {
  color: var(--acq-warn-ink);
}
.reachability-line.tone-primary {
  color: var(--acq-accent);
}
.reachability-line.tone-info {
  color: var(--acq-muted);
  font-weight: 500;
}

.contact-brief-text {
  font-size: 12px;
  color: var(--acq-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 128px;
}

/* 列 8：截止时效 */
.composite-cell-col5 {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.deadline-val {
  color: var(--acq-ink);
  font-weight: 500;
  line-height: 1.35;
}

.deadline-val.urgency-urgent {
  color: var(--acq-danger-ink);
  font-weight: 700;
}

.deadline-val.urgency-overdue {
  color: var(--acq-danger-ink);
  font-weight: 500;
}

.deadline-val.urgency-closed,
.deadline-val.urgency-none {
  color: var(--acq-muted);
  font-weight: 400;
}

.published-time {
  color: var(--acq-muted);
  font-size: 11px;
  line-height: 1.3;
}

@media (max-width: 1023px) {
  .acquisition-table {
    overflow-x: auto;
  }
}

@media (max-width: 760px) {
  .page-heading {
    align-items: flex-start;
    flex-direction: column;
  }
  .controls {
    flex-wrap: wrap;
  }
  .toolbar-strip {
    flex-direction: column;
    align-items: stretch;
  }
  .time-filter-controls {
    flex-direction: column;
    align-items: stretch;
  }
  .date-filter-box {
    flex-wrap: wrap;
  }
  .table-search-input,
  .watch-filter {
    width: 100%;
  }
}

/* 仿 Excel 双列并排筛选面板 */
.dual-filter-panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dual-filter-columns {
  display: flex;
  gap: 12px;
  align-items: stretch;
}
.dual-filter-col {
  flex: 1 1 50%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dual-filter-divider {
  width: 1px;
  background-color: var(--acq-line-soft);
}
.dual-filter-col__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-bottom: 4px;
  border-bottom: 1px solid var(--acq-line-soft);
}
.dual-filter-col__title {
  font-weight: 600;
  font-size: 13px;
  color: var(--acq-ink);
}
.dual-filter-col__list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 240px;
  overflow-y: auto;
  padding: 4px;
  border: 1px solid var(--acq-line-soft);
  border-radius: 4px;
}
.dual-filter-checkbox {
  margin-right: 0 !important;
  font-size: 13px;
}
.dual-filter-search {
  margin-bottom: 2px;
}
.dual-filter-empty {
  color: var(--acq-muted);
  font-size: 12px;
  padding: 8px 4px;
  text-align: center;
}
.dual-filter-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px solid var(--acq-line-soft);
}
</style>

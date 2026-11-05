<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { CaretTop, CaretBottom, Filter, Search, TopRight } from '@element-plus/icons-vue';
import {
  acquisitionUploadSchema,
  acquisitionClassificationConfigSchema,
  ACQUISITION_UPLOAD_MAX_BYTES,
  type AcquisitionOverview,
  type AcquisitionRecord,
  type AcquisitionUpload,
  type AcquisitionCandidate,
  type AcquisitionClassificationConfig,
  type InventoryProductAvailability,
} from '@ruiding/shared';
import {
  acquisitionOverview,
  acquisitionList,
  acquisitionDetail,
  acquisitionRun,
  acquisitionResearchPack,
  acquisitionUpload,
  connectLocalAcquisitionMcp,
} from '../../api/acquisition';
import { useAuthStore } from '../../stores/auth';
import { inventoryProductAvailability } from '../../api/inventory';
import { inventoryProductLocation, matchesInventoryProduct } from './utils/inventory';
import { isUtc8Today } from './utils/day';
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
const mcpConnection = ref<{ port: number; code: string }>();
const mcpConnecting = ref(false);
const mcpConnected = ref(false);
const mcpConnectionError = ref('');

async function connectMcp() {
  if (!mcpConnection.value) return;
  mcpConnecting.value = true;
  mcpConnectionError.value = '';
  try {
    await connectLocalAcquisitionMcp(mcpConnection.value.port, mcpConnection.value.code);
    mcpConnected.value = true;
    mcpConnection.value = undefined;
    const url = new URL(location.href);
    url.searchParams.delete('mcp_port');
    url.hash = '';
    history.replaceState(history.state, '', url);
  } catch (error) {
    mcpConnectionError.value = error instanceof Error ? error.message : '连接失败，请重试';
  } finally {
    mcpConnecting.value = false;
  }
}
const classificationConfig = ref<AcquisitionClassificationConfig>(
  cloneDefaultAcquisitionClassificationConfig(),
);

// Tab 状态：今日新发现 | 状态有更新 | 全部商机
const activeTab = ref<'new' | 'changed' | 'all'>('new');

// 全局搜索词
const searchKeyword = ref('');

// Excel 式列头筛选
const colFilters = ref({
  position: [] as string[],
  stage: [] as string[],
  province: [] as string[],
  coreOnly: false,
  inStockOnly: false,
  amountTier: [] as string[],
  reachability: [] as string[],
});

// Excel 式列头排序
type SortField = 'position' | 'stage' | 'budget' | 'deadline' | 'publishedAt';
const sortField = ref<SortField | null>(null);
const sortOrder = ref<'asc' | 'desc' | null>(null);

const loading = ref(false),
  error = ref(''),
  busy = ref(false);
const fileInput = ref<HTMLInputElement>(),
  uploadDialog = ref(false),
  uploadError = ref(''),
  selectedFile = ref(''),
  uploadPreview = ref<AcquisitionUpload>();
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

const isTodayNew = (item: AcquisitionRecord) => isUtc8Today(item.firstSeenAt);
const isUpdated = (item: AcquisitionRecord) => ['changed', 'evidence'].includes(item.lastChange);

// Tab 数量统计
const tabCounts = computed(() => {
  let newCount = 0;
  let changedCount = 0;
  for (const item of items.value) {
    if (isTodayNew(item)) newCount++;
    if (isUpdated(item)) changedCount++;
  }
  return {
    new: newCount,
    changed: changedCount,
    all: items.value.length,
  };
});

// 采购生命周期排序权重（由早到晚，意向期最前）
const stageLifecycleOrder: Record<string, number> = {
  intention: 1,
  early: 2,
  open: 3,
  changed: 4,
  failed: 5,
  retender: 6,
  result: 7,
  contract: 8,
  terminated: 9,
  background: 10,
};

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

const stageThemeMap: Record<string, { label: string; theme: 'open' | 'result' | 'intention' | 'early' | 'alert' | 'muted' }> = {
  open: { label: '招标中', theme: 'open' },
  result: { label: '中标/成交结果', theme: 'result' },
  contract: { label: '合同公告', theme: 'result' },
  intention: { label: '采购意向', theme: 'intention' },
  early: { label: '早期立项', theme: 'early' },
  changed: { label: '更正公告', theme: 'intention' },
  retender: { label: '重新采购', theme: 'open' },
  terminated: { label: '终止作废', theme: 'alert' },
  failed: { label: '流标/废标', theme: 'alert' },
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
    colFilters.value.position.length > 0 ||
    colFilters.value.stage.length > 0 ||
    colFilters.value.province.length > 0 ||
    colFilters.value.coreOnly ||
    colFilters.value.inStockOnly ||
    colFilters.value.amountTier.length > 0 ||
    colFilters.value.reachability.length > 0
  );
});

function resetAllFilters() {
  colFilters.value.position = [];
  colFilters.value.stage = [];
  colFilters.value.province = [];
  colFilters.value.coreOnly = false;
  colFilters.value.inStockOnly = false;
  colFilters.value.amountTier = [];
  colFilters.value.reachability = [];
  searchKeyword.value = '';
  sortField.value = null;
  sortOrder.value = null;
}

function toggleSort(field: SortField) {
  if (sortField.value !== field) {
    sortField.value = field;
    sortOrder.value = 'asc';
  } else if (sortOrder.value === 'asc') {
    sortOrder.value = 'desc';
  } else {
    sortField.value = null;
    sortOrder.value = null;
  }
}

// 统一过滤与排序处理流
const filteredAndSortedItems = computed(() => {
  // 1. Tab 分流
  let result = classifiedItems.value.filter((item) => {
    if (activeTab.value === 'new') {
      return isTodayNew(item);
    }
    if (activeTab.value === 'changed') {
      return isUpdated(item);
    }
    return true;
  });

  // 2. 全局关键字模糊搜索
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

  // 3. 列头筛选过滤
  if (colFilters.value.position.length > 0) {
    result = result.filter((item) =>
      colFilters.value.position.includes(item.classification.position.id),
    );
  }
  if (colFilters.value.stage.length > 0) {
    result = result.filter((item) => colFilters.value.stage.includes(item.classification.stage));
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

  // 4. 列头排序
  if (sortField.value && sortOrder.value) {
    const factor = sortOrder.value === 'asc' ? 1 : -1;
    const field = sortField.value;

    result = [...result].sort((a, b) => {
      if (field === 'position') {
        const orderA = positionPriorityOrder[a.classification.position.id] ?? 50;
        const orderB = positionPriorityOrder[b.classification.position.id] ?? 50;
        return (orderA - orderB) * factor;
      }
      if (field === 'stage') {
        const orderA = stageLifecycleOrder[a.classification.stage] ?? 99;
        const orderB = stageLifecycleOrder[b.classification.stage] ?? 99;
        return (orderA - orderB) * factor;
      }
      if (field === 'budget') {
        const getBudget = (row: ClassifiedRecord) => {
          const f = row.payload.facts.find((item) => item.field === 'budget');
          return f && f.field === 'budget' && typeof f.amountWan === 'number' ? f.amountWan : -1;
        };
        const valA = getBudget(a);
        const valB = getBudget(b);
        if (valA === -1 && valB === -1) return 0;
        if (valA === -1) return 1;
        if (valB === -1) return -1;
        return (valA - valB) * factor;
      }
      if (field === 'deadline') {
        const getDeadline = (row: ClassifiedRecord) => {
          const f = row.payload.facts.find((item) => item.field === 'deadline');
          return f && f.field === 'deadline' && f.date ? f.date : f ? f.value : '9999-99-99';
        };
        return getDeadline(a).localeCompare(getDeadline(b)) * factor;
      }
      if (field === 'publishedAt') {
        const getPub = (row: ClassifiedRecord) => {
          const f = row.payload.facts.find((item) => item.field === 'publishedAt');
          return f ? f.value : '';
        };
        return getPub(a).localeCompare(getPub(b)) * factor;
      }
      return 0;
    });
  }

  return result;
});

const pageSize = 20;
const pagedItems = computed(() =>
  filteredAndSortedItems.value.slice((page.value - 1) * pageSize, page.value * pageSize),
);

const currentTabTotal = computed(() => {
  if (activeTab.value === 'new') return tabCounts.value.new;
  if (activeTab.value === 'changed') return tabCounts.value.changed;
  return tabCounts.value.all;
});

const currentCandidateIndex = computed(() => {
  if (currentCandidateId.value === null) return -1;
  return filteredAndSortedItems.value.findIndex((item) => item.id === currentCandidateId.value);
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
  return f.value || f.date || '未公布';
}

const candidateClick = (row: AcquisitionRecord) => openCandidate(row.id);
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
  uploadDialog.value = true;
  selectedFile.value = file.name;
  uploadError.value = '';
  uploadPreview.value = undefined;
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
    uploadPreview.value = parsed.data;
  } catch (e) {
    uploadError.value = e instanceof Error ? e.message : '读取文件失败';
  }
}

async function uploadResult() {
  if (!uploadPreview.value) return;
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
  if (targetIdx >= 0 && targetIdx < filteredAndSortedItems.value.length) {
    const nextItem = filteredAndSortedItems.value[targetIdx];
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

onMounted(() => {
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
  void load();
});

watch(
  () => auth.account?.id,
  (accountId) => loadClassificationConfig(accountId),
  { immediate: true },
);

watch(
  [activeTab, searchKeyword, colFilters, sortField, sortOrder],
  () => {
    page.value = 1;
  },
  { deep: true },
);
</script>

<template>
  <section class="acquisition-page" aria-labelledby="acquisition-title">
    <header class="page-heading">
      <div>
        <h1 id="acquisition-title">每日公开信息获客</h1>
        <p>发现新的使用单位、采购事项和合作渠道。</p>
      </div>
      <div class="controls">
        <el-button @click="configDialog = true">分级与标签规则</el-button>
        <el-button @click="qcDialog = true">运行与质检</el-button>
        <el-button :loading="loading" @click="load">刷新</el-button>
        <template v-if="auth.isAdmin">
          <el-button :loading="busy" @click="downloadPack">下载研究资料</el-button>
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

    <el-alert
      v-if="mcpConnection && auth.isAdmin"
      title="连接本机获客MCP"
      type="info"
      :closable="false"
      show-icon
    >
      <p>
        允许本机 Codex 和 Antigravity 上传公开获客结果、查询回执及读取研究资料，有效期7天。凭据由
        Windows 当前用户加密保存；可在账号会话中撤销。
      </p>
      <el-button type="primary" :loading="mcpConnecting" @click="connectMcp"
        >确认连接本机MCP</el-button
      >
      <p v-if="mcpConnectionError">{{ mcpConnectionError }}</p>
    </el-alert>
    <el-alert
      v-if="mcpConnected"
      title="本机MCP已连接，Codex和Antigravity可使用获客上传工具"
      type="success"
      :closable="false"
      show-icon
    />

    <el-alert v-if="error" :title="error" type="error" show-icon :closable="false">
      <el-button @click="load">重试读取</el-button>
    </el-alert>

    <div v-if="overview" class="status-strip">
      <div>
        <span>最近上传时间</span>
        <strong>{{ overview.lastUploadedAt ? when(overview.lastUploadedAt) : '尚未上传' }}</strong>
      </div>
      <div>
        <span>用途覆盖</span>
        <strong>{{
          overview.groups.filter((g) => g.lastComplete).length === 33
            ? '33 组全覆盖'
            : `${overview.groups.filter((g) => g.lastComplete).length} / 33 组`
        }}</strong>
      </div>
      <div>
        <span>项目 / 包与轮次</span>
        <strong>{{ projects }} / {{ total }}</strong>
      </div>
      <div>
        <span>研究方式</span>
        <strong>本机运行后上传</strong>
      </div>
    </div>

    <div v-if="latest" class="run-summary">
      <b>本轮范围</b><span>{{ latest.groups.length }} 组用途</span>
      <el-button link type="primary" @click="openRun(latest.id)">查看运行与缺口</el-button>
      <p v-if="latest.status === 'partial'" class="muted run-note">结果已保存，部分查询待补充。</p>
      <p v-else-if="latest.status === 'failed'" class="failure">{{ latest.error }}</p>
    </div>

    <div v-loading="loading" class="work-surface">
      <!-- 顶部工作流工具栏：Tab 与 搜索栏 -->
      <div class="toolbar-strip">
        <el-radio-group v-model="activeTab" class="workflow-tabs" aria-label="商机分类视图">
          <el-radio-button value="new">
            今日新发现
            <span class="tab-badge" :class="{ 'has-count': tabCounts.new > 0 }">{{
              tabCounts.new
            }}</span>
          </el-radio-button>
          <el-radio-button value="changed">
            状态有更新
            <span class="tab-badge warning-badge" :class="{ 'has-count': tabCounts.changed > 0 }">{{
              tabCounts.changed
            }}</span>
          </el-radio-button>
          <el-radio-button value="all">
            全部商机
            <span class="tab-badge neutral-badge">{{ tabCounts.all }}</span>
          </el-radio-button>
        </el-radio-group>

        <div class="toolbar-actions">
          <el-input
            v-model="searchKeyword"
            placeholder="搜索客户、项目、产品或地区..."
            clearable
            :prefix-icon="Search"
            class="table-search-input"
          />
          <el-button
            v-if="hasActiveFilters || searchKeyword"
            size="small"
            type="info"
            plain
            @click="resetAllFilters"
          >
            重置筛选
          </el-button>
        </div>
      </div>

      <!-- 筛选统计提示行 -->
      <div v-if="hasActiveFilters || searchKeyword" class="active-filter-summary">
        <span>
          当前筛选出 <strong>{{ filteredAndSortedItems.length }}</strong> 条商机（当前视图共
          {{ currentTabTotal }} 条）
        </span>
      </div>

      <!-- 数据表格 -->
      <el-table
        :data="pagedItems"
        empty-text="暂无匹配商机，请调整筛选或上传研究结果。"
        class="acquisition-table"
        @row-click="candidateClick"
      >
        <!-- 1. 阶段与定位 -->
        <el-table-column width="140">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">阶段与定位</span>
              <div class="header-tools">
                <span
                  class="sort-box"
                  :class="{ active: sortField === 'position' }"
                  title="点击按跟进优先级排序"
                  @click.stop="toggleSort('position')"
                >
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'position' && sortOrder === 'asc' }"
                    ><CaretTop
                  /></el-icon>
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'position' && sortOrder === 'desc' }"
                    ><CaretBottom
                  /></el-icon>
                </span>
                <el-popover trigger="click" width="220" placement="bottom-start">
                  <template #reference>
                    <span
                      class="filter-box"
                      :class="{
                        'is-filtered':
                          colFilters.position.length > 0 || colFilters.stage.length > 0,
                      }"
                      title="筛选定位与阶段"
                      @click.stop
                    >
                      <el-icon><Filter /></el-icon>
                    </span>
                  </template>
                  <div class="excel-filter-panel">
                    <div class="panel-head">
                      <span>筛选商机定位</span>
                      <el-button link type="primary" size="small" @click="colFilters.position = []"
                        >清空</el-button
                      >
                    </div>
                    <el-checkbox-group v-model="colFilters.position" class="panel-options">
                      <el-checkbox
                        v-for="opt in positionOptions"
                        :key="opt.id"
                        :value="opt.id"
                        class="panel-option"
                        >{{ opt.name }}</el-checkbox
                      >
                    </el-checkbox-group>
                    <div class="panel-head" style="margin-top: 12px">
                      <span>筛选公告阶段</span>
                      <el-button link type="primary" size="small" @click="colFilters.stage = []"
                        >清空</el-button
                      >
                    </div>
                    <el-checkbox-group v-model="colFilters.stage" class="panel-options">
                      <el-checkbox
                        v-for="opt in stageOptions"
                        :key="opt.id"
                        :value="opt.id"
                        class="panel-option"
                        >{{ opt.name }}</el-checkbox
                      >
                    </el-checkbox-group>
                  </div>
                </el-popover>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col1">
              <div class="row-stage">
                <span class="stage-capsule mini" :class="`stage-${stageMeta(row.payload).theme}`">
                  <span class="stage-dot" />
                  <span class="stage-text">{{ stageMeta(row.payload).label }}</span>
                </span>
              </div>
              <el-tooltip
                :content="`建议动作：${row.classification.position.suggestedAction}`"
                placement="top-start"
              >
                <div class="position-soft-pill" :class="`pill-${row.classification.position.id}`">
                  <span class="indicator-dot"></span>
                  <span class="pill-text">{{ row.classification.position.name }}</span>
                </div>
              </el-tooltip>
            </div>
          </template>
        </el-table-column>

        <!-- 2. 采购单位与项目 -->
        <el-table-column min-width="280">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">采购单位与项目</span>
              <div class="header-tools">
                <el-popover trigger="click" width="220" placement="bottom-start">
                  <template #reference>
                    <span
                      class="filter-box"
                      :class="{ 'is-filtered': colFilters.province.length > 0 }"
                      title="筛选省份地区"
                      @click.stop
                    >
                      <el-icon><Filter /></el-icon>
                    </span>
                  </template>
                  <div class="excel-filter-panel">
                    <div class="panel-head">
                      <span>地区筛选</span>
                      <el-button
                        link
                        type="primary"
                        size="small"
                        @click="colFilters.province = []; provinceSearch = ''"
                        >清空</el-button
                      >
                    </div>
                    <div class="panel-search-box">
                      <el-input
                        v-model="provinceSearch"
                        placeholder="搜索省份/地区..."
                        size="small"
                        clearable
                        :prefix-icon="Search"
                        class="panel-filter-search"
                        @click.stop
                      />
                    </div>
                    <el-checkbox-group v-model="colFilters.province" class="panel-options">
                      <el-checkbox
                        v-for="prov in displayedProvinceOptions"
                        :key="prov"
                        :value="prov"
                        class="panel-option"
                        >{{ prov }}</el-checkbox
                      >
                      <div v-if="displayedProvinceOptions.length === 0" class="panel-empty-text">
                        无匹配地区
                      </div>
                    </el-checkbox-group>
                  </div>
                </el-popover>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col2">
              <div class="buyer-headline">
                <strong class="buyer-name" :title="row.payload.buyer">{{
                  row.payload.buyer
                }}</strong>
                <span v-if="regionLabel(row.payload) !== '-'" class="buyer-region-badge">
                  {{ regionLabel(row.payload) }}
                </span>
              </div>
              <div class="project-line">
                <span
                  v-if="isTodayNew(row)"
                  class="status-pulse-dot dot-new"
                  aria-label="今日新发现"
                  title="今日新发现"
                ></span>
                <span
                  v-if="isUpdated(row)"
                  class="status-pulse-dot dot-changed"
                  aria-label="状态有更新"
                  title="状态有更新"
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
            </div>
          </template>
        </el-table-column>

        <!-- 3. 匹配产品 -->
        <el-table-column min-width="220">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">匹配产品</span>
              <div class="header-tools">
                <el-popover trigger="click" width="220" placement="bottom-start">
                  <template #reference>
                    <button
                      type="button"
                      class="filter-box"
                      :class="{
                        'is-filtered': colFilters.coreOnly || colFilters.inStockOnly,
                      }"
                      aria-label="产品筛选"
                      title="产品筛选"
                      @click.stop
                    >
                      <el-icon><Filter /></el-icon>
                    </button>
                  </template>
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
                        >重置</el-button
                      >
                    </div>
                    <div class="panel-options">
                      <el-checkbox v-model="colFilters.coreOnly" class="panel-option"
                        >仅看核心主力品</el-checkbox
                      >
                      <el-checkbox
                        v-if="canViewInventory"
                        v-model="colFilters.inStockOnly"
                        class="panel-option"
                        >仅看有未锁定现货</el-checkbox
                      >
                    </div>
                  </div>
                </el-popover>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col3">
              <div v-if="row.stockMatches.length" class="product-rows">
                <div
                  v-for="match in row.stockMatches"
                  :key="`${match.demand.group}:${match.demand.name}`"
                  class="product-row-item"
                >
                  <span
                    class="product-tag-capsule"
                    :title="match.demand.name"
                  >
                    <span class="product-capsule-icon">⚗</span>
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
              <el-tag
                v-if="row.classification.productFit === 'core_match'"
                size="small"
                type="success"
                effect="light"
                class="core-tag-badge"
              >
                核心主力品
              </el-tag>
            </div>
          </template>
        </el-table-column>

        <!-- 4. 预算 -->
        <el-table-column width="130">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">预算</span>
              <div class="header-tools">
                <span
                  class="sort-box"
                  :class="{ active: sortField === 'budget' }"
                  title="点击按预算金额排序"
                  @click.stop="toggleSort('budget')"
                >
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'budget' && sortOrder === 'asc' }"
                    ><CaretTop
                  /></el-icon>
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'budget' && sortOrder === 'desc' }"
                    ><CaretBottom
                  /></el-icon>
                </span>
                <el-popover trigger="click" width="230" placement="bottom-start">
                  <template #reference>
                    <button
                      type="button"
                      class="filter-box"
                      :class="{
                        'is-filtered': colFilters.amountTier.length > 0,
                      }"
                      aria-label="金额筛选"
                      title="金额筛选"
                      @click.stop
                    >
                      <el-icon><Filter /></el-icon>
                    </button>
                  </template>
                  <div class="excel-filter-panel">
                    <div class="panel-head">
                      <span>金额档次</span>
                      <el-button
                        link
                        type="primary"
                        size="small"
                        @click="colFilters.amountTier = []"
                        >清空</el-button
                      >
                    </div>
                    <el-checkbox-group v-model="colFilters.amountTier" class="panel-options">
                      <el-checkbox
                        v-for="tier in amountTierOptions"
                        :key="tier.id"
                        :value="tier.id"
                        class="panel-option"
                        >{{ tier.name }}</el-checkbox
                      >
                    </el-checkbox-group>
                  </div>
                </el-popover>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-budget">
              <template v-if="formatBudgetAmount(row.payload)">
                <div class="budget-value-row">
                  <strong
                    class="budget-value"
                    :class="{ 'is-large': row.classification.amountTier === 'large' }"
                  >
                    {{ formatBudgetAmount(row.payload) }}
                  </strong>
                  <el-tag
                    v-if="isSnippetFact(row.payload, 'budget')"
                    size="small"
                    type="info"
                    effect="plain"
                    class="evidence-tag-snippet"
                    title="从公开搜索摘要提取，尚未独立核实正文附件"
                  >
                    摘要
                  </el-tag>
                </div>
              </template>
              <span v-else class="muted-budget">待核</span>
            </div>
          </template>
        </el-table-column>

        <!-- 4. 触达状态 -->
        <el-table-column width="130">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">触达状态</span>
              <div class="header-tools">
                <el-popover trigger="click" width="180" placement="bottom-start">
                  <template #reference>
                    <span
                      class="filter-box"
                      :class="{ 'is-filtered': colFilters.reachability.length > 0 }"
                      title="筛选触达方式"
                      @click.stop
                    >
                      <el-icon><Filter /></el-icon>
                    </span>
                  </template>
                  <div class="excel-filter-panel">
                    <div class="panel-head">
                      <span>触达情况</span>
                      <el-button
                        link
                        type="primary"
                        size="small"
                        @click="colFilters.reachability = []"
                        >清空</el-button
                      >
                    </div>
                    <el-checkbox-group v-model="colFilters.reachability" class="panel-options">
                      <el-checkbox
                        v-for="r in reachabilityOptions"
                        :key="r.id"
                        :value="r.id"
                        class="panel-option"
                        >{{ r.name }}</el-checkbox
                      >
                    </el-checkbox-group>
                  </div>
                </el-popover>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col4">
              <el-tag
                :type="reachabilityNames[row.classification.reachability]?.tone ?? 'info'"
                size="small"
                effect="light"
                class="reachability-tag"
              >
                {{ reachabilityNames[row.classification.reachability]?.label ?? '未知' }}
              </el-tag>
              <span class="contact-brief-text" :title="contactBrief(row.payload)">
                {{ contactBrief(row.payload) }}
              </span>
            </div>
          </template>
        </el-table-column>

        <!-- 5. 时效与原文 -->
        <el-table-column width="170">
          <template #header>
            <div class="excel-header-cell">
              <span class="header-title">时效与原文</span>
              <div class="header-tools">
                <span
                  class="sort-box"
                  :class="{ active: sortField === 'deadline' }"
                  title="点击按截止时间排序"
                  @click.stop="toggleSort('deadline')"
                >
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'deadline' && sortOrder === 'asc' }"
                    ><CaretTop
                  /></el-icon>
                  <el-icon
                    class="sort-arrow"
                    :class="{ 'is-active': sortField === 'deadline' && sortOrder === 'desc' }"
                    ><CaretBottom
                  /></el-icon>
                </span>
              </div>
            </div>
          </template>
          <template #default="{ row }">
            <div class="composite-cell-col5">
              <div class="deadline-row">
                <span class="deadline-label">截止：</span>
                <span class="deadline-val" :title="formatDeadlineDisplay(row.payload)">
                  {{ formatDeadlineDisplay(row.payload) }}
                </span>
              </div>
              <div class="published-and-link-row">
                <span class="published-time">
                  {{ fact(row.payload, 'publishedAt') || '-' }}
                </span>
                <a
                  :href="row.payload.canonicalUrl"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="canonical-link"
                  title="在新标签页中查看公告原文"
                  @click.stop
                >
                  原文 <el-icon><TopRight /></el-icon>
                </a>
              </div>
            </div>
          </template>
        </el-table-column>
      </el-table>

      <el-pagination
        v-model:current-page="page"
        :page-size="pageSize"
        :total="filteredAndSortedItems.length"
        layout="total, prev, pager, next"
      />
    </div>

    <!-- 质检台账弹窗 -->
    <el-dialog
      v-model="qcDialog"
      title="获客运行与质检台账"
      width="min(980px, 96vw)"
      destroy-on-close
    >
      <el-tabs v-model="qcTab">
        <el-tab-pane label="33 组用途覆盖" name="coverage">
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
        </el-tab-pane>
        <el-tab-pane label="来源与读取健康" name="sources">
          <p class="muted" style="margin-bottom: 12px">公开招标与采购网数据源连通性及状态监控：</p>
          <el-table :data="overview?.sources ?? []">
            <el-table-column label="公开来源" min-width="240">
              <template #default="{ row }">
                <a :href="row.url" target="_blank" rel="noopener noreferrer">{{ row.url }}</a>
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
              <template #default="{ row }">{{ label(row.status) }}</template>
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
      </template>
      <template #footer>
        <el-button :disabled="busy" @click="uploadDialog = false">取消</el-button>
        <el-button type="primary" :loading="busy" :disabled="!uploadPreview" @click="uploadResult"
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
      :total-count="filteredAndSortedItems.length"
      @navigate="handleNavigateCandidate"
      @select-candidate="openCandidate"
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
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.page-heading {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
}
.page-heading h1 {
  font-size: 20px;
  margin: 0 0 8px;
}
.page-heading p,
.muted {
  color: var(--text-secondary, #667085);
  font-size: 13px;
}
.controls {
  display: flex;
  gap: 8px;
  align-items: center;
}
.status-strip {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  padding: 16px 0;
}
.status-strip > div {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0 20px;
  border-right: 1px solid var(--el-border-color-light);
}
.status-strip > div:last-child {
  border: 0;
}
.status-strip span,
.status-strip small {
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.status-strip strong {
  font-size: 19px;
}
.run-summary {
  padding: 14px 16px;
  background: var(--el-bg-color);
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
  display: flex;
  gap: 12px;
  flex-wrap: wrap;
  align-items: center;
}
.failure {
  width: 100%;
  color: var(--el-color-danger);
  white-space: pre-line;
}
.run-note {
  width: 100%;
  margin: 0;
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
  background: var(--el-bg-color);
  padding: 16px;
  border: 1px solid var(--el-border-color-light);
  border-radius: 8px;
}

/* 顶部工作流工具栏 */
.toolbar-strip {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}
.workflow-tabs :deep(.el-radio-button__inner) {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
}
.tab-badge {
  display: inline-block;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  border-radius: 10px;
  background: var(--el-fill-color);
  color: var(--el-text-color-secondary);
  line-height: 1.3;
}
.tab-badge.has-count {
  background: var(--el-color-success-light-8, #e1f3d8);
  color: var(--el-color-success);
}
.tab-badge.warning-badge.has-count {
  background: var(--el-color-warning-light-8, #faecd8);
  color: var(--el-color-warning);
}
.tab-badge.neutral-badge {
  background: var(--el-fill-color-darker, #e4e7ed);
  color: var(--el-text-color-primary);
}

.toolbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}
.table-search-input {
  width: 270px;
}
.active-filter-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 12px;
  margin-bottom: 12px;
  background: var(--el-fill-color-lighter);
  border-radius: 4px;
  font-size: 12px;
  color: var(--el-text-color-secondary);
}
.active-filter-summary strong {
  color: var(--el-color-primary);
}

/* Excel 风格表头单元格 */
.excel-header-cell {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  user-select: none;
}
.header-title {
  font-weight: 600;
  color: var(--el-text-color-primary);
  white-space: nowrap;
}
.header-tools {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.sort-box {
  display: inline-flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  cursor: pointer;
  height: 18px;
  padding: 0 1px;
  border-radius: 2px;
}
.sort-box:hover {
  background: var(--el-fill-color);
}
.sort-arrow {
  font-size: 10px;
  line-height: 1;
  color: var(--el-text-color-placeholder);
  margin: -1px 0;
  transition: color 0.15s ease;
}
.sort-arrow.is-active {
  color: var(--el-color-primary);
  font-weight: bold;
}
.filter-box {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 2px;
  border-radius: 2px;
  font-size: 13px;
  color: var(--el-text-color-placeholder);
  transition: all 0.15s ease;
}
.filter-box:hover {
  background: var(--el-fill-color);
  color: var(--el-text-color-primary);
}
.filter-box.is-filtered {
  color: var(--el-color-primary);
  background: var(--el-color-primary-light-9, #ecf5ff);
}

/* 漏斗筛选浮层面板 */
.excel-filter-panel {
  display: flex;
  flex-direction: column;
  max-height: 300px;
}
.panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--el-border-color-lighter);
  font-size: 12px;
  font-weight: 600;
}
.panel-search-box {
  margin-top: 8px;
  margin-bottom: 2px;
}
.panel-filter-search :deep(.el-input__wrapper) {
  padding: 2px 8px;
  font-size: 12px;
}
.panel-empty-text {
  font-size: 12px;
  color: var(--rd-muted, #94a3b8);
  text-align: center;
  padding: 12px 0;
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

/* 表格主体复合单元格样式与排版断词 */
.cell-text-safe {
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
  text-wrap: pretty;
}

/* Col 1: 阶段与定位 */
.composite-cell-col1 {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

/* 状态胶囊徽章（Soft Semantic Capsule）- 列表视图 */
.stage-capsule {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 9999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  border: 1px solid transparent;
  white-space: nowrap;
  user-select: none;
}

.stage-capsule.mini {
  padding: 1px 7px;
  font-size: 11px;
}

.stage-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  flex-shrink: 0;
}

.stage-capsule.stage-open {
  background: #ecfdf5;
  color: #047857;
  border-color: #a7f3d0;
}
.stage-capsule.stage-open .stage-dot {
  background: #10b981;
}

.stage-capsule.stage-result {
  background: #eff6ff;
  color: #1d4ed8;
  border-color: #bfdbfe;
}
.stage-capsule.stage-result .stage-dot {
  background: #3b82f6;
}

.stage-capsule.stage-intention {
  background: #fffbeb;
  color: #b45309;
  border-color: #fde68a;
}
.stage-capsule.stage-intention .stage-dot {
  background: #f59e0b;
}

.stage-capsule.stage-early {
  background: #faf5ff;
  color: #6b21a8;
  border-color: #e9d5ff;
}
.stage-capsule.stage-early .stage-dot {
  background: #a855f7;
}

.stage-capsule.stage-alert {
  background: #fef2f2;
  color: #b91c1c;
  border-color: #fecaca;
}
.stage-capsule.stage-alert .stage-dot {
  background: #ef4444;
}

.stage-capsule.stage-muted {
  background: #f8fafc;
  color: #475569;
  border-color: #e2e8f0;
}
.stage-capsule.stage-muted .stage-dot {
  background: #94a3b8;
}

.position-soft-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 12px;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  user-select: none;
}

.indicator-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.pill-golden-intent {
  background: #f0fdf4;
  color: #15803d;
  border: 1px solid #bbf7d0;
}
.pill-golden-intent .indicator-dot {
  background: #22c55e;
}

.pill-urgent-tender {
  background: #eff6ff;
  color: #1d4ed8;
  border: 1px solid #bfdbfe;
}
.pill-urgent-tender .indicator-dot {
  background: #3b82f6;
}

.pill-channel-partner {
  background: #fffbeb;
  color: #b45309;
  border: 1px solid #fde68a;
}
.pill-channel-partner .indicator-dot {
  background: #f59e0b;
}

.pill-regular-watch {
  background: #f8fafc;
  color: #64748b;
  border: 1px solid #e2e8f0;
}
.pill-regular-watch .indicator-dot {
  background: #94a3b8;
}

.pill-system-excluded {
  background: #fff1f2;
  color: #be123c;
  border: 1px solid #fecdd3;
}
.pill-system-excluded .indicator-dot {
  background: #f43f5e;
}

.position-soft-pill:not([class*='pill-']) {
  background: #f1f5f9;
  color: #475569;
  border: 1px solid #e2e8f0;
}

/* Col 2: 采购单位与项目 */
.composite-cell-col2 {
  display: flex;
  flex-direction: column;
  gap: 5px;
  overflow-wrap: break-word;
  word-break: normal;
  line-break: strict;
  text-wrap: pretty;
}

.buyer-headline {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.buyer-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--rd-ink, #132035);
  line-height: 1.4;
}

.buyer-region-badge {
  font-size: 11px;
  color: var(--rd-muted, #64748b);
  background: var(--el-fill-color-light, #f1f5f9);
  padding: 1px 6px;
  border-radius: 4px;
  white-space: nowrap;
}

.project-line {
  display: flex;
  align-items: flex-start;
  gap: 2px;
}

.status-pulse-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-top: 6px;
  margin-right: 6px;
  vertical-align: middle;
  flex-shrink: 0;
  animation: pulse-ring 3s cubic-bezier(0.215, 0.61, 0.355, 1) 1 forwards;
}

.dot-new {
  background: #10b981;
  box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7);
}

.dot-changed {
  background: #f59e0b;
  box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.7);
}

@keyframes pulse-ring {
  0% {
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7);
  }
  70% {
    box-shadow: 0 0 0 6px rgba(16, 185, 129, 0);
  }
  100% {
    box-shadow: 0 0 0 0 rgba(16, 185, 129, 0);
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
  line-height: 1.45;
  height: auto;
  font-weight: 500;
  font-size: 13px;
  color: var(--rd-ink, #132035);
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
  color: var(--rd-accent, #1468dc);
  text-decoration: underline;
  text-underline-offset: 2px;
}

/* Col 3: 匹配产品 */
.composite-cell-col3 {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 44px;
  justify-content: center;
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
  gap: 4px;
  background: #f1f5f9;
  color: #1e293b;
  border: 1px solid #cbd5e1;
  border-radius: 4px;
  padding: 1px 7px;
  font-size: 11px;
  font-weight: 600;
  max-width: 100%;
  line-height: 1.4;
  transition: all 0.15s ease;
}

.product-tag-capsule:hover {
  background: #eff6ff;
  border-color: #93c5fd;
  color: #1d4ed8;
}

.product-capsule-icon {
  font-size: 11px;
  color: #2563eb;
  opacity: 0.8;
}

.product-capsule-name {
  min-width: 0;
  overflow-wrap: anywhere;
}

.stock-link-mini {
  color: var(--rd-accent, #1468dc);
  font-size: 11px;
  text-decoration: underline;
  text-underline-offset: 2px;
  white-space: nowrap;
  font-weight: 500;
}

.core-tag-badge {
  font-size: 11px;
  align-self: flex-start;
  margin-top: 2px;
}

/* Col 4: 预算 */
.composite-cell-budget {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 44px;
  justify-content: center;
}

.budget-value-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.budget-value {
  color: var(--rd-ink, #132035);
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}

.budget-value.is-large {
  color: var(--rd-accent, #1468dc);
  font-weight: 700;
  font-size: 14px;
}

.evidence-tag-snippet {
  font-size: 11px;
  padding: 0 4px;
  height: 18px;
  line-height: 16px;
}

.muted-budget {
  font-size: 12px;
  color: var(--rd-muted, #64748b);
}

/* Col 4: 触达状态 */
.composite-cell-col4 {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.reachability-tag {
  font-size: 11px;
}

.contact-brief-text {
  font-size: 12px;
  color: var(--rd-muted, #64748b);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 120px;
}

/* Col 5: 时效与原文 */
.composite-cell-col5 {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.deadline-row {
  display: flex;
  align-items: center;
  gap: 2px;
}

.deadline-label {
  color: var(--rd-muted, #64748b);
  flex-shrink: 0;
}

.deadline-val {
  color: var(--rd-ink, #132035);
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.published-and-link-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.published-time {
  color: var(--rd-muted, #64748b);
  font-size: 11px;
}

.canonical-link {
  color: var(--rd-accent, #1468dc);
  text-decoration: underline;
  text-underline-offset: 2px;
  font-size: 11px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
}

button.filter-box {
  border: 0;
  padding: 0;
  background: transparent;
  font: inherit;
}

.el-pagination {
  margin-top: 16px;
  justify-content: flex-end;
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
  .status-strip {
    grid-template-columns: repeat(2, 1fr);
    row-gap: 20px;
  }
  .controls {
    flex-wrap: wrap;
  }
  .toolbar-strip {
    flex-direction: column;
    align-items: stretch;
  }
  .table-search-input {
    width: 100%;
  }
}
</style>

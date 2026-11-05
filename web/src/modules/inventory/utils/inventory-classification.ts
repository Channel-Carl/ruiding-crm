import type { InventoryBacklogFactItem } from '@ruiding/shared';

export type AgingBand = 'dead' | 'warning' | 'attention' | 'normal';
export type CostBand = 'high' | 'medium' | 'normal';
export type MotionSignal = 'zero' | 'slow' | 'recent' | 'pending';
export type UrgencyLevel = 'P0' | 'P1' | 'P2' | 'normal';

export interface InventoryBacklogRule {
  id: UrgencyLevel;
  enabled: boolean;
  name: string;
  action: string;
  matchMode: 'all-dimensions' | 'any-risk';
  agingBands: AgingBand[];
  costBands: CostBand[];
  motionSignals: MotionSignal[];
  inventoryModes: Array<'serial' | 'batch'>;
}

export interface InventoryBacklogConfig {
  highTiedUpWan: number;
  mediumTiedUpWan: number;
  deadAgingDays: number;
  warningAgingDays: number;
  attentionAgingDays: number;
  salesWindowMonths: number;
  overdueAllocationDays: number;
  slowTurnoverMonths: number;
  rules: InventoryBacklogRule[];
}

export interface InventoryBacklogClassification {
  urgency: UrgencyLevel;
  urgencyName: string;
  action: string;
  agingBand: AgingBand;
  costBand: CostBand | null;
  motionSignals: MotionSignal[];
  turnoverMonths: number | null;
  agingBandAvailableQuantity: number;
  agingBandAvailableRatio: number;
  tags: string[];
  deliveryDelayed: boolean;
}

export const AGING_BAND_LABELS: Record<AgingBand, string> = {
  dead: '超1年严重积压',
  warning: '预警呆滞(半年+)',
  attention: '关注期(90d+)',
  normal: '正常周转',
};

export const COST_BAND_LABELS: Record<CostBand, string> = {
  high: '重大资金沉淀',
  medium: '高资金占用',
  normal: '普通货值',
};

export const MOTION_SIGNAL_LABELS: Record<MotionSignal, string> = {
  zero: '窗口期零动销',
  slow: '周转缓慢',
  recent: '近期有出库',
  pending: '有待履约合同',
};

export const DEFAULT_INVENTORY_BACKLOG_CONFIG: InventoryBacklogConfig = {
  highTiedUpWan: 10,
  mediumTiedUpWan: 5,
  deadAgingDays: 360,
  warningAgingDays: 180,
  attentionAgingDays: 90,
  salesWindowMonths: 6,
  overdueAllocationDays: 60,
  slowTurnoverMonths: 12,
  rules: [
    {
      id: 'P0',
      enabled: true,
      name: 'P0 获客特急',
      action: '全网获客第一优先级，将该品牌型号作为公开信息扫描主关键词。',
      matchMode: 'all-dimensions',
      agingBands: ['dead', 'warning'],
      costBands: ['high', 'medium'],
      motionSignals: ['zero'],
      inventoryModes: ['serial'],
    },
    {
      id: 'P1',
      enabled: true,
      name: 'P1 重点去化',
      action: '纳入获客日常匹配池，遇到相似技术参数需求时优先匹配。',
      matchMode: 'any-risk',
      agingBands: ['dead', 'warning', 'attention'],
      costBands: ['high', 'medium'],
      motionSignals: ['zero', 'slow'],
      inventoryModes: [],
    },
    {
      id: 'P2',
      enabled: true,
      name: 'P2 常规呆滞',
      action: '建议在成套方案报价中作为优惠配件或搭售产品消化。',
      matchMode: 'all-dimensions',
      agingBands: ['dead', 'warning'],
      costBands: [],
      motionSignals: [],
      inventoryModes: [],
    },
    {
      id: 'normal',
      enabled: true,
      name: '正常在库',
      action: '按正常库存周转管理。',
      matchMode: 'all-dimensions',
      agingBands: [],
      costBands: [],
      motionSignals: [],
      inventoryModes: [],
    },
  ],
};

function cloneDefaults(): InventoryBacklogConfig {
  return structuredClone(DEFAULT_INVENTORY_BACKLOG_CONFIG);
}

function finiteInRange(value: unknown, fallback: number, min: number, max: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

export function normalizeInventoryBacklogConfig(value: unknown): InventoryBacklogConfig {
  const defaults = cloneDefaults();
  if (!value || typeof value !== 'object') return defaults;
  const input = value as Partial<InventoryBacklogConfig>;
  const byId = new Map(
    (Array.isArray(input.rules) ? input.rules : [])
      .filter((rule): rule is InventoryBacklogRule => Boolean(rule?.id))
      .map((rule) => [rule.id, rule]),
  );
  const rules: InventoryBacklogRule[] = defaults.rules.map((fallback): InventoryBacklogRule => {
    const rule = byId.get(fallback.id);
    if (!rule) return fallback;
    const allowedAging = new Set<AgingBand>(['dead', 'warning', 'attention', 'normal']);
    const allowedCost = new Set<CostBand>(['high', 'medium', 'normal']);
    const allowedMotion = new Set<MotionSignal>(['zero', 'slow', 'recent', 'pending']);
    return {
      ...fallback,
      enabled: fallback.id === 'normal' ? true : rule.enabled !== false,
      name: typeof rule.name === 'string' && rule.name.trim() ? rule.name.trim() : fallback.name,
      action:
        typeof rule.action === 'string' && rule.action.trim()
          ? rule.action.trim()
          : fallback.action,
      matchMode: rule.matchMode === 'any-risk' ? 'any-risk' : 'all-dimensions',
      agingBands: Array.isArray(rule.agingBands)
        ? rule.agingBands.filter((entry) => allowedAging.has(entry))
        : fallback.agingBands,
      costBands: Array.isArray(rule.costBands)
        ? rule.costBands.filter((entry) => allowedCost.has(entry))
        : fallback.costBands,
      motionSignals: Array.isArray(rule.motionSignals)
        ? rule.motionSignals.filter((entry) => allowedMotion.has(entry))
        : fallback.motionSignals,
      inventoryModes: Array.isArray(rule.inventoryModes)
        ? rule.inventoryModes.filter((entry) => entry === 'serial' || entry === 'batch')
        : fallback.inventoryModes,
    };
  });
  const suppliedOrder = Array.isArray(input.rules)
    ? input.rules.map((rule) => rule.id).filter((id) => id !== 'normal')
    : [];
  const ordered = suppliedOrder
    .map((id) => rules.find((rule) => rule.id === id))
    .filter((rule): rule is InventoryBacklogRule => Boolean(rule));
  for (const rule of rules.filter((entry) => entry.id !== 'normal')) {
    if (!ordered.some((entry) => entry.id === rule.id)) ordered.push(rule);
  }
  ordered.push(rules.find((entry) => entry.id === 'normal')!);

  const medium = finiteInRange(input.mediumTiedUpWan, defaults.mediumTiedUpWan, 0, 10_000);
  const high = Math.max(
    medium,
    finiteInRange(input.highTiedUpWan, defaults.highTiedUpWan, 0, 10_000),
  );
  const attention = finiteInRange(input.attentionAgingDays, defaults.attentionAgingDays, 1, 3650);
  const warning = Math.max(
    attention,
    finiteInRange(input.warningAgingDays, defaults.warningAgingDays, 1, 3650),
  );
  const dead = Math.max(
    warning,
    finiteInRange(input.deadAgingDays, defaults.deadAgingDays, 1, 3650),
  );
  return {
    highTiedUpWan: high,
    mediumTiedUpWan: medium,
    deadAgingDays: dead,
    warningAgingDays: warning,
    attentionAgingDays: attention,
    salesWindowMonths: finiteInRange(input.salesWindowMonths, defaults.salesWindowMonths, 1, 36),
    overdueAllocationDays: finiteInRange(
      input.overdueAllocationDays,
      defaults.overdueAllocationDays,
      1,
      365,
    ),
    slowTurnoverMonths: finiteInRange(
      input.slowTurnoverMonths,
      defaults.slowTurnoverMonths,
      1,
      120,
    ),
    rules: ordered,
  };
}

export function inventoryBacklogConfigStorageKey(accountId?: number | null) {
  return `ruiding_inventory_backlog_config_v1_${accountId ?? 'default'}`;
}

export function loadInventoryBacklogConfig(accountId?: number | null) {
  try {
    const raw = localStorage.getItem(inventoryBacklogConfigStorageKey(accountId));
    return raw ? normalizeInventoryBacklogConfig(JSON.parse(raw)) : cloneDefaults();
  } catch {
    return cloneDefaults();
  }
}

export function saveInventoryBacklogConfig(
  accountId: number | null | undefined,
  config: InventoryBacklogConfig,
) {
  localStorage.setItem(
    inventoryBacklogConfigStorageKey(accountId),
    JSON.stringify(normalizeInventoryBacklogConfig(config)),
  );
}

function matchesRule(
  rule: InventoryBacklogRule,
  item: InventoryBacklogFactItem,
  agingBand: AgingBand,
  costBand: CostBand | null,
  motionSignals: MotionSignal[],
) {
  if (!rule.enabled || item.availableQuantity <= 0) return false;
  if (rule.inventoryModes.length > 0 && !rule.inventoryModes.includes(item.inventoryMode)) {
    return false;
  }
  if (rule.costBands.length > 0 && (!costBand || !rule.costBands.includes(costBand))) {
    return false;
  }
  const agingMatch = rule.agingBands.includes(agingBand);
  const motionMatch = rule.motionSignals.some((signal) => motionSignals.includes(signal));
  if (rule.matchMode === 'any-risk') {
    const hasRiskCondition = rule.agingBands.length > 0 || rule.motionSignals.length > 0;
    return !hasRiskCondition || agingMatch || motionMatch;
  }
  if (rule.agingBands.length > 0 && !agingMatch) return false;
  if (rule.motionSignals.length > 0 && !motionMatch) return false;
  return true;
}

export function classifyInventoryBacklog(
  item: InventoryBacklogFactItem,
  inputConfig: InventoryBacklogConfig,
): InventoryBacklogClassification {
  const config = normalizeInventoryBacklogConfig(inputConfig);
  const agingBand: AgingBand =
    item.longestAgingDays >= config.deadAgingDays
      ? 'dead'
      : item.longestAgingDays >= config.warningAgingDays
        ? 'warning'
        : item.longestAgingDays >= config.attentionAgingDays
          ? 'attention'
          : 'normal';
  const knownValue = item.knownAvailableValueCents;
  const costBand: CostBand | null =
    knownValue === null
      ? null
      : knownValue >= config.highTiedUpWan * 1_000_000
        ? 'high'
        : knownValue >= config.mediumTiedUpWan * 1_000_000
          ? 'medium'
          : 'normal';
  const agingBandThreshold =
    agingBand === 'dead'
      ? config.deadAgingDays
      : agingBand === 'warning'
        ? config.warningAgingDays
        : agingBand === 'attention'
          ? config.attentionAgingDays
          : 0;
  const agingBandAvailableQuantity = item.details.reduce(
    (sum, detail) =>
      sum +
      (detail.availableQuantity > 0 && detail.agingDays >= agingBandThreshold
        ? detail.availableQuantity
        : 0),
    0,
  );
  const agingBandAvailableRatio =
    item.availableQuantity > 0 ? agingBandAvailableQuantity / item.availableQuantity : 0;
  const turnoverMonths =
    item.recentShippedQuantity > 0
      ? item.availableQuantity / (item.recentShippedQuantity / config.salesWindowMonths)
      : null;
  const motionSignals: MotionSignal[] = [];
  if (item.activeContractPendingQuantity > 0) motionSignals.push('pending');
  if (item.recentShippedQuantity === 0 && item.activeContractPendingQuantity === 0) {
    motionSignals.push('zero');
  }
  if (turnoverMonths !== null && turnoverMonths > config.slowTurnoverMonths) {
    motionSignals.push('slow');
  }
  if (item.recentShippedQuantity > 0) motionSignals.push('recent');

  const matched =
    config.rules.find(
      (rule) => rule.id !== 'normal' && matchesRule(rule, item, agingBand, costBand, motionSignals),
    ) ?? config.rules.find((rule) => rule.id === 'normal')!;
  const tags = [AGING_BAND_LABELS[agingBand]];
  if (costBand) tags.push(COST_BAND_LABELS[costBand]);
  tags.push(...motionSignals.map((signal) => MOTION_SIGNAL_LABELS[signal]));
  tags.push(item.inventoryMode === 'serial' ? '序列号管理' : '数量批次');
  if (item.overdueAllocatedQuantity > 0) tags.push('存在超期锁库');

  return {
    urgency: matched.id,
    urgencyName: matched.name,
    action: matched.action,
    agingBand,
    costBand,
    motionSignals,
    turnoverMonths,
    agingBandAvailableQuantity,
    agingBandAvailableRatio,
    tags,
    deliveryDelayed: item.overdueAllocatedQuantity > 0,
  };
}

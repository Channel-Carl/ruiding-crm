import type {
  AcquisitionCandidate,
  AcquisitionClassificationConfig,
  AcquisitionPositionRule,
} from '@ruiding/shared';

export type AcquisitionAmountTier = 'large' | 'medium' | 'small' | 'unknown';
export type AcquisitionReachability = 'has_mobile' | 'has_phone' | 'email_only' | 'missing';
export type AcquisitionExclusion = 'import_restricted' | 'deadline_passed' | 'terminated';
export type AcquisitionAtomicTag = {
  key: string;
  label: string;
  tone: 'primary' | 'success' | 'warning' | 'danger' | 'info';
};
export type AcquisitionClassification = {
  stage: string;
  amountTier: AcquisitionAmountTier;
  productFit: NonNullable<AcquisitionCandidate['productFit']> | 'unknown';
  reachability: AcquisitionReachability;
  exclusions: AcquisitionExclusion[];
  tags: AcquisitionAtomicTag[];
  position: Pick<AcquisitionPositionRule, 'id' | 'name' | 'color' | 'suggestedAction'>;
};

const emptyConditions = (): AcquisitionPositionRule['conditions'] => ({
  stages: [],
  amountTiers: [],
  productFits: [],
  reachability: [],
});

export const DEFAULT_ACQUISITION_CLASSIFICATION_CONFIG: AcquisitionClassificationConfig = {
  version: 1,
  highAmountWan: 50,
  mediumAmountWan: 20,
  rules: [
    {
      id: 'golden-intent',
      name: '黄金先发商机',
      color: 'success',
      enabled: true,
      fallback: false,
      conditions: {
        ...emptyConditions(),
        stages: ['intention'],
        amountTiers: ['large', 'medium'],
        productFits: ['core_match'],
      },
      suggestedAction: '第一优先级：24小时内联系课题组老师，预约技术交流与参数沟通。',
    },
    {
      id: 'urgent-tender',
      name: '攻坚急单',
      color: 'primary',
      enabled: true,
      fallback: false,
      conditions: {
        ...emptyConditions(),
        stages: ['open', 'failed', 'retender'],
        amountTiers: ['large', 'medium'],
        productFits: ['core_match'],
      },
      suggestedAction: '立即核对招标文件技术偏离表，评估直接投标或联系总包合作。',
    },
    {
      id: 'channel-partner',
      name: '渠道合作单',
      color: 'warning',
      enabled: true,
      fallback: false,
      conditions: {
        ...emptyConditions(),
        stages: ['result', 'contract'],
        amountTiers: ['large', 'medium'],
      },
      suggestedAction: '联系中标供应商或集成商，沟通主力设备二级供货或配套合作。',
    },
    {
      id: 'regular-watch',
      name: '常规关注',
      color: 'info',
      enabled: true,
      fallback: true,
      conditions: emptyConditions(),
      suggestedAction: '放入储备池定期复核，优先补齐联系人、预算或关键技术参数。',
    },
  ],
};

export function cloneDefaultAcquisitionClassificationConfig(): AcquisitionClassificationConfig {
  return structuredClone(DEFAULT_ACQUISITION_CLASSIFICATION_CONFIG);
}

function fact(candidate: AcquisitionCandidate, field: string) {
  return candidate.facts.find((item) => item.field === field);
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function stageOf(candidate: AcquisitionCandidate) {
  const stage = fact(candidate, 'stage')?.value;
  return typeof stage === 'string' ? stage : candidate.kind === 'early' ? 'early' : 'background';
}

function amountTierOf(
  candidate: AcquisitionCandidate,
  config: AcquisitionClassificationConfig,
): AcquisitionAmountTier {
  const budget = fact(candidate, 'budget');
  if (!budget || budget.field !== 'budget' || budget.amountWan === undefined) return 'unknown';
  if (budget.amountWan >= config.highAmountWan) return 'large';
  if (budget.amountWan >= config.mediumAmountWan) return 'medium';
  return 'small';
}

function reachabilityOf(candidate: AcquisitionCandidate): AcquisitionReachability {
  const contacts = candidate.contacts ?? [];
  const phones = contacts.flatMap((contact) => (contact.phone ? [contact.phone] : []));
  const hasDirectMobile = contacts.some((contact) => {
    if (!contact.phone || !['buyer', 'project'].includes(contact.role)) return false;
    const digits = contact.phone.replace(/\D/g, '').replace(/^86(?=1[3-9]\d{9}$)/, '');
    return /^1[3-9]\d{9}$/.test(digits);
  });
  if (hasDirectMobile) return 'has_mobile';
  if (phones.length) return 'has_phone';
  if (contacts.some((contact) => contact.email)) return 'email_only';
  return 'missing';
}

function exclusionsOf(candidate: AcquisitionCandidate, stage: string, today: string) {
  const exclusions: AcquisitionExclusion[] = [];
  if (candidate.exclusionFlags?.some((flag) => flag.code === 'import_restricted'))
    exclusions.push('import_restricted');
  if (stage === 'terminated') exclusions.push('terminated');
  const deadline = fact(candidate, 'deadline');
  if (
    deadline?.field === 'deadline' &&
    deadline.date &&
    ['intention', 'open', 'changed', 'failed', 'retender'].includes(stage) &&
    deadline.date < today
  )
    exclusions.push('deadline_passed');
  return exclusions;
}

export function stripEmoji(str: string): string {
  return str.replace(/[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu, '').trim();
}

function matchesRule(
  rule: AcquisitionPositionRule,
  values: Pick<AcquisitionClassification, 'stage' | 'amountTier' | 'productFit' | 'reachability'>,
) {
  return (
    (!rule.conditions.stages.length ||
      rule.conditions.stages.some((stage) => stage === values.stage)) &&
    (!rule.conditions.amountTiers.length ||
      rule.conditions.amountTiers.includes(values.amountTier)) &&
    (!rule.conditions.productFits.length ||
      rule.conditions.productFits.includes(values.productFit)) &&
    (!rule.conditions.reachability.length ||
      rule.conditions.reachability.includes(values.reachability))
  );
}

const stageTags: Record<string, AcquisitionAtomicTag> = {
  intention: { key: 'stage:intention', label: '意向·先发', tone: 'success' },
  open: { key: 'stage:open', label: '招标中', tone: 'primary' },
  changed: { key: 'stage:changed', label: '更正公告', tone: 'warning' },
  failed: { key: 'stage:failed', label: '流标·重招', tone: 'warning' },
  retender: { key: 'stage:retender', label: '流标·重招', tone: 'warning' },
  result: { key: 'stage:result', label: '中标·渠道', tone: 'warning' },
  contract: { key: 'stage:contract', label: '中标·渠道', tone: 'warning' },
  early: { key: 'stage:early', label: '早期立项', tone: 'info' },
  terminated: { key: 'stage:terminated', label: '终止作废', tone: 'danger' },
  background: { key: 'stage:background', label: '背景观察', tone: 'info' },
};
const amountTags: Record<AcquisitionAmountTier, AcquisitionAtomicTag> = {
  large: { key: 'amount:large', label: '大单', tone: 'warning' },
  medium: { key: 'amount:medium', label: '主力单', tone: 'primary' },
  small: { key: 'amount:small', label: '小单', tone: 'info' },
  unknown: { key: 'amount:unknown', label: '预算待核', tone: 'info' },
};
const productTags: Record<AcquisitionClassification['productFit'], AcquisitionAtomicTag> = {
  core_match: { key: 'fit:core_match', label: '核心主力品', tone: 'success' },
  broad_fit: { key: 'fit:broad_fit', label: '品类吻合', tone: 'info' },
  accessory_consumable: { key: 'fit:accessory_consumable', label: '配件耗材', tone: 'info' },
  unknown: { key: 'fit:unknown', label: '匹配待核', tone: 'info' },
};
const reachabilityTags: Record<AcquisitionReachability, AcquisitionAtomicTag> = {
  has_mobile: { key: 'reach:has_mobile', label: '有直接手机', tone: 'success' },
  has_phone: { key: 'reach:has_phone', label: '仅电话/座机', tone: 'warning' },
  email_only: { key: 'reach:email_only', label: '仅邮箱', tone: 'primary' },
  missing: { key: 'reach:missing', label: '缺联系人', tone: 'info' },
};
const exclusionTags: Record<AcquisitionExclusion, AcquisitionAtomicTag> = {
  import_restricted: { key: 'exclude:import', label: '已排除：限国产', tone: 'danger' },
  deadline_passed: { key: 'exclude:deadline', label: '已截标', tone: 'info' },
  terminated: { key: 'exclude:terminated', label: '已终止', tone: 'danger' },
};

export function classifyAcquisitionCandidate(
  candidate: AcquisitionCandidate,
  config: AcquisitionClassificationConfig,
  today = localDate(),
): AcquisitionClassification {
  const stage = stageOf(candidate);
  const amountTier = amountTierOf(candidate, config);
  const productFit: AcquisitionClassification['productFit'] = candidate.productFit ?? 'unknown';
  const reachability = reachabilityOf(candidate);
  const exclusions = exclusionsOf(candidate, stage, today);
  const values = { stage, amountTier, productFit, reachability };
  const fallback = config.rules.find((rule) => rule.enabled && rule.fallback);
  const matched = config.rules.find(
    (rule) => rule.enabled && !rule.fallback && matchesRule(rule, values),
  );
  const position = exclusions.length
    ? {
        id: 'system-excluded',
        name: '已排除/失效',
        color: 'danger' as const,
        suggestedAction: '先核对排除依据；只有取得新的公开原文后，才能重新判断是否可跟进。',
      }
    : (matched ?? fallback ?? DEFAULT_ACQUISITION_CLASSIFICATION_CONFIG.rules.at(-1)!);
  return {
    ...values,
    exclusions,
    position,
    tags: [
      stageTags[stage] ?? stageTags.background!,
      amountTags[amountTier],
      productTags[productFit],
      reachabilityTags[reachability],
      ...exclusions.map((exclusion) => exclusionTags[exclusion]),
    ],
  };
}

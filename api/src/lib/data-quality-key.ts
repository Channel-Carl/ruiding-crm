import type {
  DataQualityEntityType,
  DataQualityIssue,
  DataQualityRuleCode,
} from '@ruiding/shared';
import { DATA_QUALITY_RULE_META } from '@ruiding/shared';

const ISSUE_KEY_SEP = '~';

export function buildIssueKey(
  ruleCode: DataQualityRuleCode,
  entityType: DataQualityEntityType,
  entityId: number,
): string {
  return `${ruleCode}${ISSUE_KEY_SEP}${entityType}${ISSUE_KEY_SEP}${entityId}`;
}

export function parseIssueKey(
  issueKey: string,
): { ruleCode: DataQualityRuleCode; entityType: DataQualityEntityType; entityId: number } | null {
  const parts = issueKey.split(ISSUE_KEY_SEP);
  if (parts.length !== 3) {
    return null;
  }
  const [ruleCode, entityType, entityIdRaw] = parts;
  const entityId = Number(entityIdRaw);
  if (!ruleCode || !entityType || !Number.isInteger(entityId) || entityId <= 0) {
    return null;
  }
  if (!(ruleCode in DATA_QUALITY_RULE_META)) {
    return null;
  }
  return {
    ruleCode: ruleCode as DataQualityRuleCode,
    entityType: entityType as DataQualityEntityType,
    entityId,
  };
}

export function entityHref(entityType: DataQualityEntityType, entityId: number, name: string): string {
  switch (entityType) {
    case 'organization_unit':
      return `/customer-map?id=${entityId}`;
    case 'contact':
      return `/contacts?q=${encodeURIComponent(name)}`;
    case 'research_project':
      return `/research/projects/${entityId}`;
    case 'procurement_need':
      return `/research/needs/${entityId}`;
    case 'opportunity':
      return `/opportunities/${entityId}`;
    case 'contract':
      return `/contracts/${entityId}`;
    case 'payment_installment':
      return `/payments?installmentId=${entityId}`;
    case 'asset':
      return `/assets/${entityId}`;
    case 'service_case':
      return `/service-cases/${entityId}`;
    default:
      return '/';
  }
}

export function toDataQualityIssue(input: {
  ruleCode: DataQualityRuleCode;
  entityId: number;
  name: string;
  ownerAccountId: number | null;
  detectedValue: string | null;
  updatedAt: string;
}): DataQualityIssue {
  const meta = DATA_QUALITY_RULE_META[input.ruleCode];
  return {
    issueKey: buildIssueKey(input.ruleCode, meta.entityType, input.entityId),
    ruleCode: input.ruleCode,
    category: meta.category,
    severity: meta.severity,
    title: meta.title,
    summary: meta.description,
    suggestion: meta.suggestion,
    entityType: meta.entityType,
    entityId: input.entityId,
    name: input.name,
    href: entityHref(meta.entityType, input.entityId, input.name),
    detectedValue: input.detectedValue,
    updatedAt: input.updatedAt,
    ownerAccountId: input.ownerAccountId,
  };
}

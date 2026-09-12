import type { OrganizationUnitPublic } from '@ruiding/shared';

export type OrgTypeTone = 'blue' | 'purple' | 'green' | 'orange' | 'muted';

export function orgTypeTone(type: OrganizationUnitPublic['type']): OrgTypeTone {
  switch (type) {
    case 'university':
    case 'research_institute':
    case 'academy':
    case 'enterprise':
    case 'government':
      return 'blue';
    case 'college':
    case 'department':
      return 'purple';
    case 'laboratory':
    case 'station':
      return 'green';
    case 'research_group':
      return 'orange';
    default:
      return 'muted';
  }
}

export function formatMoneyYuan(cents: number): string {
  return (cents / 100).toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

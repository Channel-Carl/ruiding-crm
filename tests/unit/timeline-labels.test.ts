import { describe, expect, it } from 'vitest';
import { timelineEventTitleLabel } from '@ruiding/shared';

describe('timelineEventTitleLabel', () => {
  it('maps contract audit keys to Chinese', () => {
    expect(timelineEventTitleLabel('contract.update')).toBe('更新合同基本信息');
    expect(timelineEventTitleLabel('contract.opportunities')).toBe('更新关联销售机会');
    expect(timelineEventTitleLabel('contract.items')).toBe('更新合同产品明细');
    expect(timelineEventTitleLabel('contract.parties')).toBe('更新合同方信息');
  });

  it('keeps contract identifiers when present', () => {
    expect(timelineEventTitleLabel('contract.created RD260901001 测管合同')).toBe(
      '新建合同 · RD260901001',
    );
  });
});

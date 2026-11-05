import { describe, expect, it } from 'vitest';
import { formatBudgetAmount } from '../../web/src/modules/acquisition/utils/budget';

describe('formatBudgetAmount', () => {
  it('正确剥离各种预算前缀并保留有效金额文本', () => {
    expect(
      formatBudgetAmount([{ field: 'budget', value: '预算152.0万元', evidenceIds: [] }]),
    ).toBe('152.0万元');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '预算 预算152.0万元', evidenceIds: [] }]),
    ).toBe('152.0万元');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '预算金额：152.0万元', evidenceIds: [] }]),
    ).toBe('152.0万元');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '采购预算: 152.0万元', evidenceIds: [] }]),
    ).toBe('152.0万元');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '项目预算：300.50万', evidenceIds: [] }]),
    ).toBe('300.50万');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '152.0万元', evidenceIds: [] }]),
    ).toBe('152.0万元');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '￥1,520,000', evidenceIds: [] }]),
    ).toBe('￥1,520,000');
  });

  it('对于待核、未公布或空值返回空字符串', () => {
    expect(
      formatBudgetAmount([{ field: 'budget', value: '预算待核', evidenceIds: [] }]),
    ).toBe('');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '待核', evidenceIds: [] }]),
    ).toBe('');

    expect(
      formatBudgetAmount([{ field: 'budget', value: '未公布', evidenceIds: [] }]),
    ).toBe('');

    expect(formatBudgetAmount([])).toBe('');
    expect(formatBudgetAmount(undefined)).toBe('');
  });
});

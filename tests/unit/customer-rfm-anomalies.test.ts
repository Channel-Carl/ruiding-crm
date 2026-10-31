import { describe, expect, it, vi } from 'vitest';
import { customerRfmQuerySchema } from '@ruiding/shared';
import {
  CustomerRfmRepository,
  type RfmContractFact,
} from '../../api/src/db/repositories/customer-rfm.repository';
import { CustomerRfmService } from '../../api/src/modules/contract/customer-rfm.service';

const query = (extra = {}) =>
  customerRfmQuerySchema.parse({ startDate: '2026-01-01', endDate: '2026-10-22', ...extra });
function fact(
  id: number,
  customer: number,
  date: string,
  amount: number,
  buyer = 10,
): RfmContractFact {
  return {
    id,
    contract_no: `R${id}`,
    sign_date: date,
    amount_cents: amount,
    status: 'signed',
    party_count: 1,
    organization_unit_id: customer,
    buyer_count: 1,
    buyer_id: buyer,
  };
}
async function report(
  facts: RfmContractFact[],
  extra = {},
  canReadBuyer = false,
  buyers: RfmContractFact[] = [],
) {
  const contracts = vi
    .spyOn(CustomerRfmRepository.prototype, 'contracts')
    .mockImplementation(async (role) =>
      role === 'buyer' ? buyers : [...facts].sort((a, b) => b.sign_date.localeCompare(a.sign_date)),
    );
  const orgs = vi
    .spyOn(CustomerRfmRepository.prototype, 'organizations')
    .mockResolvedValue([1, 2, 3, 4, 10].map((id) => ({ id, parent_id: null, name: `客户${id}` })));
  try {
    return await new CustomerRfmService({} as D1Database).get(query(extra), canReadBuyer);
  } finally {
    contracts.mockRestore();
    orgs.mockRestore();
  }
}
describe('RFM 分层与客观线索', () => {
  it('客户不再返回ABC；历史集中度不随搜索分页变化，观察期无成交不伪装成高额', async () => {
    const facts = [
      fact(1, 1, '2025-01-01', 79),
      fact(2, 2, '2025-01-01', 15),
      fact(3, 3, '2025-01-01', 6),
      fact(4, 4, '2025-01-01', 0),
    ];
    const all = await report(facts);
    expect(all.points.every((row) => !('abcClass' in row))).toBe(true);
    const searched = await report(facts, { q: '客户2', pageSize: 1 });
    expect(searched.items[0].segment).toBe('no_period_orders');
    expect(searched.concentration).toEqual(all.concentration);
    expect(searched.concentration.salesSharePercent).toBe(79);
    expect(searched.items[0].monetaryCents).toBe(0);
    expect(searched.items[0].clues).not.toContain('高价值客户静默');
  });
  it('静默阈值严格大于；金额未达标不产生静默线索', async () => {
    const facts = [fact(1, 1, '2026-01-01', 100)];
    const exact = await report(facts, { highAmountCents: 100, silentDays: 294 });
    expect(exact.items[0].recencyDays).toBe(294);
    expect(exact.items[0].clues).toEqual([]);
    const linked = await report(facts, { highAmountCents: 100, silentDays: 293 });
    expect(linked.items[0].segment).toBe('001');
    expect(linked.items[0].clues).toContain('高价值客户静默');
    const lowAmount = await report(facts, { highAmountCents: 101, silentDays: 1 });
    expect(lowAmount.items[0].clues).toEqual([]);
  });
  it('同比只比较完整月份的两年历史；当前未结束月不参与，同比降幅严格大于阈值', async () => {
    const facts = [
      fact(1, 1, '2024-10-01', 100),
      fact(2, 1, '2025-11-01', 40),
      fact(3, 1, '2026-10-01', 1000),
    ];
    const result = await report(facts);
    expect(result.clueCoverage).toMatchObject({
      annualComparisonReady: true,
      annualStart: '2025-10-01',
      annualEnd: '2026-09-30',
    });
    expect(result.items[0].annualDeclinePercent).toBe(60);
    expect(result.items[0].clues).toContain('采购金额骤降');
    expect((await report(facts, { declinePercent: 60 })).items[0].clues).not.toContain(
      '采购金额骤降',
    );
    expect((await report(facts.slice(1))).clueCoverage.annualComparisonReady).toBe(false);
  });
  it('无成交总额时集中度不报虚假百分比，非法线索阈值拒绝', async () => {
    expect(
      (await report([fact(1, 1, '2025-01-01', 0)])).concentration.salesSharePercent,
    ).toBeNull();
    for (const extra of [{ silentDays: 0 }, { highAmountCents: 0 }, { declinePercent: 101 }])
      expect(customerRfmQuerySchema.safeParse({ ...query(), ...extra }).success).toBe(false);
  });
});

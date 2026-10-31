import {
  RFM_SEGMENTS,
  addMonthsToBusinessDate,
  isBusinessDate,
  type CustomerRfmQuery,
  type CustomerRfmReport,
  type CustomerRfmDetails,
  type RfmCustomer,
  type RfmSegment,
} from '@ruiding/shared';
import { CustomerRfmRepository } from '../../db/repositories/customer-rfm.repository';
import { AppError } from '../../lib/errors';

function addCents(left: number, right: number) {
  const total = left + right;
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right) || !Number.isSafeInteger(total))
    throw new AppError('VALIDATION_ERROR', '成交金额超出安全计算范围，请缩小统计范围');
  return total;
}

export class CustomerRfmService {
  private readonly repo: CustomerRfmRepository;
  constructor(db: D1Database) {
    this.repo = new CustomerRfmRepository(db);
  }

  async get(query: CustomerRfmQuery, canReadBuyer = false): Promise<CustomerRfmReport> {
    const [contracts, organizations] = await Promise.all([
      this.repo.contracts(query.partyRole, query.endDate),
      this.repo.organizations(),
    ]);
    const orgs = new Map(organizations.map((org) => [org.id, org]));
    function organizationPath(id: number) {
      const names: string[] = [];
      const seen = new Set<number>();
      let current: number | null = id;
      while (current !== null) {
        const org = orgs.get(current);
        if (!org || seen.has(current))
          throw new AppError('VALIDATION_ERROR', '客户机构层级异常，请核对机构资料');
        seen.add(current);
        names.unshift(org.name);
        current = org.parent_id;
      }
      return names.join(' / ');
    }
    const coverage: CustomerRfmReport['coverage'] = {
      firstSignDate: null,
      historicalContractCount: contracts.length,
      missingRoleContractCount: 0,
      ambiguousRoleContractCount: 0,
      excludedPeriodAmountCents: 0,
    };
    const customers = new Map<number, RfmCustomer>();
    for (const contract of contracts) {
      if (!isBusinessDate(contract.sign_date))
        throw new AppError('VALIDATION_ERROR', '合同签约日期无效，请核对后再统计');
      if (coverage.firstSignDate === null || contract.sign_date < coverage.firstSignDate)
        coverage.firstSignDate = contract.sign_date;
      const inPeriod = contract.sign_date >= query.startDate;
      if (contract.party_count !== 1 || contract.organization_unit_id === null) {
        if (contract.party_count === 0) coverage.missingRoleContractCount++;
        else coverage.ambiguousRoleContractCount++;
        if (inPeriod)
          coverage.excludedPeriodAmountCents = addCents(
            coverage.excludedPeriodAmountCents,
            contract.amount_cents,
          );
        continue;
      }
      const id = contract.organization_unit_id;
      let customer = customers.get(id);
      if (!customer) {
        const org = orgs.get(id);
        if (!org) throw new AppError('VALIDATION_ERROR', '合同关联机构不存在，请核对客户资料');
        customer = {
          customerId: id,
          name: org.name,
          organizationPath: organizationPath(id),
          lastSignDate: contract.sign_date,
          recencyDays: Math.round(
            (Date.parse(`${query.endDate}T00:00:00Z`) -
              Date.parse(`${contract.sign_date}T00:00:00Z`)) /
              86400000,
          ),
          frequency: 0,
          monetaryCents: 0,
          segment: 'no_period_orders',
          lifetimeMonetaryCents: 0,
          clues: [],
          annualDeclinePercent: null,
        };
        customers.set(id, customer);
      }
      customer.lifetimeMonetaryCents = addCents(
        customer.lifetimeMonetaryCents,
        contract.amount_cents,
      );
      // 查询按签约日倒序，首次记录即截至截止日的最近成交。
      if (inPeriod) {
        customer.frequency++;
        customer.monetaryCents = addCents(customer.monetaryCents, contract.amount_cents);
      }
    }
    for (const customer of customers.values()) {
      if (customer.frequency > 0)
        customer.segment =
          `${customer.recencyDays <= query.recentDays ? 1 : 0}${customer.frequency >= query.frequentCount ? 1 : 0}${customer.monetaryCents >= query.highAmountCents ? 1 : 0}` as RfmSegment;
    }
    // 集中度仍按历史累计金额；高价值线索只复用 RFM 的 M 高额分层。
    const ranked = [...customers.values()].sort(
      (a, b) => b.lifetimeMonetaryCents - a.lifetimeMonetaryCents || a.customerId - b.customerId,
    );
    const lifetimeTotal = ranked.reduce((sum, row) => addCents(sum, row.lifetimeMonetaryCents), 0);
    const highValueCustomers = new Set(
      ranked.filter((row) => row.segment.endsWith('1')).map((row) => row.customerId),
    );
    for (const row of ranked) {
      if (highValueCustomers.has(row.customerId) && row.recencyDays > query.silentDays)
        row.clues.push('高价值客户静默');
    }
    const topCustomerCount = Math.ceil(ranked.length * 0.2);
    const topSales = ranked
      .slice(0, topCustomerCount)
      .reduce((sum, row) => addCents(sum, row.lifetimeMonetaryCents), 0);
    // 比较固定完整月份，当前未结束月仅用于 RFM 累计展示。
    const nextMonth = addMonthsToBusinessDate(`${query.endDate.slice(0, 7)}-01`, 1);
    const endIsMonthEnd =
      Date.parse(`${query.endDate}T00:00:00Z`) + 86400000 === Date.parse(`${nextMonth}T00:00:00Z`);
    const annualEndExclusive = endIsMonthEnd ? nextMonth : `${query.endDate.slice(0, 7)}-01`;
    const annualStart = addMonthsToBusinessDate(annualEndExclusive, -12);
    const priorStart = addMonthsToBusinessDate(annualEndExclusive, -24);
    const annualComparisonReady =
      coverage.firstSignDate !== null &&
      coverage.firstSignDate <= priorStart &&
      coverage.missingRoleContractCount === 0 &&
      coverage.ambiguousRoleContractCount === 0;
    if (annualComparisonReady) {
      const annual = new Map<number, [number, number]>();
      for (const fact of contracts) {
        if (
          fact.organization_unit_id === null ||
          fact.sign_date < priorStart ||
          fact.sign_date >= annualEndExclusive
        )
          continue;
        const amounts = annual.get(fact.organization_unit_id) ?? [0, 0];
        const index = fact.sign_date >= annualStart ? 1 : 0;
        amounts[index] = addCents(amounts[index], fact.amount_cents);
        annual.set(fact.organization_unit_id, amounts);
      }
      for (const row of ranked) {
        const amounts = annual.get(row.customerId);
        if (!amounts || amounts[0] <= 0) continue;
        row.annualDeclinePercent = ((amounts[0] - amounts[1]) / amounts[0]) * 100;
        if (row.annualDeclinePercent > query.declinePercent) row.clues.push('采购金额骤降');
      }
    }
    const keyword = query.q.toLocaleLowerCase();
    const searched = [...customers.values()].filter((customer) =>
      customer.organizationPath.toLocaleLowerCase().includes(keyword),
    );
    const segments = RFM_SEGMENTS.map((segment) => ({
      ...segment,
      count: searched.filter((customer) => customer.segment === segment.key).length,
    }));
    const selectedSegments =
      query.segment === 'all'
        ? null
        : new Set(
            query.segment
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
          );
    const sortedAll = [...searched].sort(
      (a, b) =>
        b.monetaryCents - a.monetaryCents ||
        b.frequency - a.frequency ||
        a.customerId - b.customerId,
    );
    const points = sortedAll.filter(
      (customer) => selectedSegments === null || selectedSegments.has(customer.segment),
    );
    const segmentOrder: Record<string, number> = {
      '111': 0,
      '101': 1,
      '110': 2,
      '100': 3,
      '011': 4,
      '001': 5,
      '010': 6,
      '000': 7,
      no_period_orders: 8,
    };
    const sortedPoints = [...points];
    if (query.sortBy && query.sortOrder) {
      const isAsc = query.sortOrder === 'ascending';
      sortedPoints.sort((a, b) => {
        let diff = 0;
        switch (query.sortBy) {
          case 'lastSignDate':
            diff = a.lastSignDate.localeCompare(b.lastSignDate);
            break;
          case 'recencyDays':
            diff = a.recencyDays - b.recencyDays;
            break;
          case 'frequency':
            diff = a.frequency - b.frequency;
            break;
          case 'monetaryCents':
            diff = a.monetaryCents - b.monetaryCents;
            break;
          case 'segment':
            diff = (segmentOrder[a.segment] ?? 99) - (segmentOrder[b.segment] ?? 99);
            break;
        }
        if (diff !== 0) {
          return isAsc ? diff : -diff;
        }
        return b.monetaryCents - a.monetaryCents || a.customerId - b.customerId;
      });
    }
    return {
      partyRole: query.partyRole,
      startDate: query.startDate,
      endDate: query.endDate,
      thresholds: {
        silentDays: query.silentDays,
        declinePercent: query.declinePercent,
        recentDays: query.recentDays,
        frequentCount: query.frequentCount,
        highAmountCents: query.highAmountCents,
      },
      concentration: {
        topCustomerCount,
        salesSharePercent: lifetimeTotal > 0 ? (topSales / lifetimeTotal) * 100 : null,
      },
      clueCoverage: {
        annualComparisonReady,
        annualStart,
        annualEnd: new Date(Date.parse(`${annualEndExclusive}T00:00:00Z`) - 86400000)
          .toISOString()
          .slice(0, 10),
      },
      coverage,
      segments,
      allPoints: sortedAll,
      points,
      summary: {
        customerCount: points.length,
        recentCustomerCount: points.filter((customer) => customer.recencyDays <= query.recentDays)
          .length,
        contractCount: points.reduce((sum, customer) => sum + customer.frequency, 0),
        monetaryCents: points.reduce((sum, customer) => addCents(sum, customer.monetaryCents), 0),
      },
      items: sortedPoints.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
      total: points.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async details(query: CustomerRfmQuery & { customerId: number }): Promise<CustomerRfmDetails> {
    const contracts = (
      await this.repo.contracts(query.partyRole, query.endDate, query.customerId)
    ).filter((contract) => contract.sign_date >= query.startDate);
    return {
      items: contracts
        .slice((query.page - 1) * query.pageSize, query.page * query.pageSize)
        .map((contract) => ({
          id: contract.id,
          contractNo: contract.contract_no,
          signDate: contract.sign_date,
          amountCents: contract.amount_cents,
          status: contract.status,
        })),
      total: contracts.length,
      page: query.page,
      pageSize: query.pageSize,
    };
  }
}

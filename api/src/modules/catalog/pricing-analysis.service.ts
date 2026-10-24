import type { PricingAnalysisQuery, PricingAnalysisResult } from '@ruiding/shared';
import { PricingAnalysisRepository } from '../../db/repositories/pricing-analysis.repository';
import { AppError } from '../../lib/errors';

export class PricingAnalysisService {
  private readonly repo: PricingAnalysisRepository;

  constructor(db: D1Database) {
    this.repo = new PricingAnalysisRepository(db);
  }

  async getPricingAnalysis(
    query: PricingAnalysisQuery,
    canViewBuyer: boolean,
  ): Promise<PricingAnalysisResult> {
    if (query.customerRole === 'buyer' && !canViewBuyer) {
      throw new AppError('FORBIDDEN', '买方视角需要合同买方查看权限');
    }
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new AppError('VALIDATION_ERROR', '起始时间不能晚于截止时间');
    }
    return this.repo.analyze(query, canViewBuyer);
  }
}

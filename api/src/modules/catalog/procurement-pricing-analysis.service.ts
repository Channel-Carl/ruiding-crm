import type {
  ProcurementCostAnalysisQuery,
  ProcurementCostAnalysisResult,
} from '@ruiding/shared';
import { ProcurementPricingAnalysisRepository } from '../../db/repositories/procurement-pricing-analysis.repository';
import { AppError } from '../../lib/errors';

export class ProcurementPricingAnalysisService {
  private readonly repo: ProcurementPricingAnalysisRepository;

  constructor(db: D1Database) {
    this.repo = new ProcurementPricingAnalysisRepository(db);
  }

  async getProcurementCostAnalysis(
    query: ProcurementCostAnalysisQuery,
  ): Promise<ProcurementCostAnalysisResult> {
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new AppError('VALIDATION_ERROR', '起始时间不能晚于截止时间');
    }
    return this.repo.analyze(query);
  }
}

import type { ProcurementCostAnalysisQuery, ProcurementCostAnalysisResult } from '@ruiding/shared';
import { ProcurementPricingAnalysisRepository } from '../../db/repositories/procurement-pricing-analysis.repository';
import { AppError } from '../../lib/errors';
import { readBusinessParameters } from '../system/business-parameters.service';

export class ProcurementPricingAnalysisService {
  private readonly repo: ProcurementPricingAnalysisRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new ProcurementPricingAnalysisRepository(db);
  }

  async getProcurementCostAnalysis(
    query: ProcurementCostAnalysisQuery,
  ): Promise<ProcurementCostAnalysisResult> {
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new AppError('VALIDATION_ERROR', '起始时间不能晚于截止时间');
    }
    const [report, parameters] = await Promise.all([
      this.repo.analyze(query),
      readBusinessParameters(this.db),
    ]);
    const minimumSampleSize = parameters.values['analysis.price_min_samples'] as number;
    const observedSampleSize = report.summary.orderCount;
    return {
      ...report,
      sampleInfo: {
        minimumSampleSize,
        observedSampleSize,
        sufficient: observedSampleSize >= minimumSampleSize,
      },
    };
  }
}

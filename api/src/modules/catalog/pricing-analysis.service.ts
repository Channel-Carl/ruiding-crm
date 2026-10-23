import type { PricingAnalysisQuery, PricingAnalysisResult } from '@ruiding/shared';
import { PricingAnalysisRepository } from '../../db/repositories/pricing-analysis.repository';
import { AppError } from '../../lib/errors';
import { readBusinessParameters } from '../system/business-parameters.service';

export class PricingAnalysisService {
  private readonly repo: PricingAnalysisRepository;

  constructor(private readonly db: D1Database) {
    this.repo = new PricingAnalysisRepository(db);
  }

  async getPricingAnalysis(query: PricingAnalysisQuery): Promise<PricingAnalysisResult> {
    if (query.startDate && query.endDate && query.startDate > query.endDate) {
      throw new AppError('VALIDATION_ERROR', '起始时间不能晚于截止时间');
    }
    const [report, parameters] = await Promise.all([
      this.repo.analyze(query),
      readBusinessParameters(this.db),
    ]);
    const minimumSampleSize = parameters.values['analysis.price_min_samples'] as number;
    const observedSampleSize = report.summary.contractCount;
    const sufficient = observedSampleSize >= minimumSampleSize;
    return {
      ...report,
      sampleInfo: { minimumSampleSize, observedSampleSize, sufficient },
      summary: {
        ...report.summary,
        suggestedMinPriceCents: sufficient ? report.summary.suggestedMinPriceCents : null,
        suggestedMaxPriceCents: sufficient ? report.summary.suggestedMaxPriceCents : null,
      },
    };
  }
}

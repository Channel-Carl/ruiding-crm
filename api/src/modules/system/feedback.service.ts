import {
  BUILD_ID,
  feedbackDiagnosticsSchema,
  createFeedbackRequestSchema,
  patchFeedbackRequestSchema,
  type CreateFeedbackRequest,
  type PatchFeedbackRequest,
  type FeedbackListQuery,
  type FeedbackDetail,
} from '@ruiding/shared';
import {
  FeedbackRepository,
  type FeedbackAccount,
  type FeedbackRow,
} from '../../db/repositories/feedback.repository';
import type { AuditSource } from '../../db/transaction/audit-and-settings';
import { isUniqueConstraintFailure } from '../../db/transaction/guarded-batch';
import { sha256Hex } from '../../lib/crypto';
import { AppError } from '../../lib/errors';

export class FeedbackService {
  private repo: FeedbackRepository;
  constructor(
    db: D1Database,
    private environment: string,
  ) {
    this.repo = new FeedbackRepository(db);
  }
  private public(row: FeedbackRow): FeedbackDetail {
    const { breadcrumbsJson, requestDigest: _digest, ...data } = row;
    return {
      ...data,
      diagnostics: breadcrumbsJson
        ? feedbackDiagnosticsSchema.parse(JSON.parse(breadcrumbsJson))
        : null,
      environment: this.environment,
    };
  }
  list(account: FeedbackAccount, query: FeedbackListQuery) {
    if (account.isAdmin !== 1 && query.accountId !== undefined)
      throw new AppError('FORBIDDEN', '只能查看自己的反馈');
    return this.repo.list(account, query);
  }
  async detail(account: FeedbackAccount, id: number) {
    const row = await this.repo.find(account, id);
    if (!row) throw new AppError('NOT_FOUND', '找不到这条反馈');
    return this.public(row);
  }
  async create(account: FeedbackAccount, request: CreateFeedbackRequest, source: AuditSource) {
    const body = createFeedbackRequestSchema.parse(request);
    // Canonical schema projection keeps digest independent of incoming object key order.
    const digest = await sha256Hex(JSON.stringify(body));
    let row = await this.repo.findRequest(account.id, body.clientRequestId);
    if (!row) {
      try {
        await this.repo.create(account.id, body, digest, BUILD_ID, {
          ...source,
          accountId: account.id,
        });
      } catch (error) {
        if (
          !isUniqueConstraintFailure(
            error,
            /system_feedback\.account_id, system_feedback\.client_request_id/,
          )
        )
          throw error;
      }
      row = await this.repo.findRequest(account.id, body.clientRequestId);
    }
    if (!row) throw new Error('Feedback insert did not produce a row');
    if (row.requestDigest !== digest)
      throw new AppError('IDEMPOTENCY_KEY_CONFLICT', '该次提交已经保存了不同内容，请新建一次提交');
    return this.public(row);
  }
  async patch(
    account: FeedbackAccount,
    id: number,
    request: PatchFeedbackRequest,
    source: AuditSource,
  ) {
    this.admin(account);
    const body = patchFeedbackRequestSchema.parse(request);
    const current = await this.repo.find(account, id);
    if (!current) throw new AppError('NOT_FOUND', '找不到这条反馈');
    await this.repo.patch(id, current, body, { ...source, accountId: account.id });
    return this.detail(account, id);
  }
  stats(account: FeedbackAccount) {
    this.admin(account);
    return this.repo.stats();
  }
  private admin(account: FeedbackAccount) {
    if (account.isAdmin !== 1) throw new AppError('FORBIDDEN', '仅管理员可以处理反馈');
  }
}

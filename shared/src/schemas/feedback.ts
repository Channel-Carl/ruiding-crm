import { z } from 'zod';
import { ERROR_CODES } from '../enums/error-codes';
import { releasePageQuerySchema } from './release-notes';

// Source-owned keys only. Never add dynamic labels, input values or URLs.
export const TRACE_PAGES = [
  'home',
  'customer',
  'contact',
  'opportunity',
  'work',
  'contract',
  'payment',
  'profit',
  'asset',
  'service',
  'supplier',
  'purchase',
  'inventory',
  'delivery',
  'notification',
  'system',
  'feedback',
  'other',
] as const;
export const TRACE_PAGE_LABELS: Record<(typeof TRACE_PAGES)[number], string> = {
  home: '首页',
  customer: '客户',
  contact: '联系人',
  opportunity: '销售机会',
  work: '跟进与待办',
  contract: '合同',
  payment: '回款',
  profit: '经营分析',
  asset: '设备',
  service: '售后',
  supplier: '供应商',
  purchase: '采购',
  inventory: '库存',
  delivery: '交付',
  notification: '通知',
  system: '系统设置',
  feedback: '意见反馈',
  other: '其他页面',
};
export const TRACE_ACTION_LABELS = {
  'customer.write': '保存客户',
  'contact.write': '保存联系人',
  'opportunity.write': '保存销售机会',
  'work.write': '保存跟进或待办',
  'contract.write': '保存合同',
  'contract.sign': '签订合同',
  'contract.complete': '完成合同',
  'payment.write': '登记回款',
  'asset.write': '保存设备',
  'service.write': '保存售后记录',
  'purchase.write': '保存采购',
  'purchase.receive': '确认收货',
  'delivery.write': '保存交付',
  'delivery.ship': '确认发货',
  'inventory.write': '保存库存操作',
  'system.write': '保存系统设置',
  'audit.undo': '撤回业务操作',
} as const;
export const TRACE_ACTIONS = Object.keys(TRACE_ACTION_LABELS) as Array<
  keyof typeof TRACE_ACTION_LABELS
>;
const at = z.string().datetime();
export const feedbackTraceEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('page'), at, page: z.enum(TRACE_PAGES) }).strict(),
  z.object({ kind: z.literal('action'), at, action: z.enum(TRACE_ACTIONS) }).strict(),
  z
    .object({
      kind: z.literal('api_error'),
      at,
      endpoint: z.enum(TRACE_PAGES),
      method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
      status: z.number().int().min(0).max(599),
      errorCode: z.enum(ERROR_CODES).optional(),
      requestId: z
        .string()
        .max(100)
        .regex(/^[a-zA-Z0-9_-]+$/)
        .optional(),
    })
    .strict(),
  z.object({ kind: z.literal('runtime_error'), at }).strict(),
  z.object({ kind: z.literal('unhandled_rejection'), at }).strict(),
]);
export const feedbackDiagnosticsSchema = z
  .object({ events: z.array(feedbackTraceEventSchema).max(15) })
  .strict()
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 16384,
    '操作记录过大',
  );
export type FeedbackTraceEvent = z.infer<typeof feedbackTraceEventSchema>;
export type FeedbackDiagnostics = z.infer<typeof feedbackDiagnosticsSchema>;
export const FEEDBACK_TYPES = ['bug', 'feature', 'ui'] as const;
export const FEEDBACK_STATUSES = ['pending', 'in_progress', 'resolved', 'rejected'] as const;
export const FEEDBACK_TYPE_LABELS = { bug: '问题', feature: '建议', ui: '界面体验' } as const;
export const FEEDBACK_STATUS_LABELS = {
  pending: '待评估',
  in_progress: '处理中',
  resolved: '已完成',
  rejected: '暂不处理',
} as const;
export const createFeedbackRequestSchema = z
  .object({
    clientRequestId: z.string().uuid(),
    type: z.enum(FEEDBACK_TYPES),
    title: z.string().trim().min(1, '请填写标题').max(100, '标题最多100个字'),
    description: z.string().trim().min(1, '请填写详细说明').max(5000, '详细说明最多5000个字'),
    clientBuildId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/),
    diagnostics: feedbackDiagnosticsSchema.optional(),
  })
  .strict();
export const patchFeedbackRequestSchema = z
  .object({
    status: z.enum(FEEDBACK_STATUSES),
    adminReply: z.string().trim().max(3000, '答复最多3000个字'),
    rowVersion: z.number().int().positive(),
  })
  .strict()
  .refine(
    (value) => !['resolved', 'rejected'].includes(value.status) || value.adminReply.length > 0,
    { message: '请填写处理答复或原因', path: ['adminReply'] },
  );
export const feedbackListQuerySchema = releasePageQuerySchema
  .extend({
    status: z.enum(FEEDBACK_STATUSES).optional(),
    type: z.enum(FEEDBACK_TYPES).optional(),
    accountId: z.coerce.number().int().positive().optional(),
  })
  .strict();
export type CreateFeedbackRequest = z.infer<typeof createFeedbackRequestSchema>;
export type PatchFeedbackRequest = z.infer<typeof patchFeedbackRequestSchema>;
export type FeedbackListQuery = z.infer<typeof feedbackListQuerySchema>;
export interface FeedbackSummary {
  id: number;
  accountId: number;
  authorName: string;
  type: (typeof FEEDBACK_TYPES)[number];
  title: string;
  status: (typeof FEEDBACK_STATUSES)[number];
  replySummary: string | null;
  rowVersion: number;
  createdAt: string;
  updatedAt: string;
}
export interface FeedbackDetail extends FeedbackSummary {
  description: string;
  adminReply: string | null;
  handledByAccountId: number | null;
  handledAt: string | null;
  diagnostics: FeedbackDiagnostics | null;
  diagnosticsClearedAt: string | null;
  clientBuildId: string;
  serverBuildId: string;
  environment: string;
}

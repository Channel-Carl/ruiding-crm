import { z } from 'zod';

const short = z.string().trim().min(1).max(600);
const note = z.string().trim().max(3000);
export const acquisitionPublicUrlSchema = z
  .url({ error: '来源链接须为有效的 HTTP 或 HTTPS 网页地址' })
  .regex(
    /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i,
    '来源链接须为 HTTP 或 HTTPS 网页地址，且不能包含账号或密码',
  )
  .max(2500)
  .meta({ format: 'uri' });
const publicLink = acquisitionPublicUrlSchema;
export const ACQUISITION_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;
const toolPayload = z
  .record(z.string(), z.unknown())
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).length <= 64 * 1024,
    '单条工具输入或输出不能超过64KB，请只保留公开证据短摘',
  );
export const acquisitionDirections = [
  'product',
  'intent',
  'tender',
  'early',
  'result',
  'channel',
  'followup',
  'source',
] as const;
const evidenceIds = z.array(z.string()).min(1).max(10);
const factBase = { evidenceIds };
export const acquisitionFactSchema = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('stage'),
    value: z.enum(
      [
        'intention',
        'open',
        'changed',
        'terminated',
        'failed',
        'retender',
        'result',
        'contract',
        'background',
      ],
      {
        error:
          '公告阶段须使用格式中列出的值，例如成交结果用result，招标中用open；中文说明写在判断中',
      },
    ),
    ...factBase,
  }),
  z.object({
    field: z.enum([
      'publishedAt',
      'quantity',
      'wholePackage',
      'subcontract',
      'consortium',
      'import',
      'qualification',
    ]),
    value: short,
    ...factBase,
  }),
  z.object({
    field: z.literal('budget'),
    value: short,
    amountWan: z.number().positive().max(1_000_000_000).optional(),
    ...factBase,
  }),
  z.object({
    field: z.literal('deadline'),
    value: short,
    date: z.iso.date().optional(),
    ...factBase,
  }),
]);
export const acquisitionEvidenceSchema = z.object({
  id: short,
  traceId: z.number().int().positive(),
  url: publicLink,
  location: short,
  summary: note,
  sourceTitle: short.optional(),
  kind: z.enum(['original', 'index', 'cached', 'repost', 'attachment']),
  tablesRead: z.boolean(),
});
const contactFields = {
  organization: short,
  role: z.enum(['buyer', 'project', 'agency', 'supplier', 'channel', 'other']),
  name: short.optional(),
  department: short.optional(),
  evidenceIds,
};
const publicEmail = z.email().max(320);
const publicContactSchema = z.union([
  z.object({ ...contactFields, phone: short, email: publicEmail.optional() }),
  z.object({ ...contactFields, phone: short.optional(), email: publicEmail }),
]);
export const acquisitionCandidateSchema = z.object({
  kind: z.enum(['procurement', 'early', 'channel', 'background']),
  buyer: short,
  role: short,
  title: short,
  lookupQuery: z.string().trim().min(1).max(200).optional(),
  projectNo: z.string().max(300).nullable(),
  packageNo: z.string().max(200).nullable(),
  roundKey: short,
  canonicalUrl: publicLink,
  previousCandidateId: z.number().int().positive().nullable(),
  relationEvidenceId: z.string().nullable(),
  region: z
    .object({
      province: short,
      city: short.optional(),
      subject: z.enum(['buyer', 'project']),
      evidenceIds,
    })
    .optional(),
  contacts: z.array(publicContactSchema).max(20).optional(),
  suppliers: z
    .array(
      z.object({
        name: short,
        role: z.enum(['winner', 'supplier', 'channel']),
        scope: short,
        awardAmount: short.optional(),
        unitPrice: short.optional(),
        evidenceIds,
      }),
    )
    .max(20)
    .optional(),
  keySpecs: z.object({ text: short, evidenceIds }).optional(),
  productFit: z.enum(['core_match', 'broad_fit', 'accessory_consumable']).optional(),
  exclusionFlags: z
    .array(
      z.object({
        code: z.literal('import_restricted'),
        basis: short,
        evidenceIds,
      }),
    )
    .max(1)
    .optional(),
  demands: z.array(z.object({ name: short, group: short, basis: note })).max(40),
  facts: z.array(acquisitionFactSchema).max(20),
  evidence: z.array(acquisitionEvidenceSchema).min(1).max(30),
  judgment: note,
  unknowns: z.array(short).max(40),
  nextSteps: z.array(short).min(1).max(20),
  priority: z.enum(['verify', 'evidence_needed', 'observe', 'excluded']).optional(),
});
export const acquisitionReportSchema = z.object({
  candidates: z.array(acquisitionCandidateSchema).max(30),
  summary: note,
  gaps: z.array(short).max(100),
  checks: z
    .array(
      z.object({
        group: short,
        direction: z.enum(acquisitionDirections),
        traceIds: z.array(z.number().int().positive()).max(30),
        relevant: z.boolean(),
        adjustmentTraceIds: z.array(z.number().int().positive()).max(15),
        note,
      }),
    )
    .max(80),
  reviewed: z.boolean(),
});
export type AcquisitionCandidate = z.infer<typeof acquisitionCandidateSchema>;
export type AcquisitionReport = z.infer<typeof acquisitionReportSchema>;
export const acquisitionPositionColorSchema = z.enum([
  'primary',
  'success',
  'warning',
  'danger',
  'info',
]);
export const acquisitionPositionRuleSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(40),
  color: acquisitionPositionColorSchema,
  enabled: z.boolean(),
  fallback: z.boolean(),
  conditions: z.object({
    stages: z
      .array(
        z.enum([
          'intention',
          'open',
          'changed',
          'terminated',
          'failed',
          'retender',
          'result',
          'contract',
          'background',
          'early',
        ]),
      )
      .max(10),
    amountTiers: z.array(z.enum(['large', 'medium', 'small', 'unknown'])).max(4),
    productFits: z
      .array(z.enum(['core_match', 'broad_fit', 'accessory_consumable', 'unknown']))
      .max(4),
    reachability: z.array(z.enum(['has_mobile', 'has_phone', 'email_only', 'missing'])).max(4),
  }),
  suggestedAction: z.string().trim().min(1).max(300),
});
export const acquisitionClassificationConfigSchema = z
  .object({
    version: z.literal(1),
    highAmountWan: z.number().positive().max(1_000_000_000),
    mediumAmountWan: z.number().positive().max(1_000_000_000),
    rules: z.array(acquisitionPositionRuleSchema).min(1).max(20),
  })
  .superRefine((config, ctx) => {
    if (config.highAmountWan <= config.mediumAmountWan)
      ctx.addIssue({
        code: 'custom',
        path: ['highAmountWan'],
        message: '大单门槛必须高于主力单门槛',
      });
    if (new Set(config.rules.map((rule) => rule.id)).size !== config.rules.length)
      ctx.addIssue({ code: 'custom', path: ['rules'], message: '定位规则编号不能重复' });
    const fallbacks = config.rules.filter((rule) => rule.fallback && rule.enabled);
    if (fallbacks.length !== 1)
      ctx.addIssue({
        code: 'custom',
        path: ['rules'],
        message: '必须保留一条启用的常规兜底定位',
      });
    for (const [index, rule] of config.rules.entries())
      if (!rule.fallback && !Object.values(rule.conditions).some((values) => values.length > 0))
        ctx.addIssue({
          code: 'custom',
          path: ['rules', index, 'conditions'],
          message: '非兜底定位至少选择一个条件',
        });
  });
export type AcquisitionPositionRule = z.infer<typeof acquisitionPositionRuleSchema>;
export type AcquisitionClassificationConfig = z.infer<typeof acquisitionClassificationConfigSchema>;
export const acquisitionResearchModes = ['hand_search', 'elt'] as const;
export type AcquisitionResearchMode = (typeof acquisitionResearchModes)[number];
/** Missing and unknown values stay on the hand-search path. Never infer this from model text or trace tools. */
export function acquisitionResearchMode(value: unknown): AcquisitionResearchMode {
  return value === 'elt' ? 'elt' : 'hand_search';
}
export const acquisitionUploadSchema = z.strictObject({
  formatVersion: z.literal(1),
  requestId: z.uuid(),
  methodVersion: short,
  model: short,
  researchMode: z.enum(acquisitionResearchModes).optional(),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  groups: z.array(short).min(1).max(33),
  traces: z
    .array(
      z.strictObject({
        id: z.number().int().positive(),
        groupName: short,
        phase: z.enum(['discover', 'review']),
        direction: z.enum(acquisitionDirections),
        tool: z.enum(['search_public', 'read_public', 'read_document']),
        input: toolPayload,
        output: toolPayload,
        status: z.enum(['success', 'failed']),
        createdAt: z.iso.datetime(),
      }),
    )
    .max(500),
  reports: z
    .array(z.strictObject({ group: short, report: acquisitionReportSchema }))
    .min(1)
    .max(33),
});
export type AcquisitionUpload = z.infer<typeof acquisitionUploadSchema>;
export function hasAcquisitionOriginalLink(candidate: AcquisitionCandidate) {
  const link = candidate.canonicalUrl.replace(/\/$/, '');
  return candidate.evidence.some(
    (item) =>
      (item.kind === 'original' || item.kind === 'attachment') &&
      item.url.replace(/\/$/, '') === link,
  );
}
export type AcquisitionUploadCheck = {
  alreadySaved: boolean;
  items: {
    group: string;
    title: string;
    candidateId: number | null;
    action: 'new' | 'changed' | 'evidence' | 'reviewed' | 'needs_review';
    reason?: string;
  }[];
};
export type AcquisitionUploadReceipt = {
  id: number;
  status: 'success' | 'partial';
  candidates: number;
  duplicate: boolean;
  requestId: string;
  sha256: string;
  uploadedAt: string;
  gaps: { group: string; items: string[] }[];
};
export type AcquisitionResearchPack = {
  formatVersion: 1;
  methodVersion: string;
  generatedAt: string;
  instructions: string;
  groups: string[];
  products: unknown[];
  materials: { method: string; task: string; resultTemplate: string; searchGuide: string };
  previous: ({ id: number } & AcquisitionCandidate)[];
  previousTotal: number;
  previousLimit: number;
  sources: AcquisitionOverview['sources'];
  coverage: AcquisitionOverview['groups'];
  resultSchema: Record<string, unknown>;
  resultTemplate: AcquisitionUpload;
};
export type AcquisitionTrace = {
  id: number;
  runId: number;
  groupName: string;
  phase: string;
  tool: string;
  direction: string;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  status: string;
  createdAt: string;
};
export type AcquisitionRun = {
  id: number;
  requestId: string;
  status: string;
  methodVersion: string;
  groups: string[];
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  summary: string | null;
  retryOf: number | null;
  model: string;
  origin: string;
  researchMode: AcquisitionResearchMode;
  candidateCount: number | null;
};
export type AcquisitionRecord = {
  id: number;
  watched: boolean;
  projectKey: string;
  payload: AcquisitionCandidate;
  rowVersion: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastChange: string;
};
export type AcquisitionRunDetail = {
  run: AcquisitionRun;
  traces: AcquisitionTrace[];
  gaps: { group: string; items: string[] }[];
};
export type AcquisitionOverview = {
  lastUploadedAt: string | null;
  runs: AcquisitionRun[];
  groups: { name: string; lastAssigned: string | null; lastComplete: string | null }[];
  sources: {
    url: string;
    required: number;
    lastSuccess: string | null;
    lastFailure: string | null;
    reason: string;
  }[];
};

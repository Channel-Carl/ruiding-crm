import { z } from 'zod';
import { PERMISSION_MODULES, releaseIdSchema } from '@ruiding/shared';

const accessSchema = z
  .object({
    requiredModules: z.array(z.enum(PERMISSION_MODULES)),
    requiredAnyModules: z.array(z.enum(PERMISSION_MODULES)).min(1).optional(),
    requiresAdmin: z.boolean(),
    requiredContractFields: z.array(z.enum(['amount', 'actualAmount', 'buyer', 'paymentStatus'])),
  })
  .strict();
export const releaseManifestSchema = z
  .array(
    z
      .object({
        releaseId: releaseIdSchema,
        releasedAt: z.string().datetime(),
        items: z
          .array(
            z
              .object({
                id: releaseIdSchema,
                category: z.enum(['feature', 'fix', 'optimize']),
                content: z.string().trim().min(1).max(1000),
                access: accessSchema,
              })
              .strict(),
          )
          .min(1)
          .refine((items) => new Set(items.map((i) => i.id)).size === items.length),
      })
      .strict(),
  )
  .refine((rows) => new Set(rows.map((r) => r.releaseId)).size === rows.length);
export type ReleaseDefinition = z.infer<typeof releaseManifestSchema>[number];

// SERVER ONLY. Deployment agents append grounded notes before building the target Worker.
export const RELEASE_NOTES = releaseManifestSchema.parse([
  {
    releaseId: '2026-10-26.1',
    releasedAt: '2026-10-26T00:45:00.000Z',
    items: [
      {
        id: 'release-history',
        category: 'feature',
        content: '系统设置新增更新日志；确认读过后，同一账号换设备也不会重复提醒。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'private-feedback',
        category: 'feature',
        content:
          '可在系统设置提交问题和建议，查看管理员答复。反馈仅本人和管理员可见，可选择附带最近15条安全操作记录。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
      {
        id: 'feedback-handling',
        category: 'feature',
        content: '意见反馈中可查看全部提交、填写答复并调整处理状态，系统设置入口显示待评估数量。',
        access: { requiredModules: [], requiresAdmin: true, requiredContractFields: [] },
      },
      {
        id: 'first-password-refresh',
        category: 'fix',
        content: '首次修改临时密码后会重新读取账号状态，完成后可正常进入系统。',
        access: { requiredModules: [], requiresAdmin: false, requiredContractFields: [] },
      },
    ],
  },
]);

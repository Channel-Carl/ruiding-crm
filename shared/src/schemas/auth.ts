import { z } from 'zod';
import { PERMISSION_MODULES } from '../enums/modules';
import { supportsModuleArchive } from '../permissions/modules';

export const usernameSchema = z.string().min(1, '请填写用户名').max(64, '用户名太长，请缩短后再试');
export const displayNameSchema = z.string().min(1, '请填写姓名').max(100, '姓名太长，请缩短后再试');

const COMMON_PASSWORDS = new Set([
  'password1234',
  'password12345',
  'password123456',
  'qwertyuiopas',
  '123456789012',
  '1234567890123',
  'admin1234567',
  'changeme1234',
  'letmein12345',
]);

function rejectWeakPassword(value: string, ctx: z.RefinementCtx) {
  const normalized = value.trim().toLowerCase();
  if (
    COMMON_PASSWORDS.has(normalized) ||
    /^[0-9]+$/.test(normalized) ||
    /^(.)\1{11,}$/.test(normalized)
  ) {
    ctx.addIssue({ code: 'custom', message: '密码过于常见或过于简单，请换一个' });
  }
}

export const passwordSchema = z
  .string()
  .min(12, '密码至少 12 位')
  .max(128, '密码不能超过 128 位')
  .superRefine(rejectWeakPassword);

export const setupAdminRequestSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  password: passwordSchema,
});

export type SetupAdminRequest = z.infer<typeof setupAdminRequestSchema>;

export const setupStatusSchema = z.object({
  needsSetup: z.boolean(),
});

export const loginRequestSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1).max(128),
});

export const changePasswordRequestSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码').max(128),
  newPassword: passwordSchema,
});

export const modulePermissionSchema = z
  .object({
    module: z.enum(PERMISSION_MODULES),
    canView: z.boolean(),
    canEdit: z.boolean(),
    canArchive: z.boolean(),
  })
  .refine((item) => supportsModuleArchive(item.module) || !item.canArchive, {
    message: '月度利润不支持归档权限',
    path: ['canArchive'],
  });

export const contractFieldPermissionsSchema = z.object({
  canViewAmount: z.boolean(),
  canViewActualAmount: z.boolean(),
  canViewBuyer: z.boolean(),
  canViewPaymentStatus: z.boolean(),
});

export type ContractFieldPermissions = z.infer<typeof contractFieldPermissionsSchema>;

export const accountPublicSchema = z.object({
  id: z.number().int().positive(),
  username: z.string(),
  displayName: z.string(),
  isAdmin: z.boolean(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  lastLoginAt: z.string().nullable(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  permissions: z.array(modulePermissionSchema),
  contractFieldPermissions: contractFieldPermissionsSchema,
});

export const meResponseSchema = accountPublicSchema;
export type AccountPublic = z.infer<typeof accountPublicSchema>;

const optionalTemporaryPasswordSchema = z
  .string()
  .max(128)
  .optional()
  .superRefine((value, ctx) => {
    const trimmed = value?.trim();
    if (!trimmed) return;
    if (trimmed.length < 12) {
      ctx.addIssue({ code: 'custom', message: '临时密码至少 12 位' });
      return;
    }
    rejectWeakPassword(trimmed, ctx);
  });

export const createAccountRequestSchema = z.object({
  username: z.string().max(64).optional(),
  displayName: z.string().max(100).optional(),
  temporaryPassword: optionalTemporaryPasswordSchema,
  isAdmin: z.boolean().default(false),
});

export const patchAccountRequestSchema = z.object({
  displayName: displayNameSchema.optional(),
  isAdmin: z.boolean().optional(),
  isActive: z.boolean().optional(),
  rowVersion: z.number().int().positive(),
});

export const resetPasswordRequestSchema = z.object({
  temporaryPassword: passwordSchema,
  rowVersion: z.number().int().positive(),
});

export const deleteAccountRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
});

export const putPermissionsRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  permissions: z.array(modulePermissionSchema).min(9).max(PERMISSION_MODULES.length),
  contractFieldPermissions: contractFieldPermissionsSchema.optional(),
});

export const accountOptionSchema = z.object({
  id: z.number().int().positive(),
  displayName: z.string(),
});

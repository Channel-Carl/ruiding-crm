import { z } from 'zod';

export const usernameSchema = z.string().min(1).max(64);
export const displayNameSchema = z.string().min(1).max(100);
export const passwordSchema = z.string().min(12).max(128);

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
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
});

export const modulePermissionSchema = z.object({
  module: z.enum([
    'customer_map',
    'research',
    'opportunity',
    'work',
    'contract',
    'asset',
    'service',
    'dashboard',
    'system',
  ]),
  canView: z.boolean(),
  canEdit: z.boolean(),
  canArchive: z.boolean(),
});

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
});

export const meResponseSchema = accountPublicSchema;
export type AccountPublic = z.infer<typeof accountPublicSchema>;

export const createAccountRequestSchema = z.object({
  username: usernameSchema,
  displayName: displayNameSchema,
  temporaryPassword: passwordSchema,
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

export const putPermissionsRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
  permissions: z.array(modulePermissionSchema).length(9),
});

export const accountOptionSchema = z.object({
  id: z.number().int().positive(),
  displayName: z.string(),
});

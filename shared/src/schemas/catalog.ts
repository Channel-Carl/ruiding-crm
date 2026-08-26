import { z } from 'zod';

export const productPublicSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  model: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type ProductPublic = z.infer<typeof productPublicSchema>;

export const createProductRequestSchema = z.object({
  brand: z.string().max(100).optional(),
  model: z.string().max(100).optional(),
  name: z.string().max(200).optional(),
  category: z.string().max(100).optional(),
  description: z.string().max(2000).nullable().optional(),
});

export const patchProductRequestSchema = z.object({
  brand: z.string().min(1).max(100).optional(),
  model: z.string().min(1).max(100).optional(),
  name: z.string().min(1).max(200).optional(),
  category: z.string().min(1).max(100).optional(),
  description: z.string().max(2000).nullable().optional(),
  rowVersion: z.number().int().positive(),
});

export const rowVersionRequestSchema = z.object({
  rowVersion: z.number().int().positive(),
});

export const productListResponseSchema = z.object({
  items: z.array(productPublicSchema),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
});

export type ProductListResponse = z.infer<typeof productListResponseSchema>;

export const researchTopicPublicSchema = z.object({
  id: z.number().int().positive(),
  parentId: z.number().int().positive().nullable(),
  name: z.string(),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  rowVersion: z.number().int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
  path: z.array(z.string()),
});

export type ResearchTopicPublic = z.infer<typeof researchTopicPublicSchema> & {
  children: ResearchTopicPublic[];
};

export const createResearchTopicRequestSchema = z.object({
  name: z.string().max(100).optional(),
  parentId: z.number().int().positive().nullable().optional(),
  sortOrder: z.number().int().optional(),
});

export const patchResearchTopicRequestSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  sortOrder: z.number().int().optional(),
  rowVersion: z.number().int().positive(),
});

export const moveResearchTopicRequestSchema = z.object({
  parentId: z.number().int().positive().nullable(),
  rowVersion: z.number().int().positive(),
});

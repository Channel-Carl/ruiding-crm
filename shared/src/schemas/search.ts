import { z } from 'zod';

export const SEARCH_HIT_TYPES = [
  'organization',
  'contact',
  'opportunity',
  'contract',
  'asset',
  'service_case',
  'task',
] as const;
export type SearchHitType = (typeof SEARCH_HIT_TYPES)[number];

export const globalSearchQuerySchema = z.object({
  q: z.string().max(80).optional(),
});

export const searchHitSchema = z.object({
  type: z.enum(SEARCH_HIT_TYPES),
  id: z.number().int().positive(),
  title: z.string(),
  subtitle: z.string().nullable(),
  href: z.string(),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchResultSchema = z.object({
  items: z.array(searchHitSchema),
});
export type SearchResult = z.infer<typeof searchResultSchema>;

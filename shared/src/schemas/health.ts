import { z } from 'zod';

export const healthDatabaseStatusSchema = z.enum(['reachable', 'unreachable']);

export const healthDataSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  database: healthDatabaseStatusSchema,
});

export type HealthData = z.infer<typeof healthDataSchema>;

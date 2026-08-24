import { healthDataSchema, type HealthData } from '@ruiding/shared';
import { apiRequest } from './client';

export async function getHealth(): Promise<HealthData> {
  const data = await apiRequest<HealthData>('/api/v1/health');
  return healthDataSchema.parse(data);
}

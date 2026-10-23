import type { BusinessParameterSnapshot, SaveBusinessParametersRequest } from '@ruiding/shared';
import { apiRequest } from './client';
export const getBusinessParameters = () =>
  apiRequest<BusinessParameterSnapshot>('/api/v1/system/business-parameters');
export const getEffectiveBusinessParameters = () =>
  apiRequest<BusinessParameterSnapshot>('/api/v1/business-parameters/effective');
export const saveBusinessParameters = (body: SaveBusinessParametersRequest) =>
  apiRequest<BusinessParameterSnapshot>('/api/v1/system/business-parameters', {
    method: 'PUT',
    body: JSON.stringify(body),
  });

import type {
  ListResult,
  MaintenanceFields,
  MaintenancePlanPublic,
  ProductMaintenanceConfigPublic,
  ProductMaintenanceItem,
} from '@ruiding/shared';
import { apiRequest, buildQuery } from './client';

export function getProductMaintenanceConfig(productId: number) {
  return apiRequest<ProductMaintenanceConfigPublic>(
    `/api/v1/products/${productId}/maintenance-config`,
  );
}
export function saveProductMaintenanceConfig(
  productId: number,
  rowVersion: number,
  items: ProductMaintenanceItem[],
) {
  return apiRequest<ProductMaintenanceConfigPublic>(
    `/api/v1/products/${productId}/maintenance-config`,
    {
      method: 'PUT',
      body: JSON.stringify({ rowVersion, items }),
    },
  );
}
export function applyProductMaintenanceConfig(productId: number, afterAssetId: number) {
  return apiRequest<{ importedPlans: number; afterAssetId: number; hasMore: boolean }>(
    `/api/v1/products/${productId}/maintenance-config/apply`,
    {
      method: 'POST',
      body: JSON.stringify({ afterAssetId }),
    },
  );
}

export function listMaintenancePlans(params: {
  assetId?: number;
  dueOnly?: string;
  page: number;
  pageSize: number;
}) {
  return apiRequest<ListResult<MaintenancePlanPublic>>(
    `/api/v1/asset-maintenance-plans${buildQuery(params)}`,
  );
}
export function saveMaintenancePlan(
  assetId: number,
  input: MaintenanceFields,
  existing?: { id: number; rowVersion: number },
) {
  return apiRequest<MaintenancePlanPublic>(
    `/api/v1/assets/${assetId}/maintenance-plans${existing ? `/${existing.id}` : ''}`,
    {
      method: existing ? 'PUT' : 'POST',
      body: JSON.stringify({ ...input, ...(existing ? { rowVersion: existing.rowVersion } : {}) }),
    },
  );
}
export function completeMaintenancePlan(
  plan: MaintenancePlanPublic,
  completedDate: string,
  note: string,
) {
  return apiRequest<MaintenancePlanPublic>(
    `/api/v1/assets/${plan.assetId}/maintenance-plans/${plan.id}/complete`,
    {
      method: 'POST',
      body: JSON.stringify({ rowVersion: plan.rowVersion, completedDate, note }),
    },
  );
}
export function archiveMaintenancePlan(plan: MaintenancePlanPublic) {
  return apiRequest<{ id: number }>(
    `/api/v1/assets/${plan.assetId}/maintenance-plans/${plan.id}/archive`,
    {
      method: 'POST',
      body: JSON.stringify({ rowVersion: plan.rowVersion }),
    },
  );
}

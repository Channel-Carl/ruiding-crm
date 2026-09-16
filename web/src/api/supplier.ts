import { apiRequest, buildQuery } from './client';
import type {
  CreateSupplierRequest,
  PatchSupplierRequest,
  ProductSupplierPublic,
  SetProductSuppliersRequest,
  SupplierListQuery,
  SupplierListResponse,
  SupplierPublic,
} from '@ruiding/shared';

export async function listSuppliers(query: SupplierListQuery): Promise<SupplierListResponse> {
  const qs = buildQuery({
    page: query.page,
    pageSize: query.pageSize,
    q: query.q,
    isActive: query.isActive,
    defaultCurrency: query.defaultCurrency,
    includeArchived: query.includeArchived,
  });
  return apiRequest(`/api/v1/suppliers${qs}`);
}

export async function getSupplier(id: number): Promise<SupplierPublic> {
  return apiRequest(`/api/v1/suppliers/${id}`);
}

export async function createSupplier(payload: CreateSupplierRequest): Promise<SupplierPublic> {
  return apiRequest('/api/v1/suppliers', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function patchSupplier(id: number, payload: PatchSupplierRequest): Promise<SupplierPublic> {
  return apiRequest(`/api/v1/suppliers/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function archiveSupplier(id: number, rowVersion: number, reason?: string): Promise<SupplierPublic> {
  return apiRequest(`/api/v1/suppliers/${id}/archive`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function restoreSupplier(id: number, rowVersion: number, reason?: string): Promise<SupplierPublic> {
  return apiRequest(`/api/v1/suppliers/${id}/restore`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion, reason }),
  });
}

export async function listProductSuppliers(productId: number): Promise<ProductSupplierPublic[]> {
  return apiRequest(`/api/v1/products/${productId}/suppliers`);
}

export async function setProductSuppliers(
  productId: number,
  payload: SetProductSuppliersRequest,
): Promise<ProductSupplierPublic[]> {
  return apiRequest(`/api/v1/products/${productId}/suppliers`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

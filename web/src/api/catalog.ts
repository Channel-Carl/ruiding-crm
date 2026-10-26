import type {
  ProductListResponse,
  ProductPublic,
  ResearchTopicPublic,
  ProductMaintenanceItem,
} from '@ruiding/shared';
import { apiRequest } from './client';

export async function listProducts(params: {
  q?: string;
  brand?: string;
  category?: string;
  inventoryMode?: string;
  supplierId?: number;
  includeInactive?: boolean;
  page?: number;
  pageSize?: number;
}): Promise<ProductListResponse> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.brand) search.set('brand', params.brand);
  if (params.category) search.set('category', params.category);
  if (params.inventoryMode) search.set('inventoryMode', params.inventoryMode);
  if (params.supplierId) search.set('supplierId', String(params.supplierId));
  if (params.includeInactive) search.set('includeInactive', 'true');
  if (params.page) search.set('page', String(params.page));
  if (params.pageSize) search.set('pageSize', String(params.pageSize));
  const query = search.toString();
  return apiRequest(`/api/v1/products${query ? `?${query}` : ''}`);
}

export async function listAllProducts(
  params: Omit<Parameters<typeof listProducts>[0], 'page' | 'pageSize'> = {},
): Promise<ProductPublic[]> {
  const products: ProductPublic[] = [];
  let page = 1;
  let response: ProductListResponse;
  do {
    response = await listProducts({ ...params, page, pageSize: 100 });
    products.push(...response.items);
    page++;
  } while (response.page * response.pageSize < response.total);
  return products;
}

export async function listProductBrands(): Promise<string[]> {
  return apiRequest<string[]>('/api/v1/products/brands');
}

export async function getProduct(id: number): Promise<ProductPublic> {
  return apiRequest(`/api/v1/products/${id}`);
}

export async function createProduct(input: {
  maintenanceItems?: ProductMaintenanceItem[];
  brand: string;
  model: string;
  specification?: string;
  reviewFingerprint?: string;
  reviewReason?: string;
  name: string;
  category: string;
  description?: string | null;
  inventoryMode?: string | null;
  unit?: string | null;
  createsCustomerAsset?: boolean;
  supplierId?: number | null;
  suppliers?: Array<{ supplierId: number; isDefault?: boolean; remark?: string | null }>;
}): Promise<ProductPublic> {
  return apiRequest('/api/v1/products', { method: 'POST', body: JSON.stringify(input) });
}

export async function patchProduct(
  id: number,
  input: {
    brand?: string;
    model?: string;
    specification?: string;
    reviewFingerprint?: string;
    reviewReason?: string;
    name?: string;
    category?: string;
    description?: string | null;
    inventoryMode?: string | null;
    unit?: string | null;
    createsCustomerAsset?: boolean;
    supplierId?: number | null;
    suppliers?: Array<{ supplierId: number; isDefault?: boolean; remark?: string | null }>;
    rowVersion: number;
  },
): Promise<ProductPublic> {
  return apiRequest(`/api/v1/products/${id}`, { method: 'PATCH', body: JSON.stringify(input) });
}

export async function activateProduct(id: number, rowVersion: number): Promise<ProductPublic> {
  return apiRequest(`/api/v1/products/${id}/activate`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function deactivateProduct(id: number, rowVersion: number): Promise<ProductPublic> {
  return apiRequest(`/api/v1/products/${id}/deactivate`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function getTopicTree(includeInactive = false): Promise<ResearchTopicPublic[]> {
  const query = includeInactive ? '?includeInactive=true' : '';
  return apiRequest(`/api/v1/research-topics/tree${query}`);
}

export async function createTopic(input: {
  name: string;
  parentId?: number | null;
  sortOrder?: number;
}): Promise<{ id: number }> {
  return apiRequest('/api/v1/research-topics', { method: 'POST', body: JSON.stringify(input) });
}

export async function patchTopic(
  id: number,
  input: { name?: string; sortOrder?: number; rowVersion: number },
): Promise<void> {
  await apiRequest(`/api/v1/research-topics/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function activateTopic(id: number, rowVersion: number): Promise<void> {
  await apiRequest(`/api/v1/research-topics/${id}/activate`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function deactivateTopic(id: number, rowVersion: number): Promise<void> {
  await apiRequest(`/api/v1/research-topics/${id}/deactivate`, {
    method: 'POST',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function moveTopic(
  id: number,
  parentId: number | null,
  rowVersion: number,
): Promise<void> {
  await apiRequest(`/api/v1/research-topics/${id}/move`, {
    method: 'POST',
    body: JSON.stringify({ parentId, rowVersion }),
  });
}

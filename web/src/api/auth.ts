import type { AccountPublic, ContractFieldPermissions, ModulePermission } from '@ruiding/shared';
import { apiRequest } from './client';

export async function getSetupStatus(): Promise<{ needsSetup: boolean }> {
  return apiRequest('/api/v1/setup/status');
}

export async function setupAdmin(input: {
  bootstrapToken: string;
  username: string;
  displayName: string;
  password: string;
}): Promise<{ id: number }> {
  return apiRequest('/api/v1/setup/admin', {
    method: 'POST',
    headers: { 'X-Bootstrap-Token': input.bootstrapToken },
    body: JSON.stringify({
      username: input.username,
      displayName: input.displayName,
      password: input.password,
    }),
  });
}

export async function login(username: string, password: string): Promise<AccountPublic> {
  return apiRequest('/api/v1/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export async function logout(): Promise<void> {
  await apiRequest('/api/v1/auth/logout', { method: 'POST' });
}

export async function getMe(): Promise<AccountPublic> {
  return apiRequest('/api/v1/auth/me');
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await apiRequest('/api/v1/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}

export async function listAccounts(): Promise<AccountPublic[]> {
  return apiRequest('/api/v1/system/accounts');
}

export interface AccountOption {
  id: number;
  displayName: string;
}

/** Active accounts for owner pickers; only requires a session. */
export async function listAccountOptions(): Promise<AccountOption[]> {
  return apiRequest('/api/v1/account-options');
}

export async function createAccount(input: {
  username?: string;
  displayName?: string;
  temporaryPassword?: string;
  isAdmin?: boolean;
}): Promise<AccountPublic & { generatedTemporaryPassword?: string }> {
  return apiRequest('/api/v1/system/accounts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function patchAccount(
  id: number,
  input: { displayName?: string; isAdmin?: boolean; isActive?: boolean; rowVersion: number },
): Promise<AccountPublic> {
  return apiRequest(`/api/v1/system/accounts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function deleteAccount(id: number, rowVersion: number): Promise<void> {
  await apiRequest(`/api/v1/system/accounts/${id}`, {
    method: 'DELETE',
    body: JSON.stringify({ rowVersion }),
  });
}

export async function resetAccountPassword(
  id: number,
  temporaryPassword: string,
  rowVersion: number,
): Promise<AccountPublic> {
  return apiRequest(`/api/v1/system/accounts/${id}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ temporaryPassword, rowVersion }),
  });
}

export async function putAccountPermissions(
  id: number,
  rowVersion: number,
  permissions: ModulePermission[],
  contractFieldPermissions: ContractFieldPermissions,
): Promise<AccountPublic> {
  return apiRequest(`/api/v1/system/accounts/${id}/permissions`, {
    method: 'PUT',
    body: JSON.stringify({ rowVersion, permissions, contractFieldPermissions }),
  });
}

export type { AccountPublic, ModulePermission };

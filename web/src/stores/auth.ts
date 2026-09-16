import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { AccountPublic } from '@ruiding/shared';
import { getMe, login as loginRequest, logout as logoutRequest } from '../api/auth';

export const useAuthStore = defineStore('auth', () => {
  const account = ref<AccountPublic | null>(null);
  const loaded = ref(false);

  const isAdmin = computed(() => account.value?.isAdmin === true);
  const mustChangePassword = computed(() => account.value?.mustChangePassword === true);

  async function hydrate(): Promise<void> {
    try {
      account.value = await getMe();
    } catch {
      account.value = null;
    } finally {
      loaded.value = true;
    }
  }

  async function login(username: string, password: string): Promise<AccountPublic> {
    account.value = await loginRequest(username, password);
    loaded.value = true;
    return account.value;
  }

  async function logout(): Promise<void> {
    try {
      await logoutRequest();
    } finally {
      account.value = null;
    }
  }

  function canView(moduleName: AccountPublic['permissions'][number]['module']): boolean {
    if (!account.value) {
      return false;
    }
    if (account.value.isAdmin) {
      return true;
    }
    return account.value.permissions.some((item) => item.module === moduleName && item.canView);
  }

  function canEdit(moduleName: AccountPublic['permissions'][number]['module']): boolean {
    if (!account.value) {
      return false;
    }
    if (account.value.isAdmin) {
      return true;
    }
    return account.value.permissions.some((item) => item.module === moduleName && item.canEdit);
  }

  function canArchive(moduleName: AccountPublic['permissions'][number]['module']): boolean {
    if (!account.value) {
      return false;
    }
    if (account.value.isAdmin) {
      return true;
    }
    return account.value.permissions.some((item) => item.module === moduleName && item.canArchive);
  }

  function canViewContractField(
    field: keyof AccountPublic['contractFieldPermissions'],
  ): boolean {
    return (
      account.value?.isAdmin === true || account.value?.contractFieldPermissions?.[field] === true
    );
  }

  return {
    account,
    loaded,
    isAdmin,
    mustChangePassword,
    hydrate,
    login,
    logout,
    canView,
    canEdit,
    canArchive,
    canViewContractField,
  };
});

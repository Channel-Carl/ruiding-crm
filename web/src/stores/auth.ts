import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { AccountPublic } from '@ruiding/shared';
import { getMe, login as loginRequest, logout as logoutRequest } from '../api/auth';
import { queryClient } from '../api/query-client';
import { invalidateOrgChildren } from '../api/organization';
import { setTraceAccount } from '../lib/feedback-trace';

export const useAuthStore = defineStore('auth', () => {
  const account = ref<AccountPublic | null>(null);
  const loaded = ref(false);
  let hydration: Promise<void> | undefined;
  let sessionGeneration = 0;

  const isAdmin = computed(() => account.value?.isAdmin === true);
  const mustChangePassword = computed(() => account.value?.mustChangePassword === true);

  function hydrate(): Promise<void> {
    if (loaded.value) return Promise.resolve();
    const generation = sessionGeneration;
    return (hydration ??= getMe()
      .then((value) => {
        if (generation === sessionGeneration) {
          account.value = value;
          setTraceAccount(value.id);
        }
      })
      .catch(() => {
        if (generation === sessionGeneration) {
          account.value = null;
          setTraceAccount(null);
        }
      })
      .finally(() => {
        if (generation === sessionGeneration) {
          loaded.value = true;
          hydration = undefined;
        }
      }));
  }

  async function clearSessionData(): Promise<void> {
    await queryClient.cancelQueries();
    queryClient.clear();
    invalidateOrgChildren();
  }

  async function refreshAccount(): Promise<void> {
    const generation = sessionGeneration;
    const value = await getMe();
    if (generation !== sessionGeneration) return;
    account.value = value;
    setTraceAccount(value.id);
    loaded.value = true;
  }

  async function login(username: string, password: string): Promise<AccountPublic> {
    sessionGeneration += 1;
    hydration = undefined;
    const value = await loginRequest(username, password);
    await clearSessionData();
    account.value = value;
    setTraceAccount(null);
    setTraceAccount(value.id);
    loaded.value = true;
    return account.value;
  }

  async function logout(): Promise<void> {
    sessionGeneration += 1;
    hydration = undefined;
    try {
      await logoutRequest();
    } finally {
      account.value = null;
      setTraceAccount(null);
      loaded.value = true;
      await clearSessionData();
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

  function canViewContractField(field: keyof AccountPublic['contractFieldPermissions']): boolean {
    return (
      account.value?.isAdmin === true || account.value?.contractFieldPermissions?.[field] === true
    );
  }

  const pricingAnalysisAccess = computed(() => {
    const sales = canView('contract') && canViewContractField('canViewAmount');
    const procurement = canView('procurement');
    return {
      sales,
      procurement,
      buyer: sales && canViewContractField('canViewBuyer'),
      any: sales || procurement,
    };
  });

  return {
    account,
    loaded,
    isAdmin,
    mustChangePassword,
    hydrate,
    refreshAccount,
    login,
    logout,
    canView,
    canEdit,
    canArchive,
    canViewContractField,
    pricingAnalysisAccess,
  };
});

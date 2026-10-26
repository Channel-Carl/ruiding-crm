import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import type { AccountPublic } from '@ruiding/shared';
vi.mock('../../web/src/api/auth', () => ({ getMe: vi.fn(), login: vi.fn(), logout: vi.fn() }));
vi.mock('../../web/src/api/query-client', () => ({
  queryClient: { cancelQueries: vi.fn().mockResolvedValue(undefined), clear: vi.fn() },
}));
vi.mock('../../web/src/api/organization', () => ({ invalidateOrgChildren: vi.fn() }));
import { getMe, logout } from '../../web/src/api/auth';
import { useAuthStore } from '../../web/src/stores/auth';
const account = (mustChangePassword: boolean) =>
  ({
    id: 1,
    username: 'staff',
    displayName: 'staff',
    isAdmin: false,
    mustChangePassword,
    permissions: [],
  }) as AccountPublic;
beforeEach(() => {
  setActivePinia(createPinia());
  vi.clearAllMocks();
});
describe('refresh account after required password change', () => {
  it('refreshes loaded account instead of using the pre-change cached requirement', async () => {
    vi.mocked(getMe).mockResolvedValueOnce(account(true)).mockResolvedValueOnce(account(false));
    const auth = useAuthStore();
    await auth.hydrate();
    expect(auth.mustChangePassword).toBe(true);
    await auth.hydrate();
    expect(getMe).toHaveBeenCalledTimes(1);
    await auth.refreshAccount();
    expect(getMe).toHaveBeenCalledTimes(2);
    expect(auth.mustChangePassword).toBe(false);
  });
  it('does not resurrect an account if refresh completes after logout', async () => {
    let resolve!: (value: AccountPublic) => void;
    vi.mocked(getMe).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    vi.mocked(logout).mockResolvedValue();
    const auth = useAuthStore();
    const refresh = auth.refreshAccount();
    await auth.logout();
    resolve(account(false));
    await refresh;
    expect(auth.account).toBeNull();
  });
});

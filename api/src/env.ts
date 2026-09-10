export type AppEnv = Env & {
  BOOTSTRAP_TOKEN?: string;
  IP_HASH_PEPPER?: string;
};

export type AuthenticatedAccount = {
  id: number;
  username: string;
  displayName: string;
  isAdmin: number;
  isActive: number;
  mustChangePassword: number;
  rowVersion: number;
};

export type AppBindings = {
  Bindings: AppEnv;
  Variables: {
    requestId: string;
    account?: AuthenticatedAccount;
    actor?: import('./db/repositories/account.repository').AccountRow;
    sessionId?: number;
  };
};

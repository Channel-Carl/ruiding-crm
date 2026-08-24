import type { applyD1Migrations } from 'cloudflare:test';

declare module 'cloudflare:workers' {
  interface ProvidedEnv extends Env {
    TEST_MIGRATIONS: Parameters<typeof applyD1Migrations>[1];
    BOOTSTRAP_TOKEN?: string;
    IP_HASH_PEPPER?: string;
  }
}

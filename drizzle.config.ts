import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './api/src/db/schema/index.ts',
  out: './drizzle',
  dialect: 'sqlite',
});

import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/database/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      'postgres://corrigeia:corrigeia@localhost:5432/corrigeia',
  },
  casing: 'snake_case',
  strict: true,
  verbose: true,
});

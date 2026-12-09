import { defineConfig } from 'prisma/config';

/**
 * The agro service only generates a client. It does NOT own migrations yet: the tables it
 * uses (`PronosticoClima`, `Alerta`, `Cultivo`, `ReglaRotacion`, plus the read-only `Parcela` and
 * `Usuario`) are still created by the BFF migrations (apps/bff/prisma/migrations).
 * Never run `prisma migrate` or `db push` from this package.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgres://dacs:dacs@localhost:5432/dacs',
  },
});

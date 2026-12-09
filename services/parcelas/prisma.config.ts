import { defineConfig } from 'prisma/config';

/**
 * The parcelas service only generates a client. It does NOT own migrations yet: the tables it
 * uses (`Usuario`, `Parcela`, `CampaniaCultivo`, `AsociacionProductor`) are still created by the
 * BFF migrations (apps/bff/prisma/migrations); moving them is a separate data-migration step.
 * Never run `prisma migrate` or `db push` from this package.
 */
export default defineConfig({
  schema: 'prisma/schema.prisma',
  datasource: {
    url: process.env.DATABASE_URL ?? 'postgres://dacs:dacs@localhost:5432/dacs',
  },
});

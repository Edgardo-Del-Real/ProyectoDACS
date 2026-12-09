import { buildApp } from './app.js';

const PORT = Number(process.env.PORT ?? 8084);
const HOST = process.env.HOST ?? '0.0.0.0';

const app = await buildApp();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

try {
  await app.listen({ port: PORT, host: HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

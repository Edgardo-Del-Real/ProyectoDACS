import { buildApp } from './app.js';
import { iniciarWorkerAlertas } from './services/alertas/alertas.js';

const PORT = Number(process.env.PORT ?? 8083);
const HOST = process.env.HOST ?? '0.0.0.0';

const app = await buildApp();

// US-06: the scheduled alertas sweep lives in this service (it used to run inside the BFF).
// It asks the parcelas service (PARCELAS_SERVICE_URL) for the parcelas and their owners' emails.
const detenerWorkerAlertas = iniciarWorkerAlertas(app.log);
app.addHook('onClose', async () => {
  detenerWorkerAlertas();
});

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

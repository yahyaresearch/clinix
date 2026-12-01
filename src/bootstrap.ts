import type { AddressInfo } from 'node:net';
import { createClinixHttpServer, createClinixServices, type ClinixAppServices } from './controllers/http_server.ts';

export interface StartedClinixPortal {
  url: string;
  port: number;
  services: ClinixAppServices;
  close: () => Promise<void>;
}

export async function startClinixPortal(options?: {
  port?: number;
  host?: string;
  dbPath?: string;
  seed?: boolean;
}): Promise<StartedClinixPortal> {
  const host = options?.host ?? process.env.CLINIX_HOST ?? '127.0.0.1';
  const port = options?.port ?? Number(process.env.PORT ?? process.env.CLINIX_PORT ?? 4310);
  const dbPath = options?.dbPath ?? process.env.CLINIX_DB_PATH ?? ':memory:';
  const services = createClinixServices(dbPath, options?.seed ?? true);
  const server = createClinixHttpServer(services);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const url = `http://${host}:${actualPort}`;

  return {
    url,
    port: actualPort,
    services,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          services.storage.close();
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}

const isEntrypoint = process.argv[1] && import.meta.filename && process.argv[1].endsWith('bootstrap.ts');

if (isEntrypoint) {
  const started = await startClinixPortal();
  console.log(`[clinix] Clinical HMIS Portal listening at ${started.url}`);

  const shutdown = async () => {
    await started.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

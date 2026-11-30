import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { env } from './config/env.js';
import { checkDatabase, closeDatabase } from './db/db.js';

async function main(): Promise<void> {
  let app: FastifyInstance | null = null;

  try {
    app = await buildApp();
    await checkDatabase();
    await app.listen({ port: env.PORT, host: '0.0.0.0' });
    app.log.info(
      { port: env.PORT, env: env.NODE_ENV },
      `Marksmint API listening on http://127.0.0.1:${env.PORT}`,
    );
  } catch (error) {
    if (app) {
      app.log.error({ err: error }, 'failed to start server');
    } else {
      // eslint-disable-next-line no-console
      console.error('Failed to build the server:', error);
    }
    await closeDatabase().catch(() => undefined);
    process.exitCode = 1;
    return;
  }

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app?.log.info({ signal }, 'shutting down');
    try {
      await app?.close();
      await closeDatabase();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void main();

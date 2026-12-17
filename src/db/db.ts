import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../config/env.js';
import * as schema from './schema/index.js';

/**
 * Single postgres.js pool for the process. Configuration is explicit rather
 * than relying on ambient defaults: bounded pool, sane timeouts, no prepared
 * statement surprises across pooled connections.
 */
export const sqlClient = postgres(env.DATABASE_URL, {
  max: env.NODE_ENV === 'test' ? 4 : env.DB_POOL_MAX,
  idle_timeout: env.DB_IDLE_TIMEOUT_SECONDS,
  connect_timeout: env.DB_CONNECT_TIMEOUT_SECONDS,
  max_lifetime: env.DB_MAX_LIFETIME_SECONDS,
  prepare: false,
  onnotice: () => {
    /* notices are noise; errors are handled by callers */
  },
});

export const db = drizzle(sqlClient, {
  schema,
  logger: env.NODE_ENV === 'development' && env.LOG_LEVEL === 'debug',
});

export type Database = typeof db;
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
/** Anything that can run queries: the pool or an open transaction. */
export type DbExecutor = Database | Tx;

export async function checkDatabase(): Promise<void> {
  await sqlClient`select 1`;
}

export async function closeDatabase(): Promise<void> {
  await sqlClient.end({ timeout: 5 });
}

import { Redis } from 'ioredis';
import { env, isTest } from '../config/env.js';

/**
 * Optional cache layer. Redis is never required: when REDIS_URL is unset, or
 * the server cannot be reached, every helper degrades to a plain DB read so a
 * cache outage can never take the API down.
 */
let client: Redis | null = null;
let lastErrorLogAt = 0;

const ERROR_LOG_INTERVAL_MS = 60_000;

function logRedisError(error: unknown): void {
  const now = Date.now();
  if (now - lastErrorLogAt < ERROR_LOG_INTERVAL_MS) return;
  lastErrorLogAt = now;
  // eslint-disable-next-line no-console
  console.warn(
    '[redis] cache unavailable, continuing without it:',
    error instanceof Error ? error.message : error,
  );
}

function createClient(): Redis {
  const redis = new Redis(env.REDIS_URL as string, {
    lazyConnect: true,
    // Never queue a request behind a broken connection; a cache miss is
    // always cheaper than a request waiting on a dead socket.
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 1_000,
    retryStrategy: (attempt) => Math.min(attempt * 500, 5_000),
  });
  redis.on('error', logRedisError);
  return redis;
}

/** Starts connecting in the background so the first request can already hit. */
export function connectRedis(): void {
  if (isTest || !env.REDIS_URL) return;
  if (!client) client = createClient();
  if (client.status === 'wait') {
    client.connect().catch(logRedisError);
  }
}

/** Returns the client only while it is ready to answer right now. */
export function getRedis(): Redis | null {
  if (isTest || !env.REDIS_URL) return null;
  if (!client) {
    connectRedis();
    return null;
  }
  return client.status === 'ready' ? client : null;
}

export async function closeRedis(): Promise<void> {
  const current = client;
  client = null;
  if (!current) return;
  try {
    await current.quit();
  } catch {
    current.disconnect();
  }
}

export function redisCacheKey(...parts: Array<string | number>): string {
  return `mm:${parts.map((part) => String(part)).join(':')}`;
}

/** Read-through JSON cache: load on miss, store for `ttlSeconds`. */
export async function cachedJson<T>(
  key: string,
  ttlSeconds: number,
  load: () => Promise<T>,
): Promise<T> {
  const redis = getRedis();

  if (redis) {
    try {
      const hit = await redis.get(key);
      if (hit !== null) return JSON.parse(hit) as T;
    } catch (error) {
      logRedisError(error);
    }
  }

  const value = await load();

  if (redis) {
    try {
      await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    } catch (error) {
      logRedisError(error);
    }
  }

  return value;
}

/** Removes every cache entry under a prefix using SCAN (never KEYS). */
export async function deleteCacheByPrefix(prefix: string): Promise<void> {
  const redis = getRedis();
  if (!redis) return;

  try {
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
      cursor = next;
      if (keys.length > 0) await redis.unlink(...keys);
    } while (cursor !== '0');
  } catch (error) {
    logRedisError(error);
  }
}

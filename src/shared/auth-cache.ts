import type { AuthContext } from '../modules/auth/auth.types.js';

/**
 * Very short-lived cache for the per-request auth lookup.
 *
 * A single page load fires many authenticated requests at once, and each one
 * previously repeated the session/user/school join. A 2 second TTL removes
 * that burst while keeping revocation nearly immediate. Every code path that
 * revokes a session or changes a user's status calls one of the invalidators
 * below, so a stale entry is normally only possible for in-flight requests.
 */
const TTL_MS = 2_000;
const MAX_ENTRIES = 5_000;

interface Entry {
  value: AuthContext;
  expiresAt: number;
}

const cache = new Map<string, Entry>();

function keyOf(sessionId: string, userId: string): string {
  return `${sessionId}:${userId}`;
}

function prune(now: number): void {
  if (cache.size < MAX_ENTRIES) return;
  for (const [key, entry] of cache) {
    if (entry.expiresAt <= now) cache.delete(key);
  }
  // Still over the cap: drop the oldest insertions (Map preserves order).
  while (cache.size >= MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function getCachedAuth(sessionId: string, userId: string): AuthContext | null {
  const entry = cache.get(keyOf(sessionId, userId));
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(keyOf(sessionId, userId));
    return null;
  }
  return entry.value;
}

export function setCachedAuth(sessionId: string, userId: string, value: AuthContext): void {
  const now = Date.now();
  prune(now);
  cache.set(keyOf(sessionId, userId), { value, expiresAt: now + TTL_MS });
}

export function invalidateAuthSession(sessionId: string): void {
  for (const key of cache.keys()) {
    if (key.startsWith(`${sessionId}:`)) cache.delete(key);
  }
}

export function invalidateUserAuth(userId: string): void {
  const suffix = `:${userId}`;
  for (const key of cache.keys()) {
    if (key.endsWith(suffix)) cache.delete(key);
  }
}

export function clearAuthCache(): void {
  cache.clear();
}

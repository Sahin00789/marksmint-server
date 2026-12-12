import { deleteCacheByPrefix, redisCacheKey } from './redis.js';

/**
 * Shared cache keys for the public results directory and per-school options.
 * The TTL is intentionally short: these pages are read-heavy but tolerate a
 * little staleness, and every write path that changes what is visible also
 * invalidates the prefixes below.
 */
export const PUBLIC_RESULTS_CACHE_TTL_SECONDS = 60;

export const PUBLIC_DIRECTORY_CACHE_PREFIX = redisCacheKey('pub', 'dir');
export const PUBLIC_OPTIONS_CACHE_PREFIX = redisCacheKey('pub', 'options');

export function publicDirectoryCacheKey(query: string | undefined): string {
  return `${PUBLIC_DIRECTORY_CACHE_PREFIX}:${query?.trim().toLowerCase() ?? ''}`;
}

export function publicOptionsCacheKey(schoolId: string): string {
  return `${PUBLIC_OPTIONS_CACHE_PREFIX}:${schoolId}`;
}

/** Drops every cached public read after the data behind it changes. */
export async function invalidatePublicResultsCache(): Promise<void> {
  await Promise.all([
    deleteCacheByPrefix(PUBLIC_DIRECTORY_CACHE_PREFIX),
    deleteCacheByPrefix(PUBLIC_OPTIONS_CACHE_PREFIX),
  ]);
}

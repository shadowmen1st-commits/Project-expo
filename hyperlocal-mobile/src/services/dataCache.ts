import { storage } from '../utils/storage';

interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const memoryCache = new Map<string, CacheEntry<any>>();
const inFlightRequests = new Map<string, Promise<any>>();
const PERSISTED_KEY_PREFIX = 'shadowmen_cache_v1:';
const persistedKeys = new Set<string>();

export const CACHE_TTL = {
  CATEGORIES: 5 * 60 * 1000, // 5 minutes
  SUBCATEGORIES: 5 * 60 * 1000, // 5 minutes
  BUSINESSES: 5 * 60 * 1000, // 5 minutes
  WORKERS_LIST: 60 * 1000, // 60 seconds
  WORKER_PROFILE: 2 * 60 * 1000, // 2 minutes
};

export function buildCacheKey(prefix: string, params?: Record<string, unknown>): string {
  if (!params || Object.keys(params).length === 0) {
    return prefix;
  }
  const sorted = Object.keys(params)
    .sort()
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .map((k) => `${k}=${String(params[k])}`)
    .join('&');
  return sorted ? `${prefix}:${sorted}` : prefix;
}

export function getMemoryCache<T>(key: string): CacheEntry<T> | null {
  return (memoryCache.get(key) as CacheEntry<T> | undefined) || null;
}

export async function getPersistedCache<T>(key: string): Promise<CacheEntry<T> | null> {
  const mem = getMemoryCache<T>(key);
  if (mem) return mem;

  try {
    const raw = await storage.getItem(`${PERSISTED_KEY_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed && typeof parsed.fetchedAt === 'number' && parsed.data !== undefined) {
      memoryCache.set(key, parsed);
      persistedKeys.add(key);
      return parsed;
    }
  } catch {
    // Ignore malformed cache entries
  }
  return null;
}

export async function setCache<T>(key: string, data: T, persist = false): Promise<void> {
  const entry: CacheEntry<T> = { data, fetchedAt: Date.now() };
  memoryCache.set(key, entry);
  if (persist) {
    persistedKeys.add(key);
    try {
      await storage.setItem(`${PERSISTED_KEY_PREFIX}${key}`, JSON.stringify(entry));
    } catch {
      // Ignore storage quota/write errors
    }
  }
}

export function isCacheFresh(entry: CacheEntry<any> | null, ttlMs: number): boolean {
  if (!entry) return false;
  return Date.now() - entry.fetchedAt < ttlMs;
}

/**
 * Deduplicates simultaneous identical requests and caches successful results.
 */
export async function fetchWithCache<T>(
  key: string,
  fetcher: () => Promise<T>,
  options: { ttlMs: number; persist?: boolean; forceRefresh?: boolean }
): Promise<{ data: T; fromCache: boolean; durationMs: number }> {
  const { ttlMs, persist = false, forceRefresh = false } = options;

  if (!forceRefresh) {
    const existing = persist ? await getPersistedCache<T>(key) : getMemoryCache<T>(key);
    if (existing && isCacheFresh(existing, ttlMs)) {
      return { data: existing.data, fromCache: true, durationMs: 0 };
    }
  }

  const pending = inFlightRequests.get(key);
  if (pending) {
    const t0 = Date.now();
    const data = await pending;
    return { data, fromCache: false, durationMs: Date.now() - t0 };
  }

  const t0 = Date.now();
  const promise = (async () => {
    try {
      const data = await fetcher();
      await setCache(key, data, persist);
      return data;
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  inFlightRequests.set(key, promise);
  const data = await promise;
  return { data, fromCache: false, durationMs: Date.now() - t0 };
}

export function findWorkerInCachedLists(workerId: string): any | null {
  if (!workerId) return null;
  for (const [key, entry] of memoryCache.entries()) {
    if (!key.startsWith('workers:search')) continue;
    const list = Array.isArray(entry?.data) ? entry.data : [];
    const match = list.find((w: any) => {
      const wid = w?.userId?._id || w?.userId || w?._id || w?.id;
      return wid && String(wid) === workerId;
    });
    if (match) return match;
  }
  return null;
}

export async function invalidateCachePrefix(prefix: string): Promise<void> {
  for (const key of Array.from(memoryCache.keys())) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
  for (const key of Array.from(persistedKeys)) {
    if (key.startsWith(prefix)) {
      persistedKeys.delete(key);
      await storage.removeItem(`${PERSISTED_KEY_PREFIX}${key}`).catch(() => {});
    }
  }
}

export async function clearAllDataCache(): Promise<void> {
  memoryCache.clear();
  inFlightRequests.clear();
  const keysToClear = Array.from(persistedKeys);
  persistedKeys.clear();
  await Promise.all(
    keysToClear.map((k) => storage.removeItem(`${PERSISTED_KEY_PREFIX}${k}`).catch(() => {}))
  );
}

import { getDb, type GlossaDB } from './db';

const MAX_L1_ENTRIES = 250;
export const DICT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;        // 30 days
export const TRANSLATION_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;  // 7 days

interface L1Entry {
  payload: unknown;
  expiresAt: number;
}

export class LookupCacheRepo {
  private l1 = new Map<string, L1Entry>();

  constructor(private readonly dbProvider: () => GlossaDB = getDb) {}

  buildKey(parts: Record<string, string | boolean | undefined>): string {
    return Object.entries(parts)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${String(v)}`)
      .join('|');
  }

  async get<T>(cacheKey: string): Promise<T | null> {
    const now = Date.now();
    const hit = this.l1.get(cacheKey);
    if (hit) {
      if (hit.expiresAt > now) {
        // Refresh LRU order
        this.l1.delete(cacheKey);
        this.l1.set(cacheKey, hit);
        return hit.payload as T;
      }
      this.l1.delete(cacheKey);
    }

    try {
      const db = this.dbProvider();
      const row = await db.lookup_cache.get(cacheKey);
      if (!row) return null;
      if (row.expiresAt <= now) {
        await db.lookup_cache.delete(cacheKey);
        return null;
      }
      this.putL1(cacheKey, row.payload, row.expiresAt);
      return row.payload as T;
    } catch {
      return null;
    }
  }

  async set(cacheKey: string, providerId: string, payload: unknown, ttlMs: number): Promise<void> {
    const now = Date.now();
    const expiresAt = now + ttlMs;
    this.putL1(cacheKey, payload, expiresAt);
    try {
      const db = this.dbProvider();
      await db.lookup_cache.put({
        cacheKey,
        providerId,
        payload,
        createdAt: now,
        expiresAt,
      });
    } catch {
      // Cache write failures are non-fatal
    }
  }

  async pruneExpired(): Promise<number> {
    const now = Date.now();
    for (const [k, v] of this.l1.entries()) {
      if (v.expiresAt <= now) this.l1.delete(k);
    }
    try {
      const db = this.dbProvider();
      return await db.lookup_cache.where('expiresAt').belowOrEqual(now).delete();
    } catch {
      return 0;
    }
  }

  async clearProvider(providerId?: string): Promise<void> {
    this.l1.clear();
    try {
      const db = this.dbProvider();
      if (providerId) {
        await db.lookup_cache.where('providerId').equals(providerId).delete();
      } else {
        await db.lookup_cache.clear();
      }
    } catch {
      // Non-fatal
    }
  }

  private putL1(key: string, payload: unknown, expiresAt: number): void {
    if (this.l1.size >= MAX_L1_ENTRIES) {
      const oldestKey = this.l1.keys().next().value;
      if (oldestKey !== undefined) this.l1.delete(oldestKey);
    }
    this.l1.set(key, { payload, expiresAt });
  }
}

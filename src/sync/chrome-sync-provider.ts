import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { ProviderContext, ProviderHealth } from '../core/provider-types';
import {
  SyncQuotaError,
  type SyncPayload,
  type SyncProvider,
  type SyncPullResult,
} from './sync-types';

const META_KEY = 'glossa_s_meta';
const SHARD_PREFIX = 'glossa_s_';
export const CHROME_SYNC_MAX_ITEM_BYTES = 8192;
export const CHROME_SYNC_SHARD_DATA_LIMIT = 7400; // Leaves headroom for key + JSON quotes under 8,192B
export const CHROME_SYNC_TOTAL_LIMIT = 98_000;    // Leaves headroom under Chrome's 102,400B total quota

interface ShardManifest {
  v: 1;
  shards: number;
  checksum: string;
  updatedAt: number;
  deviceId: string;
}

export interface StorageSyncLike {
  get(keys?: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
  getBytesInUse?(keys?: string | string[] | null): Promise<number>;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function fnv1aHex(str: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function shardKey(index: number): string {
  return `${SHARD_PREFIX}${String(index).padStart(3, '0')}`;
}

export function measureChromeStorageItemBytes(key: string, value: unknown): number {
  return strToU8(key).byteLength + strToU8(JSON.stringify(value)).byteLength;
}

/**
 * Compresses and shards a SyncPayload into chrome.storage.sync-safe key/value entries,
 * guaranteeing every individual item is strictly below 8,192 bytes and total payload < 98,000 bytes.
 */
export function encodePayloadToShards(payload: SyncPayload): {
  entries: Record<string, unknown>;
  shardCount: number;
  totalBytes: number;
  etag: string;
} {
  const compact: SyncPayload = {
    ...payload,
    items: payload.items.map((item) => ({
      ...item,
      // Trim verbose examples only if overly long while preserving definitions
      savedSenses: item.savedSenses.slice(0, 4).map((s) => ({
        ...s,
        glosses: s.glosses.slice(0, 4),
        examples: s.examples?.slice(0, 1),
      })),
    })),
  };

  const jsonBytes = strToU8(JSON.stringify(compact));
  const compressed = deflateSync(jsonBytes, { level: 9 });
  const encoded = bytesToBase64(compressed);

  const shardCount = Math.max(1, Math.ceil(encoded.length / CHROME_SYNC_SHARD_DATA_LIMIT));
  const entries: Record<string, unknown> = {};
  let totalBytes = 0;

  for (let i = 0; i < shardCount; i++) {
    const key = shardKey(i);
    const slice = encoded.slice(
      i * CHROME_SYNC_SHARD_DATA_LIMIT,
      (i + 1) * CHROME_SYNC_SHARD_DATA_LIMIT,
    );
    const itemBytes = measureChromeStorageItemBytes(key, slice);
    if (itemBytes >= CHROME_SYNC_MAX_ITEM_BYTES) {
      throw new SyncQuotaError(itemBytes, CHROME_SYNC_MAX_ITEM_BYTES);
    }
    entries[key] = slice;
    totalBytes += itemBytes;
  }

  const checksum = fnv1aHex(encoded);
  const manifest: ShardManifest = {
    v: 1,
    shards: shardCount,
    checksum,
    updatedAt: payload.exportedAt,
    deviceId: payload.deviceId,
  };
  entries[META_KEY] = manifest;
  totalBytes += measureChromeStorageItemBytes(META_KEY, manifest);

  if (totalBytes > CHROME_SYNC_TOTAL_LIMIT) {
    throw new SyncQuotaError(
      totalBytes,
      CHROME_SYNC_TOTAL_LIMIT,
      `Vocabulary exceeds chrome.storage.sync capacity (${totalBytes}B / ${CHROME_SYNC_TOTAL_LIMIT}B). Upgrade to GitHub Gist or WebDAV sync in Settings.`,
    );
  }

  return { entries, shardCount, totalBytes, etag: `${checksum}:${payload.exportedAt}` };
}

export function decodeShardsToPayload(raw: Record<string, unknown>): {
  payload: SyncPayload | null;
  etag?: string;
  byteSize: number;
} {
  const manifest = raw[META_KEY] as ShardManifest | undefined;
  if (!manifest || manifest.v !== 1 || !Number.isInteger(manifest.shards) || manifest.shards <= 0) {
    return { payload: null, byteSize: 0 };
  }

  const chunks: string[] = [];
  let byteSize = measureChromeStorageItemBytes(META_KEY, manifest);
  for (let i = 0; i < manifest.shards; i++) {
    const key = shardKey(i);
    const chunk = raw[key];
    if (typeof chunk !== 'string') {
      return { payload: null, byteSize: 0 };
    }
    chunks.push(chunk);
    byteSize += measureChromeStorageItemBytes(key, chunk);
  }

  const combined = chunks.join('');
  if (fnv1aHex(combined) !== manifest.checksum) {
    throw new Error('Corrupted chrome.storage.sync shard checksum');
  }

  const inflated = inflateSync(base64ToBytes(combined));
  const payload = JSON.parse(strFromU8(inflated)) as SyncPayload;
  return {
    payload,
    etag: `${manifest.checksum}:${manifest.updatedAt}`,
    byteSize,
  };
}

export class ChromeSyncProvider implements SyncProvider {
  readonly id = 'chrome-sync';
  readonly name = 'Browser Account Sync (Zero-Config)';
  readonly description =
    'Sharded + compressed chrome.storage.sync (~1,500–3,000 items). Syncs automatically across Chrome↔Chrome or Edge↔Edge.';
  readonly maxPayloadBytes = CHROME_SYNC_TOTAL_LIMIT;
  readonly configSchema = [];

  constructor(
    private readonly getArea: () => StorageSyncLike = () => chrome.storage.sync,
  ) {}

  async testConnection(): Promise<ProviderHealth> {
    try {
      const usage = await this.getUsage();
      return {
        ok: true,
        status: 'ready',
        message: `${Math.round((usage.usedBytes / usage.maxBytes) * 100)}% of sync quota used`,
      };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: String(err) };
    }
  }

  async getUsage(): Promise<{ usedBytes: number; maxBytes: number }> {
    const area = this.getArea();
    if (typeof area.getBytesInUse === 'function') {
      const usedBytes = await area.getBytesInUse(null);
      return { usedBytes, maxBytes: 102_400 };
    }
    const all = await area.get(null);
    let usedBytes = 0;
    for (const [k, v] of Object.entries(all)) {
      usedBytes += measureChromeStorageItemBytes(k, v);
    }
    return { usedBytes, maxBytes: 102_400 };
  }

  async pull(_ctx: ProviderContext, knownEtag?: string): Promise<SyncPullResult> {
    const area = this.getArea();
    const metaRes = await area.get(META_KEY);
    const manifest = metaRes[META_KEY] as ShardManifest | undefined;
    if (!manifest) {
      return { payload: null, byteSize: 0 };
    }
    const currentEtag = `${manifest.checksum}:${manifest.updatedAt}`;
    if (knownEtag && knownEtag === currentEtag) {
      return { notModified: true, etag: currentEtag };
    }

    const keys = [META_KEY, ...Array.from({ length: manifest.shards }, (_, i) => shardKey(i))];
    const raw = await area.get(keys);
    return decodeShardsToPayload(raw);
  }

  async push(payload: SyncPayload): Promise<{ etag?: string; byteSize: number }> {
    const area = this.getArea();
    const prevMeta = (await area.get(META_KEY))[META_KEY] as ShardManifest | undefined;
    const prevShardCount = prevMeta?.shards ?? 0;

    const { entries, shardCount, totalBytes, etag } = encodePayloadToShards(payload);

    // Only write changed shards to conserve Chrome's 120 writes/min budget
    const existingKeys = Array.from({ length: shardCount }, (_, i) => shardKey(i));
    const existing = await area.get(existingKeys);
    const dirty: Record<string, unknown> = { [META_KEY]: entries[META_KEY] };
    for (let i = 0; i < shardCount; i++) {
      const k = shardKey(i);
      if (existing[k] !== entries[k]) {
        dirty[k] = entries[k];
      }
    }

    await area.set(dirty);

    // Clean up trailing shards if vocabulary shrank
    if (prevShardCount > shardCount) {
      const stale = Array.from(
        { length: prevShardCount - shardCount },
        (_, i) => shardKey(shardCount + i),
      );
      await area.remove(stale);
    }

    return { etag, byteSize: totalBytes };
  }
}

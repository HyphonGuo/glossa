import { describe, expect, it } from 'vitest';
import { CircuitBreakerManager } from '../../src/core/circuit-breaker';
import type { VocabularyItem } from '../../src/core/models';
import {
  CHROME_SYNC_MAX_ITEM_BYTES,
  decodeShardsToPayload,
  encodePayloadToShards,
  measureChromeStorageItemBytes,
} from '../../src/sync/chrome-sync-provider';
import { mergeVocabularySets, TOMBSTONE_RETENTION_MS } from '../../src/sync/merge-engine';
import { SyncQuotaError, type SyncPayload } from '../../src/sync/sync-types';

function makeVocab(overrides: Partial<VocabularyItem> = {}): VocabularyItem {
  const term = overrides.term ?? 'ephemeral';
  const sourceLang = overrides.sourceLang ?? 'en';
  const normalizedTerm = sourceLang === 'en' ? term.toLowerCase() : term;
  return {
    id: overrides.id ?? `${sourceLang}:${normalizedTerm}`,
    term,
    normalizedTerm,
    sourceLang,
    createdAt: overrides.createdAt ?? 1000,
    updatedAt: overrides.updatedAt ?? 1000,
    deletedAt: overrides.deletedAt ?? null,
    deviceId: overrides.deviceId ?? 'dev-a',
    ...overrides,
  };
}

describe('CircuitBreakerManager', () => {
  it('opens after 3 transient failures, transitions to HALF_OPEN after cooldown, and recovers on success', () => {
    let now = 10_000;
    const cb = new CircuitBreakerManager(() => now);

    expect(cb.canExecute('mymemory')).toBe(true);
    cb.recordTransientFailure('mymemory');
    cb.recordTransientFailure('mymemory');
    expect(cb.getState('mymemory')).toBe('CLOSED');

    cb.recordTransientFailure('mymemory');
    expect(cb.getState('mymemory')).toBe('OPEN');
    expect(cb.canExecute('mymemory')).toBe(false);

    // Advance past 30s base cooldown
    now += 31_000;
    expect(cb.getState('mymemory')).toBe('HALF_OPEN');
    expect(cb.canExecute('mymemory')).toBe(true);

    // Probe fails -> re-opens with doubled 60s cooldown
    cb.recordTransientFailure('mymemory');
    expect(cb.getState('mymemory')).toBe('OPEN');
    now += 35_000;
    expect(cb.canExecute('mymemory')).toBe(false);

    now += 30_000;
    expect(cb.canExecute('mymemory')).toBe(true);
    cb.recordSuccess('mymemory');
    expect(cb.getState('mymemory')).toBe('CLOSED');
  });
});

describe('Sync Merge Engine (Tombstones & LWW)', () => {
  it('applies UTC updatedAt LWW with earliest createdAt preservation', () => {
    const local = makeVocab({
      id: 'en:ephemeral',
      term: 'Ephemeral',
      createdAt: 1000,
      updatedAt: 5000,
      deviceId: 'dev-a',
    });
    const remote = makeVocab({
      id: 'en:ephemeral',
      term: 'ephemeral',
      createdAt: 800,
      updatedAt: 4500,
      deviceId: 'dev-b',
    });

    const { merged } = mergeVocabularySets([local], [remote], 2000, 6000);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.term).toBe('Ephemeral');
    expect(merged[0]!.createdAt).toBe(800);
  });

  it('respects tombstones, later resurrections, natural-key dedupe, and 90-day tombstone GC', () => {
    const now = 200_000_000_000;
    const deleted = makeVocab({ id: 'en:d1', term: 'd1', updatedAt: now - 1000, deletedAt: now - 1000 });
    const olderEdit = makeVocab({ id: 'en:d1', term: 'd1', updatedAt: now - 5000, deletedAt: null });
    const expiredTombstone = makeVocab({
      id: 'en:obsolete',
      term: 'obsolete',
      updatedAt: now - TOMBSTONE_RETENTION_MS - 10_000,
      deletedAt: now - TOMBSTONE_RETENTION_MS - 10_000,
    });

    const { merged } = mergeVocabularySets([olderEdit, expiredTombstone], [deleted], 0, now);
    expect(merged.find((i) => i.id === 'en:obsolete')).toBeUndefined();
    expect(merged.find((i) => i.id === 'en:d1')?.deletedAt).toBe(now - 1000);

    // Offline duplicate creation of same [term, sourceLang] with distinct legacy IDs reconciles deterministically
    const dupA = makeVocab({ id: 'dup-a', term: 'lexicon', createdAt: 100, updatedAt: 500 });
    const dupB = makeVocab({ id: 'dup-b', term: 'lexicon', createdAt: 200, updatedAt: 600 });
    const recon = mergeVocabularySets([dupA], [dupB], 0, now);
    const active = recon.merged.filter((i) => i.deletedAt === null);
    expect(active).toHaveLength(1);
    expect(active[0]!.id).toBe('dup-a');
  });
});

describe('Tier 1 Sharded + Compressed chrome.storage.sync Packing', () => {
  it('compresses and shards minimal payloads strictly under Chrome 8,192 B per-item limit and round-trips losslessly', () => {
    const items: VocabularyItem[] = Array.from({ length: 400 }, (_, idx) =>
      makeVocab({
        term: `word-${idx}-${(idx * 97).toString(36)}`,
      }),
    );

    const payload: SyncPayload = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      deviceId: 'dev-test',
      items,
    };

    const { entries, shardCount } = encodePayloadToShards(payload);
    expect(shardCount).toBeGreaterThanOrEqual(1);

    // Verify hard Chrome per-key invariant (< 8,192 B)
    for (const [k, v] of Object.entries(entries)) {
      expect(measureChromeStorageItemBytes(k, v)).toBeLessThan(CHROME_SYNC_MAX_ITEM_BYTES);
    }

    const decoded = decodeShardsToPayload(entries);
    expect(decoded.payload?.items).toHaveLength(400);
    expect(decoded.payload?.items[42]?.term).toBe(items[42]?.term);
  });

  it('throws SyncQuotaError when incompressible data exceeds Chrome total sync quota', () => {
    // Generate high-entropy incompressible strings to exceed 98 KB compressed
    const items: VocabularyItem[] = Array.from({ length: 450 }, (_, idx) => {
      let noise = '';
      let seed = idx * 2654435761 + 17;
      for (let j = 0; j < 400; j++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        noise += String.fromCharCode(33 + (seed % 90));
      }
      return makeVocab({
        id: `huge-${idx}`,
        term: noise,
        normalizedTerm: noise,
      });
    });

    const payload: SyncPayload = {
      schemaVersion: 1,
      exportedAt: Date.now(),
      deviceId: 'dev-test',
      items,
    };

    expect(() => encodePayloadToShards(payload)).toThrow(SyncQuotaError);
  });
});

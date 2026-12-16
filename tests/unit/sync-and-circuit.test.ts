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
  return {
    id: overrides.id ?? 'id-1',
    term: overrides.term ?? 'ephemeral',
    normalizedTerm: (overrides.term ?? 'ephemeral').toLowerCase(),
    sourceLang: overrides.sourceLang ?? 'en',
    targetLang: overrides.targetLang ?? 'zh-Hans',
    savedSenses: overrides.savedSenses ?? [],
    tags: overrides.tags ?? [],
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

describe('Sync Merge Engine (Tombstones, LWW & Tag Set-Union)', () => {
  it('applies UTC updatedAt LWW and concurrent tag set-union', () => {
    const local = makeVocab({
      id: 'w1',
      reading: '/ɪˈfemərəl/',
      tags: ['gre', 'reading'],
      updatedAt: 5000,
      deviceId: 'dev-a',
    });
    const remote = makeVocab({
      id: 'w1',
      reading: '/old/',
      tags: ['gre', 'academic'],
      updatedAt: 4500,
      deviceId: 'dev-b',
    });

    const { merged } = mergeVocabularySets([local], [remote], 2000, 6000);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.reading).toBe('/ɪˈfemərəl/');
    expect(merged[0]!.tags).toEqual(['academic', 'gre', 'reading']);
  });

  it('honors intentional tag removal when only one device changed since last sync', () => {
    const local = makeVocab({ id: 'w1', tags: ['gre'], updatedAt: 5000 });
    const remote = makeVocab({ id: 'w1', tags: ['gre', 'old-tag'], updatedAt: 1500 });
    const { merged } = mergeVocabularySets([local], [remote], 2000, 6000);
    expect(merged[0]!.tags).toEqual(['gre']);
  });

  it('respects tombstones, later resurrections, natural-key dedupe, and 90-day tombstone GC', () => {
    const now = 200_000_000_000;
    const deleted = makeVocab({ id: 'd1', updatedAt: now - 1000, deletedAt: now - 1000 });
    const olderEdit = makeVocab({ id: 'd1', updatedAt: now - 5000, deletedAt: null });
    const expiredTombstone = makeVocab({
      id: 'old-dead',
      term: 'obsolete',
      updatedAt: now - TOMBSTONE_RETENTION_MS - 10_000,
      deletedAt: now - TOMBSTONE_RETENTION_MS - 10_000,
    });

    const { merged } = mergeVocabularySets([olderEdit, expiredTombstone], [deleted], 0, now);
    expect(merged.find((i) => i.id === 'old-dead')).toBeUndefined();
    expect(merged.find((i) => i.id === 'd1')?.deletedAt).toBe(now - 1000);

    // Offline duplicate creation of same [term, sourceLang] reconciles deterministically
    const dupA = makeVocab({ id: 'dup-a', term: 'lexicon', createdAt: 100, updatedAt: 500, tags: ['a'] });
    const dupB = makeVocab({ id: 'dup-b', term: 'lexicon', createdAt: 200, updatedAt: 600, tags: ['b'] });
    const recon = mergeVocabularySets([dupA], [dupB], 0, now);
    const active = recon.merged.filter((i) => i.deletedAt === null);
    expect(active).toHaveLength(1);
    expect(active[0]!.id).toBe('dup-a');
    expect(active[0]!.tags).toEqual(['a', 'b']);
  });
});

describe('Tier 1 Sharded + Compressed chrome.storage.sync Packing', () => {
  it('compresses and shards payloads strictly under Chrome 8,192 B per-item limit and round-trips losslessly', () => {
    const items: VocabularyItem[] = Array.from({ length: 180 }, (_, idx) =>
      makeVocab({
        id: `item-${idx}`,
        term: `word-${idx}-${(idx * 97).toString(36)}`,
        savedSenses: [
          {
            id: `s-${idx}`,
            partOfSpeech: 'n.',
            glosses: [`Definition #${idx} for realistic dictionary storage testing`],
          },
        ],
        tags: [`tag-${idx % 7}`, 'vocab'],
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
    expect(decoded.payload?.items).toHaveLength(180);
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
        term: `huge-${idx}`,
        savedSenses: [{ id: `s-${idx}`, partOfSpeech: 'n.', glosses: [noise] }],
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

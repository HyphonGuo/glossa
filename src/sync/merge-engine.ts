import type { VocabularyItem } from '../core/models';

export const TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000; // 90 days

export interface MergeResult {
  merged: VocabularyItem[];
  localChanged: boolean;
  remoteNeedsPush: boolean;
}

function compareLww(a: VocabularyItem, b: VocabularyItem): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt - b.updatedAt;
  return a.deviceId.localeCompare(b.deviceId);
}

function mergeTags(
  local: VocabularyItem,
  remote: VocabularyItem,
  lastSyncedAt: number,
): string[] {
  const localChangedSinceSync = local.updatedAt > lastSyncedAt;
  const remoteChangedSinceSync = remote.updatedAt > lastSyncedAt;

  // Concurrent modification on both devices -> lossless set-union
  if (localChangedSinceSync && remoteChangedSinceSync) {
    return Array.from(new Set([...local.tags, ...remote.tags])).sort();
  }

  // Only one side changed since last sync -> preserve intentional tag removal
  if (localChangedSinceSync && !remoteChangedSinceSync) {
    return Array.from(new Set(local.tags)).sort();
  }
  if (remoteChangedSinceSync && !localChangedSinceSync) {
    return Array.from(new Set(remote.tags)).sort();
  }

  // Tie / initial merge without prior sync watermark -> set-union
  return Array.from(new Set([...local.tags, ...remote.tags])).sort();
}

export function mergeTwoItems(
  local: VocabularyItem,
  remote: VocabularyItem,
  lastSyncedAt: number,
): VocabularyItem {
  const cmp = compareLww(local, remote);
  const winner = cmp >= 0 ? local : remote;

  const mergedTags = mergeTags(local, remote, lastSyncedAt);

  return {
    ...winner,
    createdAt: Math.min(local.createdAt, remote.createdAt),
    tags: mergedTags,
  };
}

/**
 * Deterministic CRDT-lite merge engine:
 *  - Matches by `id`
 *  - Reconciles independent offline duplicates sharing `[normalizedTerm, sourceLang]`
 *  - Applies UTC `updatedAt` LWW with deterministic `deviceId` tie-breaker
 *  - Respects `deletedAt` tombstones and resurrections
 *  - Applies tag set-union on concurrent edits
 */
export function mergeVocabularySets(
  localItems: VocabularyItem[],
  remoteItems: VocabularyItem[],
  lastSyncedAt = 0,
  nowMs = Date.now(),
): MergeResult {
  const byId = new Map<string, VocabularyItem>();
  const localById = new Map(localItems.map((i) => [i.id, i]));
  const remoteById = new Map(remoteItems.map((i) => [i.id, i]));

  const allIds = new Set([...localById.keys(), ...remoteById.keys()]);
  for (const id of allIds) {
    const loc = localById.get(id);
    const rem = remoteById.get(id);
    if (loc && rem) {
      byId.set(id, mergeTwoItems(loc, rem, lastSyncedAt));
    } else if (loc) {
      byId.set(id, loc);
    } else if (rem) {
      byId.set(id, rem);
    }
  }

  // Reconcile natural-key duplicates (two active items with identical [normalizedTerm, sourceLang] but different IDs)
  const activeByNaturalKey = new Map<string, VocabularyItem>();
  for (const item of Array.from(byId.values())) {
    if (item.deletedAt !== null) continue;
    const natKey = `${item.sourceLang}::${item.normalizedTerm}`;
    const existing = activeByNaturalKey.get(natKey);
    if (!existing) {
      activeByNaturalKey.set(natKey, item);
      continue;
    }

    // Keep the item with earlier createdAt (or lexicographically smaller ID) as canonical
    const keepExisting =
      existing.createdAt !== item.createdAt
        ? existing.createdAt < item.createdAt
        : existing.id < item.id;
    const canonical = keepExisting ? existing : item;
    const duplicate = keepExisting ? item : existing;

    const combined = mergeTwoItems(canonical, duplicate, 0);
    combined.id = canonical.id;
    combined.deletedAt = null;
    combined.updatedAt = Math.max(canonical.updatedAt, duplicate.updatedAt);

    const tombstone: VocabularyItem = {
      ...duplicate,
      deletedAt: nowMs,
      updatedAt: Math.max(duplicate.updatedAt + 1, nowMs),
    };

    byId.set(canonical.id, combined);
    byId.set(duplicate.id, tombstone);
    activeByNaturalKey.set(natKey, combined);
  }

  // Garbage-collect tombstones older than 90 days
  const merged = compactTombstones(Array.from(byId.values()), nowMs);

  const localChanged = !setsEqual(localItems, merged);
  const remoteNeedsPush = !setsEqual(remoteItems, merged);

  return { merged, localChanged, remoteNeedsPush };
}

export function compactTombstones(items: VocabularyItem[], nowMs = Date.now()): VocabularyItem[] {
  return items.filter(
    (item) => item.deletedAt === null || nowMs - item.deletedAt < TOMBSTONE_RETENTION_MS,
  );
}

function setsEqual(a: VocabularyItem[], b: VocabularyItem[]): boolean {
  if (a.length !== b.length) return false;
  const mapA = new Map(a.map((i) => [i.id, i]));
  for (const itemB of b) {
    const itemA = mapA.get(itemB.id);
    if (!itemA) return false;
    if (
      itemA.updatedAt !== itemB.updatedAt ||
      itemA.deletedAt !== itemB.deletedAt ||
      itemA.deviceId !== itemB.deviceId ||
      itemA.tags.join(',') !== itemB.tags.join(',')
    ) {
      return false;
    }
  }
  return true;
}

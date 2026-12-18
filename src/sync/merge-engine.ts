import { vocabKey, type VocabularyWireItem } from '../core/models';
import type { PendingVocabOps } from '../storage/vocabulary-repo';

export interface PendingMergeResult {
  merged: VocabularyWireItem[];
  remoteNeedsPush: boolean;
}

/**
 * Local Pending Ops (Delta Replay) sync merge:
 *  - Starts from the remote active vocabulary list
 *  - Applies local pending hard deletes (`pendingOps.deletes`)
 *  - Applies local pending additions (`pendingOps.adds`), preserving earliest `createdAt`
 *  - Zero tombstones, zero soft deletion, deterministic ordering by `createdAt` descending
 */
export function applyPendingVocabOps(
  remoteItems: VocabularyWireItem[],
  pendingOps: PendingVocabOps,
): PendingMergeResult {
  const map = new Map<string, VocabularyWireItem>();

  for (const item of remoteItems) {
    const cleanTerm = item.term.trim();
    if (!cleanTerm) continue;
    const wire: VocabularyWireItem = {
      term: cleanTerm,
      sourceLang: item.sourceLang,
      createdAt: item.createdAt,
    };
    const key = vocabKey(wire);
    const existing = map.get(key);
    if (!existing || wire.createdAt < existing.createdAt) {
      map.set(key, wire);
    }
  }

  let changedRemote = false;

  for (const delKey of pendingOps.deletes) {
    if (map.delete(delKey)) {
      changedRemote = true;
    }
  }

  for (const [addKey, added] of Object.entries(pendingOps.adds)) {
    const cleanTerm = added.term.trim();
    if (!cleanTerm) continue;
    const existing = map.get(addKey);
    if (!existing) {
      map.set(addKey, {
        term: cleanTerm,
        sourceLang: added.sourceLang,
        createdAt: added.createdAt,
      });
      changedRemote = true;
    } else if (added.createdAt < existing.createdAt || added.term !== existing.term) {
      map.set(addKey, {
        term: cleanTerm,
        sourceLang: added.sourceLang,
        createdAt: Math.min(existing.createdAt, added.createdAt),
      });
      changedRemote = true;
    }
  }

  const merged = Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  return { merged, remoteNeedsPush: changedRemote };
}

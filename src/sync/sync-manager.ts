import type { SyncStatusDTO } from '../core/messaging';
import type { ProviderHealth } from '../core/provider-types';
import {
  getOrCreateDeviceId,
  getProviderSecrets,
  getUserSettings,
  saveUserSettings,
} from '../core/settings';
import { getDb, type GlossaDB } from '../storage/db';
import type { VocabularyRepo } from '../storage/vocabulary-repo';
import { ChromeSyncProvider } from './chrome-sync-provider';
import { GitHubGistSyncProvider } from './gist-provider';
import { mergeVocabularySets } from './merge-engine';
import {
  SyncConflictError,
  type SyncPayload,
  type SyncProvider,
} from './sync-types';
import { WebDavSyncProvider } from './webdav-provider';

const DEBOUNCE_MS = 15_000;
const MAX_CONFLICT_RETRIES = 3;

export class SyncManager {
  private providers = new Map<string, SyncProvider>();
  private syncing = false;
  private lastError: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly vocabRepo: VocabularyRepo,
    private readonly dbProvider: () => GlossaDB = getDb,
  ) {
    this.register(new ChromeSyncProvider());
    this.register(new GitHubGistSyncProvider());
    this.register(new WebDavSyncProvider());

    // Debounced auto-sync when local vocabulary mutates
    this.vocabRepo.onMutation(() => {
      this.scheduleDebouncedSync();
    });
  }

  register(provider: SyncProvider): void {
    this.providers.set(provider.id, provider);
  }

  getProvider(id: string): SyncProvider | undefined {
    return this.providers.get(id);
  }

  listProviders(): SyncProvider[] {
    return Array.from(this.providers.values());
  }

  scheduleDebouncedSync(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void getUserSettings().then((s) => {
        if (s.sync.autoSync && s.sync.providerId !== 'disabled') {
          void this.syncNow().catch(() => {});
        }
      });
    }, DEBOUNCE_MS);
  }

  private async getMeta<T>(key: string): Promise<T | null> {
    const rec = await this.dbProvider().sync_meta.get(key);
    return (rec?.value as T) ?? null;
  }

  private async setMeta(key: string, value: unknown): Promise<void> {
    await this.dbProvider().sync_meta.put({ key, value });
  }

  async getStatus(): Promise<SyncStatusDTO> {
    const settings = await getUserSettings();
    const providerId = settings.sync.providerId;
    const lastSyncedAt = await this.getMeta<number>(`lastSyncedAt:${providerId}`);

    let quotaUsedBytes: number | undefined;
    let quotaMaxBytes: number | undefined;
    const provider = this.providers.get(providerId);
    if (provider?.getUsage) {
      try {
        const usage = await provider.getUsage();
        quotaUsedBytes = usage.usedBytes;
        quotaMaxBytes = usage.maxBytes;
      } catch {
        // Ignore in test environments
      }
    }

    return {
      providerId,
      lastSyncedAt,
      lastError: this.lastError,
      syncing: this.syncing,
      quotaUsedBytes,
      quotaMaxBytes,
    };
  }

  async testConnection(providerId: string): Promise<ProviderHealth> {
    const provider = this.providers.get(providerId);
    if (!provider) {
      return { ok: false, status: 'unavailable', message: `Unknown sync provider ${providerId}` };
    }
    const settings = await getUserSettings();
    const secrets = await getProviderSecrets(`sync:${providerId}`);
    const controller = new AbortController();
    return provider.testConnection({
      config: settings.sync.configs[providerId] ?? {},
      secrets,
      signal: controller.signal,
    });
  }

  async syncNow(): Promise<SyncStatusDTO> {
    if (this.syncing) return this.getStatus();
    const settings = await getUserSettings();
    const providerId = settings.sync.providerId;
    if (providerId === 'disabled') {
      return this.getStatus();
    }

    const provider = this.providers.get(providerId);
    if (!provider) {
      this.lastError = `Sync provider "${providerId}" not found`;
      return this.getStatus();
    }

    this.syncing = true;
    this.lastError = null;

    try {
      const deviceId = await getOrCreateDeviceId();
      const secrets = await getProviderSecrets(`sync:${providerId}`);

      for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
        const freshSettings = await getUserSettings();
        const config = freshSettings.sync.configs[providerId] ?? {};
        const lastSyncedAt = (await this.getMeta<number>(`lastSyncedAt:${providerId}`)) ?? 0;
        const knownEtag = (await this.getMeta<string>(`etag:${providerId}`)) ?? undefined;

        const controller = new AbortController();
        const ctx = { config, secrets, signal: controller.signal };

        const localItems = await this.vocabRepo.getAllIncludingTombstones();
        const pullResult = await provider.pull(ctx, attempt === 0 ? knownEtag : undefined);

        let remoteItems = localItems;
        let remoteEtag = knownEtag;
        let shouldPush = false;

        if ('notModified' in pullResult) {
          // Remote unchanged; push only if local has mutations newer than lastSyncedAt
          const hasLocalDelta = localItems.some((i) => i.updatedAt > lastSyncedAt);
          shouldPush = hasLocalDelta;
          remoteEtag = pullResult.etag ?? knownEtag;
        } else {
          remoteItems = pullResult.payload?.items ?? [];
          remoteEtag = pullResult.etag;

          const { merged, localChanged, remoteNeedsPush } = mergeVocabularySets(
            localItems,
            remoteItems,
            lastSyncedAt,
          );

          if (localChanged) {
            await this.vocabRepo.bulkPutSynced(merged);
          }
          shouldPush = remoteNeedsPush || pullResult.payload === null;
          remoteItems = merged;
        }

        if (shouldPush) {
          const payload: SyncPayload = {
            schemaVersion: 1,
            exportedAt: Date.now(),
            deviceId,
            items: 'notModified' in pullResult ? localItems : remoteItems,
          };

          try {
            const pushRes = await provider.push(payload, ctx, remoteEtag);
            if (pushRes.etag) {
              await this.setMeta(`etag:${providerId}`, pushRes.etag);
            }
            if (pushRes.updatedConfig) {
              await saveUserSettings({
                sync: {
                  ...freshSettings.sync,
                  configs: {
                    ...freshSettings.sync.configs,
                    [providerId]: {
                      ...config,
                      ...pushRes.updatedConfig,
                    },
                  },
                },
              });
            }
          } catch (err) {
            if (err instanceof SyncConflictError && attempt < MAX_CONFLICT_RETRIES - 1) {
              continue; // Pull fresh state and re-merge cleanly
            }
            throw err;
          }
        } else if (remoteEtag) {
          await this.setMeta(`etag:${providerId}`, remoteEtag);
        }

        await this.setMeta(`lastSyncedAt:${providerId}`, Date.now());
        break;
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.syncing = false;
    }

    return this.getStatus();
  }
}

import type { SyncStatusDTO } from '../core/messaging';
import { vocabKey, type VocabularyWireItem } from '../core/models';
import type { ProviderHealth } from '../core/provider-types';
import {
  getProviderSecrets,
  getSettingsSyncStatus,
  getUserSettings,
  saveUserSettings,
} from '../core/settings';
import { getDb, type GlossaDB } from '../storage/db';
import type { VocabularyRepo } from '../storage/vocabulary-repo';
import { applyPendingVocabOps } from './merge-engine';
import {
  getOneDriveRedirectUri,
  OneDriveSyncProvider,
  resolveOneDriveClientId,
} from './onedrive-provider';
import {
  SyncAuthRequiredError,
  SyncConflictError,
  type SyncPayload,
  type SyncProvider,
} from './sync-types';

const DEBOUNCE_MS = 15_000;
const MAX_CONFLICT_RETRIES = 3;

export class SyncManager {
  private providers = new Map<string, SyncProvider>();
  private readonly onedrive: OneDriveSyncProvider;
  private syncing = false;
  private lastError: string | null = null;
  private needsReconnect = false;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly vocabRepo: VocabularyRepo,
    private readonly dbProvider: () => GlossaDB = getDb,
  ) {
    this.onedrive = new OneDriveSyncProvider();
    this.register(this.onedrive);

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
        if (s.sync.autoSync && s.sync.providerId === 'onedrive') {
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
    const [settings, account, settingsSync] = await Promise.all([
      getUserSettings(),
      this.onedrive.getAccountInfo(),
      getSettingsSyncStatus(),
    ]);
    const providerId = settings.sync.providerId;
    const lastSyncedAt = await this.getMeta<number>(`lastSyncedAt:${providerId}`);

    return {
      providerId,
      lastSyncedAt,
      lastError: this.lastError,
      syncing: this.syncing,
      needsReconnect: this.needsReconnect || Boolean(account.needsReconnect),
      settingsSync,
      onedrive: {
        connected: account.connected,
        accountName: account.accountName,
        accountEmail: account.accountEmail,
        redirectUri: getOneDriveRedirectUri(),
        hasBuiltInClientId: Boolean(resolveOneDriveClientId('')),
      },
    };
  }

  async signInOneDrive(clientId?: string): Promise<SyncStatusDTO> {
    const settings = await getUserSettings();
    const effectiveClientId = resolveOneDriveClientId(clientId ?? settings.sync.onedriveClientId);
    if (!effectiveClientId) {
      throw new Error('Enter your Microsoft Entra Client ID before signing in.');
    }

    if (clientId !== undefined && clientId.trim() !== (settings.sync.onedriveClientId ?? '')) {
      await saveUserSettings({
        sync: {
          ...settings.sync,
          onedriveClientId: clientId.trim(),
        },
      });
    }

    await this.onedrive.authenticate(effectiveClientId, true);
    this.needsReconnect = false;
    this.lastError = null;

    // Seed any pre-existing local words into pendingAdds so initial sign-in unions cleanly with OneDrive
    await this.vocabRepo.seedPendingAddsFromLocal();

    const latest = await getUserSettings();
    await saveUserSettings({
      sync: {
        ...latest.sync,
        providerId: 'onedrive',
        onedriveClientId: effectiveClientId,
      },
    });

    return this.syncNow();
  }

  async signOutOneDrive(): Promise<SyncStatusDTO> {
    await this.onedrive.signOut();
    this.needsReconnect = false;
    this.lastError = null;
    await this.dbProvider().sync_meta.delete('etag:onedrive');
    await this.vocabRepo.clearPendingOps();

    const latest = await getUserSettings();
    await saveUserSettings({
      sync: {
        ...latest.sync,
        providerId: 'disabled',
      },
    });
    return this.getStatus();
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
      config: { clientId: settings.sync.onedriveClientId ?? '' },
      secrets,
      signal: controller.signal,
    });
  }

  async syncIfStale(maxAgeMs = 60_000): Promise<{ changed: boolean; status: SyncStatusDTO }> {
    const settings = await getUserSettings();
    if (settings.sync.providerId !== 'onedrive' || !settings.sync.autoSync) {
      return { changed: false, status: await this.getStatus() };
    }
    const lastSyncedAt = (await this.getMeta<number>('lastSyncedAt:onedrive')) ?? 0;
    if (Date.now() - lastSyncedAt < maxAgeMs) {
      return { changed: false, status: await this.getStatus() };
    }
    const beforeKeys = (await this.vocabRepo.list()).map((i) => vocabKey(i)).join(',');
    const status = await this.syncNow();
    const afterKeys = (await this.vocabRepo.list()).map((i) => vocabKey(i)).join(',');
    return { changed: beforeKeys !== afterKeys, status };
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
      for (let attempt = 0; attempt < MAX_CONFLICT_RETRIES; attempt++) {
        const freshSettings = await getUserSettings();
        const secrets = await getProviderSecrets(`sync:${providerId}`);
        const config = { clientId: freshSettings.sync.onedriveClientId ?? '' };
        const knownEtag = (await this.getMeta<string>(`etag:${providerId}`)) ?? undefined;

        const controller = new AbortController();
        const ctx = { config, secrets, signal: controller.signal };

        const pendingOps = await this.vocabRepo.getPendingOps();
        const hasPendingOps =
          Object.keys(pendingOps.adds).length > 0 || pendingOps.deletes.length > 0;

        // If we have pending local ops, fetch fresh remote unconditionally so we replay onto latest state
        const pullResult = await provider.pull(
          ctx,
          attempt === 0 && !hasPendingOps ? knownEtag : undefined,
        );

        if ('notModified' in pullResult) {
          this.needsReconnect = false;
          await this.setMeta(`lastSyncedAt:${providerId}`, Date.now());
          break;
        }

        const remoteItems: VocabularyWireItem[] = pullResult.payload?.items ?? [];
        const remoteEtag = pullResult.etag;

        const { merged, remoteNeedsPush } = applyPendingVocabOps(remoteItems, pendingOps);
        const shouldPush = remoteNeedsPush || pullResult.payload === null;

        if (shouldPush) {
          const payload: SyncPayload = {
            schemaVersion: 1,
            exportedAt: Date.now(),
            items: merged,
          };

          try {
            const pushRes = await provider.push(payload, ctx, remoteEtag);
            if (pushRes.etag) {
              await this.setMeta(`etag:${providerId}`, pushRes.etag);
            }
          } catch (err) {
            if (err instanceof SyncConflictError && attempt < MAX_CONFLICT_RETRIES - 1) {
              continue; // Pull latest remote state and replay pending ops cleanly
            }
            throw err;
          }
        } else if (remoteEtag) {
          await this.setMeta(`etag:${providerId}`, remoteEtag);
        }

        await this.vocabRepo.replaceAllFromSync(merged);
        this.needsReconnect = false;
        await this.setMeta(`lastSyncedAt:${providerId}`, Date.now());
        break;
      }
    } catch (err) {
      if (err instanceof SyncAuthRequiredError) {
        this.needsReconnect = true;
      }
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.syncing = false;
    }

    return this.getStatus();
  }
}

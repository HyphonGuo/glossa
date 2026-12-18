import type { VocabularyWireItem } from '../core/models';
import type { ConfigFieldSchema, ProviderContext, ProviderHealth } from '../core/provider-types';

export interface SyncPayload {
  schemaVersion: 1;
  exportedAt: number;
  items: VocabularyWireItem[];
}

export interface RemoteSyncSnapshot {
  payload: SyncPayload | null;
  etag?: string;
  byteSize: number;
}

export type SyncPullResult = RemoteSyncSnapshot | { notModified: true; etag?: string };

export class SyncConflictError extends Error {
  constructor(message = 'Remote sync state changed concurrently (ETag mismatch)') {
    super(message);
    this.name = 'SyncConflictError';
  }
}

export class SyncAuthRequiredError extends Error {
  constructor(message = 'OneDrive session expired — please reconnect your Microsoft account.') {
    super(message);
    this.name = 'SyncAuthRequiredError';
  }
}

export interface SyncProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly maxPayloadBytes: number | null;
  readonly configSchema: ConfigFieldSchema[];
  testConnection(ctx: ProviderContext): Promise<ProviderHealth>;
  pull(ctx: ProviderContext, knownEtag?: string): Promise<SyncPullResult>;
  push(
    payload: SyncPayload,
    ctx: ProviderContext,
    expectedEtag?: string,
  ): Promise<{ etag?: string; byteSize: number; updatedConfig?: Record<string, unknown> }>;
  getUsage?(): Promise<{ usedBytes: number; maxBytes: number }>;
}

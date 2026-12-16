import type { ConfigFieldSchema, ProviderContext, ProviderHealth } from '../core/provider-types';
import {
  SyncConflictError,
  type SyncPayload,
  type SyncProvider,
  type SyncPullResult,
} from './sync-types';

const GIST_FILENAME = 'glossa-sync-v1.json';

export class GitHubGistSyncProvider implements SyncProvider {
  readonly id = 'github-gist';
  readonly name = 'GitHub Gist (Cross-Browser Chrome ↔ Edge)';
  readonly description =
    'Unlimited cross-browser vocabulary sync via a private GitHub Gist using a fine-grained PAT (`gist` scope only).';
  readonly maxPayloadBytes = null;
  readonly configSchema: ConfigFieldSchema[] = [
    {
      key: 'token',
      label: 'GitHub Personal Access Token (gist scope)',
      type: 'secret',
      secret: true,
      required: true,
      placeholder: 'ghp_... or github_pat_...',
      helpText: 'Stored local-only. Only requires the `gist` permission.',
    },
    {
      key: 'gistId',
      label: 'Gist ID (Optional — auto-created if empty)',
      type: 'string',
      placeholder: 'Leave blank to create a private Glossa Gist automatically',
    },
  ];

  private authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...extra,
    };
  }

  async testConnection(ctx: ProviderContext): Promise<ProviderHealth> {
    const token = ctx.secrets.token;
    if (!token) {
      return { ok: false, status: 'unconfigured', message: 'GitHub token missing' };
    }
    const start = Date.now();
    try {
      const res = await fetch('https://api.github.com/gists?per_page=1', {
        headers: this.authHeaders(token),
        signal: ctx.signal,
      });
      if (!res.ok) {
        return { ok: false, status: 'degraded', message: `GitHub HTTP ${res.status}` };
      }
      return { ok: true, status: 'ready', latencyMs: Date.now() - start };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async pull(ctx: ProviderContext, knownEtag?: string): Promise<SyncPullResult> {
    const token = ctx.secrets.token;
    const gistId = typeof ctx.config.gistId === 'string' ? ctx.config.gistId.trim() : '';
    if (!token) throw new Error('GitHub token not configured');
    if (!gistId) return { payload: null, byteSize: 0 };

    const headers = this.authHeaders(token, knownEtag ? { 'If-None-Match': knownEtag } : undefined);
    const res = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      headers,
      signal: ctx.signal,
    });

    if (res.status === 304) {
      return { notModified: true, etag: knownEtag };
    }
    if (res.status === 404) {
      return { payload: null, byteSize: 0 };
    }
    if (!res.ok) {
      throw new Error(`GitHub Gist pull failed: HTTP ${res.status}`);
    }

    const etag = res.headers.get('etag') ?? undefined;
    const gist = (await res.json()) as {
      files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
    };
    const file = gist.files?.[GIST_FILENAME];
    if (!file) return { payload: null, etag, byteSize: 0 };

    let content = file.content ?? '';
    if (file.truncated && file.raw_url) {
      const rawRes = await fetch(file.raw_url, { signal: ctx.signal });
      if (!rawRes.ok) throw new Error(`Failed fetching raw Gist content (${rawRes.status})`);
      content = await rawRes.text();
    }

    if (!content.trim()) return { payload: null, etag, byteSize: 0 };
    const payload = JSON.parse(content) as SyncPayload;
    return {
      payload,
      etag,
      byteSize: new TextEncoder().encode(content).byteLength,
    };
  }

  async push(
    payload: SyncPayload,
    ctx: ProviderContext,
    expectedEtag?: string,
  ): Promise<{ etag?: string; byteSize: number; updatedConfig?: Record<string, unknown> }> {
    const token = ctx.secrets.token;
    if (!token) throw new Error('GitHub token not configured');
    const gistId = typeof ctx.config.gistId === 'string' ? ctx.config.gistId.trim() : '';

    const serialized = JSON.stringify(payload);
    const byteSize = new TextEncoder().encode(serialized).byteLength;

    if (!gistId) {
      const createRes = await fetch('https://api.github.com/gists', {
        method: 'POST',
        headers: this.authHeaders(token, { 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          description: 'Glossa Wordbook Sync Data',
          public: false,
          files: {
            [GIST_FILENAME]: { content: serialized },
          },
        }),
        signal: ctx.signal,
      });
      if (!createRes.ok) {
        throw new Error(`Failed creating private Gist: HTTP ${createRes.status}`);
      }
      const created = (await createRes.json()) as { id?: string };
      const etag = createRes.headers.get('etag') ?? undefined;
      return {
        etag,
        byteSize,
        updatedConfig: created.id ? { gistId: created.id } : undefined,
      };
    }

    // Optimistic concurrency check against latest ETag before PATCH
    if (expectedEtag) {
      const headCheck = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
        method: 'GET',
        headers: this.authHeaders(token, { 'If-None-Match': expectedEtag }),
        signal: ctx.signal,
      });
      if (headCheck.status === 200) {
        throw new SyncConflictError('GitHub Gist was updated by another device');
      }
    }

    const patchRes = await fetch(`https://api.github.com/gists/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: this.authHeaders(token, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: { content: serialized },
        },
      }),
      signal: ctx.signal,
    });

    if (!patchRes.ok) {
      throw new Error(`GitHub Gist push failed: HTTP ${patchRes.status}`);
    }
    return {
      etag: patchRes.headers.get('etag') ?? undefined,
      byteSize,
    };
  }
}

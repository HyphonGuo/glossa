import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { ConfigFieldSchema, ProviderContext, ProviderHealth } from '../core/provider-types';
import {
  SyncConflictError,
  type SyncPayload,
  type SyncProvider,
  type SyncPullResult,
} from './sync-types';

function encodeBasicAuth(username: string, password: string): string {
  const bytes = strToU8(`${username}:${password}`);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return `Basic ${btoa(binary)}`;
}

export class WebDavSyncProvider implements SyncProvider {
  readonly id = 'webdav';
  readonly name = 'WebDAV (Nextcloud / Jianguoyun / Self-Hosted)';
  readonly description =
    'Cross-browser unlimited sync over WebDAV (compatible with Nextcloud, OwnCloud, Jianguoyun 坚果云, Koofr).';
  readonly maxPayloadBytes = null;
  readonly configSchema: ConfigFieldSchema[] = [
    {
      key: 'endpointUrl',
      label: 'WebDAV Folder URL',
      type: 'url',
      required: true,
      placeholder: 'https://dav.jianguoyun.com/dav/glossa/',
      helpText: 'Base WebDAV folder URL where `glossa-sync-v1.json.gz` will be stored.',
    },
    {
      key: 'username',
      label: 'Username / Account Email',
      type: 'string',
      required: true,
    },
    {
      key: 'password',
      label: 'App Password',
      type: 'secret',
      secret: true,
      required: true,
      helpText: 'Stored local-only. Use an app-specific password when supported.',
    },
    {
      key: 'filename',
      label: 'Sync File Name',
      type: 'string',
      defaultValue: 'glossa-sync-v1.json.gz',
    },
  ];

  private buildFileUrl(ctx: ProviderContext): string {
    const base = String(ctx.config.endpointUrl || '').trim().replace(/\/+$/, '');
    const file = String(ctx.config.filename || 'glossa-sync-v1.json.gz').trim().replace(/^\/+/, '');
    if (!base) throw new Error('WebDAV endpoint URL missing');
    return `${base}/${file}`;
  }

  private authHeader(ctx: ProviderContext): string {
    const username = String(ctx.config.username || '').trim();
    const password = ctx.secrets.password || '';
    if (!username || !password) throw new Error('WebDAV credentials missing');
    return encodeBasicAuth(username, password);
  }

  async testConnection(ctx: ProviderContext): Promise<ProviderHealth> {
    const base = String(ctx.config.endpointUrl || '').trim();
    if (!base || !ctx.config.username || !ctx.secrets.password) {
      return { ok: false, status: 'unconfigured', message: 'WebDAV URL or credentials missing' };
    }
    const start = Date.now();
    try {
      const res = await fetch(base, {
        method: 'PROPFIND',
        headers: {
          Authorization: this.authHeader(ctx),
          Depth: '0',
        },
        signal: ctx.signal,
      });
      if (res.status === 207 || res.ok) {
        return { ok: true, status: 'ready', latencyMs: Date.now() - start };
      }
      return { ok: false, status: 'degraded', message: `WebDAV HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, status: 'unavailable', message: err instanceof Error ? err.message : String(err) };
    }
  }

  async pull(ctx: ProviderContext, knownEtag?: string): Promise<SyncPullResult> {
    const url = this.buildFileUrl(ctx);
    const headers: Record<string, string> = {
      Authorization: this.authHeader(ctx),
    };
    if (knownEtag) headers['If-None-Match'] = knownEtag;

    const res = await fetch(url, { method: 'GET', headers, signal: ctx.signal });
    if (res.status === 304) return { notModified: true, etag: knownEtag };
    if (res.status === 404) return { payload: null, byteSize: 0 };
    if (!res.ok) throw new Error(`WebDAV pull failed: HTTP ${res.status}`);

    const etag = res.headers.get('etag') ?? undefined;
    const rawBytes = new Uint8Array(await res.arrayBuffer());
    if (rawBytes.byteLength === 0) return { payload: null, etag, byteSize: 0 };

    // Detect gzip header (0x1f 0x8b) or fallback to raw UTF-8 JSON
    const isGzip = rawBytes.byteLength >= 2 && rawBytes[0] === 0x1f && rawBytes[1] === 0x8b;
    const text = strFromU8(isGzip ? gunzipSync(rawBytes) : rawBytes);
    const payload = JSON.parse(text) as SyncPayload;
    return { payload, etag, byteSize: rawBytes.byteLength };
  }

  async push(
    payload: SyncPayload,
    ctx: ProviderContext,
    expectedEtag?: string,
  ): Promise<{ etag?: string; byteSize: number }> {
    const url = this.buildFileUrl(ctx);
    const gzBytes = gzipSync(strToU8(JSON.stringify(payload)), { level: 9 });
    const bodyBuf = gzBytes.buffer.slice(
      gzBytes.byteOffset,
      gzBytes.byteOffset + gzBytes.byteLength,
    ) as ArrayBuffer;

    const headers: Record<string, string> = {
      Authorization: this.authHeader(ctx),
      'Content-Type': 'application/gzip',
    };
    if (expectedEtag) {
      headers['If-Match'] = expectedEtag;
    }

    const res = await fetch(url, {
      method: 'PUT',
      headers,
      body: bodyBuf,
      signal: ctx.signal,
    });

    if (res.status === 412) {
      throw new SyncConflictError('WebDAV file modified concurrently (HTTP 412)');
    }
    if (!res.ok) {
      throw new Error(`WebDAV push failed: HTTP ${res.status}`);
    }

    return {
      etag: res.headers.get('etag') ?? undefined,
      byteSize: gzBytes.byteLength,
    };
  }
}

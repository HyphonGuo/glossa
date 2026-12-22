import { afterEach, describe, expect, it, vi } from 'vitest';
import { CircuitBreakerManager } from '../../src/core/circuit-breaker';
import type { VocabularyWireItem } from '../../src/core/models';
import { applyPendingVocabOps } from '../../src/sync/merge-engine';
import {
  buildOneDriveAuthorizeUrl,
  generatePkcePair,
  getOneDriveAuthority,
  ONEDRIVE_AUTHORITY,
  ONEDRIVE_CONSUMERS_TENANT_ID,
  OneDriveSyncProvider,
  parseJwtClaims,
  SILENT_AUTH_TIMEOUT_MS,
} from '../../src/sync/onedrive-provider';
import {
  SyncAuthRequiredError,
  SyncConflictError,
  type SyncPayload,
} from '../../src/sync/sync-types';

function makeWire(overrides: Partial<VocabularyWireItem> = {}): VocabularyWireItem {
  return {
    term: overrides.term ?? 'ephemeral',
    sourceLang: overrides.sourceLang ?? 'en',
    createdAt: overrides.createdAt ?? 1000,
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

describe('Local Pending Ops Sync Engine (Delta Replay & Hard Deletes)', () => {
  it('replays local adds & hard deletes onto remote active list without tombstones or zombie resurrections', () => {
    const remote: VocabularyWireItem[] = [
      makeWire({ term: 'apple', sourceLang: 'en', createdAt: 1000 }),
      makeWire({ term: 'banana', sourceLang: 'en', createdAt: 2000 }),
      makeWire({ term: '食べる', sourceLang: 'ja', createdAt: 3000 }),
    ];

    const { merged, remoteNeedsPush } = applyPendingVocabOps(remote, {
      adds: {
        'zh-Hans:不是': makeWire({ term: '不是', sourceLang: 'zh-Hans', createdAt: 4000 }),
        'en:banana': makeWire({ term: 'Banana', sourceLang: 'en', createdAt: 1500 }),
      },
      deletes: ['en:apple'],
    });

    expect(remoteNeedsPush).toBe(true);
    expect(merged.map((i) => i.term)).toEqual(['不是', '食べる', 'Banana']);
    // Preserves earliest createdAt when same case-insensitive word is updated
    expect(merged.find((i) => i.term === 'Banana')?.createdAt).toBe(1500);
    // Hard deleted item is completely absent (no deletedAt field)
    expect(merged.some((i) => i.term === 'apple')).toBe(false);
    expect('deletedAt' in merged[0]!).toBe(false);
    expect('id' in merged[0]!).toBe(false);
  });

  it('reports remoteNeedsPush = false when no pending ops alter the remote set', () => {
    const remote: VocabularyWireItem[] = [
      makeWire({ term: 'NASA', sourceLang: 'en', createdAt: 1000 }),
    ];
    const { merged, remoteNeedsPush } = applyPendingVocabOps(remote, {
      adds: {},
      deletes: ['en:nonexistent'],
    });
    expect(remoteNeedsPush).toBe(false);
    expect(merged).toEqual(remote);
  });
});

describe('OneDrive AppFolder Sync Provider (PKCE & Graph API)', () => {
  it('generates valid S256 PKCE pairs, authorize URLs, and decodes JWT identity claims', async () => {
    const pkce = await generatePkcePair();
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeChallenge).not.toMatch(/[+/=]/);
    expect(pkce.state.length).toBeGreaterThanOrEqual(16);

    const url = new URL(
      buildOneDriveAuthorizeUrl({
        clientId: 'client-123',
        redirectUri: 'https://ext.chromiumapp.org/onedrive',
        codeChallenge: pkce.codeChallenge,
        state: pkce.state,
        prompt: 'select_account',
      }),
    );
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('Files.ReadWrite.AppFolder');
    expect(url.searchParams.get('prompt')).toBe('select_account');

    const payloadB64 = btoa(
      unescape(encodeURIComponent(JSON.stringify({ name: 'Alice', preferred_username: 'alice@outlook.com' }))),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(parseJwtClaims(`hdr.${payloadB64}.sig`)).toEqual({
      name: 'Alice',
      email: 'alice@outlook.com',
    });
  });

  it('handles pull (304, 404, 200 downloadUrl) and push (200 ETag, 412 conflict) cleanly', async () => {
    const samplePayload: SyncPayload = {
      schemaVersion: 1,
      exportedAt: 5000,
      items: [makeWire({ term: '食べる', sourceLang: 'ja' })],
    };

    const requests: Array<{ url: string; method?: string; headers?: Record<string, string> }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ url, method: init?.method, headers });

      if (url.includes('download.example')) {
        return new Response(JSON.stringify(samplePayload), { status: 200 });
      }
      if (init?.method === 'PUT') {
        if (headers['If-Match'] === '"stale-etag"') {
          return new Response('', { status: 412 });
        }
        return new Response(JSON.stringify({ eTag: '"new-etag-2"' }), { status: 200 });
      }
      if (headers['If-None-Match'] === '"etag-1"') {
        return new Response(null, { status: 304 });
      }
      return new Response(
        JSON.stringify({
          eTag: '"etag-1"',
          '@microsoft.graph.downloadUrl': 'https://download.example/glossa-vocabulary.json',
        }),
        { status: 200 },
      );
    };

    const provider = new OneDriveSyncProvider(mockFetch);
    const validCtx = {
      config: { clientId: 'client-123' },
      secrets: { accessToken: 'tok-ok', expiresAt: String(Date.now() + 600_000) },
      signal: new AbortController().signal,
    };

    // 200 pull downloads payload & returns eTag
    const pulled = await provider.pull(validCtx);
    expect('payload' in pulled && pulled.etag).toBe('"etag-1"');
    expect('payload' in pulled && pulled.payload?.items[0]?.term).toBe('食べる');

    // 304 pull skips download when unchanged
    const unchanged = await provider.pull(validCtx, '"etag-1"');
    expect('notModified' in unchanged && unchanged.notModified).toBe(true);

    // 200 push returns updated eTag
    const pushed = await provider.push(samplePayload, validCtx, '"etag-1"');
    expect(pushed.etag).toBe('"new-etag-2"');

    // 412 push throws SyncConflictError for optimistic merge retry
    await expect(provider.push(samplePayload, validCtx, '"stale-etag"')).rejects.toThrow(
      SyncConflictError,
    );
  });

  it('refreshes expired access tokens via refresh_token automatically', async () => {
    let refreshed = false;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('/token')) {
        refreshed = true;
        return new Response(
          JSON.stringify({
            access_token: 'fresh-access-tok',
            refresh_token: 'rotated-refresh-tok',
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      return new Response('', { status: 404 });
    };

    const provider = new OneDriveSyncProvider(mockFetch);
    const res = await provider.pull({
      config: { clientId: 'client-123' },
      secrets: {
        accessToken: 'expired-tok',
        refreshToken: 'old-refresh-tok',
        expiresAt: String(Date.now() - 10_000),
      },
      signal: new AbortController().signal,
    });
    expect(refreshed).toBe(true);
    expect('payload' in res && res.payload).toBeNull();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves tenant-aware authorities and attaches login_hint on silent authorize URLs', async () => {
    expect(getOneDriveAuthority(undefined)).toBe(ONEDRIVE_AUTHORITY);
    expect(getOneDriveAuthority(ONEDRIVE_CONSUMERS_TENANT_ID)).toBe(
      'https://login.microsoftonline.com/consumers/oauth2/v2.0',
    );
    expect(getOneDriveAuthority('11111111-2222-3333-4444-555555555555')).toBe(
      'https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/oauth2/v2.0',
    );

    const pkce = await generatePkcePair();
    const silentUrl = new URL(
      buildOneDriveAuthorizeUrl({
        clientId: 'client-123',
        redirectUri: 'https://ext.chromiumapp.org/onedrive',
        codeChallenge: pkce.codeChallenge,
        state: pkce.state,
        prompt: 'none',
        loginHint: 'alice@outlook.com',
        authority: getOneDriveAuthority(ONEDRIVE_CONSUMERS_TENANT_ID),
      }),
    );
    expect(silentUrl.origin + silentUrl.pathname).toBe(
      'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
    );
    expect(silentUrl.searchParams.get('prompt')).toBe('none');
    expect(silentUrl.searchParams.get('login_hint')).toBe('alice@outlook.com');

    const payloadB64 = btoa(
      unescape(
        encodeURIComponent(
          JSON.stringify({
            name: 'Alice',
            preferred_username: 'alice@outlook.com',
            tid: ONEDRIVE_CONSUMERS_TENANT_ID,
          }),
        ),
      ),
    )
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(parseJwtClaims(`hdr.${payloadB64}.sig`)).toEqual({
      name: 'Alice',
      email: 'alice@outlook.com',
      tenantId: ONEDRIVE_CONSUMERS_TENANT_ID,
    });
  });

  it('silently renews expired 24h SPA refresh tokens with abortOnLoadForNonInteractive=false and login_hint', async () => {
    const launchCalls: chrome.identity.WebAuthFlowDetails[] = [];
    const tokenRequests: Array<{ url: string; body: string }> = [];
    const sessionStore = new Map<string, unknown>();

    vi.stubGlobal('chrome', {
      identity: {
        getRedirectURL: (p: string) => `https://ext.chromiumapp.org/${p}`,
        launchWebAuthFlow: async (details: chrome.identity.WebAuthFlowDetails) => {
          launchCalls.push(details);
          const u = new URL(details.url);
          const state = u.searchParams.get('state')!;
          return `https://ext.chromiumapp.org/onedrive?code=silent-code-123&state=${encodeURIComponent(state)}`;
        },
      },
      storage: {
        session: {
          set: async (obj: Record<string, unknown>) => {
            for (const [k, v] of Object.entries(obj)) sessionStore.set(k, v);
          },
          get: async (key: string) => ({ [key]: sessionStore.get(key) }),
          remove: async (key: string) => {
            sessionStore.delete(key);
          },
        },
      },
    });

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const body = String(init?.body ?? '');
      tokenRequests.push({ url, body });

      if (body.includes('grant_type=refresh_token')) {
        return new Response(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: 'AADSTS700084: The refresh token was issued to a single page app and has expired.',
          }),
          { status: 400 },
        );
      }
      return new Response(
        JSON.stringify({
          access_token: 'renewed-access-tok',
          refresh_token: 'renewed-refresh-tok',
          expires_in: 3600,
        }),
        { status: 200 },
      );
    };

    const provider = new OneDriveSyncProvider(mockFetch);
    await provider.signOut();

    const token = await provider.getValidAccessToken({
      config: { clientId: 'client-123' },
      secrets: {
        accessToken: 'expired-tok',
        refreshToken: 'expired-24h-spa-rt',
        expiresAt: String(Date.now() - 10_000),
        accountEmail: 'alice@outlook.com',
        tenantId: ONEDRIVE_CONSUMERS_TENANT_ID,
      },
      signal: new AbortController().signal,
    });

    expect(token).toBe('renewed-access-tok');
    expect(launchCalls).toHaveLength(1);
    expect(launchCalls[0]!.interactive).toBe(false);
    expect(launchCalls[0]!.abortOnLoadForNonInteractive).toBe(false);
    expect(launchCalls[0]!.timeoutMsForNonInteractive).toBe(SILENT_AUTH_TIMEOUT_MS);

    const authUrl = new URL(launchCalls[0]!.url);
    expect(authUrl.pathname).toBe('/consumers/oauth2/v2.0/authorize');
    expect(authUrl.searchParams.get('prompt')).toBe('none');
    expect(authUrl.searchParams.get('login_hint')).toBe('alice@outlook.com');

    expect(tokenRequests).toHaveLength(2);
    expect(tokenRequests[1]!.url).toBe('https://login.microsoftonline.com/consumers/oauth2/v2.0/token');
    expect(tokenRequests[1]!.body).toContain('grant_type=authorization_code');

    const account = await provider.getAccountInfo();
    expect(account.connected).toBe(true);
    expect(account.needsReconnect).toBe(false);
  });

  it('does NOT mark needsReconnect on transient network or 5xx errors during token refresh', async () => {
    const launchSpy = vi.fn();
    vi.stubGlobal('chrome', {
      identity: {
        getRedirectURL: (p: string) => `https://ext.chromiumapp.org/${p}`,
        launchWebAuthFlow: launchSpy,
      },
    });

    const providerOffline = new OneDriveSyncProvider(async () => {
      throw new TypeError('Failed to fetch');
    });
    await providerOffline.signOut();

    const expiredCtx = {
      config: { clientId: 'client-123' },
      secrets: {
        accessToken: 'expired-tok',
        refreshToken: 'valid-rt',
        expiresAt: String(Date.now() - 10_000),
      },
      signal: new AbortController().signal,
    };

    const offlineErr = await providerOffline.getValidAccessToken(expiredCtx).catch((e) => e);
    expect(offlineErr).toBeInstanceOf(Error);
    expect(offlineErr).not.toBeInstanceOf(SyncAuthRequiredError);
    expect(launchSpy).not.toHaveBeenCalled();
    expect((await providerOffline.getAccountInfo()).needsReconnect).toBeFalsy();

    const provider503 = new OneDriveSyncProvider(async () => new Response('Unavailable', { status: 503 }));
    const serverErr = await provider503.getValidAccessToken(expiredCtx).catch((e) => e);
    expect(serverErr).toBeInstanceOf(Error);
    expect(serverErr).not.toBeInstanceOf(SyncAuthRequiredError);
    expect(launchSpy).not.toHaveBeenCalled();
  });

  it('marks needsReconnect and throws SyncAuthRequiredError when silent renewal returns login_required', async () => {
    vi.stubGlobal('chrome', {
      identity: {
        getRedirectURL: (p: string) => `https://ext.chromiumapp.org/${p}`,
        launchWebAuthFlow: async () =>
          'https://ext.chromiumapp.org/onedrive?error=login_required&error_description=AADSTS50058',
      },
      storage: {
        session: {
          set: async () => {},
          get: async () => ({}),
          remove: async () => {},
        },
      },
    });

    const provider = new OneDriveSyncProvider(async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    await provider.signOut();

    await expect(
      provider.getValidAccessToken({
        config: { clientId: 'client-123' },
        secrets: {
          accessToken: 'expired-tok',
          refreshToken: 'expired-rt',
          expiresAt: String(Date.now() - 10_000),
          accountEmail: 'alice@outlook.com',
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(SyncAuthRequiredError);

    const account = await provider.getAccountInfo();
    expect(account.needsReconnect).toBe(true);
  });
});

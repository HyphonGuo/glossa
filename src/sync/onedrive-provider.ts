import type { ProviderContext, ProviderHealth } from '../core/provider-types';
import { getProviderSecrets, setProviderSecrets } from '../core/settings';
import {
  SyncAuthRequiredError,
  SyncConflictError,
  type SyncPayload,
  type SyncProvider,
  type SyncPullResult,
} from './sync-types';

/**
 * Built-in public Microsoft Entra ID SPA Application (client) ID for Glossa.
 * Public OAuth 2.0 PKCE clients do NOT use a client secret.
 */
export const DEFAULT_ONEDRIVE_CLIENT_ID = '2407928c-65cf-43bb-88f6-31071836b84f';

export const ONEDRIVE_SYNC_FILENAME = 'glossa-vocabulary.json';
export const ONEDRIVE_AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
export const ONEDRIVE_CONSUMERS_TENANT_ID = '9188040d-6c67-4c5b-b112-36a304b66dad';
export const ONEDRIVE_SCOPES = 'Files.ReadWrite.AppFolder offline_access openid profile email';
export const ONEDRIVE_PERMISSION_ORIGINS = [
  'https://login.microsoftonline.com/*',
  'https://graph.microsoft.com/*',
];
export const SILENT_AUTH_TIMEOUT_MS = 10_000;

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';
const SECRET_BUCKET = 'sync:onedrive';
const PKCE_SESSION_KEY = 'glossa_onedrive_pkce_v1';
const TENANT_GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSIENT_AUTH_FLOW_ERR_RE = /could not be loaded|failed to fetch|fetch failed|networkerror|net::err_|offline/i;

class TransientAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransientAuthError';
  }
}

export interface OneDriveAccountInfo {
  connected: boolean;
  accountName?: string;
  accountEmail?: string;
  expiresAt?: number;
  needsReconnect?: boolean;
}

export function getOneDriveAuthority(tenantId?: string): string {
  const clean = (tenantId ?? '').trim();
  if (!clean) return ONEDRIVE_AUTHORITY;
  if (clean.toLowerCase() === ONEDRIVE_CONSUMERS_TENANT_ID) {
    return 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
  }
  if (TENANT_GUID_RE.test(clean)) {
    return `https://login.microsoftonline.com/${clean}/oauth2/v2.0`;
  }
  return ONEDRIVE_AUTHORITY;
}

function isTransientAuthError(err: unknown): boolean {
  if (err instanceof SyncAuthRequiredError) return false;
  if (err instanceof TransientAuthError) return true;
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err instanceof Error) {
    if (err.name === 'AbortError') return true;
    return TRANSIENT_AUTH_FLOW_ERR_RE.test(err.message);
  }
  return false;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeToString(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export async function generatePkcePair(): Promise<{
  codeVerifier: string;
  codeChallenge: string;
  state: string;
}> {
  const verifierBytes = new Uint8Array(48);
  const stateBytes = new Uint8Array(24);
  crypto.getRandomValues(verifierBytes);
  crypto.getRandomValues(stateBytes);

  const codeVerifier = base64UrlEncode(verifierBytes);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier));
  const codeChallenge = base64UrlEncode(new Uint8Array(digest));
  const state = base64UrlEncode(stateBytes);

  return { codeVerifier, codeChallenge, state };
}

export function parseJwtClaims(idToken?: string): {
  name?: string;
  email?: string;
  tenantId?: string;
} {
  if (!idToken) return {};
  const parts = idToken.split('.');
  if (parts.length < 2) return {};
  try {
    const json = JSON.parse(base64UrlDecodeToString(parts[1]!)) as Record<string, unknown>;
    const name = typeof json.name === 'string' ? json.name.trim() : undefined;
    const email =
      (typeof json.email === 'string' && json.email.trim()) ||
      (typeof json.preferred_username === 'string' && json.preferred_username.trim()) ||
      undefined;
    const tenantId = typeof json.tid === 'string' ? json.tid.trim() : undefined;
    const claims: { name?: string; email?: string; tenantId?: string } = {};
    if (name) claims.name = name;
    if (email) claims.email = email;
    if (tenantId) claims.tenantId = tenantId;
    return claims;
  } catch {
    return {};
  }
}

export function buildOneDriveAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  prompt?: 'none' | 'select_account';
  loginHint?: string;
  authority?: string;
}): string {
  const baseAuthority = params.authority || ONEDRIVE_AUTHORITY;
  const url = new URL(`${baseAuthority}/authorize`);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', ONEDRIVE_SCOPES);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', params.state);
  if (params.prompt) {
    url.searchParams.set('prompt', params.prompt);
  }
  if (params.loginHint?.trim()) {
    url.searchParams.set('login_hint', params.loginHint.trim());
  }
  return url.toString();
}

export function getOneDriveRedirectUri(): string {
  if (typeof chrome !== 'undefined' && typeof chrome.identity?.getRedirectURL === 'function') {
    return chrome.identity.getRedirectURL('onedrive');
  }
  return '';
}

export function resolveOneDriveClientId(configured?: string): string {
  const clean = (configured ?? '').trim();
  return clean || DEFAULT_ONEDRIVE_CLIENT_ID;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  id_token?: string;
  error?: string;
  error_description?: string;
}

export class OneDriveSyncProvider implements SyncProvider {
  readonly id = 'onedrive';
  readonly name = 'OneDrive (App Folder)';
  readonly description =
    'Syncs your minimal vocabulary to your private OneDrive Apps/Glossa folder via least-privilege Microsoft Graph OAuth 2.0 (PKCE).';
  readonly maxPayloadBytes = null;
  readonly configSchema = [];

  private pendingTokenRenewal: Promise<string> | null = null;

  constructor(private readonly fetchImpl: typeof fetch = (...args) => fetch(...args)) {}

  async getAccountInfo(): Promise<OneDriveAccountInfo> {
    const secrets = await getProviderSecrets(SECRET_BUCKET);
    if (!secrets.accessToken && !secrets.refreshToken) {
      return { connected: false };
    }
    const expiresAt = Number(secrets.expiresAt || 0) || undefined;
    return {
      connected: true,
      accountName: secrets.accountName || undefined,
      accountEmail: secrets.accountEmail || undefined,
      expiresAt,
      needsReconnect: Boolean(secrets.needsReconnect === '1'),
    };
  }

  /**
   * Executes OAuth 2.0 Authorization Code + PKCE sign-in using chrome.identity.launchWebAuthFlow.
   * When `interactive` is false, passes `prompt=none` + `login_hint` and allows JS-based
   * intermediate redirects (`abortOnLoadForNonInteractive: false`) to silently renew 24h SPA refresh tokens.
   */
  async authenticate(
    clientId: string,
    interactive: boolean,
    signal?: AbortSignal,
    hints?: { loginHint?: string; tenantId?: string },
  ): Promise<OneDriveAccountInfo> {
    const resolvedClientId = resolveOneDriveClientId(clientId);
    if (!resolvedClientId) {
      throw new Error('Microsoft Entra Client ID is required before signing in to OneDrive.');
    }
    if (typeof chrome === 'undefined' || typeof chrome.identity?.launchWebAuthFlow !== 'function') {
      throw new Error('Browser identity API is unavailable in this context.');
    }

    const prev = await getProviderSecrets(SECRET_BUCKET);
    const loginHint = interactive ? undefined : (hints?.loginHint ?? prev.accountEmail) || undefined;
    const authority = interactive
      ? ONEDRIVE_AUTHORITY
      : getOneDriveAuthority(hints?.tenantId ?? prev.tenantId);

    const redirectUri = getOneDriveRedirectUri();
    const { codeVerifier, codeChallenge, state } = await generatePkcePair();

    await chrome.storage?.session?.set({
      [PKCE_SESSION_KEY]: { codeVerifier, state, redirectUri, authority, at: Date.now() },
    });

    const authUrl = buildOneDriveAuthorizeUrl({
      clientId: resolvedClientId,
      redirectUri,
      codeChallenge,
      state,
      prompt: interactive ? 'select_account' : 'none',
      loginHint,
      authority,
    });

    const callbackUrl = await chrome.identity.launchWebAuthFlow(
      interactive
        ? { url: authUrl, interactive: true }
        : {
            url: authUrl,
            interactive: false,
            // Microsoft silent SSO often redirects via an intermediate HTML/JS page (e.g. login.live.com)
            abortOnLoadForNonInteractive: false,
            timeoutMsForNonInteractive: SILENT_AUTH_TIMEOUT_MS,
          },
    );

    if (!callbackUrl) {
      throw new SyncAuthRequiredError('Microsoft sign-in was cancelled.');
    }

    const parsed = new URL(callbackUrl);
    const errCode = parsed.searchParams.get('error');
    if (errCode) {
      const desc = parsed.searchParams.get('error_description') ?? errCode;
      throw new SyncAuthRequiredError(desc);
    }

    const returnedState = parsed.searchParams.get('state');
    const code = parsed.searchParams.get('code');

    const stored = (await chrome.storage?.session?.get(PKCE_SESSION_KEY))?.[PKCE_SESSION_KEY] as
      | { codeVerifier?: string; state?: string; redirectUri?: string; authority?: string }
      | undefined;
    await chrome.storage?.session?.remove(PKCE_SESSION_KEY);

    const expectedState = stored?.state ?? state;
    const verifier = stored?.codeVerifier ?? codeVerifier;
    const effectiveRedirect = stored?.redirectUri ?? redirectUri;
    const effectiveAuthority = stored?.authority ?? authority;

    if (!code || !returnedState || returnedState !== expectedState) {
      throw new SyncAuthRequiredError('OAuth state verification failed.');
    }

    let tokenRes: Response;
    try {
      tokenRes = await this.fetchImpl(`${effectiveAuthority}/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: resolvedClientId,
          grant_type: 'authorization_code',
          code,
          redirect_uri: effectiveRedirect,
          code_verifier: verifier,
          scope: ONEDRIVE_SCOPES,
        }).toString(),
        signal,
      });
    } catch (err) {
      throw new TransientAuthError(
        err instanceof Error ? err.message : 'OneDrive token exchange network error',
      );
    }

    if (tokenRes.status >= 500 || tokenRes.status === 429) {
      throw new TransientAuthError(
        `OneDrive auth service temporarily unavailable (HTTP ${tokenRes.status})`,
      );
    }

    let data: TokenResponse = {};
    try {
      data = (await tokenRes.json()) as TokenResponse;
    } catch {
      // Non-JSON error body
    }
    if (!tokenRes.ok || !data.access_token) {
      throw new SyncAuthRequiredError(
        data.error_description || data.error || `Token exchange failed (HTTP ${tokenRes.status})`,
      );
    }

    const claims = parseJwtClaims(data.id_token);
    const expiresAt = Date.now() + Math.max(60, Number(data.expires_in ?? 3600)) * 1000;

    await setProviderSecrets(SECRET_BUCKET, {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? prev.refreshToken ?? '',
      expiresAt: String(expiresAt),
      accountName: claims.name ?? prev.accountName ?? '',
      accountEmail: claims.email ?? prev.accountEmail ?? '',
      tenantId: claims.tenantId ?? prev.tenantId ?? '',
    });

    return {
      connected: true,
      accountName: claims.name ?? prev.accountName,
      accountEmail: claims.email ?? prev.accountEmail,
      expiresAt,
      needsReconnect: false,
    };
  }

  async signOut(): Promise<void> {
    await setProviderSecrets(SECRET_BUCKET, {});
  }

  async getValidAccessToken(ctx: ProviderContext, forceRefresh = false): Promise<string> {
    const clientId = resolveOneDriveClientId(String(ctx.config.clientId ?? ''));
    const secrets = { ...(await getProviderSecrets(SECRET_BUCKET)), ...ctx.secrets };

    if (!forceRefresh && secrets.accessToken) {
      const expiresAt = Number(secrets.expiresAt || 0);
      if (expiresAt > Date.now() + 60_000) {
        return secrets.accessToken;
      }
    }

    if (this.pendingTokenRenewal) {
      return this.pendingTokenRenewal;
    }

    const renewalPromise = this.renewAccessToken(clientId, secrets, ctx.signal).finally(() => {
      if (this.pendingTokenRenewal === renewalPromise) {
        this.pendingTokenRenewal = null;
      }
    });
    this.pendingTokenRenewal = renewalPromise;
    return renewalPromise;
  }

  private async renewAccessToken(
    clientId: string,
    secrets: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<string> {
    if (clientId && secrets.refreshToken) {
      const authority = getOneDriveAuthority(secrets.tenantId);
      let res: Response;
      try {
        res = await this.fetchImpl(`${authority}/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: clientId,
            grant_type: 'refresh_token',
            refresh_token: secrets.refreshToken,
            scope: ONEDRIVE_SCOPES,
          }).toString(),
          signal,
        });
      } catch (err) {
        throw new TransientAuthError(
          err instanceof Error ? err.message : 'OneDrive token refresh network error',
        );
      }

      if (res.status >= 500 || res.status === 429) {
        throw new TransientAuthError(
          `OneDrive auth service temporarily unavailable (HTTP ${res.status})`,
        );
      }

      let data: TokenResponse = {};
      try {
        data = (await res.json()) as TokenResponse;
      } catch {
        // Non-JSON error body
      }

      if (res.ok && data.access_token) {
        const claims = parseJwtClaims(data.id_token);
        const expiresAt = Date.now() + Math.max(60, Number(data.expires_in ?? 3600)) * 1000;
        await setProviderSecrets(SECRET_BUCKET, {
          accessToken: data.access_token,
          refreshToken: data.refresh_token ?? secrets.refreshToken,
          expiresAt: String(expiresAt),
          accountName: claims.name ?? secrets.accountName ?? '',
          accountEmail: claims.email ?? secrets.accountEmail ?? '',
          tenantId: claims.tenantId ?? secrets.tenantId ?? '',
        });
        return data.access_token;
      }
      // 4xx (e.g. invalid_grant / AADSTS700084 24h SPA refresh token expiry) -> fall through to silent PKCE renewal
    }

    // Entra ID SPA refresh tokens expire after 24h; attempt silent prompt=none PKCE renewal
    if (clientId && typeof chrome !== 'undefined' && typeof chrome.identity?.launchWebAuthFlow === 'function') {
      try {
        await this.authenticate(clientId, false, signal, {
          loginHint: secrets.accountEmail,
          tenantId: secrets.tenantId,
        });
        const renewed = await getProviderSecrets(SECRET_BUCKET);
        if (renewed.accessToken) return renewed.accessToken;
      } catch (err) {
        if (isTransientAuthError(err)) {
          throw err;
        }
        // Interactive sign-in required — fall through to mark needsReconnect
      }
    }

    if (secrets.accessToken || secrets.refreshToken) {
      await setProviderSecrets(SECRET_BUCKET, {
        ...secrets,
        needsReconnect: '1',
      });
    }
    throw new SyncAuthRequiredError();
  }

  async testConnection(ctx: ProviderContext): Promise<ProviderHealth> {
    const start = Date.now();
    try {
      const token = await this.getValidAccessToken(ctx);
      const res = await this.fetchImpl(`${GRAPH_BASE}/me/drive/special/approot`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: ctx.signal,
      });
      if (!res.ok) {
        return { ok: false, status: 'degraded', message: `OneDrive HTTP ${res.status}` };
      }
      return {
        ok: true,
        status: 'ready',
        latencyMs: Date.now() - start,
        message: 'Connected to OneDrive App Folder',
      };
    } catch (err) {
      return {
        ok: false,
        status: err instanceof SyncAuthRequiredError ? 'unconfigured' : 'unavailable',
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async pull(ctx: ProviderContext, knownEtag?: string): Promise<SyncPullResult> {
    const metaUrl = `${GRAPH_BASE}/me/drive/special/approot:/${encodeURIComponent(ONEDRIVE_SYNC_FILENAME)}`;

    const attemptPull = async (token: string): Promise<Response> => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (knownEtag) headers['If-None-Match'] = knownEtag;
      return this.fetchImpl(metaUrl, { headers, signal: ctx.signal });
    };

    let token = await this.getValidAccessToken(ctx);
    let metaRes = await attemptPull(token);

    if (metaRes.status === 401) {
      token = await this.getValidAccessToken(ctx, true);
      metaRes = await attemptPull(token);
    }

    if (metaRes.status === 304) {
      return { notModified: true, etag: knownEtag };
    }
    if (metaRes.status === 404) {
      return { payload: null, byteSize: 0 };
    }
    if (metaRes.status === 401) {
      throw new SyncAuthRequiredError();
    }
    if (!metaRes.ok) {
      throw new Error(`OneDrive metadata check failed (HTTP ${metaRes.status})`);
    }

    const meta = (await metaRes.json()) as {
      eTag?: string;
      '@microsoft.graph.downloadUrl'?: string;
    };
    const etag = meta.eTag ?? metaRes.headers.get('etag') ?? undefined;

    if (knownEtag && etag && knownEtag === etag) {
      return { notModified: true, etag };
    }

    // Prefer pre-authenticated downloadUrl; fallback to Graph :/content endpoint
    const contentRes = meta['@microsoft.graph.downloadUrl']
      ? await this.fetchImpl(meta['@microsoft.graph.downloadUrl'], { signal: ctx.signal })
      : await this.fetchImpl(`${metaUrl}:/content`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: ctx.signal,
        });

    if (contentRes.status === 404) {
      return { payload: null, etag, byteSize: 0 };
    }
    if (!contentRes.ok) {
      throw new Error(`OneDrive download failed (HTTP ${contentRes.status})`);
    }

    const text = await contentRes.text();
    if (!text.trim()) {
      return { payload: null, etag, byteSize: 0 };
    }

    const payload = JSON.parse(text) as SyncPayload;
    return {
      payload,
      etag,
      byteSize: new TextEncoder().encode(text).byteLength,
    };
  }

  async push(
    payload: SyncPayload,
    ctx: ProviderContext,
    expectedEtag?: string,
  ): Promise<{ etag?: string; byteSize: number }> {
    const contentUrl = `${GRAPH_BASE}/me/drive/special/approot:/${encodeURIComponent(ONEDRIVE_SYNC_FILENAME)}:/content`;
    const serialized = JSON.stringify(payload);
    const byteSize = new TextEncoder().encode(serialized).byteLength;

    const attemptPush = async (token: string): Promise<Response> => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8',
      };
      if (expectedEtag) {
        headers['If-Match'] = expectedEtag;
      }
      return this.fetchImpl(contentUrl, {
        method: 'PUT',
        headers,
        body: serialized,
        signal: ctx.signal,
      });
    };

    let token = await this.getValidAccessToken(ctx);
    let res = await attemptPush(token);

    if (res.status === 401) {
      token = await this.getValidAccessToken(ctx, true);
      res = await attemptPush(token);
    }

    if (res.status === 412) {
      throw new SyncConflictError('OneDrive vocabulary file was updated by another device.');
    }
    if (res.status === 401) {
      throw new SyncAuthRequiredError();
    }
    if (!res.ok) {
      throw new Error(`OneDrive upload failed (HTTP ${res.status})`);
    }

    let etag = res.headers.get('etag') ?? undefined;
    try {
      const uploaded = (await res.json()) as { eTag?: string };
      if (uploaded.eTag) etag = uploaded.eTag;
    } catch {
      // Response body may be empty
    }

    return { etag, byteSize };
  }
}

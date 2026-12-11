/**
 * GitHub App installation tokens (plan §1.5 item 2, Appendix A), with no extra
 * dependencies:
 * - an RS256 JWT signed with `node:crypto` (`iss` = client ID, `iat` = now − 60 s,
 *   `exp` = now + 9 min);
 * - `POST /app/installations/{id}/access_tokens` exchanges it for an installation
 *   token, which has its own 5,000 points/hour GraphQL bucket;
 * - the installation token is cached in memory for 55 min (GitHub issues it for 1 h).
 *
 * Nothing here ever logs or throws the JWT, the private key or the installation token.
 */
import 'server-only';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import type { TokenSource } from '../contracts';

export const GITHUB_API_URL = 'https://api.github.com';
// No `X-GitHub-Api-Version` header: GitHub then serves its default REST version, and
// the version string would be a year literal, which only src/config/app.ts may hold.
export const USER_AGENT = 'gitreel';

/** JWT `iat` is backdated to absorb clock drift (GitHub's recommendation). */
export const JWT_BACKDATE_SECONDS = 60;
/** JWT lifetime after `now` (GitHub's maximum is 10 min). */
export const JWT_LIFETIME_SECONDS = 9 * 60;
/** How long a minted installation token is reused. */
export const INSTALLATION_TOKEN_CACHE_MS = 55 * 60 * 1_000;
/** Never reuse a token this close to its `expires_at`. */
const EXPIRY_MARGIN_MS = 60 * 1_000;
const DEFAULT_TIMEOUT_MS = 8_000;

export const APP_SOURCE_LABEL = 'app';

/** Decodes `GITHUB_APP_PRIVATE_KEY_BASE64` (base64 of the downloaded `.pem`). */
export function decodePrivateKeyBase64(base64: string): KeyObject {
  const pem = Buffer.from(base64.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!pem.includes('PRIVATE KEY-----')) {
    throw new Error('GITHUB_APP_PRIVATE_KEY_BASE64 does not decode to a PEM private key');
  }
  try {
    return createPrivateKey(pem);
  } catch {
    // The underlying error can quote key material: never propagate it.
    throw new Error('GITHUB_APP_PRIVATE_KEY_BASE64 is not a valid RSA private key');
  }
}

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

export interface AppJwtClaims {
  iat: number;
  exp: number;
  iss: string;
}

/** Builds the RS256 app JWT. `now` is passed in so tests are deterministic. */
export function createAppJwt(clientId: string, privateKey: KeyObject, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1_000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims: AppJwtClaims = {
    iat: seconds - JWT_BACKDATE_SECONDS,
    exp: seconds + JWT_LIFETIME_SECONDS,
    iss: clientId,
  };
  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = sign('sha256', Buffer.from(signingInput), privateKey);
  return `${signingInput}.${base64url(signature)}`;
}

/** Minting failed. `status` is the HTTP status when GitHub answered. Carries no secrets. */
export class AppAuthError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AppAuthError';
    if (status !== undefined) this.status = status;
  }
}

export interface GitHubAppTokenSourceOptions {
  /** `GITHUB_APP_CLIENT_ID` (`Iv…`), used as the JWT `iss`. */
  clientId: string;
  /** `GITHUB_APP_INSTALLATION_ID` */
  installationId: string;
  privateKey: KeyObject;
  label?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  apiUrl?: string;
}

interface CachedToken {
  token: string;
  /** Epoch ms after which a new token is minted. */
  reuseUntil: number;
}

/** A `TokenSource` that mints and caches GitHub App installation tokens. */
export class GitHubAppTokenSource implements TokenSource {
  readonly label: string;

  private readonly clientId: string;
  private readonly installationId: string;
  private readonly privateKey: KeyObject;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private readonly apiUrl: string;
  private cached: CachedToken | null = null;
  private minting: Promise<CachedToken> | null = null;

  constructor(options: GitHubAppTokenSourceOptions) {
    if (!/^\d+$/.test(options.installationId)) {
      throw new Error('GITHUB_APP_INSTALLATION_ID must be a number');
    }
    this.label = options.label ?? APP_SOURCE_LABEL;
    this.clientId = options.clientId;
    this.installationId = options.installationId;
    this.privateKey = options.privateKey;
    this.fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.apiUrl = options.apiUrl ?? GITHUB_API_URL;
  }

  async getToken(now: Date): Promise<string> {
    if (this.cached && now.getTime() < this.cached.reuseUntil) return this.cached.token;
    // Concurrent callers share one mint.
    this.minting ??= this.mint(now).finally(() => {
      this.minting = null;
    });
    const fresh = await this.minting;
    this.cached = fresh;
    return fresh.token;
  }

  invalidate(): void {
    this.cached = null;
  }

  private async mint(now: Date): Promise<CachedToken> {
    const jwt = createAppJwt(this.clientId, this.privateKey, now);
    let res: Response;
    try {
      res = await this.fetchImpl(
        `${this.apiUrl}/app/installations/${this.installationId}/access_tokens`,
        {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${jwt}`,
            'User-Agent': USER_AGENT,
          },
          signal: AbortSignal.timeout(this.timeoutMs),
        },
      );
    } catch (e) {
      const name = (e as Error)?.name;
      throw new AppAuthError(
        name === 'TimeoutError' ? 'installation token request timed out' : 'network error',
      );
    }
    if (res.status !== 201 && res.status !== 200) {
      // 401: bad JWT (wrong client ID / key, clock skew); 404: wrong installation ID.
      throw new AppAuthError(`installation token request failed (HTTP ${res.status})`, res.status);
    }
    const body = (await res.json().catch(() => null)) as {
      token?: unknown;
      expires_at?: unknown;
    } | null;
    if (!body || typeof body.token !== 'string' || body.token === '') {
      throw new AppAuthError('installation token response has no token', res.status);
    }
    const mintedAt = now.getTime();
    let reuseUntil = mintedAt + INSTALLATION_TOKEN_CACHE_MS;
    const expiresAt = typeof body.expires_at === 'string' ? Date.parse(body.expires_at) : NaN;
    if (Number.isFinite(expiresAt)) {
      reuseUntil = Math.min(reuseUntil, expiresAt - EXPIRY_MARGIN_MS);
    }
    return { token: body.token, reuseUntil };
  }
}

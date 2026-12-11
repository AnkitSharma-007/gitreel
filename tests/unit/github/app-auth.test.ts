import { generateKeyPairSync, verify } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  AppAuthError,
  createAppJwt,
  decodePrivateKeyBase64,
  GitHubAppTokenSource,
  INSTALLATION_TOKEN_CACHE_MS,
  JWT_BACKDATE_SECONDS,
  JWT_LIFETIME_SECONDS,
} from '@/server/github/app-auth';

import { emptyResponse, jsonResponse, mockFetch } from './helpers';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pkcs1Pem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
const pkcs8Pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const keyBase64 = Buffer.from(pkcs1Pem).toString('base64');

const CLIENT_ID = 'Iv23liTESTCLIENT';
const NOW = new Date(Date.UTC(2030, 2, 1, 10, 0, 0));
const INSTALLATION_TOKEN = 'ghs_TESTINSTALLATIONTOKEN0123456789abcdefgh';

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

describe('createAppJwt', () => {
  it('builds an RS256 JWT whose header and claims decode and whose signature verifies', () => {
    const jwt = createAppJwt(CLIENT_ID, decodePrivateKeyBase64(keyBase64), NOW);
    const [h, p, s] = jwt.split('.');
    expect(decode(h!)).toEqual({ alg: 'RS256', typ: 'JWT' });

    const seconds = NOW.getTime() / 1_000;
    expect(decode(p!)).toEqual({
      iat: seconds - JWT_BACKDATE_SECONDS,
      exp: seconds + JWT_LIFETIME_SECONDS,
      iss: CLIENT_ID,
    });
    expect(JWT_BACKDATE_SECONDS).toBe(60);
    expect(JWT_LIFETIME_SECONDS).toBe(540);

    const ok = verify('sha256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s!, 'base64url'));
    expect(ok).toBe(true);

    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey;
    expect(verify('sha256', Buffer.from(`${h}.${p}`), other, Buffer.from(s!, 'base64url'))).toBe(
      false,
    );
  });

  it('uses whole seconds for iat/exp', () => {
    const jwt = createAppJwt(CLIENT_ID, privateKey, new Date(NOW.getTime() + 999));
    const claims = decode(jwt.split('.')[1]!);
    expect(claims.iat).toBe(NOW.getTime() / 1_000 - 60);
  });
});

describe('decodePrivateKeyBase64', () => {
  it('accepts PKCS#1 and PKCS#8 PEMs, with or without stray whitespace', () => {
    expect(decodePrivateKeyBase64(keyBase64).asymmetricKeyType).toBe('rsa');
    const wrapped = Buffer.from(pkcs8Pem)
      .toString('base64')
      .replace(/(.{60})/g, '$1\n');
    expect(decodePrivateKeyBase64(wrapped).asymmetricKeyType).toBe('rsa');
  });

  it('rejects garbage without echoing it', () => {
    const garbage = Buffer.from('hello world').toString('base64');
    expect(() => decodePrivateKeyBase64(garbage)).toThrow(/does not decode to a PEM/);
    const broken = Buffer.from(
      '-----BEGIN RSA PRIVATE KEY-----\nSECRETISH\n-----END RSA PRIVATE KEY-----',
    ).toString('base64');
    try {
      decodePrivateKeyBase64(broken);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/not a valid RSA private key/);
      expect((e as Error).message).not.toContain('SECRETISH');
      expect((e as Error).cause).toBeUndefined();
    }
  });
});

describe('GitHubAppTokenSource', () => {
  const make = (handler: Parameters<typeof mockFetch>[0]) => {
    const mock = mockFetch(handler);
    const source = new GitHubAppTokenSource({
      clientId: CLIENT_ID,
      installationId: '424242',
      privateKey,
      fetch: mock.fetch,
    });
    return { source, calls: mock.calls };
  };
  const okToken = (expiresAt = new Date(NOW.getTime() + 3_600_000).toISOString()) =>
    jsonResponse({ token: INSTALLATION_TOKEN, expires_at: expiresAt }, { status: 201 });

  it('POSTs a fresh JWT to /app/installations/{id}/access_tokens', async () => {
    const { source, calls } = make(() => okToken());
    expect(source.label).toBe('app');
    expect(await source.getToken(NOW)).toBe(INSTALLATION_TOKEN);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/app/installations/424242/access_tokens');
    expect(calls[0]!.headers.get('accept')).toBe('application/vnd.github+json');
    expect(calls[0]!.headers.get('user-agent')).toBe('gitreel');
    const jwt = calls[0]!.token!;
    expect(decode(jwt.split('.')[1]!).iss).toBe(CLIENT_ID);
  });

  it('caches the installation token: a second call within 55 min makes no HTTP request', async () => {
    const { source, calls } = make(() => okToken());
    await source.getToken(NOW);
    expect(await source.getToken(new Date(NOW.getTime() + 30 * 60_000))).toBe(INSTALLATION_TOKEN);
    expect(await source.getToken(new Date(NOW.getTime() + INSTALLATION_TOKEN_CACHE_MS - 1))).toBe(
      INSTALLATION_TOKEN,
    );
    expect(calls).toHaveLength(1);
    await source.getToken(new Date(NOW.getTime() + INSTALLATION_TOKEN_CACHE_MS));
    expect(calls).toHaveLength(2);
  });

  it('re-mints early when GitHub says the token expires sooner', async () => {
    const { source, calls } = make(() =>
      okToken(new Date(NOW.getTime() + 10 * 60_000).toISOString()),
    );
    await source.getToken(NOW);
    await source.getToken(new Date(NOW.getTime() + 8 * 60_000));
    expect(calls).toHaveLength(1);
    await source.getToken(new Date(NOW.getTime() + 9 * 60_000)); // 1 min margin
    expect(calls).toHaveLength(2);
  });

  it('invalidate() forces a re-mint', async () => {
    const { source, calls } = make(() => okToken());
    await source.getToken(NOW);
    source.invalidate();
    await source.getToken(NOW);
    expect(calls).toHaveLength(2);
  });

  it('concurrent callers share one mint', async () => {
    const { source, calls } = make(() => okToken());
    const tokens = await Promise.all([
      source.getToken(NOW),
      source.getToken(NOW),
      source.getToken(NOW),
    ]);
    expect(new Set(tokens)).toEqual(new Set([INSTALLATION_TOKEN]));
    expect(calls).toHaveLength(1);
  });

  it('maps failures to AppAuthError without secrets', async () => {
    for (const status of [401, 404, 500]) {
      const { source } = make(() => emptyResponse(status));
      const err = await source.getToken(NOW).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(AppAuthError);
      expect((err as AppAuthError).status).toBe(status);
      expect((err as Error).message).toBe(`installation token request failed (HTTP ${status})`);
    }
    const { source: noToken } = make(() => jsonResponse({}, { status: 201 }));
    await expect(noToken.getToken(NOW)).rejects.toThrow(/has no token/);
    const { source: offline } = make(() => Promise.reject(new TypeError('fetch failed')));
    await expect(offline.getToken(NOW)).rejects.toThrow('network error');
  });

  it('does not cache failures', async () => {
    let n = 0;
    const { source, calls } = make(() => (n++ === 0 ? emptyResponse(502) : okToken()));
    await expect(source.getToken(NOW)).rejects.toBeInstanceOf(AppAuthError);
    expect(await source.getToken(NOW)).toBe(INSTALLATION_TOKEN);
    expect(calls).toHaveLength(2);
  });

  it('validates the installation id', () => {
    expect(
      () =>
        new GitHubAppTokenSource({ clientId: CLIENT_ID, installationId: '12/../x', privateKey }),
    ).toThrow(/must be a number/);
  });
});

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET as avatarGET } from '../../../app/api/avatar/[username]/route';
import { GET as cronGET } from '../../../app/api/cron/warm/route';
import { GET as wrappedGET } from '../../../app/api/wrapped/[username]/route';
import { safeParseWrappedStats } from '@/core/schema';

const ctx = (username: string) => ({ params: Promise.resolve({ username }) });
const req = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(path, 'http://localhost:3000'), { headers });

beforeEach(() => {
  vi.stubEnv('GITHUB_DATA_MODE', 'fixtures');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('KV_REST_API_TOKEN', '');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/wrapped/[username]', () => {
  it('200 with valid stats and CDN cache headers; the warm call is a fresh hit', async () => {
    const res = await wrappedGET(req('/api/wrapped/fixture-polyglot'), ctx('fixture-polyglot'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe(
      'public, s-maxage=3600, stale-while-revalidate=86400',
    );
    const body = (await res.json()) as { ok: boolean; stats: unknown };
    expect(body.ok).toBe(true);
    expect(safeParseWrappedStats(body.stats)).not.toBeNull();

    const t0 = performance.now();
    const warm = await wrappedGET(req('/api/wrapped/fixture-polyglot'), ctx('fixture-polyglot'));
    expect(performance.now() - t0).toBeLessThan(50);
    expect(warm.headers.get('x-gitreel-cache')).toBe('fresh');
  });

  it('429 with retryAfter and a Retry-After header', async () => {
    const res = await wrappedGET(
      req('/api/wrapped/fixture-ratelimited'),
      ctx('fixture-ratelimited'),
    );
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('900');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({
      ok: false,
      error: { code: 'RATE_LIMITED', retryAfter: 900 },
    });
  });
});

describe('GET /api/avatar/[username]', () => {
  it.each(['..', '../../etc', '-x', 'a/b', ''])('rejects %j with 400', async (login) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubEnv('GITHUB_DATA_MODE', 'live');
    const res = await avatarGET(req('/api/avatar/x'), ctx(login));
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  describe('live mode', () => {
    beforeEach(() => vi.stubEnv('GITHUB_DATA_MODE', 'live'));

    function upstream(body: BodyInit | null, init: ResponseInit, url: string) {
      const res = new Response(body, init);
      Object.defineProperty(res, 'url', { value: url });
      return res;
    }

    it('fetches only avatars.githubusercontent.com with the clamped size and streams it', async () => {
      const fetchSpy = vi.fn(async () =>
        upstream(
          new Uint8Array([1, 2, 3]),
          { headers: { 'content-type': 'image/jpeg', 'content-length': '3' } },
          'https://avatars.githubusercontent.com/u/1?v=4&s=512',
        ),
      );
      vi.stubGlobal('fetch', fetchSpy);
      const res = await avatarGET(req('/api/avatar/foo?s=99999'), ctx('foo'));
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect((fetchSpy.mock.calls[0] as unknown[])[0]).toBe(
        'https://avatars.githubusercontent.com/foo?s=512',
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/jpeg');
      expect(res.headers.get('content-length')).toBe('3');
      expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
      expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);

      await avatarGET(req('/api/avatar/foo?s=abc'), ctx('foo'));
      expect((fetchSpy.mock.calls[1] as unknown[])[0]).toBe(
        'https://avatars.githubusercontent.com/foo?s=400',
      );
    });

    it('refuses redirects off the avatar host and non-raster types', async () => {
      vi.stubGlobal('fetch', async () =>
        upstream('x', { headers: { 'content-type': 'image/png' } }, 'https://evil.example/x.png'),
      );
      expect((await avatarGET(req('/api/avatar/foo'), ctx('foo'))).status).toBe(502);

      vi.stubGlobal('fetch', async () =>
        upstream(
          '<svg/>',
          { headers: { 'content-type': 'image/svg+xml' } },
          'https://avatars.githubusercontent.com/foo',
        ),
      );
      expect((await avatarGET(req('/api/avatar/foo'), ctx('foo'))).status).toBe(502);
    });
  });
});

describe('GET /api/cron/warm', () => {
  it('401 without the right bearer token', async () => {
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    expect((await cronGET(req('/api/cron/warm'))).status).toBe(401);
    expect((await cronGET(req('/api/cron/warm', { authorization: 'Bearer nope' }))).status).toBe(
      401,
    );
    expect(
      (await cronGET(req('/api/cron/warm', { authorization: 'test-cron-secret' }))).status,
    ).toBe(401);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../../next.config';
import { generateMetadata } from '../../../app/[username]/layout';
import OgImage from '../../../app/[username]/opengraph-image';
import { OG_CACHE_CONTROL, STATIC_OG_PATH } from '../../../app/_og/constants';
import { outcomeFromError, outcomeOf, transientErrorFor } from '@/components/states/outcome';
import { getWrappedService } from '@/server/wrapped-service';

const params = (username: string) => ({ params: Promise.resolve({ username }) });

beforeEach(() => {
  vi.stubEnv('GITHUB_DATA_MODE', 'fixtures');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  vi.stubEnv('KV_REST_API_URL', '');
  vi.stubEnv('KV_REST_API_TOKEN', '');
  vi.stubEnv('DISABLE_OG', '');
  vi.stubEnv('FEATURED_ONLY', '');
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** Width and height from the PNG IHDR chunk. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('OG image route', () => {
  it.each(['fixture-polyglot', 'fixture-stress', 'fixture-missing', 'fixture-org'])(
    '%s → 1200×630 PNG in < 1.5 s cold, CDN-cached',
    async (login) => {
      const t0 = performance.now();
      const res = await OgImage(params(login));
      const bytes = new Uint8Array(await res.arrayBuffer());
      const ms = performance.now() - t0;

      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/png');
      expect(res.headers.get('cache-control')).toBe(OG_CACHE_CONTROL);
      expect(pngSize(bytes)).toEqual({ width: 1200, height: 630 });
      expect(ms).toBeLessThan(1_500);
    },
  );
});

describe('security headers', () => {
  async function headersFor(env: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const rules = await nextConfig.headers!();
    expect(rules).toHaveLength(1);
    expect(rules[0]!.source).toBe('/(.*)');
    return Object.fromEntries(rules[0]!.headers.map((h) => [h.key, h.value]));
  }

  function directives(csp: string): Record<string, string[]> {
    return Object.fromEntries(
      csp.split(';').map((d) => {
        const [name, ...values] = d.trim().split(/\s+/);
        return [name!, values];
      }),
    );
  }

  it('CSP has every required directive and nothing broader', async () => {
    const h = await headersFor({ NODE_ENV: 'production', NEXT_PUBLIC_ASSET_CDN: '' });
    expect(directives(h['Content-Security-Policy']!)).toEqual({
      'default-src': ["'self'"],
      // 'unsafe-inline' is Next's inline RSC payload scripts (no nonces under ISR).
      'script-src': ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'"],
      'style-src': ["'self'", "'unsafe-inline'"],
      'worker-src': ["'self'", 'blob:'],
      'media-src': ["'self'", 'blob:'],
      'img-src': ["'self'", 'data:', 'blob:'],
      'connect-src': ["'self'"],
      'font-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
    });
    expect(h['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(h['Permissions-Policy']).toMatch(/camera=\(\).*microphone=\(\).*geolocation=\(\)/);
    expect(h['X-Content-Type-Options']).toBe('nosniff');
  });

  it('the jsDelivr asset CDN only widens connect-src', async () => {
    const base = directives(
      (await headersFor({ NODE_ENV: 'production' }))['Content-Security-Policy']!,
    );
    const cdn = directives(
      (await headersFor({ NODE_ENV: 'production', NEXT_PUBLIC_ASSET_CDN: 'jsdelivr' }))[
        'Content-Security-Policy'
      ]!,
    );
    expect(cdn).toEqual({ ...base, 'connect-src': ["'self'", 'https://cdn.jsdelivr.net'] });
  });
});

describe('kill switches', () => {
  it('DISABLE_OG: the route redirects to the static card and metadata points at it', async () => {
    vi.stubEnv('DISABLE_OG', 'true');
    const res = await OgImage(params('fixture-polyglot'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(STATIC_OG_PATH);

    const meta = await generateMetadata(params('fixture-polyglot') as never);
    expect(meta.openGraph?.images).toEqual([expect.objectContaining({ url: STATIC_OG_PATH })]);
    expect(meta.twitter?.images).toEqual([expect.objectContaining({ url: STATIC_OG_PATH })]);
  });

  it('FEATURED_ONLY: cached profiles are served, uncached ones get the busy state', async () => {
    const service = getWrappedService();
    expect((await service.get('fixture-polyglot')).ok).toBe(true); // now cached

    vi.stubEnv('FEATURED_ONLY', 'true');
    expect((await service.get('fixture-polyglot')).ok).toBe(true);

    const busy = await service.get('fixture-heavy');
    expect(busy).toMatchObject({ ok: false, busy: true, error: { code: 'RATE_LIMITED' } });
    const outcome = outcomeOf(busy);
    expect(outcome.kind).toBe('busy');
    // The page throws it (never ISR-cached); error.tsx decodes it back to the busy state.
    const thrown = transientErrorFor(outcome, { code: 'RATE_LIMITED' });
    expect(outcomeFromError(thrown, 'fixture-heavy').kind).toBe('busy');
  });
});

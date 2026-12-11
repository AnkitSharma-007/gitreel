/**
 * `GET /api/avatar/[username]?s=400`: same-origin avatar proxy (plan §1.3), so canvases
 * that draw the avatar are never tainted.
 *
 * Not an open proxy: the login must pass the GitHub login regex, and the only upstream
 * ever fetched is `https://avatars.githubusercontent.com/{login}?s={64..512}`. Redirects
 * must stay on that host, and only raster image types are passed through.
 *
 * In fixtures mode (`GITHUB_DATA_MODE=fixtures`) it makes no network call at all and
 * returns a deterministic identicon PNG instead: fixture logins don't exist on GitHub.
 */
import { createHash } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import type { NextRequest } from 'next/server';
import { isValidLogin } from '@/core/username';
import { dataModeFromEnv } from '@/server/data-source';
import { serverLog } from '@/server/log';

export const runtime = 'nodejs';
export const maxDuration = 10;

const AVATAR_HOST = 'avatars.githubusercontent.com';
const MIN_SIZE = 64;
const MAX_SIZE = 512;
const DEFAULT_SIZE = 400;
const UPSTREAM_TIMEOUT_MS = 5_000;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const SUCCESS_CACHE_CONTROL =
  'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800';
const NOT_FOUND_CACHE_CONTROL = 'public, s-maxage=3600';

export async function GET(request: NextRequest, ctx: RouteContext<'/api/avatar/[username]'>) {
  const { username } = await ctx.params;
  if (!isValidLogin(username)) return textResponse(400, 'invalid username', 'no-store');

  const size = clampSize(request.nextUrl.searchParams.get('s'));

  if (dataModeFromEnv() === 'fixtures') {
    return new Response(new Uint8Array(identiconPng(username.toLowerCase(), size)), {
      headers: imageHeaders('image/png'),
    });
  }

  const upstreamUrl = `https://${AVATAR_HOST}/${encodeURIComponent(username)}?s=${size}`;
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      redirect: 'follow',
      headers: { accept: 'image/*' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (e) {
    serverLog('warn', 'avatar_upstream_failed', { login: username, error: e });
    return textResponse(502, 'avatar unavailable', 'no-store');
  }

  const finalHost = safeHost(upstream.url || upstreamUrl);
  if (finalHost !== AVATAR_HOST) {
    await upstream.body?.cancel();
    serverLog('warn', 'avatar_unexpected_redirect', { login: username, host: finalHost });
    return textResponse(502, 'avatar unavailable', 'no-store');
  }
  if (upstream.status === 404) {
    await upstream.body?.cancel();
    return textResponse(404, 'avatar not found', NOT_FOUND_CACHE_CONTROL);
  }
  const type = upstream.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!upstream.ok || !upstream.body || !ALLOWED_TYPES.has(type)) {
    await upstream.body?.cancel();
    serverLog('warn', 'avatar_upstream_bad_response', {
      login: username,
      status: upstream.status,
      type,
    });
    return textResponse(502, 'avatar unavailable', 'no-store');
  }

  const headers = imageHeaders(type);
  const length = upstream.headers.get('content-length');
  if (length && /^\d+$/.test(length)) headers.set('Content-Length', length);
  return new Response(upstream.body, { status: 200, headers });
}

/** `s` as an integer in [64, 512]; missing or non-numeric → 400. */
function clampSize(raw: string | null): number {
  const n = raw === null || raw.trim() === '' ? NaN : Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_SIZE;
  return Math.min(MAX_SIZE, Math.max(MIN_SIZE, Math.round(n)));
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function imageHeaders(type: string): Headers {
  return new Headers({
    'Content-Type': type,
    'Cache-Control': SUCCESS_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
}

function textResponse(status: number, body: string, cacheControl: string): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

// ── Fixtures-mode identicon (5×5 mirrored grid, colour from the login hash) ──

function identiconPng(login: string, size: number): Buffer {
  const hash = createHash('sha256').update(login).digest();
  const fg = [hash[0]!, hash[1]!, hash[2]!].map((c) => 64 + (c % 160)) as [number, number, number];
  const bg: [number, number, number] = [240, 240, 240];

  // Columns 0–2 come from the hash, 3–4 mirror 1–0.
  const cells: boolean[][] = [];
  for (let row = 0; row < 5; row++) {
    const half = [0, 1, 2].map((col) => (hash[3 + row * 3 + col]! & 1) === 1);
    cells.push([half[0]!, half[1]!, half[2]!, half[1]!, half[0]!]);
  }

  const margin = Math.floor(size / 12);
  const cell = (size - 2 * margin) / 5;
  const stride = 1 + size * 3;
  const pixels = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    pixels[y * stride] = 0; // filter: none
    const row = Math.floor((y - margin) / cell);
    for (let x = 0; x < size; x++) {
      const col = Math.floor((x - margin) / cell);
      const on = row >= 0 && row < 5 && col >= 0 && col < 5 && cells[row]![col]!;
      const [r, g, b] = on ? fg : bg;
      const o = y * stride + 1 + x * 3;
      pixels[o] = r;
      pixels[o + 1] = g;
      pixels[o + 2] = b;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function pngChunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

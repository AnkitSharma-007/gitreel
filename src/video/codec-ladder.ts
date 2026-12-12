/**
 * H.264 codec ladder (plan §2.3, step 1).
 *
 * Candidate order: rungs 1–3 with `'no-preference'`; on desktop, rungs 1–3 again with
 * `'prefer-software'` (Chrome's OpenH264); then rungs 4–6 (720p, rendered natively).
 * `probe()` keeps the candidates `VideoEncoder.isConfigSupported` accepts, in order.
 *
 * No mediabunny here: safe for the capability check on the story path.
 */
import type { Ratio } from '@/core/types';
import type { CodecRung, H264Profile, RungId } from './types';

export const FPS = 30;
/** Keyframe every 2 s. */
export const KEYFRAME_INTERVAL = 60;
/**
 * 1080p target: 8 Mbps (~35 MB for the 35 s story). Social apps re-encode uploads well
 * below this, and 10 Mbps gave no visible gain on these frames for 25 % more bytes.
 */
export const BITRATE_1080P = 8_000_000;

interface RungSpec {
  id: RungId;
  codec: string;
  profile: H264Profile;
  level: CodecRung['level'];
  /** Long edge (short edge = long × 9/16). */
  longEdge: 1920 | 1280;
  bitrate: number;
}

export const RUNG_SPECS: readonly RungSpec[] = Object.freeze([
  {
    id: 1,
    codec: 'avc1.640028',
    profile: 'high',
    level: '4.0',
    longEdge: 1920,
    bitrate: BITRATE_1080P,
  },
  {
    id: 2,
    codec: 'avc1.4D4028',
    profile: 'main',
    level: '4.0',
    longEdge: 1920,
    bitrate: BITRATE_1080P,
  },
  {
    id: 3,
    codec: 'avc1.42E028',
    profile: 'baseline',
    level: '4.0',
    longEdge: 1920,
    bitrate: BITRATE_1080P,
  },
  {
    id: 4,
    codec: 'avc1.64001F',
    profile: 'high',
    level: '3.1',
    longEdge: 1280,
    bitrate: 5_000_000,
  },
  {
    id: 5,
    codec: 'avc1.4D401F',
    profile: 'main',
    level: '3.1',
    longEdge: 1280,
    bitrate: 5_000_000,
  },
  {
    id: 6,
    codec: 'avc1.42E01F',
    profile: 'baseline',
    level: '3.1',
    longEdge: 1280,
    bitrate: 5_000_000,
  },
] satisfies RungSpec[]);

export function isRungId(n: unknown): n is RungId {
  return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 6;
}

/** Pixel size of a rung for a ratio (portrait 1080×1920, landscape 1920×1080, …). */
export function rungSize(longEdge: number, ratio: Ratio): { width: number; height: number } {
  const short = Math.round((longEdge * 9) / 16 / 2) * 2;
  return ratio === '9:16' ? { width: short, height: longEdge } : { width: longEdge, height: short };
}

export function rungFor(
  id: RungId,
  ratio: Ratio,
  hardwareAcceleration: HardwareAcceleration = 'no-preference',
): CodecRung {
  const s = RUNG_SPECS[id - 1]!;
  return {
    id,
    codec: s.codec,
    profile: s.profile,
    level: s.level,
    ...rungSize(s.longEdge, ratio),
    bitrate: s.bitrate,
    hardwareAcceleration,
  };
}

export interface LadderOptions {
  /** Desktop browsers also try rungs 1–3 with `'prefer-software'` before 720p. */
  desktop: boolean;
  /** `?rung=N`: only that rung (plus its software retry on desktop for 1–3). */
  rung?: RungId | null;
}

/** Every candidate, in try order (plan §2.3). */
export function ladderCandidates(ratio: Ratio, opts: LadderOptions): CodecRung[] {
  if (opts.rung) {
    const out = [rungFor(opts.rung, ratio)];
    if (opts.desktop && opts.rung <= 3) out.push(rungFor(opts.rung, ratio, 'prefer-software'));
    return out;
  }
  const hi: RungId[] = [1, 2, 3];
  const lo: RungId[] = [4, 5, 6];
  return [
    ...hi.map((id) => rungFor(id, ratio)),
    ...(opts.desktop ? hi.map((id) => rungFor(id, ratio, 'prefer-software')) : []),
    ...lo.map((id) => rungFor(id, ratio)),
  ];
}

/** The `VideoEncoder` config of a rung (`avc` format → `avcC` in `decoderConfig.description`). */
export function encoderConfig(r: CodecRung): VideoEncoderConfig {
  return {
    codec: r.codec,
    width: r.width,
    height: r.height,
    bitrate: r.bitrate,
    framerate: FPS,
    bitrateMode: 'variable',
    latencyMode: 'quality',
    hardwareAcceleration: r.hardwareAcceleration,
    avc: { format: 'avc' },
  };
}

export interface RungProbe {
  rung: CodecRung;
  /** `'error'` = `isConfigSupported` threw. */
  supported: boolean | 'error';
}

export type IsConfigSupported = (cfg: VideoEncoderConfig) => Promise<VideoEncoderSupport>;

function defaultIsConfigSupported(): IsConfigSupported | null {
  return typeof VideoEncoder === 'function' && typeof VideoEncoder.isConfigSupported === 'function'
    ? (cfg) => VideoEncoder.isConfigSupported(cfg)
    : null;
}

/**
 * Probe every candidate and return the supported ones, in try order, plus the full
 * probe log (for the capability report). No `VideoEncoder` → nothing is supported.
 */
export async function probe(
  ratio: Ratio,
  opts: LadderOptions,
  isConfigSupported: IsConfigSupported | null = defaultIsConfigSupported(),
): Promise<{ supported: CodecRung[]; log: RungProbe[] }> {
  const log: RungProbe[] = [];
  const supported: CodecRung[] = [];
  for (const rung of ladderCandidates(ratio, opts)) {
    let ok: boolean | 'error' = false;
    if (isConfigSupported) {
      try {
        ok = (await isConfigSupported(encoderConfig(rung))).supported === true;
      } catch {
        ok = 'error';
      }
    }
    log.push({ rung, supported: ok });
    if (ok === true) supported.push(rung);
  }
  return { supported, log };
}

/** Unique rung ids of a supported list, best first. */
export function rungIds(rungs: readonly CodecRung[]): RungId[] {
  return [...new Set(rungs.map((r) => r.id))];
}

/** `?rung=N` → a rung id, else null. */
export function parseRungOverride(
  search: string | URLSearchParams | null | undefined,
): RungId | null {
  if (!search) return null;
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const n = Number(params.get('rung'));
  return isRungId(n) ? n : null;
}

/** Whether the UA is a desktop browser (decides the `prefer-software` retries). */
export function isDesktopUa(ua: string, maxTouchPoints = 0): boolean {
  if (/Android|iPhone|iPad|iPod|Mobile/.test(ua)) return false;
  if (/Macintosh/.test(ua) && maxTouchPoints > 1) return false; // iPadOS
  return /Windows|Macintosh|Mac OS X|Linux|CrOS/.test(ua);
}

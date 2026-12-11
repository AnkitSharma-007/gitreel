/**
 * MP4 inspection for the export harness (`/dev/export`, `tests/export`) and
 * `pnpm verify:mp4`: a minimal ISO-BMFF box reader (top-level order, `colr`, `avcC`,
 * `stss`, `mp4a`) plus mediabunny's `Input` for the track-level view (codec strings,
 * durations, packet types). Runs in Node and in the browser (no DOM, no Node APIs).
 */
import { BufferSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import type { Ratio } from '@/core/types';

export interface Box {
  type: string;
  /** Byte offset of the box header. */
  offset: number;
  /** Total size incl. header. */
  size: number;
  /** Payload start (after the 8- or 16-byte header). */
  start: number;
  end: number;
}

const CONTAINERS = new Set([
  'moov',
  'trak',
  'mdia',
  'minf',
  'stbl',
  'edts',
  'dinf',
  'udta',
  'mvex',
]);

function fourcc(b: Uint8Array, at: number): string {
  return String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);
}

/** The boxes between `start` and `end` (one level). */
export function readBoxes(bytes: Uint8Array, start = 0, end = bytes.byteLength): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    const type = fourcc(bytes, at + 4);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) break;
    out.push({ type, offset: at, size, start: at + header, end: at + size });
    at += size;
  }
  return out;
}

export interface ColrInfo {
  colourType: string;
  primaries: number;
  transfer: number;
  matrix: number;
  fullRange: boolean;
}

export interface BoxTrack {
  handler: string;
  timescale: number;
  /** Media duration in seconds (`mdhd`). */
  mediaDuration: number;
  sampleEntry: string;
  sampleCount: number;
  /** 1-based sync sample numbers (`stss`); null = every sample is a sync sample. */
  syncSamples: number[] | null;
  width?: number;
  height?: number;
  colr?: ColrInfo;
  /** `avcC` AVCProfileIndication / profile_compatibility / AVCLevelIndication. */
  avc?: { profile: number; compat: number; level: number };
  channels?: number;
  sampleRate?: number;
}

export interface BoxReport {
  /** Top-level box types in file order. */
  topLevel: string[];
  tracks: BoxTrack[];
}

/** Walk the boxes of a whole file. */
export function readBoxReport(bytes: Uint8Array): BoxReport {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = readBoxes(bytes);
  const tracks: BoxTrack[] = [];
  const moov = top.find((b) => b.type === 'moov');
  const walk = (box: Box, visit: (b: Box) => void) => {
    visit(box);
    if (CONTAINERS.has(box.type))
      for (const c of readBoxes(bytes, box.start, box.end)) walk(c, visit);
  };
  for (const trak of moov
    ? readBoxes(bytes, moov.start, moov.end).filter((b) => b.type === 'trak')
    : []) {
    const t: BoxTrack = {
      handler: '',
      timescale: 0,
      mediaDuration: 0,
      sampleEntry: '',
      sampleCount: 0,
      syncSamples: null,
    };
    walk(trak, (b) => {
      const p = b.start;
      if (b.type === 'hdlr') t.handler = fourcc(bytes, p + 8);
      else if (b.type === 'mdhd') {
        const v = bytes[p]!;
        const ts = v === 1 ? view.getUint32(p + 20) : view.getUint32(p + 12);
        const dur = v === 1 ? Number(view.getBigUint64(p + 24)) : view.getUint32(p + 16);
        t.timescale = ts;
        t.mediaDuration = ts ? dur / ts : 0;
      } else if (b.type === 'stsz') {
        t.sampleCount = view.getUint32(p + 8);
      } else if (b.type === 'stss') {
        const n = view.getUint32(p + 4);
        t.syncSamples = Array.from({ length: n }, (_, k) => view.getUint32(p + 8 + 4 * k));
      } else if (b.type === 'stsd') {
        const entry = readBoxes(bytes, p + 8, b.end)[0];
        if (!entry) return;
        t.sampleEntry = entry.type;
        const e = entry.start;
        if (entry.type === 'avc1' || entry.type === 'avc3') {
          t.width = view.getUint16(e + 24);
          t.height = view.getUint16(e + 26);
          for (const c of readBoxes(bytes, e + 78, entry.end)) {
            if (c.type === 'colr') {
              const kind = fourcc(bytes, c.start);
              t.colr = {
                colourType: kind,
                primaries: view.getUint16(c.start + 4),
                transfer: view.getUint16(c.start + 6),
                matrix: view.getUint16(c.start + 8),
                fullRange: kind === 'nclx' ? (bytes[c.start + 10]! & 0x80) !== 0 : false,
              };
            } else if (c.type === 'avcC') {
              t.avc = {
                profile: bytes[c.start + 1]!,
                compat: bytes[c.start + 2]!,
                level: bytes[c.start + 3]!,
              };
            }
          }
        } else if (entry.type === 'mp4a') {
          t.channels = view.getUint16(e + 16);
          t.sampleRate = view.getUint32(e + 24) >>> 16;
        }
      }
    });
    tracks.push(t);
  }
  return { topLevel: top.map((b) => b.type), tracks };
}

export interface VideoInfo {
  codec: string | null;
  width: number;
  height: number;
  /** Seconds (mediabunny). */
  duration: number;
  frames: number;
  /** Decode-order indices of key packets. */
  keyframes: number[];
  colr: ColrInfo | null;
}

export interface AudioInfo {
  codec: string | null;
  sampleRate: number;
  channels: number;
  duration: number;
  packets: number;
}

export interface Mp4Info {
  bytes: number;
  topLevel: string[];
  duration: number;
  video: VideoInfo | null;
  audio: AudioInfo | null;
}

/** Inspect an MP4 file: boxes + mediabunny tracks. */
export async function inspectMp4(data: ArrayBuffer | Uint8Array): Promise<Mp4Info> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const boxes = readBoxReport(bytes);
  const input = new Input({ source: new BufferSource(bytes), formats: [MP4] });
  try {
    const duration = await input.computeDuration();
    const vt = await input.getPrimaryVideoTrack();
    const at = await input.getPrimaryAudioTrack();
    let video: VideoInfo | null = null;
    if (vt) {
      const keyframes: number[] = [];
      let frames = 0;
      for await (const p of new EncodedPacketSink(vt).packets(undefined, undefined, {
        metadataOnly: true,
      })) {
        if (p.type === 'key') keyframes.push(frames);
        frames++;
      }
      video = {
        codec: await vt.getCodecParameterString(),
        width: await vt.getDisplayWidth(),
        height: await vt.getDisplayHeight(),
        duration: await vt.computeDuration(),
        frames,
        keyframes,
        colr: boxes.tracks.find((t) => t.handler === 'vide')?.colr ?? null,
      };
    }
    let audio: AudioInfo | null = null;
    if (at) {
      let packets = 0;
      for await (const _ of new EncodedPacketSink(at).packets(undefined, undefined, {
        metadataOnly: true,
      }))
        packets++;
      audio = {
        codec: await at.getCodecParameterString(),
        sampleRate: await at.getSampleRate(),
        channels: await at.getNumberOfChannels(),
        duration: await at.computeDuration(),
        packets,
      };
    }
    return { bytes: bytes.byteLength, topLevel: boxes.topLevel, duration, video, audio };
  } finally {
    input.dispose();
  }
}

export interface Mp4Expectation {
  ratio: Ratio;
  /** Seconds: 28 or 16. */
  duration: number;
  /** true = an AAC track must be present; false = none. */
  audio: boolean;
  /** Default 30. */
  fps?: number;
  /** Default 60. */
  keyframeInterval?: number;
  /** Default 0.05 s. */
  tolerance?: number;
}

export interface Mp4Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface Mp4Verdict {
  ok: boolean;
  checks: Mp4Check[];
  info: Mp4Info;
}

const SIZES: Record<Ratio, readonly (readonly [number, number])[]> = {
  '9:16': [
    [1080, 1920],
    [720, 1280],
  ],
  '16:9': [
    [1920, 1080],
    [1280, 720],
  ],
};

/** Check an inspected file against the export spec (plan §2.3, P12 acceptance). Pure. */
export function checkMp4(info: Mp4Info, exp: Mp4Expectation): Mp4Verdict {
  const fps = exp.fps ?? 30;
  const kfi = exp.keyframeInterval ?? 60;
  const tol = exp.tolerance ?? 0.05;
  const frames = Math.round(exp.duration * fps);
  const checks: Mp4Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });

  const moov = info.topLevel.indexOf('moov');
  const mdat = info.topLevel.indexOf('mdat');
  add(
    'faststart: ftyp → moov → mdat',
    info.topLevel[0] === 'ftyp' && moov > 0 && mdat > moov,
    info.topLevel.join(' → '),
  );
  const v = info.video;
  add('video track: avc1', !!v?.codec?.startsWith('avc1.'), v?.codec ?? 'no video track');
  if (v) {
    const sizeOk = SIZES[exp.ratio].some(([w, h]) => v.width === w && v.height === h);
    add(`dimensions (${exp.ratio})`, sizeOk, `${v.width}×${v.height}`);
    add(`frames = ${frames}`, v.frames === frames, `${v.frames} frames`);
    add(
      `duration ${exp.duration.toFixed(2)} s ±${tol}`,
      Math.abs(v.duration - exp.duration) <= tol && Math.abs(info.duration - exp.duration) <= tol,
      `video ${v.duration.toFixed(3)} s, file ${info.duration.toFixed(3)} s`,
    );
    const expectedKeys = Array.from({ length: Math.ceil(frames / kfi) }, (_, k) => k * kfi);
    const keysOk =
      v.keyframes.length === expectedKeys.length &&
      v.keyframes.every((k, idx) => k === expectedKeys[idx]);
    add(
      `keyframe every ${kfi}`,
      keysOk,
      `${v.keyframes.length} keyframes at ${v.keyframes.slice(0, 6).join(', ')}${v.keyframes.length > 6 ? ', …' : ''}`,
    );
    const c = v.colr;
    add(
      'colr: BT.709 limited range',
      !!c &&
        c.colourType === 'nclx' &&
        c.primaries === 1 &&
        c.transfer === 1 &&
        c.matrix === 1 &&
        !c.fullRange,
      c
        ? `${c.colourType} ${c.primaries}/${c.transfer}/${c.matrix} full=${c.fullRange}`
        : 'no colr box',
    );
  }
  const a = info.audio;
  if (exp.audio) {
    add(
      'audio: mp4a.40.2 48 kHz stereo',
      !!a && a.codec === 'mp4a.40.2' && a.sampleRate === 48_000 && a.channels === 2,
      a ? `${a.codec} ${a.sampleRate} Hz ${a.channels} ch` : 'no audio track',
    );
    if (a) {
      add(
        `audio duration ${exp.duration.toFixed(2)} s ±${tol}`,
        Math.abs(a.duration - exp.duration) <= tol,
        `${a.duration.toFixed(3)} s, ${a.packets} packets`,
      );
    }
  } else {
    add('no audio track', !a, a ? `${a.codec} present` : 'none');
  }
  return { ok: checks.every((c) => c.ok), checks, info };
}

/** `inspectMp4` + `checkMp4`. */
export async function verifyMp4(
  data: ArrayBuffer | Uint8Array,
  exp: Mp4Expectation,
): Promise<Mp4Verdict> {
  return checkMp4(await inspectMp4(data), exp);
}

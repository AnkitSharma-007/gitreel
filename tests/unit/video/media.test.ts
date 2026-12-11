/**
 * Audio demux, PNG-card timing, MP4 inspection and the pipeline's guards, in Node.
 * The real encode path (WebCodecs) is covered by the browser harness (`tests/export`).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { SCENE_REGISTRY, sceneModule } from '@/render';
import { DURATION, SCENES } from '@/render/timeline';
import { demuxAac, loadAudioTrack } from '@/video/audio-track';
import { encodeWrapped, nextDequeue, yieldToEventLoop } from '@/video/encode-pipeline';
import {
  checkMp4,
  inspectMp4,
  readBoxes,
  readBoxReport,
  type Mp4Expectation,
  type Mp4Info,
} from '@/video/mp4-inspect';
import { cardTimes } from '@/video/png-fallback';
import { ExportError } from '@/video/types';
import { fixtureStats } from '../render/helpers';

const AUDIO_DIR = path.join(process.cwd(), 'public', 'audio');
const music = (f: string) => {
  const b = readFileSync(path.join(AUDIO_DIR, f));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('audio-track', () => {
  it('demuxes the 28 s music: AAC 48 kHz stereo, priming packet kept, nothing past 28 s', async () => {
    const a = await demuxAac(music('music-28s.m4a'), DURATION.full);
    expect(a.decoderConfig.codec).toBe('mp4a.40.2');
    expect(a.decoderConfig.sampleRate).toBe(48_000);
    expect(a.decoderConfig.numberOfChannels).toBe(2);
    expect(a.packets[0]!.timestamp).toBeLessThan(0); // −1024/48000 s priming
    expect(a.packets.every((p) => p.timestamp < 28)).toBe(true);
    expect(a.packets.length).toBeGreaterThanOrEqual(1312);
    expect(a.packets.length).toBeLessThanOrEqual(1314);
  });

  it('cuts to the requested duration (16 s file)', async () => {
    const a = await demuxAac(music('music-16s.m4a'), DURATION['low-activity']);
    expect(a.packets.length).toBeGreaterThanOrEqual(750);
    expect(a.packets.length).toBeLessThanOrEqual(752);
    const short = await demuxAac(music('music-16s.m4a'), 1);
    expect(short.packets.every((p) => p.timestamp < 1)).toBe(true);
    expect(short.packets.length).toBeLessThan(50);
  });

  it('never throws from loadAudioTrack', async () => {
    const warn = vi.fn();
    expect(await loadAudioTrack(null, 28, warn)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    expect(await loadAudioTrack(new Uint8Array([1, 2, 3, 4]).buffer, 28, warn)).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]![0])).toMatch(/without music/);
  });
});

describe('cardTimes', () => {
  const hero = (id: Parameters<typeof sceneModule>[0]) => sceneModule(id, SCENE_REGISTRY).heroTime;

  it('full story: 7 hero frames + the finale card = 8, inside each scene', () => {
    const times = cardTimes('full', hero);
    expect(times).toHaveLength(8);
    expect(times.map((t) => t.key)).toEqual([
      '01-opener',
      '02-heatwave',
      '03-streak',
      '04-stack',
      '05-impact',
      '06-archetype',
      '07-finale',
      '08-card',
    ]);
    SCENES.full.forEach((s, i) => {
      expect(times[i]!.t).toBeGreaterThanOrEqual(s.start);
      expect(times[i]!.t).toBeLessThan(s.end);
    });
    expect(times[7]!.t).toBeCloseTo(28 - 1 / 30, 6);
  });

  it('low activity: 4 + 1 cards; hero times are clamped into the scene', () => {
    const times = cardTimes('low', () => 99);
    expect(times).toHaveLength(5);
    expect(times[1]!.sceneId).toBe('quiet');
    SCENES['low-activity'].forEach((s, i) => expect(times[i]!.t).toBeLessThan(s.end));
    expect(cardTimes('low', () => -5)[0]!.t).toBe(0);
  });
});

// ── MP4 inspection ────────────────────────────────────────────────────

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const size = 8 + payload.reduce((n, p) => n + p.byteLength, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const p of payload) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

function bytes(n: number, write?: (v: DataView) => void): Uint8Array {
  const b = new Uint8Array(n);
  write?.(new DataView(b.buffer));
  return b;
}

function syntheticMp4(order: string[]): Uint8Array {
  const avcC = box('avcC', new Uint8Array([1, 0x64, 0x00, 0x28]));
  const colr = box(
    'colr',
    new Uint8Array([0x6e, 0x63, 0x6c, 0x78]), // nclx
    bytes(7, (v) => {
      v.setUint16(0, 1);
      v.setUint16(2, 1);
      v.setUint16(4, 1);
      v.setUint8(6, 0);
    }),
  );
  const avc1 = box(
    'avc1',
    bytes(78, (v) => {
      v.setUint16(24, 1080);
      v.setUint16(26, 1920);
    }),
    avcC,
    colr,
  );
  const stsd = box(
    'stsd',
    bytes(8, (v) => v.setUint32(4, 1)),
    avc1,
  );
  const stsz = box(
    'stsz',
    bytes(12, (v) => v.setUint32(8, 840)),
  );
  const stss = box(
    'stss',
    bytes(8 + 14 * 4, (v) => {
      v.setUint32(4, 14);
      for (let k = 0; k < 14; k++) v.setUint32(8 + 4 * k, k * 60 + 1);
    }),
  );
  const stbl = box('stbl', stsd, stsz, stss);
  const minf = box('minf', stbl);
  const hdlr = box(
    'hdlr',
    bytes(12, (v) => v.setUint32(8, 0x76696465)),
  ); // 'vide'
  const mdhd = box(
    'mdhd',
    bytes(24, (v) => {
      v.setUint32(12, 15360);
      v.setUint32(16, 15360 * 28);
    }),
  );
  const mdia = box('mdia', mdhd, hdlr, minf);
  const parts: Record<string, Uint8Array> = {
    ftyp: box('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d])),
    moov: box('moov', box('trak', mdia)),
    mdat: box('mdat', new Uint8Array(16)),
  };
  const all = order.map((t) => parts[t]!);
  const out = new Uint8Array(all.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of all) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

describe('mp4-inspect box reader', () => {
  it('reads top-level order, avc1 size, colr, avcC, stsz and stss', () => {
    const file = syntheticMp4(['ftyp', 'moov', 'mdat']);
    expect(readBoxes(file).map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    const r = readBoxReport(file);
    expect(r.topLevel).toEqual(['ftyp', 'moov', 'mdat']);
    expect(r.tracks).toHaveLength(1);
    expect(r.tracks[0]).toMatchObject({
      handler: 'vide',
      timescale: 15360,
      mediaDuration: 28,
      sampleEntry: 'avc1',
      sampleCount: 840,
      width: 1080,
      height: 1920,
      colr: { colourType: 'nclx', primaries: 1, transfer: 1, matrix: 1, fullRange: false },
      avc: { profile: 0x64, compat: 0, level: 0x28 },
    });
    expect(r.tracks[0]!.syncSamples).toHaveLength(14);
  });

  it('stops at truncated boxes instead of throwing', () => {
    const file = syntheticMp4(['ftyp', 'moov', 'mdat']).slice(0, 30);
    expect(() => readBoxReport(file)).not.toThrow();
  });

  it('inspects the real music file with mediabunny (audio only)', async () => {
    const info = await inspectMp4(new Uint8Array(music('music-16s.m4a')));
    expect(info.topLevel[0]).toBe('ftyp');
    expect(info.video).toBeNull();
    expect(info.audio).toMatchObject({ codec: 'mp4a.40.2', sampleRate: 48_000, channels: 2 });
    expect(info.audio!.duration).toBeCloseTo(16, 1);
  });
});

describe('checkMp4', () => {
  const good: Mp4Info = {
    bytes: 1,
    topLevel: ['ftyp', 'moov', 'mdat'],
    duration: 28,
    video: {
      codec: 'avc1.640028',
      width: 1080,
      height: 1920,
      duration: 28,
      frames: 840,
      keyframes: Array.from({ length: 14 }, (_, k) => k * 60),
      colr: { colourType: 'nclx', primaries: 1, transfer: 1, matrix: 1, fullRange: false },
    },
    audio: { codec: 'mp4a.40.2', sampleRate: 48_000, channels: 2, duration: 28, packets: 1313 },
  };

  it('passes a spec file', () => {
    const v = checkMp4(good, { ratio: '9:16', duration: 28, audio: true });
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('fails each violated rule', () => {
    const failing = (
      info: Mp4Info,
      exp: Mp4Expectation = { ratio: '9:16', duration: 28, audio: true },
    ) =>
      checkMp4(info, exp)
        .checks.filter((c) => !c.ok)
        .map((c) => c.name);
    expect(failing({ ...good, topLevel: ['ftyp', 'mdat', 'moov'] })).toEqual([
      'faststart: ftyp → moov → mdat',
    ]);
    expect(failing(good, { ratio: '16:9', duration: 28, audio: true })).toEqual([
      'dimensions (16:9)',
    ]);
    expect(failing({ ...good, video: { ...good.video!, frames: 839 } })).toEqual(['frames = 840']);
    expect(failing({ ...good, video: { ...good.video!, keyframes: [0, 61] } })).toEqual([
      'keyframe every 60',
    ]);
    expect(failing({ ...good, video: { ...good.video!, colr: null } })).toEqual([
      'colr: BT.709 limited range',
    ]);
    expect(failing({ ...good, audio: { ...good.audio!, sampleRate: 44_100 } })).toEqual([
      'audio: mp4a.40.2 48 kHz stereo',
    ]);
    expect(failing(good, { ratio: '9:16', duration: 28, audio: false })).toEqual([
      'no audio track',
    ]);
    expect(failing({ ...good, duration: 28.2, video: { ...good.video!, duration: 28.2 } })).toEqual(
      ['duration 28.00 s ±0.05'],
    );
    expect(failing({ ...good, video: null })).toEqual(['video track: avc1']);
  });

  it('accepts the 720p rungs and the 16 s variant', () => {
    const low: Mp4Info = {
      ...good,
      duration: 16,
      video: {
        ...good.video!,
        width: 1280,
        height: 720,
        duration: 16,
        frames: 480,
        keyframes: [0, 60, 120, 180, 240, 300, 360, 420],
      },
      audio: null,
    };
    expect(checkMp4(low, { ratio: '16:9', duration: 16, audio: false }).ok).toBe(true);
  });
});

describe('encode-pipeline guards', () => {
  it('rejects with no-webcodecs where VideoEncoder is missing (Node)', async () => {
    const onProgress = vi.fn();
    const p = encodeWrapped(
      {
        stats: fixtureStats('fixture-polyglot'),
        tone: 'clean',
        ratio: '9:16',
        tier: 'C',
        withAudio: false,
        audio: null,
        fontsReady: false,
        avatar: null,
        desktop: true,
      },
      {
        scope: 'main',
        makeCanvas: () => {
          throw new Error('unused');
        },
        onProgress,
        signal: new AbortController().signal,
      },
    );
    await expect(p).rejects.toBeInstanceOf(ExportError);
    await expect(p).rejects.toMatchObject({ code: 'no-webcodecs' });
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({ phase: 'preparing', progress: 0, frames: 840, sceneCount: 7 }),
    );
  });

  it('yields to the event loop and waits for dequeue (with a poll fallback)', async () => {
    await expect(yieldToEventLoop()).resolves.toBeUndefined();
    const listeners = new Set<() => void>();
    const enc = {
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
    } as unknown as VideoEncoder;
    const viaEvent = nextDequeue(enc);
    for (const f of [...listeners]) f();
    await expect(viaEvent).resolves.toBeUndefined();
    expect(listeners.size).toBe(0);
    await expect(nextDequeue(enc)).resolves.toBeUndefined(); // 4 ms poll
    expect(listeners.size).toBe(0);
  });
});

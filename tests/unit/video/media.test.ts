/**
 * Audio demux, PNG-card timing and the MP4 spec checks, in Node.
 * The real encode path (WebCodecs) needs a browser and is checked manually on `/dev/export`.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { SCENE_REGISTRY, sceneModule } from '@/render';
import { DURATION, SCENES } from '@/render/timeline';
import { demuxAac } from '@/video/audio-track';
import { checkMp4, type Mp4Expectation, type Mp4Info } from '@/video/mp4-inspect';
import { cardTimes } from '@/video/png-fallback';

const AUDIO_DIR = path.join(process.cwd(), 'public', 'audio');
const music = (f: string) => {
  const b = readFileSync(path.join(AUDIO_DIR, f));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('audio-track', () => {
  it('cuts to the requested duration (16 s file)', async () => {
    const a = await demuxAac(music('music-16s.m4a'), DURATION['low-activity']);
    expect(a.packets.length).toBeGreaterThanOrEqual(750);
    expect(a.packets.length).toBeLessThanOrEqual(752);
    const short = await demuxAac(music('music-16s.m4a'), 1);
    expect(short.packets.every((p) => p.timestamp < 1)).toBe(true);
    expect(short.packets.length).toBeLessThan(50);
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
    expect(times[7]!.t).toBeCloseTo(35 - 1 / 30, 6);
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
});

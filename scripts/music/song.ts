/**
 * Renders the GitReel soundtrack: arrangement (from the timeline cues) → stems →
 * sidechain, sends, reverb/delay → loudness-targeted mix → master (glue compressor,
 * soft clip, true-peak limiter at the delivery loudness) → baked fade to silence.
 *
 * Pure and deterministic: same `{ variant, seed }` → bit-identical output.
 */
import { BAR, BEAT, DURATION, type TimelineVariant } from '../../src/render/timeline.ts';
import {
  type ChordSpan,
  chordAt,
  chordPlan,
  type Section,
  sectionAt,
  sections,
  songCues,
  STEP,
} from './arrangement.ts';
import {
  addMono,
  addStereo,
  applyGain,
  curve,
  dbToGain,
  expCurve,
  peak,
  samples,
  scale,
  SR,
  stereo,
  type Stereo,
} from './synth/core.ts';
import { compress, duck, keyEnvelope, limit, softClip } from './synth/dynamics.ts';
import { boom, clap, crash, DEFAULT_KICK, hat, kick, snare } from './synth/drums.ts';
import type { Adsr } from './synth/env.ts';
import { filterStereo } from './synth/filter.ts';
import { pingPongDelay, reverb } from './synth/fx.ts';
import {
  bassNote,
  bell,
  type PluckOptions,
  padNote,
  pluck,
  riser,
  subNote,
} from './synth/instruments.ts';
import { integratedLoudness, truePeakDb } from './synth/loudness.ts';
import { createRng, type Rng } from './synth/rng.ts';
import { ARPS, arpTones, bassMidi, MOTIFS, type Style, styleFor } from './theory.ts';

export interface SongOptions {
  variant: TimelineVariant;
  seed: number;
}

/** Mastering targets for the WAV (the ffmpeg `loudnorm` pass then only trims). */
export const MASTER = {
  lufs: -14,
  /**
   * Below the −1 dBTP delivery limit, leaving room for AAC overshoot on the big
   * impacts (measured up to ~1.7 dB at 128 kbps). `encode-audio.sh` still verifies the
   * encoded true peak and trims if needed.
   */
  ceilingDbtp: -2.5,
  /** Baked fade-out length at the very end, seconds. */
  fadeOut: 1.2,
} as const;

/**
 * Per-stem loudness targets (LUFS) used to balance the mix. `peak` stems are measured
 * over the peak section (everything playing); `whole` stems over the whole song
 * (silence is gated out of BS.1770 loudness, so this measures them while active).
 */
const TARGETS: Record<string, readonly [number, 'peak' | 'whole']> = {
  kick: [-19, 'peak'],
  bass: [-21, 'peak'],
  pad: [-23.5, 'peak'],
  clap: [-26, 'peak'],
  hats: [-29, 'peak'],
  arp: [-26.5, 'peak'],
  lead: [-24.5, 'peak'],
  snare: [-27, 'whole'],
  crash: [-29, 'whole'],
  boom: [-22, 'whole'],
  riser: [-26, 'whole'],
  ticks: [-33, 'whole'],
  reverb: [-27, 'whole'],
  delay: [-31, 'whole'],
};

export interface SongStats {
  style: string;
  key: string;
  seconds: number;
  lufs: number;
  truePeakDbtp: number;
  samplePeak: number;
  /** How far the limiter had to pull the loudest true peak down, dB. */
  limiterMaxReductionDb: number;
  /** Gain applied to each stem to reach its target, dB. */
  stemGainDb: Record<string, number>;
}

export interface Song {
  mix: Stereo;
  stats: SongStats;
  style: Style;
  plan: ChordSpan[];
  sections: Section[];
}

function mod(a: number, n: number): number {
  return ((a % n) + n) % n;
}

/** Steps (16ths) of `[start, end)`, as global times. */
function stepsOf(start: number, end: number): number[] {
  const out: number[] = [];
  const n = Math.round((end - start) / STEP);
  for (let k = 0; k < n; k++) out.push(start + k * STEP);
  return out;
}

export function renderSong(opts: SongOptions): Song {
  const { variant, seed } = opts;
  const D = DURATION[variant];
  const N = samples(D);
  const cues = songCues(variant);
  const secs = sections(variant);
  const style = styleFor(seed);
  const plan = chordPlan(style, variant);
  const root = createRng(seed);
  let salt = 1;
  const r = (): Rng => root.fork(salt++);

  const stepInBar = (t: number): number => mod(Math.round((t - cues.drop) / STEP), 16);
  const at = (t: number): number => samples(t);

  const stems: Record<string, Stereo> = {};
  for (const k of Object.keys(TARGETS)) if (k !== 'reverb' && k !== 'delay') stems[k] = stereo(N);
  const S = (k: string): Stereo => stems[k] as Stereo;

  const kickOpts = { ...DEFAULT_KICK, tune: style.kickTune };
  const playKick = (t: number, vel = 1): void =>
    addMono(S('kick'), kick(r(), kickOpts), at(t), vel);
  const playCrash = (t: number, vel: number): void => addStereo(S('crash'), crash(r()), at(t), vel);
  const playSnare = (t: number, vel: number, pitch = 1, len = 0.22): void =>
    addMono(S('snare'), snare(r(), pitch, len), at(t), vel, 0.05);
  const fill = (end: number): void => {
    [0.35, 0.5, 0.65, 0.85].forEach((v, k) => playSnare(end - BEAT + k * STEP, v, 1 + k * 0.04));
  };

  const build = secs.find((s) => s.kind === 'build') as Section;
  const peakSec = secs.find((s) => s.kind === 'peak') as Section;
  const arpStart = cues.arp ?? cues.hit;
  /** Length of the build's "still grooving" first part (kick, clap, offbeat bass). */
  const buildGroove = (build.end - build.start) / 2;

  // ── Drums ──────────────────────────────────────────────────────────
  for (const sec of secs) {
    for (const t of stepsOf(sec.start, sec.end)) {
      const st = stepInBar(t);
      const q = st % 4;
      const groovy = sec.kind === 'drop' || sec.kind === 'groove' || sec.kind === 'peak';
      const inBuildGroove = sec.kind === 'build' && t < sec.start + buildGroove;
      if ((groovy || inBuildGroove) && q === 0) playKick(t);
      if ((groovy || inBuildGroove) && (st === 4 || st === 12)) {
        addMono(S('clap'), clap(r()), at(t), 1, 0);
      }
      if (groovy && q === 2) {
        addMono(S('hats'), hat(r(), 0.11, 7500), at(t), sec.kind === 'peak' ? 0.62 : 0.55, 0.1);
      }
      if ((sec.kind === 'groove' || sec.kind === 'peak') && q !== 2) {
        const v = q === 0 ? 0.2 : q === 1 ? 0.3 : 0.42;
        addMono(S('hats'), hat(r(), 0.028, 8500), at(t), v, q === 1 ? -0.25 : 0.25);
      }
      if (sec.kind === 'drop' && q === 3) {
        addMono(S('hats'), hat(r(), 0.03, 9000), at(t), 0.26, -0.2);
      }
      if (inBuildGroove && q !== 0) {
        const u = (t - sec.start) / buildGroove;
        addMono(S('hats'), hat(r(), 0.025, 9000), at(t), 0.2 + 0.2 * u, q === 2 ? 0.2 : -0.2);
      }
    }
  }
  // Fills into the groove and into the outro.
  if (cues.groove !== undefined) fill(cues.groove);
  fill(cues.outro);
  // Build: snare roll 8ths → 16ths → 32nds, then a 16th of silence before the hit.
  {
    const L = build.end - build.start;
    const rollEnd = build.end - STEP;
    let t = build.start;
    while (t < rollEnd - 1e-9) {
      const u = (t - build.start) / L;
      const rate = u < 0.5 ? STEP * 2 : u < 0.75 ? STEP : STEP / 2;
      playSnare(t, 0.22 + 0.78 * Math.pow(u, 1.4), 1 + 0.45 * u, rate < STEP ? 0.12 : 0.2);
      t += rate;
    }
  }
  // Crashes and impacts on the big cues.
  playCrash(cues.drop, 1);
  if (cues.skylineReveal !== undefined) playCrash(cues.skylineReveal, 0.45);
  if (cues.groove !== undefined) playCrash(cues.groove, 0.7);
  if (cues.arp !== undefined) playCrash(cues.arp, 0.4);
  playCrash(cues.hit, 1);
  if (peakSec.end - peakSec.start > BAR) playCrash(cues.hit + BAR, 0.45);
  playCrash(cues.outro, 0.75);
  playKick(cues.outro);
  addStereo(S('boom'), boom(r()), at(cues.drop), 0.6);
  addStereo(S('boom'), boom(r()), at(cues.hit), 1);

  // ── Intro FX: typing bells, counter ticks, landing, riser ─────────
  {
    const introChord = chordAt(plan, 0);
    const top = [...introChord.chord.tones].sort((a, b) => a - b).slice(-3);
    top.forEach((o, k) =>
      addMono(
        S('lead'),
        bell(style.tonic + 12 + o, 1.4, 0.4),
        at(cues.handleTypeOn + k * STEP),
        0.35,
        -0.3 + 0.3 * k,
      ),
    );
    for (const t of stepsOf(cues.counterStart, cues.counterLand)) {
      const u = (t - cues.counterStart) / (cues.counterLand - cues.counterStart);
      addMono(
        S('ticks'),
        hat(r(), 0.012, 9500),
        at(t),
        0.65 - 0.35 * u,
        t % (2 * STEP) === 0 ? 0.3 : -0.3,
      );
    }
    playKick(cues.counterLand, 0.35);
    for (const o of [12, 19])
      addMono(S('lead'), bell(style.tonic + o, 1.6, 0.5), at(cues.counterLand), 0.5);
    addStereo(
      S('riser'),
      riser(r(), cues.drop - cues.counterStart - 0.03, style.tonic - 12, 0.05),
      at(cues.counterStart),
    );
    addStereo(
      S('riser'),
      riser(r(), build.end - build.start - 0.06, style.tonic - 12, 0.05),
      at(build.start),
      1.2,
    );
  }

  // ── Bass ──────────────────────────────────────────────────────────
  for (const sec of secs) {
    if (sec.kind === 'intro') continue;
    if (sec.kind === 'outro') {
      const c = chordAt(plan, sec.start);
      addMono(
        S('bass'),
        subNote(bassMidi(style.tonic, c.chord), sec.end - sec.start, 0.6),
        at(sec.start),
        0.6,
      );
      continue;
    }
    for (const t of stepsOf(sec.start, sec.end)) {
      const q = stepInBar(t) % 4;
      const midi = bassMidi(style.tonic, chordAt(plan, t).chord);
      if (sec.kind === 'drop' && q === 2) {
        addMono(
          S('bass'),
          bassNote(r(), midi, 0.19, { cutoff: 300, envAmount: 1500, sub: 0.9 }),
          at(t),
        );
      } else if ((sec.kind === 'groove' || sec.kind === 'peak') && q !== 0) {
        const up = q === 3 ? 12 : 0;
        const o = { cutoff: 260, envAmount: sec.kind === 'peak' ? 1300 : 1000, sub: 0.9 };
        addMono(S('bass'), bassNote(r(), midi + up, 0.1, o), at(t), q === 3 ? 0.8 : 1);
      } else if (sec.kind === 'build') {
        const grooving = t < sec.start + buildGroove;
        const stopAt = sec.end - BEAT;
        if (grooving && q === 2) {
          addMono(
            S('bass'),
            bassNote(r(), midi, 0.19, { cutoff: 300, envAmount: 1200, sub: 0.9 }),
            at(t),
          );
        } else if (!grooving && t < stopAt && q % 2 === 0) {
          const u = (t - sec.start) / (sec.end - sec.start);
          const o = { cutoff: 250 + 900 * u, envAmount: 800, sub: 0.8 };
          addMono(S('bass'), bassNote(r(), midi, 0.2, o), at(t), 0.9);
        }
      }
    }
  }

  // ── Pad ───────────────────────────────────────────────────────────
  for (const span of plan) {
    const len = span.end - span.start;
    let env: Adsr = { a: 0.015, d: 0.6, s: 0.8, r: 0.35 };
    let gate = len;
    let level = 1;
    if (span.section === 'intro') {
      env = { a: span.start === 0 ? 1.4 : 0.3, d: 0, s: 1, r: 0.5 };
      level = 0.9;
    } else if (span.section === 'outro') {
      env = { a: 0.01, d: 1.2, s: 0.7, r: 1.4 };
      gate = Math.max(0.2, len - env.r);
    } else if (span.section === 'groove') level = 0.8;
    else if (span.section === 'build') level = 0.85;
    for (const o of span.chord.tones) {
      addStereo(
        S('pad'),
        padNote(r(), style.tonic + o, gate, env, style.padDetune),
        at(span.start),
        level,
      );
    }
  }
  {
    const pts: [number, number][] = [
      [0, 320],
      [cues.drop - 0.05, 2600],
      [cues.drop, 4200],
    ];
    if (cues.groove !== undefined) pts.push([cues.groove - 0.01, 4200], [cues.groove, 2600]);
    if (cues.arp !== undefined) pts.push([cues.arp, 3200]);
    pts.push([build.start, cues.arp !== undefined ? 3200 : 4200]);
    pts.push([build.end - 0.15, 9000], [cues.hit, 5500], [cues.outro, 5500], [D, 700]);
    // Stable sort: equal times keep insertion order (a step change).
    pts.sort((a, b) => a[0] - b[0]);
    filterStereo(S('pad'), 'high', () => 150, 0);
    filterStereo(S('pad'), 'low', expCurve(pts), 0.2);
  }

  // ── Arp ───────────────────────────────────────────────────────────
  {
    const pattern = ARPS[style.arp];
    const fadeIn = curve([
      [arpStart, 0.6],
      [arpStart + BAR, 1],
    ]);
    for (const t of stepsOf(arpStart, cues.outro)) {
      const sec = sectionAt(secs, t);
      const st = stepInBar(t);
      const tones = arpTones(style.tonic, chordAt(plan, t).chord);
      const midi = tones[mod(pattern[st] as number, tones.length)] as number;
      let o: PluckOptions = { cutoff: 700, envAmount: 2600, resonance: 0.45, decay: 0.16 };
      if (sec.kind === 'build') {
        const u = (t - sec.start) / (sec.end - sec.start);
        o = { cutoff: 700 + 2800 * u, envAmount: 2600 + 1500 * u, resonance: 0.5, decay: 0.16 };
      } else if (sec.kind === 'peak') {
        o = { cutoff: 1400, envAmount: 3600, resonance: 0.45, decay: 0.18 };
      }
      const vel = (st % 4 === 0 ? 1 : 0.75) * fadeIn(t);
      addMono(S('arp'), pluck(r(), midi, 0.09, o), at(t), vel, st % 2 === 0 ? -0.15 : 0.15);
    }
  }

  // ── Lead (FM bells) ───────────────────────────────────────────────
  {
    const motif = MOTIFS[variant === 'full' ? style.lead.full : style.lead.low];
    motif.forEach(([beat, off, dur], k) => {
      const t = cues.hit + beat * BEAT;
      if (t >= cues.outro) return;
      addMono(
        S('lead'),
        bell(style.tonic + 12 + off, dur * BEAT + 1.2, style.bellBrightness),
        at(t),
        k === 0 ? 1 : 0.85,
        0.1,
      );
    });
    if (cues.roastLine !== undefined) {
      const c = chordAt(plan, cues.roastLine).chord;
      const top = Math.max(...c.tones);
      addMono(S('lead'), bell(style.tonic + 12 + top, 1.8, 0.45), at(cues.roastLine), 0.5, 0.25);
    }
    [3, 7, 14].forEach((o, k) =>
      addMono(
        S('lead'),
        bell(style.tonic + 12 + o, 2.4, 0.45),
        at(cues.outro + k * BEAT),
        0.7 - 0.1 * k,
        -0.3 + 0.3 * k,
      ),
    );
    addMono(
      S('lead'),
      bell(style.tonic + 24, D - cues.watermark, 0.35),
      at(cues.watermark),
      0.6,
      0.2,
    );
  }

  // ── Sidechain, gaps, gains ─────────────────────────────────────────
  const key = keyEnvelope(S('kick'), 0.0005, 0.11);
  duck(S('bass'), key, 0.9);
  duck(S('pad'), key, 0.5);
  duck(S('arp'), key, 0.35);
  duck(S('lead'), key, 0.15);
  // A 16th of near-silence before the hit (and a short dip before the drop) so both land
  // on a clean transient.
  const gap = curve([
    [cues.drop - 0.05, 1],
    [cues.drop - 0.03, 0.35],
    [cues.drop - 0.001, 0.35],
    [cues.drop, 1],
    [cues.hit - STEP - 0.01, 1],
    [cues.hit - STEP, 0.08],
    [cues.hit - 0.001, 0.08],
    [cues.hit, 1],
  ]);
  for (const k of ['pad', 'arp', 'bass', 'lead', 'riser']) applyGain(S(k), (i) => gap(i / SR));

  const stemGainDb: Record<string, number> = {};
  const levelTo = (name: string, buf: Stereo): void => {
    const [target, where] = TARGETS[name] as readonly [number, 'peak' | 'whole'];
    const measured =
      where === 'peak'
        ? integratedLoudness(buf, peakSec.start, peakSec.end)
        : integratedLoudness(buf);
    if (!Number.isFinite(measured)) return;
    const g = target - measured;
    stemGainDb[name] = Math.round(g * 100) / 100;
    scale(buf, dbToGain(g));
  };
  for (const [name, buf] of Object.entries(stems)) levelTo(name, buf);

  // ── Sends: ping-pong delay (dotted 8th) and reverb ─────────────────
  const delaySend = stereo(N);
  addStereo(delaySend, S('arp'), 0, 0.3);
  addStereo(delaySend, S('lead'), 0, 0.22);
  const dly = pingPongDelay(delaySend, { time: 3 * STEP, feedback: 0.38, tone: 3500 });
  levelTo('delay', dly);
  duck(dly, key, 0.25);

  const revSend = stereo(N);
  const sends: Record<string, number> = {
    pad: 0.22,
    clap: 0.22,
    snare: 0.18,
    lead: 0.35,
    arp: 0.12,
    crash: 0.08,
    boom: 0.12,
    riser: 0.18,
    ticks: 0.2,
  };
  for (const [k, g] of Object.entries(sends)) addStereo(revSend, S(k), 0, g);
  addStereo(revSend, dly, 0, 0.25);
  const rev = reverb(revSend, { room: 0.82, damp: 0.45, predelay: 0.02, lowCut: 250 });
  levelTo('reverb', rev);
  duck(rev, key, 0.3);

  // ── Mix + master ───────────────────────────────────────────────────
  const mix = stereo(N);
  for (const buf of Object.values(stems)) addStereo(mix, buf);
  addStereo(mix, dly);
  addStereo(mix, rev);

  scale(mix, dbToGain(-17 - integratedLoudness(mix)));
  compress(mix, {
    thresholdDb: -9,
    ratio: 2.5,
    kneeDb: 6,
    attack: 0.008,
    release: 0.2,
    makeupDb: 0,
  });
  softClip(mix, 0.9);

  // Iterate gain → limiter → measure until the limited mix sits on the target loudness.
  let gainDb = MASTER.lufs - integratedLoudness(mix);
  let out = mix;
  let reduction = 0;
  for (let iter = 0; iter < 4; iter++) {
    const c = { l: mix.l.slice(), r: mix.r.slice() };
    scale(c, dbToGain(gainDb));
    reduction = Math.max(0, truePeakDb(c) - MASTER.ceilingDbtp);
    limit(c, MASTER.ceilingDbtp);
    const err = MASTER.lufs - integratedLoudness(c);
    out = c;
    if (Math.abs(err) < 0.05) break;
    gainDb += err;
  }

  // Baked ending: raised-cosine fade to exact silence at D; 4 ms fade-in at 0.
  const fadeStart = D - MASTER.fadeOut;
  applyGain(out, (i) => {
    const t = i / SR;
    if (t < 0.004) return t / 0.004;
    if (t <= fadeStart) return 1;
    const u = Math.min(1, (t - fadeStart) / MASTER.fadeOut);
    return 0.5 + 0.5 * Math.cos(Math.PI * u);
  });
  out.l[N - 1] = 0;
  out.r[N - 1] = 0;

  const stats: SongStats = {
    style: style.name,
    key: style.key,
    seconds: N / SR,
    lufs: round2(integratedLoudness(out)),
    truePeakDbtp: round2(truePeakDb(out)),
    samplePeak: round2(peak(out)),
    limiterMaxReductionDb: round2(reduction),
    stemGainDb,
  };
  return { mix: out, stats, style, plan, sections: secs };
}

function round2(x: number): number {
  return Math.round(x * 100) / 100;
}

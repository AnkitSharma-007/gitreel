/**
 * Song structure derived from the story timeline (`src/render/timeline.ts`): section
 * boundaries come straight from `CUES` / `LOW_ACTIVITY_CUES`, so the music cannot
 * drift from the visuals. The bar grid is anchored on the drop: every section
 * boundary after the intro lands on `drop + k·BAR`.
 */
import {
  BAR,
  BEAT,
  CUES,
  CUES_BY_VARIANT,
  DURATION,
  type TimelineVariant,
} from '../../src/render/timeline.ts';
import { CHORDS, type Chord, type ChordName, type SectionKind, type Style } from './theory.ts';

export interface Section {
  kind: SectionKind;
  /** Seconds. */
  start: number;
  end: number;
}

export interface ChordSpan {
  name: ChordName;
  chord: Chord;
  start: number;
  end: number;
  section: SectionKind;
}

/** A sixteenth note, seconds (0.125 at 120 BPM = exactly 6000 samples at 48 kHz). */
export const STEP = BEAT / 4;

/** Cue times the arrangement uses, per variant. */
export interface SongCues {
  drop: number;
  hit: number;
  outro: number;
  end: number;
  handleTypeOn: number;
  counterStart: number;
  counterLand: number;
  watermark: number;
  /** Full track only. */
  groove?: number;
  arp?: number;
  build?: number;
  skylineReveal?: number;
  roastLine?: number;
}

export function songCues(variant: TimelineVariant): SongCues {
  const c = CUES_BY_VARIANT[variant];
  const base: SongCues = {
    drop: c.drop,
    hit: c.hit,
    outro: c.outro,
    end: c.end,
    handleTypeOn: c.handleTypeOn,
    counterStart: c.counterStart,
    counterLand: c.counterLand,
    watermark: c.watermark,
  };
  if (variant === 'full') {
    return {
      ...base,
      groove: CUES.groove,
      arp: CUES.arp,
      build: CUES.build,
      skylineReveal: CUES.skylineReveal,
      roastLine: CUES.roastLine,
    };
  }
  return base;
}

/**
 * Sections per variant:
 * - full (28 s): intro 0–drop, drop–groove, groove–build (arp enters at `arp`),
 *   build–hit, peak hit–outro, outro–end;
 * - low-activity (16 s): intro, drop, a one-bar build ending on the hit, peak, outro.
 */
export function sections(variant: TimelineVariant): Section[] {
  const c = songCues(variant);
  const list: Section[] =
    variant === 'full'
      ? [
          { kind: 'intro', start: 0, end: c.drop },
          { kind: 'drop', start: c.drop, end: c.groove as number },
          { kind: 'groove', start: c.groove as number, end: c.build as number },
          { kind: 'build', start: c.build as number, end: c.hit },
          { kind: 'peak', start: c.hit, end: c.outro },
          { kind: 'outro', start: c.outro, end: c.end },
        ]
      : [
          { kind: 'intro', start: 0, end: c.drop },
          { kind: 'drop', start: c.drop, end: c.hit - BAR },
          { kind: 'build', start: c.hit - BAR, end: c.hit },
          { kind: 'peak', start: c.hit, end: c.outro },
          { kind: 'outro', start: c.outro, end: c.end },
        ];
  if (list[list.length - 1]?.end !== DURATION[variant]) {
    throw new Error(`sections(${variant}) do not end at ${DURATION[variant]} s`);
  }
  for (const s of list.slice(1)) {
    const k = (s.start - c.drop) / BAR;
    if (s.kind !== 'outro' && Math.abs(k - Math.round(k)) > 1e-9) {
      throw new Error(`section ${s.kind} at ${s.start} s is off the bar grid anchored on the drop`);
    }
  }
  return list;
}

/** Bars (relative to the drop) → seconds. Negative bars are the intro pickup. */
export function barTime(variant: TimelineVariant, bar: number): number {
  return songCues(variant).drop + bar * BAR;
}

/** Expands a style's chord runs into timed chord spans covering the whole song. */
export function chordPlan(style: Style, variant: TimelineVariant): ChordSpan[] {
  const map = variant === 'full' ? style.full : style.low;
  const spans: ChordSpan[] = [];
  for (const s of sections(variant)) {
    const run = map[s.kind];
    if (!run) throw new Error(`style ${style.name} has no chords for ${variant}/${s.kind}`);
    const bars = run.reduce((n, [, b]) => n + b, 0);
    const want = (s.end - s.start) / BAR;
    if (Math.abs(bars - want) > 1e-9) {
      throw new Error(
        `style ${style.name} ${variant}/${s.kind}: ${bars} bars of chords, need ${want}`,
      );
    }
    let t = s.start;
    for (const [name, b] of run) {
      const end = t + b * BAR;
      spans.push({ name, chord: CHORDS[name], start: t, end, section: s.kind });
      t = end;
    }
  }
  return spans;
}

/** The chord sounding at `t` (the last span for `t ≥ end`). */
export function chordAt(plan: readonly ChordSpan[], t: number): ChordSpan {
  for (const s of plan) if (t < s.end - 1e-9) return s;
  return plan[plan.length - 1] as ChordSpan;
}

export function sectionAt(list: readonly Section[], t: number): Section {
  for (const s of list) if (t < s.end - 1e-9) return s;
  return list[list.length - 1] as Section;
}

/** Instruments per section, shared by the renderer and the generated cue sheet. */
export const INSTRUMENTS: Record<SectionKind, string> = {
  intro: 'pad (filter opening), typing bells, counter ticks, noise + saw riser',
  drop: 'kick, clap, open hats, offbeat bass, full pad, crash',
  groove: 'kick, clap, 16th hats, rolling bass, pad, pluck arp (from the arp cue)',
  build: 'snare roll 8ths→16ths→32nds, riser, pad + arp filter sweep, kick drops out, gap',
  peak: 'impact boom + crash, kick, clap, hats, rolling bass, pad, arp, FM-bell lead',
  outro: 'final chord, crash, sub, bells, reverb/delay tail fading to silence',
};

/**
 * Harmony and per-seed styles. All pitches are semitone offsets from the tonic of a
 * minor key, so every style can be transposed without re-voicing.
 *
 * Seeds 1–3 map to three hand-written styles (each with a different progression,
 * arpeggio, lead motif and timbre). Higher seeds reuse those styles but also pick the
 * key and some patterns with the seeded PRNG, so any seed still sounds intentional.
 */
import { createRng } from './synth/rng.ts';

export interface Chord {
  /** Bass note (offset from tonic; placed in the bass register by `bassMidi`). */
  bass: number;
  /** Upper-structure voicing for pad/arp (offsets from the tonic, near the tonic octave). */
  tones: readonly number[];
}

/** Chord vocabulary in a minor key. Voicings are rootless or open, for a lush pad. */
export const CHORDS = {
  /** i9: 5, 9, b3, b7 over the root. */
  i9: { bass: 0, tones: [-5, 2, 3, 10] },
  /** i(add9) closing voicing. */
  iAdd9: { bass: 0, tones: [0, 3, 7, 14] },
  /** iv9 (Fm9 in C minor): b3, 5, b7, 9. */
  iv9: { bass: 5, tones: [-4, 0, 3, 7] },
  /** v7 (Gm7 in C minor). */
  v7: { bass: 7, tones: [-5, -2, 2, 5] },
  /** V7sus4 (G7sus4 in C minor). */
  Vsus: { bass: 7, tones: [-5, 0, 2, 5] },
  /** V7 with the raised leading tone (G7 in C minor). */
  V7: { bass: 7, tones: [-5, -1, 2, 5] },
  /** bVImaj9 (Abmaj9 in C minor): 3, 5, maj7, 9. */
  VImaj9: { bass: -4, tones: [0, 3, 7, 10] },
  /** bIIImaj9 (Ebmaj9 in C minor): 5, maj7, 9, 3. */
  IIImaj9: { bass: 3, tones: [-2, 2, 5, 7] },
  /** bVII6/9 (Bb6/9 in C minor): 3, 5, 6, 9. */
  VII69: { bass: -2, tones: [2, 5, 7, 12] },
} as const satisfies Record<string, Chord>;

export type ChordName = keyof typeof CHORDS;

export type SectionKind = 'intro' | 'drop' | 'groove' | 'build' | 'peak' | 'outro';

/** `[chord, bars]` entries; a section's entries must add up to its length in bars. */
export type ChordRun = readonly (readonly [ChordName, number])[];

export type SectionChords = Partial<Record<SectionKind, ChordRun>>;

/** A lead note: `[beat from section start, offset from tonic + 12, length in beats]`. */
export type Motif = readonly (readonly [number, number, number])[];

export const MOTIFS = {
  /** Rising answer phrase. */
  rise: [
    [0, 7, 1.5],
    [1.5, 10, 0.5],
    [2, 12, 1],
    [3, 14, 1],
    [4, 15, 1.5],
    [5.5, 12, 0.5],
    [6, 14, 1],
    [7, 12, 1],
  ],
  /** Falling hook, then a climb. */
  hook: [
    [0, 12, 0.5],
    [0.5, 10, 0.5],
    [1, 7, 1],
    [2, 3, 0.5],
    [2.5, 5, 0.5],
    [3, 7, 1],
    [4, 10, 1],
    [5, 12, 1],
    [6, 14, 1.5],
    [7.5, 12, 0.5],
  ],
  /** Slow arch (fits sustained bVII / bVI under bar 2). */
  arch: [
    [0, 3, 1],
    [1, 7, 1],
    [2, 10, 1],
    [3, 14, 1],
    [4, 12, 2],
    [6, 10, 1],
    [7, 7, 1],
  ],
} as const satisfies Record<string, Motif>;

export type MotifName = keyof typeof MOTIFS;

/** Arp patterns: 16 steps per bar, indices into the chord tones extended by an octave. */
export const ARPS = {
  upDown: [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 5, 4, 3],
  braid: [0, 2, 1, 3, 2, 4, 3, 5, 4, 2, 3, 1, 2, 0, 1, 3],
  stair: [0, 1, 2, 4, 1, 2, 4, 5, 2, 4, 5, 6, 4, 5, 6, 7],
} as const satisfies Record<string, readonly number[]>;

export type ArpName = keyof typeof ARPS;

export interface Style {
  name: string;
  /** Tonic as a MIDI note in the pad register (57 = A3 … 62 = D4). */
  tonic: number;
  /** Key label for the cue sheet. */
  key: string;
  full: SectionChords;
  low: SectionChords;
  arp: ArpName;
  lead: { full: MotifName; low: MotifName };
  /** Kick body pitch, Hz. */
  kickTune: number;
  /** Pad detune in cents. */
  padDetune: number;
  /** Bell brightness 0..1. */
  bellBrightness: number;
}

const STYLES: readonly Style[] = [
  {
    name: 'Afterglow',
    tonic: 60,
    key: 'C minor',
    full: {
      intro: [
        ['VImaj9', 1],
        ['iv9', 1],
        ['VII69', 0.5],
      ],
      drop: [
        ['i9', 1],
        ['VImaj9', 1],
        ['IIImaj9', 1],
        ['VII69', 1],
      ],
      groove: [
        ['i9', 1],
        ['VImaj9', 1],
        ['IIImaj9', 1],
        ['VII69', 1],
        ['VImaj9', 1],
      ],
      build: [
        ['iv9', 1],
        ['VImaj9', 1],
        ['Vsus', 0.5],
        ['V7', 0.5],
      ],
      peak: [
        ['i9', 1],
        ['VImaj9', 0.5],
        ['VII69', 0.5],
      ],
      outro: [['iAdd9', 1]],
    },
    low: {
      intro: [
        ['VImaj9', 1],
        ['VII69', 0.5],
      ],
      drop: [
        ['iv9', 1],
        ['VImaj9', 1],
      ],
      build: [
        ['Vsus', 0.5],
        ['V7', 0.5],
      ],
      peak: [
        ['i9', 1],
        ['VII69', 1],
      ],
      outro: [['iAdd9', 1.5]],
    },
    arp: 'upDown',
    lead: { full: 'rise', low: 'arch' },
    kickTune: 47,
    padDetune: 9,
    bellBrightness: 0.6,
  },
  {
    name: 'Night Drive',
    tonic: 57,
    key: 'A minor',
    full: {
      intro: [
        ['iv9', 1],
        ['VImaj9', 1],
        ['Vsus', 0.5],
      ],
      drop: [
        ['i9', 1],
        ['v7', 1],
        ['VImaj9', 1],
        ['VII69', 1],
      ],
      groove: [
        ['i9', 1],
        ['v7', 1],
        ['VImaj9', 1],
        ['iv9', 1],
        ['v7', 1],
      ],
      build: [
        ['iv9', 1],
        ['VImaj9', 1],
        ['VII69', 1],
      ],
      peak: [
        ['i9', 1],
        ['iv9', 0.5],
        ['VII69', 0.5],
      ],
      outro: [['iAdd9', 1]],
    },
    low: {
      intro: [
        ['iv9', 1],
        ['Vsus', 0.5],
      ],
      drop: [
        ['VImaj9', 1],
        ['v7', 1],
      ],
      build: [['VII69', 1]],
      peak: [
        ['i9', 1],
        ['iv9', 1],
      ],
      outro: [['iAdd9', 1.5]],
    },
    arp: 'braid',
    lead: { full: 'hook', low: 'rise' },
    kickTune: 45,
    padDetune: 12,
    bellBrightness: 0.5,
  },
  {
    name: 'Skyline',
    tonic: 62,
    key: 'D minor',
    full: {
      intro: [
        ['IIImaj9', 1],
        ['VImaj9', 1],
        ['VII69', 0.5],
      ],
      drop: [
        ['VImaj9', 1],
        ['VII69', 1],
        ['i9', 1],
        ['v7', 1],
      ],
      groove: [
        ['VImaj9', 1],
        ['VII69', 1],
        ['i9', 1],
        ['v7', 1],
        ['VII69', 1],
      ],
      build: [
        ['VImaj9', 1],
        ['iv9', 1],
        ['Vsus', 0.5],
        ['V7', 0.5],
      ],
      peak: [
        ['i9', 1],
        ['VImaj9', 0.5],
        ['VII69', 0.5],
      ],
      outro: [['iAdd9', 1]],
    },
    low: {
      intro: [
        ['IIImaj9', 1],
        ['VII69', 0.5],
      ],
      drop: [
        ['iv9', 1],
        ['v7', 1],
      ],
      build: [
        ['VImaj9', 0.5],
        ['VII69', 0.5],
      ],
      peak: [
        ['i9', 1],
        ['VImaj9', 1],
      ],
      outro: [['iAdd9', 1.5]],
    },
    arp: 'stair',
    lead: { full: 'hook', low: 'arch' },
    kickTune: 49,
    padDetune: 8,
    bellBrightness: 0.7,
  },
];

const KEYS: readonly (readonly [number, string])[] = [
  [57, 'A minor'],
  [58, 'B♭ minor'],
  [59, 'B minor'],
  [60, 'C minor'],
  [61, 'C♯ minor'],
  [62, 'D minor'],
];

/** The style for a seed. Seeds 1–3 are the curated styles as written. */
export function styleFor(seed: number): Style {
  const s = Math.max(1, Math.floor(seed));
  const base = STYLES[(s - 1) % STYLES.length] as Style;
  if (s <= STYLES.length) return base;
  const rng = createRng(s).fork(0x5717e);
  const [tonic, key] = rng.pick(KEYS);
  const arps = Object.keys(ARPS) as ArpName[];
  return { ...base, name: `${base.name} #${s}`, tonic, key, arp: rng.pick(arps) };
}

/** Bass register: the chord's bass note placed in [A1, G♯2] (MIDI 33–44). */
export function bassMidi(tonic: number, chord: Chord): number {
  let m = tonic - 24 + chord.bass;
  while (m < 33) m += 12;
  while (m > 44) m -= 12;
  return m;
}

/** Chord tones for the arp: the voicing an octave up, then another octave. */
export function arpTones(tonic: number, chord: Chord): number[] {
  const up = [...chord.tones].sort((a, b) => a - b).map((o) => tonic + 12 + o);
  return [...up, ...up.map((m) => m + 12)];
}

export const STYLE_COUNT = STYLES.length;

const NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
const LABELS: Record<ChordName, readonly [number, string]> = {
  i9: [0, 'm9'],
  iAdd9: [0, 'm(add9)'],
  iv9: [5, 'm9'],
  v7: [7, 'm7'],
  Vsus: [7, '7sus4'],
  V7: [7, '7'],
  VImaj9: [8, 'maj9'],
  IIImaj9: [3, 'maj9'],
  VII69: [10, '6/9'],
};

/** Roman numeral plus the concrete chord in the style's key, e.g. `i9 (Cm9)`. */
export function chordLabel(tonic: number, name: ChordName): string {
  const [off, suffix] = LABELS[name];
  return `${name} (${NOTE_NAMES[(((tonic + off) % 12) + 12) % 12]}${suffix})`;
}

// Codec ladder from IMPLEMENTATION_PLAN §2.3 (9:16 only for the spike).
import { type RungAttempt } from './types';

export interface Rung {
  rung: number;
  codec: string;
  width: number;
  height: number;
  bitrate: number;
}

export const RUNGS: readonly Rung[] = [
  { rung: 1, codec: 'avc1.640028', width: 1080, height: 1920, bitrate: 10_000_000 },
  { rung: 2, codec: 'avc1.4D4028', width: 1080, height: 1920, bitrate: 10_000_000 },
  { rung: 3, codec: 'avc1.42E028', width: 1080, height: 1920, bitrate: 10_000_000 },
  { rung: 4, codec: 'avc1.64001F', width: 720, height: 1280, bitrate: 5_000_000 },
  { rung: 5, codec: 'avc1.4D401F', width: 720, height: 1280, bitrate: 5_000_000 },
  { rung: 6, codec: 'avc1.42E01F', width: 720, height: 1280, bitrate: 5_000_000 },
];

export interface LadderStep extends Rung {
  hardwareAcceleration: HardwareAcceleration;
}

/**
 * Candidate order: rungs 1–3 with 'no-preference', then rungs 1–3 again with
 * 'prefer-software' (Chrome's OpenH264), then the 720p rungs.
 */
export function ladderSteps(force720Baseline: boolean): LadderStep[] {
  if (force720Baseline) {
    return [{ ...RUNGS[5]!, hardwareAcceleration: 'no-preference' }];
  }
  const hi = RUNGS.slice(0, 3);
  return [
    ...hi.map((r) => ({ ...r, hardwareAcceleration: 'no-preference' as const })),
    ...hi.map((r) => ({ ...r, hardwareAcceleration: 'prefer-software' as const })),
    ...RUNGS.slice(3).map((r) => ({ ...r, hardwareAcceleration: 'no-preference' as const })),
  ];
}

export function encoderConfig(step: LadderStep): VideoEncoderConfig {
  return {
    codec: step.codec,
    width: step.width,
    height: step.height,
    bitrate: step.bitrate,
    framerate: 30,
    bitrateMode: 'variable',
    latencyMode: 'quality',
    hardwareAcceleration: step.hardwareAcceleration,
    avc: { format: 'avc' },
  };
}

/** Returns supported steps (in order) starting at `fromIndex`, recording every probe. */
export async function probeLadder(
  steps: LadderStep[],
  attempts: RungAttempt[],
): Promise<LadderStep[]> {
  const ok: LadderStep[] = [];
  for (const step of steps) {
    let supported: boolean | 'error' = false;
    try {
      const res = await VideoEncoder.isConfigSupported(encoderConfig(step));
      supported = res.supported === true;
    } catch {
      supported = 'error';
    }
    attempts.push({
      rung: step.rung,
      codec: step.codec,
      width: step.width,
      height: step.height,
      hardwareAcceleration: step.hardwareAcceleration,
      supported,
    });
    if (supported === true) ok.push(step);
  }
  return ok;
}

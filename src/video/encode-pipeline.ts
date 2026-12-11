/**
 * `encodeWrapped()`: the export pipeline of plan §2.3, shared by the export worker and
 * the main-thread fallback.
 *
 * compositor (rung's native size) → `render(t)` → `VideoFrame` in the same task →
 * `VideoEncoder` (≤ 4 queued, keyframe every 60) → `EncodedVideoPacketSource('avc')` +
 * pre-encoded AAC packets → `Mp4OutputFormat({ fastStart: 'in-memory' })` → ArrayBuffer.
 *
 * Restarts from frame 0:
 * - encoder runtime error → next supported rung (≤ 2 times);
 * - encoder error while the tab was hidden (codec reclaimed) → same rung, once, when visible;
 * - `webglcontextlost` → same rung on a fresh canvas; the second loss also drops to Tier C.
 *
 * Every resource is released in `finally` (frames, encoder, compositor, canvas, muxer).
 */
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import type { Ratio, Tone, WrappedStats } from '@/core/types';
import {
  buildRenderInput,
  createCompositor,
  loadGpuCompositor,
  renderVariantOf,
  timelineVariant,
} from '@/render';
import { createAssets } from '@/render/assets';
import { seedFor } from '@/render/prng';
import { DURATION, frameCount, inTransition, locate, SCENES } from '@/render/timeline';
import type { Compositor, LottieRenderer, RenderCanvas, RenderTier } from '@/render/types';
import { loadAudioTrack, type DemuxedAudio } from './audio-track';
import { encoderConfig, FPS, KEYFRAME_INTERVAL, probe, type RungProbe } from './codec-ladder';
import {
  ExportError,
  type CodecRung,
  type ExportDebugFlags,
  type ExportProgress,
  type ExportRestart,
  type ExportRestartReason,
} from './types';

/** `encodeQueueSize` ceiling: wait while `>= MAX_QUEUE` (P03: `> 4` peaked at 5). */
export const MAX_QUEUE = 4;
/** Automatic rung changes after encoder runtime errors. */
export const MAX_ENCODER_RETRIES = 2;
/** Context losses before giving up (the 2nd already renders Tier C). */
export const MAX_CONTEXT_LOSSES = 3;
/** Progress events: at most one per this many ms (plus scene changes and the last frame). */
export const PROGRESS_INTERVAL_MS = 33;
/** Motion-blur samples inside transition windows (plan §2.3). */
export const TRANSITION_BLUR_SAMPLES = 4;

const BT709: VideoColorSpaceInit = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
};

export interface PipelineJob {
  stats: WrappedStats;
  tone: Tone;
  ratio: Ratio;
  /** The tier to render with (the session's `renderTier`, or a `?tier=` override). */
  tier: RenderTier;
  withAudio: boolean;
  /** The music file bytes, or null (silent). */
  audio: ArrayBuffer | null;
  /** Loaded in this scope (worker `self.fonts` / `document.fonts`). */
  fontsReady: boolean;
  avatar: ImageBitmap | null;
  /** Decides the `prefer-software` retries. */
  desktop: boolean;
  debug?: ExportDebugFlags;
}

export interface PipelineEnv {
  scope: 'worker' | 'main';
  /** A canvas of exactly `w × h` (OffscreenCanvas in a worker). */
  makeCanvas(w: number, h: number): RenderCanvas;
  onProgress(p: ExportProgress): void;
  signal: AbortSignal;
  /** Whether the page is hidden now (main: `document.hidden`; worker: told by the client). */
  isHidden?(): boolean;
  /** Resolves when the page is visible again. */
  whenVisible?(): Promise<void>;
  log?(message: string): void;
}

export interface PipelineTimings {
  setupMs: number;
  loopMs: number;
  flushMs: number;
  finalizeMs: number;
  renderP50Ms: number;
  renderP95Ms: number;
  maxQueue: number;
}

export interface PipelineResult {
  buffer: ArrayBuffer;
  rung: CodecRung;
  hasAudio: boolean;
  /** Total pipeline time, ms. */
  ms: number;
  tier: RenderTier;
  frames: number;
  duration: number;
  restarts: ExportRestart[];
  probes: RungProbe[];
  warnings: string[];
  timings: PipelineTimings;
}

class EncoderFailure extends Error {
  constructor(
    message: string,
    readonly hidden: boolean,
    readonly atFrame: number,
  ) {
    super(message);
  }
}

class ContextLost extends Error {
  constructor(
    message: string,
    readonly atFrame: number,
  ) {
    super(message);
  }
}

type Scope = typeof globalThis & { scheduler?: { yield?: () => Promise<void> } };

/** Yield to the event loop without the 4 ms `setTimeout` clamp. */
export function yieldToEventLoop(): Promise<void> {
  const g = globalThis as Scope;
  if (typeof g.scheduler?.yield === 'function') return g.scheduler.yield();
  if (typeof MessageChannel === 'function') {
    return new Promise((resolve) => {
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        ch.port1.close();
        resolve();
      };
      ch.port2.postMessage(0);
    });
  }
  return new Promise((r) => setTimeout(r, 0));
}

/** Resolves on the encoder's next `dequeue` event, or after 4 ms (poll fallback). */
export function nextDequeue(encoder: VideoEncoder): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      encoder.removeEventListener('dequeue', done);
      resolve();
    };
    const timer = setTimeout(done, 4);
    encoder.addEventListener('dequeue', done);
  });
}

function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return (
    Math.round(s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))]! * 100) / 100
  );
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function cancelled(): ExportError {
  return new ExportError('cancelled', 'export cancelled');
}

/** Lose the WebGL context of `canvas` (test drill); resolves once the event fired or after 1 s. */
async function loseContextDrill(canvas: RenderCanvas, isLost: () => boolean): Promise<boolean> {
  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
  } catch {
    gl = null;
  }
  const ext = gl?.getExtension('WEBGL_lose_context');
  if (!ext) return false;
  ext.loseContext();
  for (let k = 0; k < 250 && !isLost(); k++) await new Promise((r) => setTimeout(r, 4));
  return isLost();
}

/** Release a canvas' backing store (best effort). */
function releaseCanvas(canvas: RenderCanvas): void {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Some canvases can't be resized once their context is gone.
  }
}

interface AttemptContext {
  job: PipelineJob;
  env: PipelineEnv;
  rung: CodecRung;
  tier: RenderTier;
  audio: DemuxedAudio | null;
  attempt: number;
  frames: number;
  sceneCount: number;
  warnings: string[];
}

interface AttemptResult {
  buffer: ArrayBuffer;
  tier: RenderTier;
  timings: PipelineTimings;
}

/**
 * Encode the whole story to an MP4 buffer. Rejects with `ExportError` (`cancelled`,
 * `no-webcodecs`, `no-h264`, `encode-failed`).
 */
export async function encodeWrapped(job: PipelineJob, env: PipelineEnv): Promise<PipelineResult> {
  const t0 = performance.now();
  const debug = job.debug ?? {};
  const variant = timelineVariant(renderVariantOf(job.stats));
  const frames = frameCount(variant);
  const duration = DURATION[variant];
  const sceneCount = SCENES[variant].length;
  const warnings: string[] = [];
  const warn = (m: string) => {
    warnings.push(m);
    env.log?.(m);
  };
  const base = { sceneIndex: 0, sceneCount, frame: 0, frames };
  env.onProgress({ ...base, phase: 'preparing', progress: 0, attempt: 0 });

  if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') {
    throw new ExportError('no-webcodecs', `no VideoEncoder in the ${env.scope} scope`);
  }
  const { supported, log: probes } = await probe(job.ratio, {
    desktop: job.desktop,
    rung: debug.rung ?? null,
  });
  if (supported.length === 0) throw new ExportError('no-h264', 'no encodable H.264 rung');
  env.log?.(`rungs: ${supported.map((r) => `${r.id}/${r.hardwareAcceleration}`).join(', ')}`);

  const audio = job.withAudio ? await loadAudioTrack(job.audio, duration, warn) : null;
  if (job.withAudio && !job.audio) warn('music file unavailable, exporting without music');

  const restarts: ExportRestart[] = [];
  let step = 0;
  let tier: RenderTier = job.tier;
  let losses = 0;
  let encoderRetries = 0;
  let backgroundRestartUsed = false;

  for (let attempt = 0; ; attempt++) {
    if (env.signal.aborted) throw cancelled();
    const rung = supported[step]!;
    try {
      const r = await attemptEncode({
        job,
        env,
        rung,
        tier,
        audio,
        attempt,
        frames,
        sceneCount,
        warnings,
      });
      env.onProgress({ ...base, frame: frames, phase: 'done', progress: 1, attempt });
      return {
        buffer: r.buffer,
        rung,
        hasAudio: audio !== null,
        ms: Math.round(performance.now() - t0),
        tier: r.tier,
        frames,
        duration,
        restarts,
        probes,
        warnings,
        timings: r.timings,
      };
    } catch (e) {
      if (env.signal.aborted || (e instanceof ExportError && e.code === 'cancelled'))
        throw cancelled();
      let reason: ExportRestartReason;
      let atFrame = 0;
      if (e instanceof ContextLost) {
        losses++;
        atFrame = e.atFrame;
        if (losses >= MAX_CONTEXT_LOSSES) {
          throw new ExportError('encode-failed', `WebGL context lost ${losses} times`);
        }
        if (losses >= 2 && tier !== 'C') {
          tier = 'C';
          warn('second WebGL context loss: continuing with the Lite renderer (Tier C)');
        }
        reason = 'context-lost';
      } else if (e instanceof EncoderFailure) {
        atFrame = e.atFrame;
        if (e.hidden && !backgroundRestartUsed && env.whenVisible) {
          backgroundRestartUsed = true;
          reason = 'backgrounded';
          await env.whenVisible();
        } else if (encoderRetries < MAX_ENCODER_RETRIES && step + 1 < supported.length) {
          encoderRetries++;
          step++;
          reason = 'encoder-error';
        } else {
          throw new ExportError('encode-failed', e.message);
        }
      } else {
        throw new ExportError('encode-failed', messageOf(e));
      }
      restarts.push({ reason, atFrame, rung: rung.id, message: messageOf(e) });
      env.log?.(`restart ${attempt + 1} (${reason}) from frame 0: ${messageOf(e)}`);
      env.onProgress({ ...base, phase: 'retrying', progress: 0, attempt: attempt + 1, reason });
    }
  }
}

async function attemptEncode(c: AttemptContext): Promise<AttemptResult> {
  const { job, env, rung, audio, attempt, frames, sceneCount } = c;
  const debug = job.debug ?? {};
  const variant = timelineVariant(renderVariantOf(job.stats));
  const setup0 = performance.now();

  let canvas: RenderCanvas | null = null;
  let compositor: Compositor | null = null;
  let lottie: LottieRenderer | null = null;
  let encoder: VideoEncoder | null = null;
  let output: Output | null = null;
  let chain: Promise<void> = Promise.resolve();
  let audioDone: Promise<void> = Promise.resolve();
  let lost = false;
  let dropped = false;
  let encoderError: Error | null = null;
  let sawHidden = false;
  let frame = 0;
  const hidden = () => {
    if (env.isHidden?.()) sawHidden = true;
    return sawHidden;
  };
  const encoderFailure = (msg: string) => new EncoderFailure(msg, hidden(), frame);

  try {
    canvas = env.makeCanvas(rung.width, rung.height);
    const input = buildRenderInput(
      job.stats,
      job.tone,
      job.ratio,
      c.tier,
      createAssets(seedFor(job.stats.profile.login), {
        fontsReady: job.fontsReady,
        avatar: job.avatar,
      }),
    );
    const gpu = await loadGpuCompositor();
    lottie = (await gpu?.createLottieRenderer?.(input).catch(() => null)) ?? null;
    compositor = await createCompositor(canvas, input, c.tier, {
      lottie,
      onContextLost: () => {
        lost = true;
      },
      onTierChange: () => {
        dropped = true;
      },
    });
    compositor.resize(rung.width, rung.height, 1);
    await (compositor as Partial<{ ready(): Promise<void> }>).ready?.();
    await (lottie as Partial<{ ready(): Promise<void> }> | null)?.ready?.();
    const tier = compositor.tier;
    if (env.signal.aborted) throw cancelled();

    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });
    const videoSource = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(videoSource, { frameRate: FPS });
    const audioSource = audio ? new EncodedAudioPacketSource('aac') : null;
    if (audioSource) output.addAudioTrack(audioSource);
    await output.start();

    // Audio runs concurrently with the video loop so mediabunny can interleave (P03).
    audioDone = (async () => {
      if (!audio || !audioSource) return;
      let first = true;
      for (const p of audio.packets) {
        await audioSource.add(p, first ? { decoderConfig: audio.decoderConfig } : undefined);
        first = false;
      }
      audioSource.close();
    })();
    audioDone.catch(() => undefined); // surfaced by `await audioDone` below

    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        // A `colr` box (BT.709) keeps iOS Photos / QuickTime from washing colours out.
        const m: EncodedVideoChunkMetadata | undefined = meta?.decoderConfig
          ? { ...meta, decoderConfig: { ...meta.decoderConfig, colorSpace: BT709 } }
          : meta;
        const packet = EncodedPacket.fromEncodedChunk(chunk);
        chain = chain.then(() => videoSource.add(packet, m));
      },
      error: (e) => {
        encoderError = e instanceof Error ? e : new Error(String(e));
      },
    });
    encoder.configure(encoderConfig(rung));
    const setupMs = Math.round(performance.now() - setup0);
    env.log?.(
      `attempt ${attempt}: rung ${rung.id} ${rung.width}×${rung.height} ${rung.hardwareAcceleration}, tier ${tier}, setup ${setupMs} ms`,
    );

    const renderMs: number[] = [];
    let maxQueue = 0;
    let lastEmit = -Infinity;
    let lastScene = -1;
    const loop0 = performance.now();
    for (let i = 0; i < frames; i++) {
      frame = i;
      if (env.signal.aborted) throw cancelled();
      if (lost || dropped) throw new ContextLost(`WebGL context lost at frame ${i}`, i);
      if (encoderError)
        throw encoderFailure(`encoder error at frame ${i}: ${messageOf(encoderError)}`);
      if (debug.failEncoderAt === i && attempt === 0) {
        throw encoderFailure(`simulated encoder failure at frame ${i} (failEncoderAt)`);
      }
      if (debug.loseContextAt === i && tier !== 'C') {
        await loseContextDrill(canvas, () => lost);
        throw new ContextLost(`WebGL context lost at frame ${i} (loseContextAt drill)`, i);
      }

      const t = i / FPS;
      const r0 = performance.now();
      compositor.render(t, {
        motionBlurSamples: inTransition(t, variant) ? TRANSITION_BLUR_SAMPLES : 1,
      });
      renderMs.push(performance.now() - r0);
      if (lost) throw new ContextLost(`WebGL context lost at frame ${i}`, i);
      // Capture in the same task as render(): no preserveDrawingBuffer needed.
      const vf = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / FPS),
        duration: Math.round(1e6 / FPS),
      });
      try {
        encoder.encode(vf, { keyFrame: i % KEYFRAME_INTERVAL === 0 });
      } catch (e) {
        throw encoderFailure(`encode() threw at frame ${i}: ${messageOf(encoderError ?? e)}`);
      } finally {
        vf.close();
      }
      maxQueue = Math.max(maxQueue, encoder.encodeQueueSize);
      while (encoder.encodeQueueSize >= MAX_QUEUE && !encoderError) await nextDequeue(encoder);
      // Main thread: yield every frame so the UI stays live. Worker: often enough to
      // see `cancel` / visibility messages and encoder callbacks.
      if (env.scope === 'main' || i % 8 === 7) await yieldToEventLoop();

      const now = performance.now();
      const sceneIndex = locate(t, variant).sceneIndex;
      if (now - lastEmit >= PROGRESS_INTERVAL_MS || sceneIndex !== lastScene || i === frames - 1) {
        lastEmit = now;
        lastScene = sceneIndex;
        env.onProgress({
          phase: 'encoding',
          progress: (0.9 * (i + 1)) / frames,
          sceneIndex,
          sceneCount,
          frame: i + 1,
          frames,
          attempt,
        });
      }
    }
    frame = frames;
    const loopMs = Math.round(performance.now() - loop0);

    const flush0 = performance.now();
    try {
      await encoder.flush();
    } catch (e) {
      throw encoderFailure(`flush failed: ${messageOf(encoderError ?? e)}`);
    }
    if (encoderError)
      throw encoderFailure(`encoder error during flush: ${messageOf(encoderError)}`);
    await chain;
    videoSource.close();
    await audioDone;
    const flushMs = Math.round(performance.now() - flush0);

    env.onProgress({
      phase: 'finalizing',
      progress: 0.92,
      sceneIndex: sceneCount - 1,
      sceneCount,
      frame: frames,
      frames,
      attempt,
    });
    const fin0 = performance.now();
    await output.finalize();
    const finalizeMs = Math.round(performance.now() - fin0);
    const buffer = (output.target as BufferTarget).buffer;
    if (!buffer) throw new Error('the muxer produced no buffer');
    return {
      buffer,
      tier,
      timings: {
        setupMs,
        loopMs,
        flushMs,
        finalizeMs,
        renderP50Ms: percentile(renderMs, 0.5),
        renderP95Ms: percentile(renderMs, 0.95),
        maxQueue,
      },
    };
  } catch (e) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => undefined);
    }
    throw e;
  } finally {
    void chain.catch(() => undefined);
    void audioDone.catch(() => undefined);
    if (encoder && encoder.state !== 'closed') {
      try {
        encoder.close();
      } catch {
        // Already closed by an error.
      }
    }
    compositor?.dispose(); // also disposes the Lottie renderer it was given
    if (!compositor) lottie?.dispose();
    if (canvas) releaseCanvas(canvas);
  }
}

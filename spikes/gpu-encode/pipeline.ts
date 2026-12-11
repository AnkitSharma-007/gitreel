// Spike export pipeline shared by the worker and the main-thread path (plan §2.3).
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import { demuxAac, type DemuxedAudio } from './audio';
import { fontSet, probeCapabilities, yieldToEventLoop } from './capabilities';
import { createCompositor, loadFonts, type CanvasFactory, type Compositor } from './compositor';
import { encoderConfig, ladderSteps, probeLadder, type LadderStep } from './ladder';
import { type RunEnv, type SpikeAssets, type SpikeMetrics, type SpikeOptions, type Stat } from './types';

export const FPS = 30;
export const FRAMES = 90; // 3 s
const MAX_QUEUE = 4;
const MAX_RESTARTS = 2;

export interface RunHooks {
  log(message: string): void;
  progress(value: number, phase: string): void;
}

class EncoderFailure extends Error {}
class ContextLost extends Error {}

function stat(xs: number[]): Stat | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]!;
  const r = (x: number) => Math.round(x * 100) / 100;
  return { p50: r(at(0.5)), p95: r(at(0.95)), max: r(s[s.length - 1]!), mean: r(xs.reduce((a, b) => a + b, 0) / xs.length) };
}

function nextDequeue(encoder: VideoEncoder): Promise<void> {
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

function jsHeapMB(): number | null {
  const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return mem ? Math.round(mem.usedJSHeapSize / 1048576) : null;
}

export async function runSpike(
  env: RunEnv,
  makeCanvas: CanvasFactory,
  options: SpikeOptions,
  assets: SpikeAssets,
  hooks: RunHooks,
): Promise<{ buffer: ArrayBuffer; metrics: SpikeMetrics }> {
  const t0 = performance.now();
  const metrics: SpikeMetrics = {
    env,
    options,
    capabilities: probeCapabilities(env),
    rungAttempts: [],
    chosenRung: null,
    restarts: [],
    frames: 0,
    renderMs: null,
    frameMs: null,
    lottieSetFrameMs: null,
    maxEncodeQueueSize: 0,
    setupMs: 0,
    encodeLoopMs: 0,
    flushMs: 0,
    finalizeMs: 0,
    totalMs: 0,
    outputBytes: 0,
    hasAudio: false,
    audio: null,
    lottie: null,
    contextLoss: null,
    jsHeapMB: null,
    errors: [],
    warnings: [],
  };
  const caps = metrics.capabilities;
  hooks.log(`caps: webgl2=${caps.webgl2} fonts=${caps.fontsInScope} VideoEncoder=${caps.videoEncoder}`);
  if (!caps.videoEncoder) throw Object.assign(new Error('VideoEncoder unavailable (tier D)'), { metrics });

  // Rung selection.
  const steps = await probeLadder(ladderSteps(options.force720Baseline), metrics.rungAttempts);
  if (steps.length === 0) throw Object.assign(new Error('no encodable H.264 rung (tier D)'), { metrics });
  hooks.log(`supported rungs: ${steps.map((s) => `${s.rung}/${s.hardwareAcceleration}`).join(', ')}`);

  // Audio: demux once; any failure → silent export.
  let audio: DemuxedAudio | null = null;
  try {
    const res = await fetch(assets.toneUrl);
    if (!res.ok) throw new Error(`tone fetch ${res.status}`);
    audio = await demuxAac(await res.arrayBuffer(), FRAMES / FPS);
    const first = audio.packets[0];
    const last = audio.packets[audio.packets.length - 1];
    metrics.audio = {
      packets: audio.packets.length,
      firstTimestamp: first ? first.timestamp : null,
      lastEnd: last ? Math.round((last.timestamp + last.duration) * 1e4) / 1e4 : null,
      codec: audio.decoderConfig.codec,
      sampleRate: audio.decoderConfig.sampleRate,
      channels: audio.decoderConfig.numberOfChannels,
    };
    hooks.log(`audio: ${audio.packets.length} AAC packets, first ts ${first?.timestamp}`);
  } catch (e) {
    metrics.warnings.push(`audio demux failed, exporting silent: ${String(e)}`);
    audio = null;
  }

  hooks.log(`dotLottie wasm (self-hosted, CDN fallback disabled): ${assets.lottieWasmUrl}`);
  const fontsReady = loadFonts(fontSet(), assets.fonts);
  fontsReady.catch((e) => metrics.warnings.push(`font load failed: ${String(e)}`));

  let stepIndex = 0;
  let contextLossPending = options.loseContextAtFrame;
  for (let attempt = 0; ; attempt++) {
    const step = steps[stepIndex]!;
    try {
      const result = await attemptExport(step, {
        makeCanvas,
        assets,
        audio,
        metrics,
        hooks,
        fontsReady: fontsReady.catch(() => undefined),
        env,
        loseContextAt: contextLossPending,
      });
      metrics.totalMs = Math.round(performance.now() - t0);
      metrics.outputBytes = result.byteLength;
      metrics.jsHeapMB = jsHeapMB();
      return { buffer: result, metrics };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      metrics.errors.push(`attempt ${attempt} (rung ${step.rung}/${step.hardwareAcceleration}): ${msg}`);
      if (attempt >= MAX_RESTARTS) throw Object.assign(new Error(msg), { metrics });
      if (e instanceof ContextLost) {
        contextLossPending = null; // only simulate once
        metrics.restarts.push({ reason: 'webglcontextlost', atFrame: metrics.frames, nextRung: step.rung });
      } else if (e instanceof EncoderFailure && stepIndex + 1 < steps.length) {
        stepIndex++;
        metrics.restarts.push({ reason: msg, atFrame: metrics.frames, nextRung: steps[stepIndex]!.rung });
      } else {
        throw Object.assign(e instanceof Error ? e : new Error(msg), { metrics });
      }
      hooks.log(`restarting from frame 0: ${msg}`);
    }
  }
}

async function attemptExport(
  step: LadderStep,
  ctx: {
    makeCanvas: CanvasFactory;
    assets: SpikeAssets;
    audio: DemuxedAudio | null;
    metrics: SpikeMetrics;
    hooks: RunHooks;
    fontsReady: Promise<unknown>;
    env: RunEnv;
    loseContextAt: number | null;
  },
): Promise<ArrayBuffer> {
  const { metrics, hooks, audio } = ctx;
  const setup0 = performance.now();
  metrics.chosenRung = { ...step };
  metrics.frames = 0;

  let compositor: Compositor | null = null;
  let encoder: VideoEncoder | null = null;
  let output: Output | null = null;
  let lost = false;
  let encoderError: Error | null = null;
  const onLost = (ev: Event) => {
    ev.preventDefault(); // allow restore
    lost = true;
  };

  try {
    compositor = await createCompositor({
      makeCanvas: ctx.makeCanvas,
      width: step.width,
      height: step.height,
      lottieWasmUrl: ctx.assets.lottieWasmUrl,
      fontsReady: ctx.fontsReady.then(() => undefined),
    });
    metrics.lottie = { totalFrames: compositor.lottieTotalFrames, width: 512, height: 512 };
    const canvas = compositor.canvas;
    canvas.addEventListener('webglcontextlost', onLost as EventListener);

    output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target: new BufferTarget(),
    });
    const videoSource = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(videoSource, { frameRate: FPS });
    let audioSource: EncodedAudioPacketSource | null = null;
    if (audio) {
      audioSource = new EncodedAudioPacketSource('aac');
      output.addAudioTrack(audioSource);
    }
    await output.start();

    // Audio pump runs concurrently with video so mediabunny can interleave.
    const audioDone = (async () => {
      if (!audio || !audioSource) return;
      let first = true;
      for (const p of audio.packets) {
        await audioSource.add(p, first ? { decoderConfig: audio.decoderConfig } : undefined);
        first = false;
      }
      audioSource.close();
    })();
    audioDone.catch(() => undefined); // surfaced via `await audioDone` below

    let chain: Promise<void> = Promise.resolve();
    encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const m: EncodedVideoChunkMetadata | undefined = meta?.decoderConfig
          ? {
              ...meta,
              decoderConfig: {
                ...meta.decoderConfig,
                colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false },
              },
            }
          : meta;
        chain = chain.then(() => videoSource.add(EncodedPacket.fromEncodedChunk(chunk), m));
      },
      error: (e) => {
        encoderError = e instanceof Error ? e : new Error(String(e));
      },
    });
    encoder.configure(encoderConfig(step));
    metrics.setupMs = Math.round(performance.now() - setup0);
    hooks.log(`setup ${metrics.setupMs} ms at rung ${step.rung} (${step.width}x${step.height}, ${step.hardwareAcceleration})`);

    const renderMs: number[] = [];
    const frameMs: number[] = [];
    const lottieMs: number[] = [];
    const loop0 = performance.now();
    for (let i = 0; i < FRAMES; i++) {
      const f0 = performance.now();
      if (ctx.loseContextAt === i) {
        const ext = compositor.gl.getExtension('WEBGL_lose_context');
        if (!ext) {
          metrics.warnings.push('WEBGL_lose_context unavailable; context-loss test skipped');
        } else {
          const lost0 = performance.now();
          metrics.contextLoss = { lostAtFrame: i, restored: false, restoreMs: null };
          const restored = new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 3000);
            canvas.addEventListener(
              'webglcontextrestored',
              () => {
                clearTimeout(timer);
                resolve(true);
              },
              { once: true },
            );
          });
          ext.loseContext();
          await yieldToEventLoop(); // let the 'webglcontextlost' event dispatch
          setTimeout(() => ext.restoreContext(), 50);
          const ok = await restored;
          metrics.contextLoss.restored = ok;
          metrics.contextLoss.restoreMs = ok ? Math.round(performance.now() - lost0) : null;
          hooks.log(`context lost at frame ${i}; lost-event=${lost} restored=${ok}`);
          throw new ContextLost(`context lost at frame ${i} (restored=${ok})`);
        }
      }
      if (lost) throw new ContextLost(`context lost at frame ${i}`);
      if (encoderError) throw new EncoderFailure(`encoder error at frame ${i}: ${(encoderError as Error).message}`);

      const r0 = performance.now();
      const { lottieMs: lm } = compositor.render(i);
      renderMs.push(performance.now() - r0);
      lottieMs.push(lm);
      // Capture in the same task as render() (no preserveDrawingBuffer).
      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((i * 1e6) / FPS),
        duration: Math.round(1e6 / FPS),
      });
      try {
        encoder.encode(frame, { keyFrame: i % 60 === 0 });
      } finally {
        frame.close();
      }
      metrics.maxEncodeQueueSize = Math.max(metrics.maxEncodeQueueSize, encoder.encodeQueueSize);
      // Keep at most MAX_QUEUE frames in flight: wait *before* the next encode() call.
      while (encoder.encodeQueueSize >= MAX_QUEUE) await nextDequeue(encoder);
      if (ctx.env === 'main') await yieldToEventLoop();
      frameMs.push(performance.now() - f0);
      metrics.frames = i + 1;
      if (i % 10 === 0) hooks.progress((0.9 * i) / FRAMES, 'encoding');
    }
    metrics.encodeLoopMs = Math.round(performance.now() - loop0);
    metrics.renderMs = stat(renderMs);
    metrics.frameMs = stat(frameMs);
    metrics.lottieSetFrameMs = stat(lottieMs);

    const flush0 = performance.now();
    await encoder.flush();
    if (encoderError) throw new EncoderFailure(`encoder error during flush: ${(encoderError as Error).message}`);
    await chain;
    videoSource.close();
    await audioDone;
    metrics.flushMs = Math.round(performance.now() - flush0);
    metrics.hasAudio = audioSource !== null;

    hooks.progress(0.92, 'finalizing');
    const fin0 = performance.now();
    await output.finalize();
    metrics.finalizeMs = Math.round(performance.now() - fin0);
    const buffer = (output.target as BufferTarget).buffer;
    if (!buffer) throw new Error('BufferTarget produced no buffer');
    hooks.progress(1, 'done');
    return buffer;
  } catch (e) {
    if (output && output.state !== 'finalized') await output.cancel().catch(() => undefined);
    if (e instanceof Error && /encode|codec|VideoEncoder/i.test(e.message) && !(e instanceof ContextLost)) {
      throw e instanceof EncoderFailure ? e : new EncoderFailure(e.message);
    }
    throw e;
  } finally {
    compositor?.canvas.removeEventListener('webglcontextlost', onLost as EventListener);
    if (encoder && encoder.state !== 'closed') encoder.close();
    compositor?.dispose();
  }
}

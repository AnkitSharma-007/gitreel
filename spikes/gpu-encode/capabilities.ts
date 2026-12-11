import { type Capabilities, type RunEnv } from './types';

type Scope = typeof globalThis & {
  fonts?: FontFaceSet;
  scheduler?: { yield?: () => Promise<void> };
  navigator: Navigator & { deviceMemory?: number };
};

export function probeCapabilities(env: RunEnv): Capabilities {
  const g = globalThis as Scope;
  const offscreen = typeof OffscreenCanvas === 'function';
  let webgl2 = false;
  let renderer: string | null = null;
  let maxTextureSize: number | null = null;
  let maxSamples: number | null = null;
  try {
    const canvas: OffscreenCanvas | HTMLCanvasElement =
      env === 'worker' || typeof document === 'undefined'
        ? new OffscreenCanvas(1, 1)
        : document.createElement('canvas');
    const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl) {
      webgl2 = true;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(
        gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? 'unknown',
      );
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE));
      maxSamples = Number(gl.getParameter(gl.MAX_SAMPLES));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch {
    webgl2 = false;
  }
  return {
    env,
    userAgent: g.navigator.userAgent,
    hardwareConcurrency: g.navigator.hardwareConcurrency ?? null,
    deviceMemory: g.navigator.deviceMemory ?? null,
    offscreenCanvas: offscreen,
    webgl2,
    webgl2Renderer: renderer,
    maxTextureSize,
    maxSamples,
    fontsInScope:
      env === 'worker' ? 'fonts' in g && g.fonts != null : typeof document !== 'undefined',
    videoEncoder: typeof VideoEncoder === 'function',
    videoFrame: typeof VideoFrame === 'function',
    audioEncoder: typeof AudioEncoder === 'function',
    requestAnimationFrame: typeof g.requestAnimationFrame === 'function',
    schedulerYield: typeof g.scheduler?.yield === 'function',
  };
}

/** `self.fonts` in a worker, `document.fonts` on the main thread. */
export function fontSet(): FontFaceSet | null {
  const g = globalThis as Scope;
  if (typeof document !== 'undefined') return document.fonts;
  return g.fonts ?? null;
}

export function yieldToEventLoop(): Promise<void> {
  const g = globalThis as Scope;
  if (typeof g.scheduler?.yield === 'function') return g.scheduler.yield();
  return new Promise((r) => setTimeout(r, 0));
}

/**
 * `/dev/scenes` worker: answers the tier handshake and renders single frames on an
 * `OffscreenCanvas` with fonts loaded into `self.fonts` from transferred bytes. Used by
 * the worker-parity check (worker frame ≡ main-thread frame).
 */
import {
  answerTierProbe,
  createCompositor,
  loadFontBuffers,
  loadGpuCompositor,
  PLACEHOLDER_SCENES,
  type FontBuffer,
  type RenderInput,
  type SceneRegistry,
  type Tier,
} from '@/render';
import { createGpuDemoRegistry } from '@/render/gpu/demo';

export interface WorkerRenderRequest {
  type: 'render';
  id: number;
  input: RenderInput;
  fonts: FontBuffer[];
  w: number;
  h: number;
  t: number;
  tier: Tier;
  /** Use the placeholder registry. */
  placeholders: boolean;
  /** Use P10's GPU demo registry. */
  demo?: boolean;
}

export type WorkerRenderResponse =
  | {
      type: 'frame';
      id: number;
      width: number;
      height: number;
      data: ArrayBuffer;
      fontsReady: boolean;
      ms: number;
    }
  | { type: 'error'; id: number; message: string };

const scope = self as unknown as {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((ev: MessageEvent<unknown>) => void) | null;
};

let fonts: Promise<boolean> | null = null;
let demoRegistry: SceneRegistry | null = null;

type Settleable = Partial<{ ready(): Promise<void> }>;

async function render(req: WorkerRenderRequest): Promise<void> {
  fonts ??= loadFontBuffers(req.fonts);
  const fontsReady = await fonts;
  const canvas = new OffscreenCanvas(req.w, req.h);
  const input: RenderInput = { ...req.input, assets: { ...req.input.assets, fontsReady } };
  const scenes = req.demo
    ? (demoRegistry ??= createGpuDemoRegistry())
    : req.placeholders
      ? PLACEHOLDER_SCENES
      : undefined;
  const gpu = await loadGpuCompositor();
  const lottie = (await gpu?.createLottieRenderer?.(input).catch(() => null)) ?? null;
  const compositor = await createCompositor(canvas, input, req.tier, { scenes, lottie });
  await (compositor as Settleable).ready?.();
  await (lottie as Settleable | null)?.ready?.();
  const t0 = performance.now();
  compositor.render(req.t);
  const ms = performance.now() - t0;
  // Copy in the same task (works for 2D and WebGL canvases alike).
  const copy = new OffscreenCanvas(req.w, req.h);
  const ctx = copy.getContext('2d', {
    willReadFrequently: true,
  }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(canvas, 0, 0);
  const img = ctx.getImageData(0, 0, req.w, req.h);
  compositor.dispose();
  const data = img.data.buffer as ArrayBuffer;
  scope.postMessage(
    {
      type: 'frame',
      id: req.id,
      width: req.w,
      height: req.h,
      data,
      fontsReady,
      ms,
    } satisfies WorkerRenderResponse,
    [data],
  );
}

scope.onmessage = (ev) => {
  if (answerTierProbe(ev.data, (m) => scope.postMessage(m))) return;
  const req = ev.data as WorkerRenderRequest;
  if (req?.type !== 'render') return;
  render(req).catch((e: unknown) =>
    scope.postMessage({
      type: 'error',
      id: req.id,
      message: e instanceof Error ? e.message : String(e),
    } satisfies WorkerRenderResponse),
  );
};

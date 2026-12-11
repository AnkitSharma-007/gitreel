/**
 * The post pipeline (plan §1.6, §2.5): render targets and fullscreen passes.
 *
 *   scene RT (MSAA, depth)   ← L0 by the scene's gpu hooks, then L1+L2 (premultiplied)
 *   outgoing RT              ← copy of the outgoing scene during a transition
 *   mix RT                   ← transition shader (zoom-blur / luma wipe / chroma split)
 *   bloom chain              ← soft threshold + dual-Kawase, 5 levels down / 4 up
 *   final pass               → LUT grade → vignette → grain → screen
 *   motion blur (n > 1)      : final (no grain) → graded RT → accumulate (RGBA16F)
 *                              → present (+ grain) → screen
 *
 * All targets are frame-sized (the fitted logical frame in output px).
 */
import {
  AddEquation,
  type Color,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  WebGLRenderTarget,
  type BufferGeometry,
  type Data3DTexture,
  type Texture,
  type WebGLRenderer,
} from 'three';

import { LUT_SIZE } from './lut-grade';
import { BLOOM_DOWN_FRAG, BLOOM_UP_FRAG } from './shaders/bloom';
import { FULLSCREEN_VERT } from './shaders/common';
import { COPY_FRAG, FINAL_FRAG, LAYER_FRAG, PRESENT_FRAG } from './shaders/final';
import { TRANSITION_FRAG } from './shaders/transition';
import { transitionId, type TransitionSpec } from './transitions';

export interface PostSettings {
  /** Bloom strength. */
  bloom: number;
  /** Bloom threshold (max channel). */
  threshold: number;
  /** Soft knee width. */
  knee: number;
  /** LUT blend 0–1. */
  lutMix: number;
  /** Vignette strength (darkening at the corners ≈ strength × 0.5). */
  vignette: number;
  /** Grain amplitude (0.05 = ±2.5 %). */
  grain: number;
  /** Grain cell size in logical px (scaled to output px, at least 1). */
  grainCell: number;
}

export const POST_DEFAULTS: Readonly<PostSettings> = Object.freeze({
  bloom: 0.85,
  threshold: 0.62,
  knee: 0.22,
  lutMix: 1,
  vignette: 0.5,
  grain: 0.05,
  grainCell: 2,
});

export const BLOOM_LEVELS = 5;

/** Where the frame sits in the output canvas (GL coordinates, origin bottom-left). */
export interface Viewport {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FinalParams {
  frame: number;
  seedUniform: number;
  chroma: number;
  chromaDir: readonly [number, number];
  /** Output px per logical px (grain cell scaling). */
  pxPerUnit: number;
}

export interface PostOptions {
  /** MSAA samples of the scene RT (0 = none). */
  samples: number;
  /** RGBA16F render targets supported (accumulation). */
  halfFloat: boolean;
  lut: Data3DTexture;
  settings?: Partial<PostSettings>;
}

const rt = (w: number, h: number, extra: ConstructorParameters<typeof WebGLRenderTarget>[2] = {}) =>
  new WebGLRenderTarget(w, h, {
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
    depthBuffer: false,
    type: UnsignedByteType,
    ...extra,
  });

const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms']) =>
  new ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    blending: NoBlending,
  });

export class PostPipeline {
  readonly settings: PostSettings;
  private readonly renderer: WebGLRenderer;
  private readonly quad: Mesh;
  private readonly quadScene = new Scene();
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly opts: PostOptions;
  private w = 1;
  private h = 1;

  sceneRT: WebGLRenderTarget;
  private outgoingRT: WebGLRenderTarget;
  private mixRT: WebGLRenderTarget;
  private down: WebGLRenderTarget[] = [];
  private up: WebGLRenderTarget[] = [];
  private gradedRT: WebGLRenderTarget | null = null;
  private accumRT: WebGLRenderTarget | null = null;

  private readonly copyMat = pass(COPY_FRAG, { tImage: { value: null }, uWeight: { value: 1 } });
  private readonly accumMat: ShaderMaterial;
  private readonly layerMat: ShaderMaterial;
  private readonly transitionMat = pass(TRANSITION_FRAG, {
    tFrom: { value: null },
    tTo: { value: null },
    uProgress: { value: 0 },
    uKind: { value: 0 },
    uDir: { value: new Vector2() },
    uTime: { value: 0 },
    uSeed: { value: 0 },
  });
  private readonly downMat = pass(BLOOM_DOWN_FRAG, {
    tSrc: { value: null },
    uTexel: { value: new Vector2() },
    uThreshold: { value: 0 },
    uKnee: { value: 0 },
    uPrefilter: { value: false },
  });
  private readonly upMat = pass(BLOOM_UP_FRAG, {
    tSrc: { value: null },
    tAdd: { value: null },
    uTexel: { value: new Vector2() },
  });
  private readonly finalMat: ShaderMaterial;
  private readonly presentMat = pass(PRESENT_FRAG, {
    tImage: { value: null },
    uGrain: { value: 0 },
    uGrainCell: { value: 2 },
    uFrame: { value: 0 },
    uSeed: { value: 0 },
    uOrigin: { value: new Vector2() },
    uFlipY: { value: false },
  });

  constructor(renderer: WebGLRenderer, fullscreen: BufferGeometry, opts: PostOptions) {
    this.renderer = renderer;
    this.opts = opts;
    this.settings = { ...POST_DEFAULTS, ...opts.settings };
    this.quad = new Mesh(fullscreen, this.copyMat);
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
    this.accumMat = pass(COPY_FRAG, { tImage: { value: null }, uWeight: { value: 1 } });
    this.accumMat.blending = CustomBlending;
    this.accumMat.blendEquation = AddEquation;
    this.accumMat.blendSrc = OneFactor;
    this.accumMat.blendDst = OneFactor;
    this.accumMat.blendSrcAlpha = OneFactor;
    this.accumMat.blendDstAlpha = OneFactor;
    this.layerMat = pass(LAYER_FRAG, { tLayer: { value: null } });
    this.layerMat.blending = CustomBlending;
    this.layerMat.blendEquation = AddEquation;
    this.layerMat.blendSrc = OneFactor;
    this.layerMat.blendDst = OneMinusSrcAlphaFactor;
    this.layerMat.blendSrcAlpha = OneFactor;
    this.layerMat.blendDstAlpha = OneMinusSrcAlphaFactor;
    this.layerMat.transparent = true;
    const s = this.settings;
    this.finalMat = pass(FINAL_FRAG, {
      tImage: { value: null },
      tBloom: { value: null },
      tLut: { value: opts.lut },
      uBloom: { value: s.bloom },
      uLutMix: { value: s.lutMix },
      uLutSize: { value: LUT_SIZE },
      uVignette: { value: s.vignette },
      uGrain: { value: s.grain },
      uGrainCell: { value: 2 },
      uFrame: { value: 0 },
      uSeed: { value: 0 },
      uChroma: { value: 0 },
      uChromaDir: { value: new Vector2(1, 0) },
      uOrigin: { value: new Vector2() },
    });
    this.sceneRT = rt(1, 1, { samples: opts.samples, depthBuffer: true });
    this.outgoingRT = rt(1, 1);
    this.mixRT = rt(1, 1);
    this.resize(1, 1);
  }

  get width(): number {
    return this.w;
  }

  get height(): number {
    return this.h;
  }

  /** Frame-sized targets: `w × h` output px. */
  resize(w: number, h: number): void {
    this.w = Math.max(1, Math.round(w));
    this.h = Math.max(1, Math.round(h));
    this.sceneRT.setSize(this.w, this.h);
    this.outgoingRT.setSize(this.w, this.h);
    this.mixRT.setSize(this.w, this.h);
    this.gradedRT?.setSize(this.w, this.h);
    this.accumRT?.setSize(this.w, this.h);
    for (const t of [...this.down, ...this.up]) t.dispose();
    this.down = [];
    this.up = [];
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const lw = Math.max(1, Math.floor(this.w / 2 ** (i + 1)));
      const lh = Math.max(1, Math.floor(this.h / 2 ** (i + 1)));
      this.down.push(rt(lw, lh));
      if (i < BLOOM_LEVELS - 1) this.up.push(rt(lw, lh));
    }
  }

  private draw(mat: ShaderMaterial, target: WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.quadScene, this.cam);
  }

  /** Bind the scene RT and clear it (colour = `clear`, depth). */
  beginScene(clear: Color): void {
    this.renderer.setRenderTarget(this.sceneRT);
    this.renderer.setClearColor(clear, 1);
    this.renderer.clear(true, true, false);
  }

  /** Composite a premultiplied frame-sized texture over the scene RT. */
  drawLayer(tex: Texture): void {
    this.layerMat.uniforms.tLayer!.value = tex;
    this.draw(this.layerMat, this.sceneRT);
  }

  /** Keep the scene RT (the outgoing scene) for the transition. */
  keepOutgoing(): void {
    this.copyMat.uniforms.tImage!.value = this.sceneRT.texture;
    this.copyMat.uniforms.uWeight!.value = 1;
    this.draw(this.copyMat, this.outgoingRT);
  }

  /** Outgoing (kept) → incoming (scene RT) at `progress`; returns the mixed frame. */
  transition(spec: TransitionSpec, progress: number, t: number, seed: number): Texture {
    const u = this.transitionMat.uniforms;
    u.tFrom!.value = this.outgoingRT.texture;
    u.tTo!.value = this.sceneRT.texture;
    u.uProgress!.value = progress;
    u.uKind!.value = transitionId(spec.kind);
    (u.uDir!.value as Vector2).set(spec.dir[0], spec.dir[1]);
    u.uTime!.value = t;
    u.uSeed!.value = seed;
    this.draw(this.transitionMat, this.mixRT);
    return this.mixRT.texture;
  }

  get sceneTexture(): Texture {
    return this.sceneRT.texture;
  }

  /** Bloom of `src`; returns the half-resolution bloom texture. */
  bloom(src: Texture): Texture {
    const d = this.downMat.uniforms;
    const s = this.settings;
    d.uThreshold!.value = s.threshold;
    d.uKnee!.value = s.knee;
    let srcTex = src;
    let srcW = this.w;
    let srcH = this.h;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      d.tSrc!.value = srcTex;
      (d.uTexel!.value as Vector2).set(1 / srcW, 1 / srcH);
      d.uPrefilter!.value = i === 0;
      const target = this.down[i]!;
      this.draw(this.downMat, target);
      srcTex = target.texture;
      srcW = target.width;
      srcH = target.height;
    }
    const u = this.upMat.uniforms;
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      const small = i === BLOOM_LEVELS - 2 ? this.down[i + 1]! : this.up[i + 1]!;
      u.tSrc!.value = small.texture;
      u.tAdd!.value = this.down[i]!.texture;
      (u.uTexel!.value as Vector2).set(0.5 / small.width, 0.5 / small.height);
      this.draw(this.upMat, this.up[i]!);
    }
    return this.up[0]!.texture;
  }

  private grainCell(pxPerUnit: number): number {
    return Math.max(1, Math.round(this.settings.grainCell * pxPerUnit));
  }

  /**
   * Final grade of `image` (+ `bloomTex`). `out = null` → the screen at `viewport` with
   * grain; `out = 'graded'` → the graded RT without grain (a motion-blur sample).
   */
  final(image: Texture, bloomTex: Texture, p: FinalParams, viewport: Viewport | 'graded'): void {
    const u = this.finalMat.uniforms;
    u.tImage!.value = image;
    u.tBloom!.value = bloomTex;
    u.uChroma!.value = p.chroma;
    (u.uChromaDir!.value as Vector2).set(p.chromaDir[0], p.chromaDir[1]);
    u.uFrame!.value = p.frame;
    u.uSeed!.value = p.seedUniform;
    u.uGrainCell!.value = this.grainCell(p.pxPerUnit);
    if (viewport === 'graded') {
      u.uGrain!.value = 0;
      (u.uOrigin!.value as Vector2).set(0, 0);
      this.draw(this.finalMat, this.ensureGraded());
      return;
    }
    u.uGrain!.value = this.settings.grain;
    (u.uOrigin!.value as Vector2).set(viewport.x, viewport.y);
    this.toScreen(viewport);
    this.draw(this.finalMat, null);
  }

  private ensureGraded(): WebGLRenderTarget {
    this.gradedRT ??= rt(this.w, this.h);
    return this.gradedRT;
  }

  private ensureAccum(): WebGLRenderTarget {
    this.accumRT ??= rt(this.w, this.h, {
      type: this.opts.halfFloat ? HalfFloatType : UnsignedByteType,
    });
    return this.accumRT;
  }

  /** Add the graded RT into the accumulation target at `weight` (`first` clears it). */
  accumulate(first: boolean, weight: number): void {
    const acc = this.ensureAccum();
    if (first) {
      this.renderer.setRenderTarget(acc);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear(true, false, false);
    }
    this.accumMat.uniforms.tImage!.value = this.ensureGraded().texture;
    this.accumMat.uniforms.uWeight!.value = weight;
    this.draw(this.accumMat, acc);
  }

  /** Present the accumulated frame to the screen with grain. */
  presentAccum(viewport: Viewport, p: FinalParams): void {
    const u = this.presentMat.uniforms;
    u.tImage!.value = this.ensureAccum().texture;
    u.uGrain!.value = this.settings.grain;
    u.uGrainCell!.value = this.grainCell(p.pxPerUnit);
    u.uFrame!.value = p.frame;
    u.uSeed!.value = p.seedUniform;
    u.uFlipY!.value = false;
    (u.uOrigin!.value as Vector2).set(viewport.x, viewport.y);
    this.toScreen(viewport);
    this.draw(this.presentMat, null);
  }

  /** Blit a texture to the screen as is (no grain). */
  blit(tex: Texture, viewport: Viewport): void {
    const u = this.presentMat.uniforms;
    u.tImage!.value = tex;
    u.uGrain!.value = 0;
    u.uFlipY!.value = false;
    this.toScreen(viewport);
    this.draw(this.presentMat, null);
  }

  private toScreen(v: Viewport): void {
    this.renderer.setRenderTarget(null);
    this.renderer.setViewport(v.x, v.y, v.w, v.h);
  }

  /** Bytes held by the render targets (estimate; MSAA counted per sample). */
  memoryEstimate(): number {
    const px = this.w * this.h;
    const samples = Math.max(1, this.opts.samples);
    let bytes = px * 4 * samples + px * 4 * samples + px * 4; // MSAA colour + depth + resolve
    bytes += px * 4 * 2; // outgoing + mix
    for (const t of [...this.down, ...this.up]) bytes += t.width * t.height * 4;
    if (this.gradedRT) bytes += px * 4;
    if (this.accumRT) bytes += px * (this.opts.halfFloat ? 8 : 4);
    return bytes;
  }

  dispose(): void {
    for (const t of [this.sceneRT, this.outgoingRT, this.mixRT, ...this.down, ...this.up])
      t.dispose();
    this.gradedRT?.dispose();
    this.accumRT?.dispose();
    this.down = [];
    this.up = [];
    for (const m of [
      this.copyMat,
      this.accumMat,
      this.layerMat,
      this.transitionMat,
      this.downMat,
      this.upMat,
      this.finalMat,
      this.presentMat,
    ])
      m.dispose();
  }
}

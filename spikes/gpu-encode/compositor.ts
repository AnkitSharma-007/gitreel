// Throwaway spike compositor: L0 three.js (gradient + 100 instanced boxes) → MSAA RT,
// L1 dotLottie canvas, L2 Canvas 2D text; one post pass composites them and adds
// bloom-lite (mip taps) + vignette + coarse grain. Deterministic in `frame`.
import { DotLottie } from '@lottiefiles/dotlottie-web';
import * as THREE from 'three';
import badge from './assets/spike-badge.json';

export type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
export type CanvasFactory = (w: number, h: number) => AnyCanvas;

const LOGICAL_W = 1080;
const LOGICAL_H = 1920;
const LOTTIE_PX = 512;
const BOX_COUNT = 100;

export interface Compositor {
  canvas: AnyCanvas;
  gl: WebGL2RenderingContext;
  lottieTotalFrames: number;
  /** Renders frame `frame` (30 fps) into `canvas`. Returns Lottie setFrame ms. */
  render(frame: number): { lottieMs: number };
  dispose(): void;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

// Domain-warped fbm gradient (IQ-style), hash noise only (no Math.random anywhere).
const GRADIENT_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform float uTime;
  uniform vec2 uAspect;
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = r * p * 2.02; a *= 0.5; }
    return v;
  }
  void main() {
    vec2 p = vUv * uAspect * 2.2;
    float t = uTime * 0.35;
    vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3 - t)));
    vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + t), fbm(p + 3.0 * q + vec2(8.3, 2.8) - t));
    float f = fbm(p + 3.0 * r);
    vec3 ink = vec3(0.027, 0.027, 0.047);
    vec3 violet = vec3(0.486, 0.361, 1.0);
    vec3 cyan = vec3(0.133, 0.827, 0.933);
    vec3 col = mix(ink, violet * 0.55, smoothstep(0.2, 0.9, f));
    col = mix(col, cyan * 0.5, smoothstep(0.55, 1.0, length(r)) * 0.6);
    col *= 0.55 + 0.45 * smoothstep(0.0, 0.7, q.y);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const BOX_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vColor;
  void main() {
    mat4 m = modelMatrix * instanceMatrix;
    vNormal = normalize(mat3(m) * normal);
    vColor = instanceColor;
    gl_Position = projectionMatrix * viewMatrix * m * vec4(position, 1.0);
  }
`;

const BOX_FRAG = /* glsl */ `
  precision highp float;
  varying vec3 vNormal;
  varying vec3 vColor;
  void main() {
    vec3 n = normalize(vNormal);
    float diff = max(dot(n, normalize(vec3(0.4, 0.8, 0.6))), 0.0);
    float rim = pow(1.0 - abs(n.z), 3.0);
    gl_FragColor = vec4(vColor * (0.22 + 0.9 * diff) + rim * vColor * 0.8, 1.0);
  }
`;

const POST_FRAG = /* glsl */ `
  precision highp float;
  varying vec2 vUv;
  uniform sampler2D tScene;
  uniform sampler2D tText;
  uniform sampler2D tLottie;
  uniform vec4 uLottieRect; // x, y (bottom-left, uv), w, h (uv)
  uniform vec2 uRes;
  uniform float uFrame;
  uniform float uMaxLod;
  float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
  vec3 bright(vec3 c) { return max(c - 0.55, 0.0) * 1.6; }
  void main() {
    vec3 base = texture2D(tScene, vUv).rgb;
    // Bloom-lite: thresholded taps from the scene RT's mip chain (no extra passes).
    vec3 bloom = vec3(0.0);
    vec2 px = 1.0 / uRes;
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398;
      vec2 o = vec2(cos(a), sin(a));
      bloom += bright(textureLod(tScene, vUv + o * px * 24.0, min(3.0, uMaxLod)).rgb);
      bloom += bright(textureLod(tScene, vUv + o * px * 64.0, min(5.0, uMaxLod)).rgb);
    }
    vec3 col = base + bloom * 0.09;
    // Lottie layer (premultiplied).
    vec2 luv = (vUv - uLottieRect.xy) / uLottieRect.zw;
    if (luv.x >= 0.0 && luv.x <= 1.0 && luv.y >= 0.0 && luv.y <= 1.0) {
      vec4 l = texture2D(tLottie, luv);
      col = l.rgb + col * (1.0 - l.a);
    }
    // Type layer (premultiplied).
    vec4 tx = texture2D(tText, vUv);
    col = tx.rgb + col * (1.0 - tx.a);
    // Vignette + coarse low-amplitude grain (2x2 px cells, ~2.5%).
    vec2 d = vUv - 0.5;
    col *= 1.0 - dot(d, d) * 0.7;
    float g = hash(floor(gl_FragCoord.xy / 2.0) + uFrame * 17.0) - 0.5;
    col += g * 0.05;
    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

async function createLottie(
  makeCanvas: CanvasFactory,
  wasmUrl: string,
): Promise<{ player: DotLottie; canvas: AnyCanvas }> {
  DotLottie.setWasmUrl(wasmUrl);
  const canvas = makeCanvas(LOTTIE_PX, LOTTIE_PX);
  const player = new DotLottie({
    canvas,
    data: JSON.stringify(badge),
    autoplay: false,
    loop: false,
    renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dotLottie load timeout (10 s)')), 10_000);
    player.addEventListener('load', () => {
      clearTimeout(timer);
      resolve();
    });
    player.addEventListener('loadError', (e) => {
      clearTimeout(timer);
      reject(new Error(`dotLottie loadError: ${String((e as { error?: unknown }).error)}`));
    });
  });
  return { player, canvas };
}

export async function createCompositor(opts: {
  makeCanvas: CanvasFactory;
  width: number;
  height: number;
  lottieWasmUrl: string;
  fontsReady: Promise<void>;
}): Promise<Compositor> {
  const { width, height, makeCanvas } = opts;
  const canvas = makeCanvas(width, height);
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: true,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  }) as WebGL2RenderingContext | null;
  if (!gl) throw new Error('webgl2 context unavailable on this canvas');

  const renderer = new THREE.WebGLRenderer({ canvas, context: gl, antialias: false });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // custom shaders, no conversion
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.autoClear = false;

  const samples = Math.min(4, Number(gl.getParameter(gl.MAX_SAMPLES)) || 0);
  const rt = new THREE.WebGLRenderTarget(width, height, {
    samples,
    depthBuffer: true,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
  });
  const maxLod = Math.floor(Math.log2(Math.max(width, height)));

  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  // L0a: gradient field.
  const gradientMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: GRADIENT_FRAG,
    uniforms: { uTime: { value: 0 }, uAspect: { value: new THREE.Vector2(1, height / width) } },
    depthTest: false,
    depthWrite: false,
  });
  const bgScene = new THREE.Scene();
  const bgMesh = new THREE.Mesh(tri, gradientMat);
  bgMesh.frustumCulled = false;
  bgScene.add(bgMesh);

  // L0b: 100 instanced boxes.
  const boxScene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
  cam.position.set(0, 0, 14);
  const boxMat = new THREE.ShaderMaterial({ vertexShader: BOX_VERT, fragmentShader: BOX_FRAG });
  const boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.55, 0.55), boxMat, BOX_COUNT);
  boxes.frustumCulled = false;
  const rand = mulberry32(0x5eed);
  const palette = [
    new THREE.Color(0.486, 0.361, 1.0),
    new THREE.Color(0.133, 0.827, 0.933),
    new THREE.Color(1.0, 0.42, 0.7),
    new THREE.Color(1.0, 1.0, 1.0),
  ];
  const seeds = Array.from({ length: BOX_COUNT }, (_, i) => {
    const c = palette[i % palette.length]!.clone().multiplyScalar(i % 9 === 0 ? 1.6 : 1); // a few hot ones for bloom
    boxes.setColorAt(i, c);
    return { phase: rand() * Math.PI * 2, radius: 1.5 + rand() * 3.2, y: (rand() - 0.5) * 13, spin: 0.5 + rand() * 1.5 };
  });
  boxScene.add(boxes);
  const dummy = new THREE.Object3D();

  // L2: type layer (Canvas 2D at output size, authored in 1080×1920 logical units).
  const textCanvas = makeCanvas(width, height);
  const ctx = textCanvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('2d context unavailable for the text layer');
  const textTex = new THREE.CanvasTexture(textCanvas as OffscreenCanvas);
  textTex.premultiplyAlpha = true;
  textTex.generateMipmaps = false;
  textTex.minFilter = THREE.LinearFilter;
  textTex.colorSpace = THREE.NoColorSpace;

  // L1: Lottie.
  const lottie = await createLottie(makeCanvas, opts.lottieWasmUrl);
  const lottieTex = new THREE.CanvasTexture(lottie.canvas as OffscreenCanvas);
  lottieTex.premultiplyAlpha = true;
  lottieTex.generateMipmaps = false;
  lottieTex.minFilter = THREE.LinearFilter;
  lottieTex.colorSpace = THREE.NoColorSpace;

  await opts.fontsReady;

  const lottieSize = 560 / LOGICAL_W; // in uv-x
  const lottieRect = new THREE.Vector4(
    0.5 - lottieSize / 2,
    1 - (1150 + 560) / LOGICAL_H, // top at y=1150 logical
    lottieSize,
    560 / LOGICAL_H,
  );
  const postMat = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: POST_FRAG,
    uniforms: {
      tScene: { value: rt.texture },
      tText: { value: textTex },
      tLottie: { value: lottieTex },
      uLottieRect: { value: lottieRect },
      uRes: { value: new THREE.Vector2(width, height) },
      uFrame: { value: 0 },
      uMaxLod: { value: maxLod },
    },
    depthTest: false,
    depthWrite: false,
  });
  const postScene = new THREE.Scene();
  const postMesh = new THREE.Mesh(tri, postMat);
  postMesh.frustumCulled = false;
  postScene.add(postMesh);

  const scale = width / LOGICAL_W;

  function drawText(frame: number) {
    const c = ctx!;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, width, height);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    const t = frame / 30;
    const k = Math.min(1, t / 1.5);
    const ease = 1 - Math.pow(1 - k, 3);
    c.fillStyle = '#ffffff';
    c.textBaseline = 'alphabetic';
    c.font = '800 112px Bricolage';
    c.fillText('GPU spike', 96, 400 + (1 - ease) * 60);
    c.font = '500 44px "Geist Mono"';
    c.fillStyle = 'rgba(255,255,255,0.72)';
    c.fillText('three.js + dotLottie + 2D type', 96, 480);
    const n = Math.round(ease * 1234);
    c.font = '800 260px Bricolage';
    c.fillStyle = '#ffffff';
    c.fillText(n.toLocaleString('en-US'), 90, 860);
    c.font = '500 48px "Geist Mono"';
    c.fillStyle = 'rgba(255,255,255,0.8)';
    c.fillText(`frame ${String(frame).padStart(3, '0')} / 090   t=${t.toFixed(3)}s`, 96, 1540);
  }

  return {
    canvas,
    gl,
    lottieTotalFrames: lottie.player.totalFrames,
    render(frame: number) {
      const t = frame / 30;
      gradientMat.uniforms.uTime!.value = t;
      for (let i = 0; i < BOX_COUNT; i++) {
        const s = seeds[i]!;
        const a = s.phase + t * 0.9;
        dummy.position.set(Math.cos(a) * s.radius, s.y + Math.sin(t * 1.3 + s.phase) * 0.4, Math.sin(a) * s.radius - 2);
        dummy.rotation.set(t * s.spin, t * s.spin * 0.7, s.phase);
        dummy.updateMatrix();
        boxes.setMatrixAt(i, dummy.matrix);
      }
      boxes.instanceMatrix.needsUpdate = true;
      if (frame === 0 && boxes.instanceColor) boxes.instanceColor.needsUpdate = true;

      const l0 = performance.now();
      lottie.player.setFrame(Math.min(frame, lottie.player.totalFrames - 1));
      const lottieMs = performance.now() - l0;
      lottieTex.needsUpdate = true;

      drawText(frame);
      textTex.needsUpdate = true;

      renderer.setRenderTarget(rt);
      renderer.clear(true, true, false);
      renderer.render(bgScene, orthoCam);
      renderer.render(boxScene, cam);
      renderer.setRenderTarget(null);
      postMat.uniforms.uFrame!.value = frame;
      renderer.render(postScene, orthoCam);
      return { lottieMs };
    },
    dispose() {
      lottie.player.destroy();
      textTex.dispose();
      lottieTex.dispose();
      rt.dispose();
      tri.dispose();
      boxes.geometry.dispose();
      boxes.dispose();
      gradientMat.dispose();
      boxMat.dispose();
      postMat.dispose();
      renderer.dispose();
    },
  };
}

/** Load woff2 fonts into `set` (self.fonts in a worker, document.fonts on main). */
export async function loadFonts(
  set: FontFaceSet | null,
  fonts: { family: string; url: string; weight: string }[],
): Promise<void> {
  if (!set) throw new Error('no FontFaceSet in this scope');
  await Promise.all(
    fonts.map(async (f) => {
      const face = new FontFace(f.family, `url(${f.url})`, { weight: f.weight });
      await face.load();
      set.add(face);
    }),
  );
}

/**
 * The last post stages (plan §1.6): chromatic impact residue → + bloom → 3D-LUT grade →
 * vignette → coarse grain → output. Plus the tiny passes around it: copy/accumulate,
 * premultiplied layer-over, and the present pass used after motion-blur accumulation.
 */
import { NOISE } from './common';

/** Grain cells of `uGrainCell` output px, seeded by frame index (plan §2.5: 2–3 %). */
const GRAIN = /* glsl */ `
float grainAt(vec2 fragCoord, vec2 origin, float cell, float frame, float seed) {
  vec2 c = floor((fragCoord - origin) / cell);
  return hash12(c + seedOffset(seed) + vec2(frame * 17.0, frame * 31.0)) - 0.5;
}
`;

export const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tImage;
uniform sampler2D tBloom;
uniform sampler3D tLut;
uniform float uBloom;
uniform float uLutMix;
uniform float uLutSize;
uniform float uVignette;
uniform float uGrain;
uniform float uGrainCell;
uniform float uFrame;
uniform float uSeed;
uniform float uChroma;
uniform vec2 uChromaDir;
uniform vec2 uOrigin;
${NOISE}
${GRAIN}
void main() {
  vec3 col;
  if (uChroma > 0.0) {
    vec2 o = uChromaDir * uChroma * 0.018;
    col = vec3(texture2D(tImage, vUv + o).r, texture2D(tImage, vUv).g, texture2D(tImage, vUv - o).b);
  } else {
    col = texture2D(tImage, vUv).rgb;
  }
  col += texture2D(tBloom, vUv).rgb * uBloom;
  col = clamp(col, 0.0, 1.0);
  vec3 lutUv = col * ((uLutSize - 1.0) / uLutSize) + 0.5 / uLutSize;
  col = mix(col, texture(tLut, lutUv).rgb, uLutMix);
  vec2 d = vUv - 0.5;
  col *= 1.0 - dot(d, d) * uVignette;
  if (uGrain > 0.0) col += grainAt(gl_FragCoord.xy, uOrigin, uGrainCell, uFrame, uSeed) * uGrain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/** Present an accumulated (or Lite) frame, optionally adding grain. */
export const PRESENT_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tImage;
uniform float uGrain;
uniform float uGrainCell;
uniform float uFrame;
uniform float uSeed;
uniform vec2 uOrigin;
uniform bool uFlipY;
${NOISE}
${GRAIN}
void main() {
  vec2 uv = uFlipY ? vec2(vUv.x, 1.0 - vUv.y) : vUv;
  vec3 col = texture2D(tImage, uv).rgb;
  if (uGrain > 0.0) col += grainAt(gl_FragCoord.xy, uOrigin, uGrainCell, uFrame, uSeed) * uGrain;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/** `rgb × uWeight` (alpha = weight): a plain copy at weight 1, or one accumulation sample. */
export const COPY_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tImage;
uniform float uWeight;
void main() {
  gl_FragColor = vec4(texture2D(tImage, vUv).rgb * uWeight, uWeight);
}
`;

/** A premultiplied texture over the target (blend One, OneMinusSrcAlpha). */
export const LAYER_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tLayer;
void main() {
  gl_FragColor = texture2D(tLayer, vUv);
}
`;

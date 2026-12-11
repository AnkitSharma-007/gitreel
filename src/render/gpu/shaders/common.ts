/**
 * Shared GLSL chunks. Shaders are authored GLSL 1-style (`texture2D`, `gl_FragColor`,
 * `varying`); three.js maps them onto GLSL ES 3.00 for WebGL2, so `texture()` /
 * `textureLod()` / `sampler3D` work too.
 *
 * Determinism: no random calls anywhere. Every "random" value comes from the
 * hash-without-sine functions below, offset by `uSeed` (a float in [0, 1), see
 * `seedUniform()`), and every animation from `uTime`.
 */

/** Fullscreen triangle: `position` ∈ {(-1,-1), (3,-1), (-1,3)}; camera matrices ignored. */
export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** Hash-based noise (Dave Hoskins' hash without sine) + value noise + fbm. */
export const NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 r = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * vnoise(p);
    p = r * p * 2.02;
    a *= 0.5;
  }
  return v;
}
/** A lattice offset per seed, so two logins get different (but stable) fields. */
vec2 seedOffset(float seed) {
  return vec2(seed * 317.0, fract(seed * 41.37) * 271.0);
}
`;

export const LUMA = /* glsl */ `
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

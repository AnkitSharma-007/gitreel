/**
 * Domain-warped flow-gradient background (plan §2.5 L0): two fbm warps of an fbm field,
 * coloured from the scene's palette pair over ink. `uIntensity` blooms it up from black
 * (Opener), `uTime` drifts it. Display-space output.
 */
import { NOISE } from './common';

export const FLOW_FRAG = /* glsl */ `
varying vec2 vUv;
uniform float uTime;
uniform float uSeed;
uniform float uIntensity;
uniform float uScale;
uniform float uSpeed;
uniform float uVeins;
uniform vec3 uColorA;
uniform vec3 uColorB;
uniform vec3 uInk;
uniform vec2 uAspect;
${NOISE}
void main() {
  vec2 p = (vUv - 0.5) * uAspect * uScale + seedOffset(uSeed);
  float t = uTime * uSpeed;
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3 - t)));
  vec2 r = vec2(fbm(p + 3.0 * q + vec2(1.7, 9.2) + 0.7 * t),
                fbm(p + 3.0 * q + vec2(8.3, 2.8) - 0.6 * t));
  float f = fbm(p + 3.0 * r);
  vec3 col = mix(uInk, uColorA * 0.62, smoothstep(0.25, 0.85, f));
  col = mix(col, uColorB * 0.6, smoothstep(0.5, 1.05, length(r)) * 0.65);
  col = mix(uInk, col, 0.45 + 0.55 * smoothstep(0.0, 0.75, q.y));
  // Thin bright veins: the only part of the field that reaches the bloom threshold.
  col += uColorB * pow(smoothstep(0.55, 0.95, f * length(q) * 1.4), 3.0) * 0.55 * uVeins;
  gl_FragColor = vec4(mix(uInk, col, uIntensity), 1.0);
}
`;

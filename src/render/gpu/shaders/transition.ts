/**
 * Scene transitions (plan §5.4), one shader switched by `uKind`
 * (`TRANSITION_KINDS` order in `../transitions.ts`):
 * 0 crossfade · 1 zoom-blur · 2 directional luma wipe · 3 chromatic split.
 * `tFrom` = outgoing scene, `tTo` = incoming scene (drawn at tLocal 0), `uProgress` 0 → 1.
 */
import { LUMA, NOISE } from './common';

export const TRANSITION_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tFrom;
uniform sampler2D tTo;
uniform float uProgress;
uniform int uKind;
uniform vec2 uDir;
uniform float uTime;
uniform float uSeed;
${NOISE}
${LUMA}

vec3 radialBlur(sampler2D tex, vec2 uv, float zoom, float strength) {
  vec2 c = vec2(0.5);
  vec2 d = (uv - c) / zoom;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 12; i++) {
    float s = 1.0 - strength * float(i) / 11.0;
    acc += texture2D(tex, c + d * s).rgb;
  }
  return acc / 12.0;
}

vec3 split(sampler2D tex, vec2 uv, vec2 o) {
  return vec3(texture2D(tex, uv + o).r, texture2D(tex, uv).g, texture2D(tex, uv - o).b);
}

void main() {
  float p = clamp(uProgress, 0.0, 1.0);
  float e = sin(3.14159265 * p);
  vec3 col;
  if (uKind == 1) {
    // Zoom-blur: punch into the outgoing frame, land on the incoming one.
    float m = smoothstep(0.35, 0.65, p);
    vec3 a = radialBlur(tFrom, vUv, 1.0 + 0.45 * p, 0.22 * e);
    vec3 b = radialBlur(tTo, vUv, 1.0 - 0.18 * (1.0 - p), 0.22 * e);
    col = mix(a, b, m) + vec3(pow(e, 8.0) * 0.06);
  } else if (uKind == 2) {
    // Directional luma wipe: the front travels along uDir; bright parts of the
    // incoming frame lead it. A thin glowing edge rides the front.
    float soft = 0.08;
    vec3 a = texture2D(tFrom, vUv).rgb;
    vec3 b = texture2D(tTo, vUv).rgb;
    float ramp = dot(vUv - 0.5, uDir) + 0.5;
    float jitter = (vnoise(vUv * 9.0 + seedOffset(uSeed)) - 0.5) * 0.06;
    float v = ramp * 0.8 + (1.0 - luma(b)) * 0.2 + jitter;
    float edge = p * (1.0 + 2.0 * soft) - soft;
    float mask = 1.0 - smoothstep(edge - soft, edge + soft, v);
    float glow = clamp(1.0 - abs(v - edge) / soft, 0.0, 1.0);
    col = mix(a, b, mask) + vec3(glow * glow * 0.28 * e);
  } else if (uKind == 3) {
    // Chromatic split: RGB tear along uDir, a hard cut at the midpoint, a short flash.
    vec2 o = uDir * e * 0.028;
    float m = smoothstep(0.44, 0.56, p);
    col = mix(split(tFrom, vUv, o), split(tTo, vUv, o), m) + vec3(pow(e, 6.0) * 0.12);
  } else {
    float m = p < 0.5 ? 2.0 * p * p : 1.0 - pow(-2.0 * p + 2.0, 2.0) / 2.0;
    col = mix(texture2D(tFrom, vUv).rgb, texture2D(tTo, vUv).rgb, m);
  }
  gl_FragColor = vec4(col, 1.0);
}
`;

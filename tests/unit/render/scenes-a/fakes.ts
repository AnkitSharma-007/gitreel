/**
 * A no-op Canvas 2D fake for the P13 scene tests whose `measureText` is deliberately
 * pessimistic (wider than Bricolage / Geist / Geist Mono), so "no overflow" here leaves
 * headroom for the real fonts.
 */
import type { Ctx2D, RenderInput, TextReport } from '@/render/types';

function sizeOf(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 10;
}

/** Pessimistic advance width of `text` in `font`. */
export function wideWidth(text: string, font: string): number {
  const size = sizeOf(font);
  if (font.includes('Mono')) return [...text].length * size * 0.62;
  const k = font.includes('Display') ? 1.06 : 1;
  let w = 0;
  for (const ch of text) {
    const e = /[A-Z]/.test(ch)
      ? 0.68
      : /\d/.test(ch)
        ? 0.62
        : /[a-z]/.test(ch)
          ? 0.57
          : ch === ' '
            ? 0.28
            : 0.42;
    w += size * e * k;
  }
  return w;
}

export function wideCtx(): { ctx: Ctx2D } {
  const state: Record<string, unknown> = { font: '10px sans-serif', globalAlpha: 1 };
  const gradient = () => ({ addColorStop() {} });
  const methods: Record<string, (...a: unknown[]) => unknown> = {
    measureText: (t) => ({ width: wideWidth(String(t), String(state.font)) }),
    createLinearGradient: gradient,
    createRadialGradient: gradient,
  };
  const ctx = new Proxy(
    {},
    {
      get: (_t, prop: string) =>
        methods[prop] ??
        (prop in state ? state[prop] : prop === 'roundRect' ? undefined : () => {}),
      set: (_t, prop: string, v: unknown) => ((state[prop] = v), true),
    },
  ) as Ctx2D;
  return { ctx };
}

/** `input` with a debug sink collecting text reports. */
export function withReports(input: RenderInput): { input: RenderInput; reports: TextReport[] } {
  const reports: TextReport[] = [];
  return { input: { ...input, debug: { text: (r) => reports.push(r) } }, reports };
}

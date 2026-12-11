/**
 * A recording fake of the Canvas 2D API for Node unit tests. Every method call and
 * property write is appended to `log`, so two renders can be compared call-for-call.
 * `measureText` is deterministic: width = code points × size × factor (CJK = 1 em,
 * digits = 0.6 em, others = 0.55 em).
 */
import type { RenderCanvas } from '@/render/types';

const CJK = /[ᄀ-ᇿ⺀-鿿가-힯豈-﫿＀-￯]/u;

export function fontSize(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font);
  return m ? Number(m[1]) : 10;
}

export function fakeWidth(text: string, font: string): number {
  const size = fontSize(font);
  let w = 0;
  for (const ch of text) w += size * (CJK.test(ch) ? 1 : /\d/.test(ch) ? 0.6 : 0.55);
  return w;
}

/** A minimal `TextMeasurer`. */
export function fakeMeasurer(): { font: string; measureText(t: string): { width: number } } {
  return {
    font: '10px sans-serif',
    measureText(t: string) {
      return { width: fakeWidth(t, this.font) };
    },
  };
}

export interface FakeCanvas {
  canvas: RenderCanvas;
  log: string[];
}

function fmt(v: unknown): string {
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(4);
  if (typeof v === 'string') return JSON.stringify(v);
  if (v && typeof v === 'object' && 'tag' in v) return String((v as { tag: string }).tag);
  return typeof v;
}

export function createFakeCanvas(width = 0, height = 0, log: string[] = []): FakeCanvas {
  const state: Record<string, unknown> = {
    font: '10px sans-serif',
    globalAlpha: 1,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    direction: 'inherit',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    globalCompositeOperation: 'source-over',
    imageSmoothingEnabled: true,
  };
  let gradients = 0;
  const canvasObj = { width, height, getContext: () => ctx } as unknown as RenderCanvas;
  const methods: Record<string, (...args: unknown[]) => unknown> = {
    measureText: (t) => ({ width: fakeWidth(String(t), String(state.font)) }),
    createLinearGradient: () => ({
      tag: `lg${gradients++}`,
      addColorStop: (o: number, c: string) => log.push(`stop ${fmt(o)} ${c}`),
    }),
    createRadialGradient: () => ({
      tag: `rg${gradients++}`,
      addColorStop: (o: number, c: string) => log.push(`stop ${fmt(o)} ${c}`),
    }),
    createPattern: () => ({ tag: 'pattern' }),
    createImageData: (w, h) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Number(w) * Number(h) * 4),
    }),
    getImageData: (_x, _y, w, h) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Number(w) * Number(h) * 4),
    }),
  };
  const ctx: object = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === 'canvas') return canvasObj;
        if (prop in methods) {
          return (...args: unknown[]) => {
            log.push(`${prop}(${args.map(fmt).join(',')})`);
            return methods[prop]!(...args);
          };
        }
        if (prop in state) return state[prop];
        if (prop === 'roundRect') return undefined;
        return (...args: unknown[]) => {
          log.push(`${prop}(${args.map(fmt).join(',')})`);
        };
      },
      set(_t, prop: string, value: unknown) {
        state[prop] = value;
        log.push(`${prop}=${fmt(value)}`);
        return true;
      },
    },
  );
  return { canvas: canvasObj, log };
}

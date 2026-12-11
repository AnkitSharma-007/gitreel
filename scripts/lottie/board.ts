/**
 * Generates `design/style-board.html`: the visual contract for P13/P14.
 *
 * The page is fully self-contained so it opens straight from disk (file://) with
 * no server and no network: the Lottie JSON, the six brand font faces and the
 * real `@lottiefiles/dotlottie-web` player (JS + WASM, MIT) are embedded. The
 * readable part (content, CSS, board script) comes first; the embedded blobs
 * follow at the end of the file.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { TARGET_YEAR } from '../../src/config/app';
import { COLORS, TONE_ACCENTS } from '../../src/config/tokens';
import { contrastRatio } from '../../src/core/compute/languages';
import { ARCHETYPES } from '../../src/core/copy/archetypes';
import type { Tone } from '../../src/core/types';
import { ARCHETYPE_DUOTONES, createPalette, HEAT_SCALE, over } from '../../src/render/palette';
import { CUES } from '../../src/render/timeline';
import { BADGES } from './badges';
import type { BuiltAsset } from './catalog';
import { EASE, type Ease } from './dsl';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** JSON that is safe inside a `<script>` element. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');

const FONT_FILES = [
  ['GitReel Display', 700, 'BricolageGrotesque-Bold.woff2'],
  ['GitReel Display', 800, 'BricolageGrotesque-ExtraBold.woff2'],
  ['GitReel Sans', 400, 'Geist-Regular.woff2'],
  ['GitReel Sans', 500, 'Geist-Medium.woff2'],
  ['GitReel Sans', 600, 'Geist-SemiBold.woff2'],
  ['GitReel Mono', 500, 'GeistMono-Medium.woff2'],
] as const;

function fontFaces(root: string): string {
  return FONT_FILES.map(([family, weight, file]) => {
    const b64 = readFileSync(join(root, 'public', 'fonts', file)).toString('base64');
    return `@font-face{font-family:"${family}";font-weight:${weight};font-style:normal;font-display:block;src:url(data:font/woff2;base64,${b64}) format("woff2")}`;
  }).join('\n');
}

/** The dotLottie ESM bundle, rewritten to publish its exports on `globalThis`. */
function dotLottieModule(): { js: string; wasm: string; version: string } {
  const require = createRequire(import.meta.url);
  const dist = dirname(require.resolve('@lottiefiles/dotlottie-web'));
  const pkg = JSON.parse(readFileSync(join(dist, '..', 'package.json'), 'utf8')) as {
    version: string;
  };
  const src = readFileSync(join(dist, 'index.js'), 'utf8');
  const m = /export\{([^}]*)\};?\s*(\/\/# sourceMappingURL=\S+)?\s*$/.exec(src);
  if (!m) throw new Error('dotlottie-web: unexpected bundle format (no trailing export{…})');
  const pairs = m[1]!.split(',').map((p) => {
    const [local, exported] = p.trim().split(/\s+as\s+/);
    return `${exported ?? local}:${local}`;
  });
  if (src.includes('</script')) throw new Error('dotlottie-web bundle contains </script');
  const js = `${src.slice(0, m.index)}\nglobalThis.__dotlottie={${pairs.join(',')}};dispatchEvent(new Event('dotlottie-ready'));`;
  const wasm = readFileSync(join(dist, 'dotlottie-player.wasm')).toString('base64');
  return { js, wasm, version: pkg.version };
}

function ratio(fg: string, bg: string): number {
  return contrastRatio(fg, bg);
}

function grade(r: number): string {
  if (r >= 4.5) return '<span class="ok">AA body</span>';
  if (r >= 3) return '<span class="mid">display ≥ 48 px</span>';
  return '<span class="no">decor only</span>';
}

function paletteSection(): string {
  const ink = COLORS['ink-950'];
  const paper64 = over(COLORS.paper, 0.64, ink);
  const tokens = Object.entries(COLORS).map(([name, value]) => {
    const solid = name === 'paper-64' ? paper64 : value;
    const onInk = ratio(solid, ink);
    const onInk900 = ratio(solid, COLORS['ink-900']);
    const paperOn = ratio(COLORS.paper, solid);
    const inkOn = ratio(ink, solid);
    return `<tr>
      <td><span class="chip" style="background:${value}"></span></td>
      <td><code>${esc(name)}</code></td><td><code>${esc(value)}</code>${name === 'paper-64' ? `<br><small>= <code>${paper64}</code> on ink-950</small>` : ''}</td>
      <td>${onInk.toFixed(2)} ${grade(onInk)}</td>
      <td>${onInk900.toFixed(2)} ${grade(onInk900)}</td>
      <td>${paperOn.toFixed(2)} ${grade(paperOn)}</td>
      <td>${inkOn.toFixed(2)} ${grade(inkOn)}</td>
    </tr>`;
  });
  const sceneNames = [
    'opener',
    'heatwave',
    'streak',
    'stack',
    'impact',
    'archetype',
    'finale',
  ] as const;
  const strip = (tone: Tone) => {
    const p = createPalette(tone, 'streak-machine');
    return sceneNames
      .map((id) => {
        const [a, b] = id === 'archetype' ? [COLORS.ultraviolet, COLORS.magenta] : p.scenes[id];
        const bg =
          id === 'archetype'
            ? 'repeating-linear-gradient(135deg,#0E0E17 0 10px,#2A2A3A 10px 20px)'
            : `linear-gradient(135deg,${a},${b})`;
        return `<div class="scene" style="background:${bg}"><span>${id === 'archetype' ? 'archetype: per-badge duotone ↓' : id}</span></div>`;
      })
      .join('');
  };
  const duos = Object.entries(ARCHETYPE_DUOTONES)
    .map(
      ([id, [a, b]]) =>
        `<div class="duo" style="background:linear-gradient(135deg,${a},${b})"><span>${esc(ARCHETYPES[id as keyof typeof ARCHETYPES].name)}</span></div>`,
    )
    .join('');
  const heat = HEAT_SCALE.map(
    (h, i) => `<div class="heat" style="background:${h}"><span>${i}</span></div>`,
  ).join('');
  return `<section id="palette"><h2>Palette</h2>
  <p>Brand tokens from <code>src/config/tokens.ts</code> (the same values feed Tailwind, the canvas palette and OG images). Contrast = WCAG 2 ratio. Body text needs ≥ 4.5, display text ≥ 48 px needs ≥ 3 (plan §5.2).</p>
  <div class="scroll"><table class="tokens"><thead><tr><th></th><th>token</th><th>value</th><th>as text on ink-950</th><th>as text on ink-900</th><th>paper on it</th><th>ink-950 on it</th></tr></thead><tbody>${tokens.join('')}</tbody></table></div>
  <h3>Scene gradients: Clean vs Roast</h3>
  <div class="tone-row"><b>Clean</b><div class="scenes">${strip('clean')}</div></div>
  <div class="tone-row"><b>Roast</b><div class="scenes">${strip('roast')}</div></div>
  <h3>Archetype duotones (scene 6 background + emblem colors, both tones)</h3><div class="duos">${duos}</div>
  <h3>Heat scale (levels 0–4), deliberately not GitHub green</h3><div class="heats">${heat}</div>
  </section>`;
}

function typeSection(): string {
  const year = TARGET_YEAR;
  const rows: [string, string, string, string, string][] = [
    ['Hero numerals', 'GitReel Display', '800', '260px', '12,847'],
    ['Display / headline', 'GitReel Display', '700', '100px', `Your ${year} in code`],
    ['Subhead', 'GitReel Sans', '600', '56px', '47-day streak, your longest yet'],
    [
      'Body',
      'GitReel Sans',
      '400',
      '42px',
      'You showed up day after day. Consistency is your superpower.',
    ],
    ['Body (medium)', 'GitReel Sans', '500', '42px', 'Top repo: fixture-org/skyline · 1,204 stars'],
    ['Label / caption', 'GitReel Mono', '500', '30px', 'CONTRIBUTIONS · PEAK DAY · MAR 14'],
  ];
  const specimens = rows
    .map(
      ([role, family, weight, size, text]) => `<div class="specimen">
      <div class="meta"><b>${role}</b> · ${family.replace('GitReel ', '')} ${weight} · ${size}${family.includes('Mono') ? ' · tracking +4 %' : ''}</div>
      <div class="sample" style="font-family:'${family}';font-weight:${weight};font-size:${size};${family.includes('Mono') ? 'letter-spacing:0.04em;' : ''}${role.startsWith('Hero') ? 'font-variant-numeric:tabular-nums;line-height:1;' : 'line-height:1.1;'}">${esc(text)}</div>
    </div>`,
    )
    .join('');
  return `<section id="type"><h2>Type</h2>
  <p>Real sizes: 1 logical px of the 1080-px-wide 9:16 frame = 1 CSS px here, so the frame below is exactly as wide as the video (scroll sideways on small screens). Fonts: Bricolage Grotesque (display) and Geist / Geist Mono (OFL), static instances, embedded here from <code>public/fonts</code>. Lottie files never contain text: all words are drawn by the type layer.</p>
  <div class="scroll"><div class="frame1080">${specimens}</div></div>
  </section>`;
}

function curve(name: string, e: readonly [number, number, number, number]): string {
  const [x1, y1, x2, y2] = e;
  const W = 120;
  const H = 90;
  const pad = 20;
  const X = (x: number) => (x * W).toFixed(1);
  const Y = (y: number) => (pad + H - y * H).toFixed(1);
  return `<figure class="curve"><svg viewBox="0 0 ${W} ${H + 2 * pad}" width="${W}" height="${H + 2 * pad}">
    <line x1="0" y1="${Y(0)}" x2="${W}" y2="${Y(0)}" class="axis"/><line x1="0" y1="${Y(1)}" x2="${W}" y2="${Y(1)}" class="axis"/>
    <path d="M0 ${Y(0)} C${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${W} ${Y(1)}" class="bez"/>
  </svg><figcaption><code>${name}</code><br><small>${e.join(', ')}</small></figcaption></figure>`;
}

function motionSection(): string {
  const curves = (Object.entries(EASE) as [string, Ease][])
    .flatMap(([n, e]) => (e === 'hold' ? [] : [curve(n, e)]))
    .join('');
  return `<section id="motion"><h2>Motion language</h2>
  <div class="cols">
  <div><h3>Rules (plan §5.4, §5.10)</h3><ul class="rules">
    <li><b>One hero move per beat.</b> 120 BPM, so a beat is 0.5 s (15 frames). Scene cuts, counters and reveals snap to the beat grid in <code>src/render/timeline.ts</code>.</li>
    <li><b>At most 2 focal motions at once</b> per scene.</li>
    <li><b>Ease out on entrances, snap on hits.</b> Entrances 450–700 ms (<code>outExpo</code> / <code>outBack</code>), exits 250 ms.</li>
    <li><b>Stagger 60–90 ms</b>: assets use 2 frames (67 ms) between parts.</li>
    <li><b>Hold the final readable state ≥ 1.5 s.</b> Every asset ends on a still frame (its <code>settle</code> frame onward), or loops seamlessly (flames).</li>
    <li><b>Camera moves are continuous</b> across a scene: no jerks.</li>
    <li><b>Frame 0 is never blank:</b> every asset starts from a bright seed that flashes out as the shape snaps in.</li>
    <li><b>Tone rule:</b> the frame carries the tone, the emblem carries the identity. Rim, sparks and plate tint swap (Clean ultraviolet→cyan, Roast magenta→ember); the emblem keeps its archetype duotone.</li>
    <li><b>Construction:</b> dark ink plate + gradient rim (26 px) + paper hairline (24 %) + emblem in duotone / paper, round caps and joins, corner radii ≥ 40 px on plates.</li>
  </ul></div>
  <div><h3>Badge choreography (60 frames = 2.0 s, starts on the hit at ${CUES.hit.toFixed(1)} s)</h3>
  <table class="beats"><tbody>
    <tr><td>0–9</td><td>seed flash (paper disc → 520 %, fades)</td></tr>
    <tr><td>0–16</td><td>plate snaps 35 % → 100 % (<code>outBackSoft</code>), untwists −10° → 0°</td></tr>
    <tr><td>2–20</td><td>rim draws on (trim, <code>outExpo</code>); hairline 8–26</td></tr>
    <tr><td>10–32</td><td>emblem parts pop / draw in, 2 frames apart (<code>outBack</code>, 14 frames)</td></tr>
    <tr><td>24–38</td><td>12-ray burst in the tone secondary; twinkles pop at 28 and 32</td></tr>
    <tr><td>40–59</td><td>hold: final readable state (<code>settle</code> = 40)</td></tr>
  </tbody></table>
  <p class="note">In scene 6, drive the badge with <code>frame = min(59, round(tLocal × 30))</code> so it assembles on the hit and then holds.</p>
  </div></div>
  <h3>Easing presets (<code>scripts/lottie/dsl.ts</code> → <code>EASE</code>)</h3><div class="curves">${curves}</div>
  </section>`;
}

function card(b: BuiltAsset, extra = ''): string {
  const e = b.entry;
  return `<figure class="asset" data-id="${e.id}" data-kind="${e.kind}" data-tone="${e.tone ?? ''}">
    <div class="stage" data-bg="${esc(stageBg(b))}"><canvas data-asset="${e.id}"></canvas>${extra}</div>
    <figcaption><code>${e.file}</code><small>${(b.bytes / 1024).toFixed(1)} KB · ${e.frames} fr · settle ${e.settle}${e.loop ? ` · loop ${e.loop[0]}–${e.loop[1]}` : ''}</small></figcaption>
  </figure>`;
}

function stageBg(b: BuiltAsset): string {
  const e = b.entry;
  if (e.kind === 'badge' && e.archetype) {
    const [a, c] = ARCHETYPE_DUOTONES[e.archetype];
    return `linear-gradient(135deg,${a},${c})`;
  }
  if (e.kind === 'sticker' && e.tone) {
    const { primary, secondary } = TONE_ACCENTS[e.tone];
    return `linear-gradient(135deg,${primary},${secondary})`;
  }
  return COLORS['ink-900'];
}

function assetsSection(built: readonly BuiltAsset[]): string {
  const find = (id: string) => {
    const b = built.find((x) => x.entry.id === id);
    if (!b) throw new Error(`board: missing asset ${id}`);
    return b;
  };
  const badges = BADGES.map((d) => {
    const name = ARCHETYPES[d.id].name;
    return `<article class="badge-row"><header><h3>${esc(name)}</h3><code>${d.id}</code><p><b>Silhouette:</b> ${esc(d.silhouette)}<br><b>Emblem:</b> ${esc(d.emblem)}</p></header>
      <div class="pair">${card(find(`${d.id}-clean`))}${card(find(`${d.id}-roast`))}</div></article>`;
  }).join('');
  const icons = built
    .filter((b) => b.entry.kind === 'icon')
    .map((b) => `<div class="with-use">${card(b)}<p>${esc(b.entry.use)}</p></div>`)
    .join('');
  const year = String(TARGET_YEAR);
  const stickers = built
    .filter((b) => b.entry.kind === 'sticker')
    .map((b) =>
      card(
        b,
        b.entry.name === 'seal'
          ? `<span class="seal-year" title="drawn by the type layer, not the Lottie">${year}</span>`
          : '',
      ),
    )
    .join('');
  return `<section id="badges"><h2>Archetype badges: Clean vs Roast</h2>
  <p>One distinct plate silhouette per archetype (the perceptual-hash test keeps the final frames ≥ 10 bits apart), shown on the scene-6 duotone background. Left: Clean. Right: Roast.</p>
  ${badges}</section>
  <section id="icons"><h2>Icons</h2><p>512 × 512, tone-neutral (they sit on any scene gradient).</p><div class="grid icons">${icons}</div></section>
  <section id="stickers"><h2>Finale stickers: Clean vs Roast</h2><p>Shapes only. The year on the seal is a type-layer overlay (shown here in Bricolage 800 for context).</p><div class="grid stickers">${stickers}</div></section>`;
}

const CSS = /* css */ `
:root{color-scheme:dark;--ink:#07070C;--ink9:#0E0E17;--ink7:#2A2A3A;--paper:#F5F5F7;--muted:rgba(245,245,247,.64);--volt:#C6FF3D}
*{box-sizing:border-box}
html,body{margin:0;background:var(--ink);color:var(--paper);font:16px/1.5 "GitReel Sans",system-ui,sans-serif}
a{color:var(--volt)}
code{font-family:"GitReel Mono",ui-monospace,monospace;font-size:.88em}
header.top{position:sticky;top:0;z-index:5;display:flex;flex-wrap:wrap;gap:12px 20px;align-items:center;padding:12px 24px;background:rgba(7,7,12,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--ink7)}
header.top h1{margin:0;font:800 22px "GitReel Display",sans-serif;letter-spacing:-.01em}
header.top nav{display:flex;gap:14px;flex-wrap:wrap;font-size:14px}
.controls{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-left:auto;font-size:14px}
.controls button,.controls select{background:var(--ink9);color:var(--paper);border:1px solid var(--ink7);border-radius:8px;padding:6px 10px;font:inherit;cursor:pointer}
.controls input[type=range]{width:180px;accent-color:var(--volt)}
#frameLabel{font-family:"GitReel Mono",monospace;min-width:9ch}
main{padding:8px 24px 80px;max-width:1500px;margin:0 auto}
section{padding-top:28px}
h2{font:800 44px/1.05 "GitReel Display",sans-serif;margin:24px 0 8px;letter-spacing:-.015em}
h3{font:700 22px "GitReel Display",sans-serif;margin:22px 0 8px}
p{color:var(--muted);max-width:80ch}
.scroll{overflow-x:auto}
table{border-collapse:collapse}
.tokens td,.tokens th{padding:6px 12px;border-bottom:1px solid var(--ink7);text-align:left;font-size:14px;white-space:nowrap}
.chip{display:inline-block;width:44px;height:28px;border-radius:6px;border:1px solid rgba(255,255,255,.12)}
.ok{color:#C6FF3D}.mid{color:#FFD23D}.no{color:var(--muted)}
.tone-row{display:flex;gap:12px;align-items:center;margin:8px 0}.tone-row b{width:56px}
.scenes,.duos,.heats{display:flex;gap:8px;flex-wrap:wrap}
.scene,.duo{width:150px;height:84px;border-radius:12px;display:flex;align-items:flex-end;padding:8px;font:500 12px "GitReel Mono",monospace;text-shadow:0 1px 2px rgba(0,0,0,.6)}
.heat{width:64px;height:64px;border-radius:10px;display:flex;align-items:flex-end;padding:6px;font:500 12px "GitReel Mono",monospace}
.frame1080{width:1080px;background:linear-gradient(135deg,#7A5CFF,#2EE6D6 140%);padding:64px;border-radius:24px}
.frame1080 .specimen{margin-bottom:28px}
.frame1080 .meta{font:500 14px "GitReel Mono",monospace;color:rgba(7,7,12,.75);margin-bottom:4px}
.frame1080 .sample{color:#F5F5F7;overflow-wrap:anywhere}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,460px),1fr));gap:24px}
.rules li{margin:6px 0;color:var(--muted)}.rules b{color:var(--paper)}
.beats td{padding:5px 12px 5px 0;border-bottom:1px solid var(--ink7);font-size:14px;vertical-align:top}
.beats td:first-child{font-family:"GitReel Mono",monospace;white-space:nowrap;color:var(--volt)}
.note{font-size:14px}
.curves{display:flex;flex-wrap:wrap;gap:16px}
.curve{margin:0;text-align:center;font-size:13px}.curve svg{background:var(--ink9);border-radius:10px}
.curve .axis{stroke:var(--ink7);stroke-width:1}.curve .bez{fill:none;stroke:var(--volt);stroke-width:3;stroke-linecap:round}
.badge-row{display:grid;grid-template-columns:minmax(200px,300px) 1fr;gap:20px;align-items:center;padding:16px 0;border-bottom:1px solid var(--ink7)}
.badge-row header h3{margin:0}.badge-row header p{font-size:14px}
.pair{display:flex;gap:16px;flex-wrap:wrap}
.asset{margin:0}
.stage{position:relative;width:260px;height:260px;border-radius:18px;overflow:hidden;display:grid;place-items:center}
.stage canvas{width:240px;height:240px;position:relative}
.asset figcaption{display:flex;flex-direction:column;font-size:13px;margin-top:6px}
.asset figcaption small{color:var(--muted)}
.grid{display:flex;flex-wrap:wrap;gap:20px}
.with-use{width:260px}.with-use p{font-size:13px}
.seal-year{position:absolute;inset:0;display:grid;place-items:center;font:800 46px "GitReel Display",sans-serif;color:var(--paper);transform:rotate(-8deg);pointer-events:none}
body[data-bg="ink"] .stage{background:var(--ink)!important}
body[data-bg="checker"] .stage{background:repeating-conic-gradient(#2A2A3A 0 25%,#0E0E17 0 50%) 0 0/24px 24px!important}
footer{padding:40px 24px;color:var(--muted);font-size:14px;border-top:1px solid var(--ink7)}
@media (max-width:700px){.badge-row{grid-template-columns:1fr}h2{font-size:34px}main{padding:8px 16px 60px}header.top{padding:10px 16px}}
`;

/** The board app: one dotLottie player per canvas, all driven by one clock. */
const APP = /* js */ `
const errors = [];
addEventListener('error', (e) => errors.push(String(e.message || e)));
addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
const board = (window.__board = { ready: false, errors, players: new Map() });

await new Promise((r) => (globalThis.__dotlottie ? r() : addEventListener('dotlottie-ready', r, { once: true })));
const { DotLottie } = globalThis.__dotlottie;
const wasmB64 = document.getElementById('dotlottie-wasm').textContent.trim();
const wasm = Uint8Array.from(atob(wasmB64), (c) => c.charCodeAt(0));
DotLottie.setWasmUrl(URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })));
const data = JSON.parse(document.getElementById('lottie-data').textContent);
const meta = JSON.parse(document.getElementById('lottie-meta').textContent);
await document.fonts.ready;

document.querySelectorAll('.stage').forEach((s) => (s.style.background = s.dataset.bg));
const dpr = Math.min(2, devicePixelRatio || 1);
const loads = [];
for (const canvas of document.querySelectorAll('canvas[data-asset]')) {
  const id = canvas.dataset.asset;
  canvas.width = Math.round(240 * dpr);
  canvas.height = Math.round(240 * dpr);
  const player = new DotLottie({
    canvas, data: data[id], autoplay: false, loop: false, useFrameInterpolation: false,
    renderConfig: { autoResize: false, devicePixelRatio: 1, freezeOnOffscreen: false },
  });
  const entry = { player, canvas, meta: meta[id], frame: -1 };
  const key = board.players.has(id) ? id + '#' + board.players.size : id;
  board.players.set(key, entry);
  loads.push(new Promise((res) => {
    player.addEventListener('load', () => res());
    player.addEventListener('loadError', (e) => { errors.push('loadError ' + id + ': ' + String(e.error)); res(); });
  }));
}
await Promise.all(loads);

const HOLD = 30; // frames of hold before replaying
const CYCLE = 120; // every asset replays every 4 s (at 1×)
function frameAt(m, f) {
  if (m.loop && f >= m.loop[1]) return m.loop[0] + ((f - m.loop[0]) % (m.loop[1] - m.loop[0]));
  return Math.min(m.frames - 1, f);
}
function show(entry, frame) {
  if (entry.frame === frame) return;
  entry.frame = frame;
  entry.player.setFrame(frame);
}
let playing = true, speed = 1, t0 = performance.now(), offset = 0;
const scrub = document.getElementById('scrub');
const label = document.getElementById('frameLabel');
function tick(now) {
  if (playing) {
    const f = Math.floor(((now - t0) / 1000) * 30 * speed + offset);
    const cf = f % Math.max(CYCLE, HOLD);
    for (const e of board.players.values()) show(e, frameAt(e.meta, cf));
    label.textContent = 'f ' + String(cf).padStart(3, ' ');
    scrub.value = String(Math.min(59, cf));
  }
  requestAnimationFrame(tick);
}
document.getElementById('play').addEventListener('click', (ev) => {
  playing = !playing;
  ev.target.textContent = playing ? 'Pause' : 'Play';
  if (playing) { t0 = performance.now(); offset = Number(scrub.value); }
});
document.getElementById('restart').addEventListener('click', () => { t0 = performance.now(); offset = 0; });
document.getElementById('speed').addEventListener('change', (e) => { speed = Number(e.target.value); t0 = performance.now(); offset = Number(scrub.value); });
document.getElementById('bg').addEventListener('change', (e) => (document.body.dataset.bg = e.target.value));
scrub.addEventListener('input', () => {
  playing = false;
  document.getElementById('play').textContent = 'Play';
  const f = Number(scrub.value);
  label.textContent = 'f ' + String(f).padStart(3, ' ');
  for (const e of board.players.values()) show(e, frameAt(e.meta, f));
});
/** Test hook: show frame spec ('first' | 'mid' | 'last' | n) everywhere, return per-canvas coverage. */
board.inspect = (spec) => {
  playing = false;
  const out = {};
  const read = document.createElement('canvas');
  for (const [key, e] of board.players) {
    const total = e.player.totalFrames;
    const f = spec === 'first' ? 0 : spec === 'mid' ? Math.floor((total - 1) / 2) : spec === 'last' ? total - 1 : spec;
    e.frame = -1;
    show(e, f);
    read.width = e.canvas.width; read.height = e.canvas.height;
    const rc = read.getContext('2d', { willReadFrequently: true });
    rc.drawImage(e.canvas, 0, 0);
    const d = rc.getImageData(0, 0, read.width, read.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 16) n++;
    out[key] = n / (read.width * read.height);
  }
  return out;
};
board.ready = true;
requestAnimationFrame(tick);
`;

export function buildBoard(built: readonly BuiltAsset[], root: string): string {
  const dl = dotLottieModule();
  const data = Object.fromEntries(built.map((b) => [b.entry.id, b.text]));
  const meta = Object.fromEntries(
    built.map((b) => [
      b.entry.id,
      { frames: b.entry.frames, settle: b.entry.settle, loop: b.entry.loop },
    ]),
  );
  const total = built.reduce((s, b) => s + b.bytes, 0);
  return `<!doctype html>
<!--
  GitReel style board. GENERATED by \`pnpm lottie:build\` (scripts/lottie/board.ts): edit the generator, not this file.
  Opens straight from disk (no server, no network). The readable page comes first; embedded data follows at the end:
  Lottie JSON (CC0-1.0), brand fonts (OFL-1.1, public/fonts/OFL.txt) and @lottiefiles/dotlottie-web ${dl.version} (MIT, see THIRD_PARTY_LICENSES.md).
-->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GitReel style board</title>
<style>${CSS}</style>
</head>
<body data-bg="scene">
<header class="top">
  <h1>GitReel · style board</h1>
  <nav><a href="#palette">Palette</a><a href="#type">Type</a><a href="#motion">Motion</a><a href="#badges">Badges</a><a href="#icons">Icons</a><a href="#stickers">Stickers</a></nav>
  <div class="controls">
    <button id="play" type="button">Pause</button>
    <button id="restart" type="button">Restart</button>
    <label>Speed <select id="speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option></select></label>
    <label>Frame <input id="scrub" type="range" min="0" max="59" value="0"></label><span id="frameLabel">f   0</span>
    <label>Background <select id="bg"><option value="scene" selected>scene</option><option value="ink">ink-950</option><option value="checker">checker</option></select></label>
  </div>
</header>
<main>
<section id="intro"><p>“Midnight terminal meets festival poster”: deep ink, vivid saturated gradients, oversized kinetic numerals, generous negative space (plan §5.1). This board fixes the look for the scene phases: palette, type, motion language and every motion-graphic asset, played by the same <code>@lottiefiles/dotlottie-web</code> player the app uses. ${built.length} assets, ${(total / 1024).toFixed(0)} KB of Lottie JSON in total, all original and CC0-1.0, generated by code in <code>scripts/lottie/</code>.</p></section>
${paletteSection()}
${typeSection()}
${motionSection()}
${assetsSection(built)}
</main>
<footer>Generated by <code>pnpm lottie:build</code>. Assets: <code>public/lottie/*.json</code> (+ <code>manifest.json</code>), CC0-1.0 (<code>public/lottie/LICENSE.txt</code>). How to edit: <code>design/README.md</code>.</footer>
<script type="module">${APP}</script>
<!-- ───────────── embedded data (generated) ───────────── -->
<script type="application/json" id="lottie-meta">${scriptJson(meta)}</script>
<script type="application/json" id="lottie-data">${scriptJson(data)}</script>
<style>${fontFaces(root)}</style>
<script type="application/octet-stream" id="dotlottie-wasm">${dl.wasm}</script>
<script type="module">${dl.js}</script>
</body>
</html>
`;
}

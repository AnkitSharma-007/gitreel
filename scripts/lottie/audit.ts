/**
 * Automated asset check (P09 acceptance): every Lottie file is small, vector-only
 * and free of expressions, text and fonts.
 *
 * - ≤ 80 KB (80 × 1024 bytes);
 * - no raster assets (`assets[].p` / `assets[].u`, image layers `ty: 2`);
 * - no expressions: no `x` field holding a string. (Easing handles `i.x` / `o.x`
 *   are numeric arrays and are fine.);
 * - no text layers (`ty: 5`), `fonts` or `chars`;
 * - only shape (4), null (3) and precomp (0) layers; every `refId` resolves;
 * - Bodymovin 5.x at 30 fps, `ip` 0, positive `op`, numeric `w`/`h`; no `null`s
 *   (which is what non-finite numbers serialize to).
 */
export const MAX_BYTES = 80 * 1024;
const ALLOWED_LAYER_TYPES = new Set([0, 3, 4]);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

export function auditLottie(text: string): string[] {
  const issues: string[] = [];
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_BYTES) issues.push(`file is ${bytes} bytes (max ${MAX_BYTES})`);
  let root: Json;
  try {
    root = JSON.parse(text) as Json;
  } catch (e) {
    return [...issues, `invalid JSON: ${(e as Error).message}`];
  }
  if (!root || typeof root !== 'object' || Array.isArray(root))
    return [...issues, 'root is not an object'];

  if (typeof root.v !== 'string' || !root.v.startsWith('5.'))
    issues.push(`unexpected Bodymovin version ${String(root.v)}`);
  if (root.fr !== 30) issues.push(`frame rate ${String(root.fr)} (expected 30)`);
  if (root.ip !== 0) issues.push(`ip ${String(root.ip)} (expected 0)`);
  if (typeof root.op !== 'number' || root.op <= 0) issues.push('op must be a positive number');
  if (typeof root.w !== 'number' || typeof root.h !== 'number') issues.push('w/h must be numbers');
  if ('fonts' in root) issues.push('has a fonts table');
  if ('chars' in root) issues.push('has a chars table');

  const assets = Array.isArray(root.assets) ? root.assets : [];
  const ids = new Set<string>();
  for (const a of assets) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) continue;
    if ('p' in a || 'u' in a) issues.push(`asset ${String(a.id)} references a file/raster (p/u)`);
    if (typeof a.id === 'string') ids.add(a.id);
    if (!Array.isArray(a.layers)) issues.push(`asset ${String(a.id)} is not a precomp`);
  }

  const layerLists: Json[][] = [];
  if (Array.isArray(root.layers)) layerLists.push(root.layers);
  else issues.push('layers missing');
  for (const a of assets)
    if (a && typeof a === 'object' && !Array.isArray(a) && Array.isArray(a.layers))
      layerLists.push(a.layers);
  let layerCount = 0;
  for (const list of layerLists) {
    for (const l of list) {
      if (!l || typeof l !== 'object' || Array.isArray(l)) continue;
      layerCount++;
      if (typeof l.ty !== 'number' || !ALLOWED_LAYER_TYPES.has(l.ty)) {
        issues.push(
          `layer "${String(l.nm)}" has type ${String(l.ty)}${l.ty === 5 ? ' (text)' : l.ty === 2 ? ' (image)' : ''}`,
        );
      }
      if (l.ty === 0 && (typeof l.refId !== 'string' || !ids.has(l.refId))) {
        issues.push(`precomp layer "${String(l.nm)}" has unknown refId ${String(l.refId)}`);
      }
      if ('masksProperties' in l) issues.push(`layer "${String(l.nm)}" has masks`);
      if (!l.ks) issues.push(`layer "${String(l.nm)}" has no transform`);
    }
  }
  if (layerCount === 0) issues.push('no layers');

  const walk = (v: Json, at: string): void => {
    if (v === null) {
      issues.push(`null value at ${at}`);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${at}[${i}]`));
      return;
    }
    if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (k === 'x' && typeof x === 'string') issues.push(`expression at ${at}.x`);
        walk(x, `${at}.${k}`);
      }
    }
  };
  walk(root, '$');
  return issues;
}

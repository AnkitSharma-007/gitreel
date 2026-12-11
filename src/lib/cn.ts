/** Joins class names, skipping falsy values: `cn('a', ok && 'b', undefined)` → `'a b'`. */
export function cn(...parts: (string | false | null | undefined | 0)[]): string {
  let out = '';
  for (const p of parts) {
    if (!p) continue;
    out = out ? `${out} ${p}` : p;
  }
  return out;
}

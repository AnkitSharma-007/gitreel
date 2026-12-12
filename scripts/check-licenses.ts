/**
 * License check (CI): every production dependency (the whole installed tree, from
 * `pnpm licenses list --prod`) must use an accepted license, and every direct production
 * dependency must be listed in THIRD_PARTY_LICENSES.md.
 *
 *   pnpm check:licenses
 *
 * Accepted: MIT, ISC, BSD, Apache-2.0, MPL-2.0 (unmodified), OFL-1.1, CC0-1.0. SPDX
 * expressions pass when an `OR` branch (or every `AND` term) is accepted. A few
 * packages of Next.js's own server/build toolchain are exceptions, listed below with
 * the reason; they are never bundled into the app's client code.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const ACCEPTED = new Set([
  'MIT',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'MPL-2.0',
  'OFL-1.1',
  'CC0-1.0',
]);

/** Next.js toolchain packages outside the accepted set (see THIRD_PARTY_LICENSES.md). */
const EXCEPTIONS: { pattern: RegExp; license: string; reason: string }[] = [
  {
    pattern: /^@img\/sharp-libvips-/,
    license: 'LGPL-3.0-or-later',
    reason:
      "libvips, the native library of Next's optional `sharp` image optimizer (server only, dynamically linked, unmodified)",
  },
  {
    pattern: /^caniuse-lite$/,
    license: 'CC-BY-4.0',
    reason: 'browser-support data read by browserslist at build time (not shipped)',
  },
];

interface PnpmLicensePackage {
  name: string;
  versions: string[];
  license: string;
}

function accepted(expr: string): boolean {
  const e = expr.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/i.test(e)) return e.split(/\s+OR\s+/i).some(accepted);
  if (/\sAND\s/i.test(e)) return e.split(/\s+AND\s+/i).every(accepted);
  return ACCEPTED.has(e);
}

const raw = execFileSync('pnpm', ['licenses', 'list', '--prod', '--json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(raw) as Record<string, PnpmLicensePackage[]>;

const failures: string[] = [];
let count = 0;
for (const [license, pkgs] of Object.entries(byLicense)) {
  for (const p of pkgs) {
    count++;
    if (accepted(license)) continue;
    const ex = EXCEPTIONS.find((x) => x.pattern.test(p.name) && x.license === license);
    if (ex) {
      console.log(`exception: ${p.name}@${p.versions.join(',')} (${license}): ${ex.reason}`);
      continue;
    }
    failures.push(`${p.name}@${p.versions.join(',')}: ${license}`);
  }
}

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
  dependencies?: Record<string, string>;
};
const doc = readFileSync('THIRD_PARTY_LICENSES.md', 'utf8');
for (const name of Object.keys(pkg.dependencies ?? {})) {
  if (!doc.includes(`\`${name}\``)) failures.push(`${name}: not listed in THIRD_PARTY_LICENSES.md`);
}

const summary = Object.entries(byLicense)
  .map(([l, p]) => `${l} ${p.length}`)
  .join(', ');
console.log(`${count} production packages: ${summary}`);
if (failures.length) {
  console.error(`check:licenses FAILED\n${failures.map((f) => `  - ${f}`).join('\n')}`);
  process.exit(1);
}
console.log('check:licenses OK');

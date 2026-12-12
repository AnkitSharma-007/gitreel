/**
 * Accessibility scan on page load (plan §6 Phase 4, P17): axe-core on the landing page,
 * a story page and one state page of the production build (`pnpm test:prod`), with no
 * scripted user flows (plan §7.3). Fails on any "serious" or "critical" violation. The
 * open export sheet and the keyboard-only walkthrough are checked by hand (release smoke
 * checklist).
 *
 * axe-core is not a direct dependency (owner's decision): it is the copy installed for
 * `eslint-plugin-jsx-a11y` (via `eslint-config-next`), resolved through that chain.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';

function axeSource(): string {
  try {
    const root = createRequire(import.meta.url);
    const jsxA11y = createRequire(root.resolve('eslint-config-next')).resolve(
      'eslint-plugin-jsx-a11y',
    );
    return readFileSync(createRequire(jsxA11y).resolve('axe-core/axe.min.js'), 'utf8');
  } catch (e) {
    throw new Error(
      `axe-core not found via eslint-config-next → eslint-plugin-jsx-a11y (${String(e)})`,
    );
  }
}

interface Violation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: unknown[] }[];
}

const PAGES = [
  { name: 'landing', path: '/' },
  { name: 'story', path: '/fixture-polyglot' },
  { name: 'state: not found', path: '/fixture-missing' },
];

const source = axeSource();

for (const p of PAGES) {
  test(`axe: ${p.name} (${p.path}) has no serious or critical violations`, async ({ page }) => {
    await page.goto(p.path);
    if (p.name === 'story') {
      await page.waitForFunction(() => performance.getEntriesByName('gitreel:ttfsf').length > 0);
    } else {
      await page.waitForLoadState('networkidle');
    }
    // An inline script, which the CSP allows (`script-src 'unsafe-inline'`).
    await page.addScriptTag({ content: source });
    const violations = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run(): Promise<{ violations: Violation[] }> } })
        .axe;
      return (await axe.run()).violations;
    });
    const blocking = violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map(
        (v) =>
          `${v.impact} ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
      );
    console.log(
      `axe ${p.path}: ${violations.length} violation(s): ${violations.map((v) => `${v.id}/${v.impact}`).join(', ') || 'none'}`,
    );
    expect(blocking).toEqual([]);
  });
}

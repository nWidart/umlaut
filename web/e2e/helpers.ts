import { readFileSync } from 'node:fs';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import type { Model } from '../src/model';

/** Fails the test on any uncaught page error or console error (React logs errors its
 *  boundaries catch, so a crash hidden behind a toast still fails). */
export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

/** Package of the harbor diagram (fixtures/harbor.puml) most tests work in. */
export const P = 'org.example.harbor.shipping';

interface Hook {
  getText(): string;
  setText(text: string): void;
  edit(start: number, end: number, insert: string): void;
  ready(): boolean;
  model(): Model | null;
}
declare global {
  interface Window {
    __umlaut: Hook;
  }
}

/** The diagram most tests work on (fixtures/harbor.puml); `open` adds it to the library. */
export const HARBOR = readFileSync(new URL('../../fixtures/harbor.puml', import.meta.url), 'utf8');
export const SAMPLE_URL = '/#/edit/Harbor.puml';

/** Adds the harbor diagram to a fresh browser's library and opens it in the editor. */
export async function openSample(page: Page) {
  await page.goto('/');
  // The library page shows once the library is open and seeded, so the database exists.
  await expect(page.getByRole('heading', { name: 'All diagrams' })).toBeVisible();
  await page.evaluate(
    (text) =>
      new Promise<void>((resolve, reject) => {
        const r = indexedDB.open('umlaut-library');
        r.onerror = () => reject(r.error);
        r.onsuccess = () => {
          const tx = r.result.transaction('entries', 'readwrite');
          const now = Date.now();
          tx.objectStore('entries').put({ path: 'Harbor.puml', kind: 'diagram', modified: now, created: now, text });
          tx.oncomplete = () => (r.result.close(), resolve());
          tx.onerror = () => reject(tx.error);
        };
      }),
    HARBOR,
  );
  await page.goto(SAMPLE_URL);
  await page.waitForFunction(() => window.__umlaut?.ready());
}

/** Opens the app on the harbor diagram, or on `source` when given. */
export async function open(page: Page, source?: string) {
  await openSample(page);
  if (source !== undefined) {
    // The app re-parses the text after a short pause, so until then the sample's model (and its
    // drawing) is still current: remember it to tell them apart.
    await page.evaluate((s) => {
      (window as unknown as { __before: unknown }).__before = window.__umlaut.model();
      window.__umlaut.setText(s);
    }, source);
    // Wait until the new diagram is parsed and every element of it is drawn (laid out, if it has
    // no position).
    await expect
      .poll(() =>
        page.evaluate(() => {
          const m = window.__umlaut.model();
          if (!m || m === (window as unknown as { __before: unknown }).__before) return false;
          const drawn = new Set([...document.querySelectorAll('.react-flow__node-element')].map((n) => n.getAttribute('data-id')));
          return m.elements.length > 0 && m.elements.every((el) => drawn.has(el.id));
        }),
      )
      .toBe(true);
  }
  await expect(page.locator('.react-flow__node-element').first()).toBeVisible();
  // The view was fitted to whichever diagram drew first (the sample may still be laying out
  // when `source` replaces it); fit the diagram under test, so points measured now stay valid.
  if (source !== undefined) await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  // Layout and fit-to-view settle over a few frames; wait until the view stops moving.
  let last = '', same = 0;
  await expect
    .poll(async () => {
      const now = (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
      same = now === last ? same + 1 : 0;
      last = now;
      return same >= 2;
    }, { intervals: [100] })
    .toBe(true);
}

export const source = (page: Page) => page.evaluate(() => window.__umlaut.getText());

/** Waits until the source contains every fragment. */
export async function expectSource(page: Page, ...fragments: string[]) {
  for (const f of fragments) await expect.poll(() => source(page)).toContain(f);
}

export async function expectNotInSource(page: Page, fragment: string) {
  await expect.poll(() => source(page)).not.toContain(fragment);
}

export const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
export const frame = (page: Page, pkg: string) => page.locator(`.react-flow__node[data-id="pkg:${pkg}"]`);
export const dialog = (page: Page) => page.locator('dialog[open]');
export const menu = (page: Page) => page.locator('.ctx-menu').first();

/** A command palette option by its group and exact label. Without a query the option sits under
 *  its group's header; with one, it carries the group as a tag. */
export function paletteOption(page: Page, group: string, label: string | RegExp) {
  const palette = page.locator('dialog.palette[open]');
  const byLabel = { has: page.locator('.palette-label').getByText(label, { exact: true }) };
  return palette.getByRole('group', { name: group, exact: true }).getByRole('option').filter(byLabel)
    .or(palette.getByRole('option').filter({ has: page.locator('.palette-group').getByText(group, { exact: true }) }).filter(byLabel));
}

/** Stable key of the relation written between two elements (ids matched by suffix). */
export function relationKey(page: Page, from: string, to: string) {
  return page.evaluate(([f, t]) => {
    const r = window.__umlaut.model()!.relations.find((x) => x.from.endsWith(f) && x.to.endsWith(t));
    if (!r) throw new Error(`no relation ${f} -> ${t}`);
    return r.key;
  }, [from, to] as const);
}

/** Screen point halfway along a relation's drawn path. */
export function edgePoint(page: Page, key: string) {
  return page.evaluate((i) => {
    const path = document.querySelector<SVGPathElement>(`.react-flow__edge[data-id="${i}"] path.react-flow__edge-path`)!;
    const p = path.getPointAtLength(path.getTotalLength() / 2);
    const m = path.getScreenCTM()!;
    return { x: p.x * m.a + m.e, y: p.y * m.d + m.f };
  }, key);
}

export async function center(locator: Locator) {
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

/** Presses at `from`, moves in small steps and releases at `to`, like a real drag. */
export async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 5, { steps: 2 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

/** A point on a class's header, clear of the kind badge, safe to grab or click. */
export async function header(page: Page, id: string) {
  const b = (await node(page, id).locator('.uml-header').boundingBox())!;
  return { x: b.x + b.width - 8, y: b.y + b.height / 2 };
}

/** Empty canvas inside a package frame (not over a class, edge, tab or nested frame). */
export function emptyPointIn(page: Page, pkg: string) {
  return page.evaluate((id) => {
    const rect = (el: Element | null) => el?.getBoundingClientRect();
    const f = rect(document.querySelector(`.react-flow__node[data-id="pkg:${id}"]`))!;
    const nested = [...document.querySelectorAll('.react-flow__node-package')]
      .filter((n) => n.getAttribute('data-id')!.startsWith(`pkg:${id}.`))
      .map((n) => n.getBoundingClientRect());
    const inside = (r: DOMRect, x: number, y: number) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    for (let y = f.bottom - 8; y > f.top + 24; y -= 6) {
      for (let x = f.left + 8; x < f.right - 8; x += 6) {
        if (nested.some((r) => inside(r, x, y))) continue;
        // Require clearance around the point: pointer events round coordinates.
        const clear = [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]].every(([dx, dy]) => {
          const hit = document.elementFromPoint(x + dx, y + dy);
          return hit?.closest('.react-flow__pane') && !hit.closest('.react-flow__node, .react-flow__edge, .react-flow__edgelabel-renderer');
        });
        if (clear) return { x, y };
      }
    }
    throw new Error(`no empty point in ${id}`);
  }, pkg);
}

/** Empty canvas outside every package frame, nearest the top-left corner (where the view
 *  puts things depends on when the first fit happened, so look rather than assume). */
export function emptyCanvas(page: Page) {
  return page.evaluate(() => {
    const b = document.querySelector('.react-flow__pane')!.getBoundingClientRect();
    const free = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return !!hit?.classList.contains('react-flow__pane');
    };
    for (let d = 24; d < Math.min(b.width, b.height) - 24; d += 12) {
      for (const [x, y] of [[b.left + d, b.top + 24], [b.left + 24, b.top + d], [b.left + d, b.top + d]]) {
        if ([[0, 0], [10, 0], [0, 10], [-10, 0], [0, -10]].every(([dx, dy]) => free(x + dx, y + dy))) return { x, y };
      }
    }
    throw new Error('no empty canvas');
  });
}

export async function openClassEditor(page: Page, id: string) {
  await node(page, id).locator('.uml-class').dblclick();
  await expect(dialog(page)).toBeVisible();
}

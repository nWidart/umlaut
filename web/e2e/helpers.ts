import { readFileSync } from 'node:fs';
import { test as base, expect as baseExpect, type Locator, type Page } from '@playwright/test';
import type { ClassModel, SequenceModel } from '../src/model';
import type { computeRoutes } from '../src/routing';

/** Playwright's expect, with `expect.poll` probing every 50 ms by default instead of backing off
 *  to 1 s: the app answers within a frame or two (or the 150 ms reparse pause), and a probe is a
 *  cheap page.evaluate, so the backoff only made each wait overshoot. */
export const expect = baseExpect.extend({});
const poll = expect.poll;
expect.poll = (actual, options) =>
  poll(actual, typeof options === 'string' ? { message: options, intervals: [50] } : { intervals: [50], ...options });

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

/** Package of the harbor diagram (fixtures/harbor.puml) most tests work in. */
export const P = 'org.example.harbor.shipping';

interface Hook {
  getText(): string;
  setText(text: string): void;
  edit(start: number, end: number, insert: string): void;
  ready(): boolean;
  /** The class model: an empty one while the text is a sequence diagram. */
  model(): ClassModel | null;
  sequence(): SequenceModel | null;
  /** The diagram type a text asks for; null when undecided. */
  detect(text: string): 'class' | 'sequence' | null;
  computeRoutes: typeof computeRoutes;
}
declare global {
  interface Window {
    __umlaut: Hook;
  }
}

/** The diagram most tests work on (fixtures/harbor.puml); `open` adds it to the library. */
export const HARBOR = readFileSync(new URL('../../fixtures/harbor.puml', import.meta.url), 'utf8');
/** A sequence diagram with every kind of participant and of row (fixtures/sequence/checkout.puml). */
export const CHECKOUT = readFileSync(new URL('../../fixtures/sequence/checkout.puml', import.meta.url), 'utf8');
export const SAMPLE_URL = '/#/edit/Harbor.puml';

/** Adds `text` (the harbor diagram by default) to a fresh browser's library as Harbor.puml and
 *  opens it in the editor. */
export async function openSample(page: Page, text = HARBOR, { inspector = true } = {}) {
  // The inspector takes room from the canvas; tests of the canvas alone can do without it.
  if (!inspector) await page.addInitScript(() => localStorage.setItem('umlaut.inspector', 'closed'));
  // Creates the library database before the app's scripts run, with the diagram in it, so the
  // editor loads once instead of after a visit to the library page. Writing inside the upgrade
  // means the app's own open waits for it, and later navigations (reloads) leave the database be.
  // The schema mirrors openDb in src/browserLibrary.ts; the app still seeds its examples.
  await page.addInitScript((text) => {
    const r = indexedDB.open('umlaut-library', 1);
    r.onupgradeneeded = () => {
      const entries = r.result.createObjectStore('entries', { keyPath: 'path' });
      r.result.createObjectStore('meta');
      const now = Date.now();
      entries.put({ path: 'Harbor.puml', kind: 'diagram', modified: now, created: now, text });
    };
    r.onsuccess = () => r.result.close();
  }, text);
  await page.goto(SAMPLE_URL);
  await page.waitForFunction(() => window.__umlaut?.ready());
}

/** Opens the app on the harbor diagram, or on `source` when given. */
export async function open(page: Page, source = HARBOR, options: { inspector?: boolean } = {}) {
  await openSample(page, source, options);
  // Wait until every element is drawn (laid out, if it has no position).
  await expect
    .poll(() =>
      page.evaluate(() => {
        const m = window.__umlaut.model();
        const drawn = new Set([...document.querySelectorAll('.react-flow__node-element')].map((n) => n.getAttribute('data-id')));
        return !!m && m.elements.length > 0 && m.elements.every((el) => drawn.has(el.id));
      }),
    )
    .toBe(true);
  // Layout and fit-to-view settle over a few frames.
  await viewSettled(page);
}

/** Waits until the page draws two more frames: what observes a resize has seen it. */
export const framesDrawn = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** Waits until the view stops moving (a fit or zoom animates). */
export async function viewSettled(page: Page) {
  let last = '', same = 0;
  await expect
    .poll(async () => {
      const now = (await page.locator('.react-flow__viewport').getAttribute('style')) ?? '';
      same = now === last ? same + 1 : 0;
      last = now;
      return same >= 2;
    }, { intervals: [50] })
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
/** The segment of a package tab that stands for `pkg` (a dotted tab names several packages). */
export const segment = (page: Page, pkg: string) => page.locator(`.uml-package-tab [data-pkg="${pkg}"]`);
/** The inspector panel (docked or floating, not its rail). */
export const inspector = (page: Page) => page.getByRole('complementary', { name: 'Inspector' });
/** The toast showing, in Base UI's live region (ui/Toast.tsx). */
export const toasts = (page: Page) => page.getByRole('region', { name: 'Notifications' }).getByRole('dialog');

/** The field editing a class's name in place on the canvas. */
export const inlineName = (page: Page) => page.locator('.uml-inline-name');
export const menu = (page: Page) => page.locator('.ctx-menu').first();

/** Tab, then Shift+Tab, go round `dialog` back to the control focused at first, with the focus in
 *  the dialog right after every press. */
export async function expectTabKeptIn(dialog: Locator) {
  const page = dialog.page();
  await expect.poll(() => dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true);
  const [box, start] = [await dialog.elementHandle(), await page.evaluateHandle(() => document.activeElement!)];
  // Whether the focus is in the dialog, and whether it is back on the control it started on.
  const where = () => start.evaluate((s, d) => [d!.contains(document.activeElement), s === document.activeElement], box);
  for (const key of ['Tab', 'Shift+Tab']) {
    let presses = 0, back = false;
    while (!back && presses < 40) {
      await page.keyboard.press(key);
      presses++;
      const [inside, at] = await where();
      expect(inside, `focus in the dialog after ${key} ×${presses}`).toBe(true);
      back = at;
    }
    expect(back).toBe(true);
  }
}

/** A command palette option by its group and exact label. Without a query the option sits under
 *  its group's header; with one, it carries the group as a tag. */
export function paletteOption(page: Page, group: string, label: string | RegExp) {
  const palette = page.locator('.palette');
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

type Box = { x: number; y: number; width: number; height: number };
/** Whether two boxes (as boundingBox returns them) overlap. */
export const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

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

/** The prompt on an empty diagram, which holds its first buttons. */
export const starters = (page: Page) => page.getByRole('region', { name: 'Start your diagram' });

/** The dock under the canvas, and its button named `name`. */
export const dock = (page: Page) => page.getByRole('toolbar', { name: 'Create' });
export const dockButton = (page: Page, name: string) => dock(page).getByRole('button', { name, exact: true });

/** Checks that `toolbar` is one tab stop whose buttons the arrow keys go through, disabled ones
 *  too: Right from the first reaches each in turn and wraps to the first, Left wraps back to the
 *  last, and Tab leaves the toolbar. */
export async function expectToolbarKeys(page: Page, toolbar: Locator) {
  const buttons = await toolbar.getByRole('button').all();
  await buttons[0].focus();
  for (const b of [...buttons.slice(1), buttons[0]]) {
    await page.keyboard.press('ArrowRight');
    await expect(b).toBeFocused();
  }
  await page.keyboard.press('ArrowLeft');
  await expect(buttons.at(-1)!).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(toolbar.locator(':focus')).toHaveCount(0);
}

/** The name field on a node just created. */
export const nameField = (page: Page) => page.locator('.uml-name-input');

/** Names the element just created: types `name` into the field on its node and presses Enter. */
export async function nameNew(page: Page, name: string) {
  await expect(nameField(page)).toBeFocused();
  await nameField(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(nameField(page)).toHaveCount(0);
}

/** Double-clicks a class beside its name: it is selected, with its name field focused in the inspector. */
export async function inspectClass(page: Page, id: string) {
  const h = await header(page, id);
  await page.mouse.dblclick(h.x, h.y);
  await expect(inspector(page).getByLabel('Name', { exact: true })).toBeFocused();
}

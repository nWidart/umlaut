// Export (src/exportImage.tsx): the toolbar's Export menu and the ⌘K actions copy or download the
// diagram as an SVG drawn from the model and layout, a PNG of it, or the PlantUML source.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, open, source, test } from './helpers';

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Runs an Export menu item; `sub` picks it from the Background submenu. */
async function exportMenu(page: Page, item: string, sub = false) {
  await page.getByRole('button', { name: 'Export' }).click();
  if (sub) await page.getByRole('menuitem', { name: 'Background' }).hover();
  await page.getByRole(sub ? 'menuitemcheckbox' : 'menuitem', { name: item, exact: true }).click();
}

/** Runs an action from the command palette. */
async function fromPalette(page: Page, label: string) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type(label);
  await page.keyboard.press('Enter');
}

/** Downloads with `run` and returns the file's name and bytes. */
async function download(page: Page, run: () => Promise<void>) {
  const [d] = await Promise.all([page.waitForEvent('download'), run()]);
  return { name: d.suggestedFilename(), bytes: readFileSync((await d.path())!) };
}

/** What an exported SVG draws: names, relation paths, package frames and its background. */
const drawn = (page: Page, svg: string) => page.evaluate((svg) => {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  return {
    parsed: root.tagName === 'svg' && !doc.querySelector('parsererror'),
    texts: [...doc.querySelectorAll('[data-element] text')].map((t) => t.textContent),
    relations: [...doc.querySelectorAll('path[data-relation]')].filter((p) => (p.getAttribute('d') ?? '').startsWith('M')).length,
    packages: doc.querySelectorAll('[data-package]').length,
    background: root.querySelector(':scope > rect')?.getAttribute('fill') ?? null,
    size: [Number(root.getAttribute('width')), Number(root.getAttribute('height'))],
  };
}, svg);

test('pictures: the SVG draws every class, relation and package on the chosen background, and the PNG is it at 2x', async ({ page }) => {
  await open(page);
  const text = await source(page);
  const model = await page.evaluate(() => window.__umlaut.model()!);
  const names = model.elements.filter((e) => e.kind !== 'note').map((e) => e.name);
  const relations = model.relations.filter((r) => !r.hidden).length;
  const packages = await page.locator('.react-flow__node-package').count();

  await exportMenu(page, 'Copy as SVG');
  await expect(page.getByRole('status')).toHaveText('Copied the diagram as SVG.');
  const svg = await clipboard(page);
  const light = await drawn(page, svg);
  expect(light.parsed).toBe(true);
  expect(light.texts).toEqual(expect.arrayContaining(names));
  expect(light.relations).toBe(relations);
  expect(light.packages).toBe(packages);

  // The same picture as a file, from the palette.
  const file = await download(page, () => fromPalette(page, 'Download SVG'));
  expect(file.name).toBe('Harbor.svg');
  expect(file.bytes.toString('utf8')).toBe(svg);

  // Each background: its own canvas colour, or none.
  const backgrounds: Record<string, string | null> = {};
  for (const bg of ['Dark', 'Transparent', 'Light']) {
    await exportMenu(page, bg, true);
    await exportMenu(page, 'Copy as SVG');
    backgrounds[bg] = (await drawn(page, await clipboard(page))).background;
  }
  expect(backgrounds.Transparent).toBeNull();
  expect(backgrounds.Light).toBe(light.background);
  expect(backgrounds.Dark).not.toBe(backgrounds.Light);

  const png = await download(page, () => exportMenu(page, 'Download PNG'));
  expect(png.name).toBe('Harbor.png');
  expect(png.bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect([png.bytes.readUInt32BE(16), png.bytes.readUInt32BE(20)]).toEqual(light.size.map((n) => 2 * n));

  // Exporting never edits the text.
  expect(await source(page)).toBe(text);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('source: Copy PlantUML and Download .puml hand over the exact text', async ({ page }) => {
  await open(page);
  const text = await source(page);
  await exportMenu(page, 'Copy PlantUML');
  await expect(page.getByRole('status')).toHaveText('Copied the PlantUML source.');
  expect(await clipboard(page)).toBe(text);

  const file = await download(page, () => fromPalette(page, 'Download .puml'));
  expect(file.name).toBe('Harbor.puml');
  expect(file.bytes.toString('utf8')).toBe(text);
});

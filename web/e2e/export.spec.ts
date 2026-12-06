// Export (src/exportImage.tsx): the toolbar's Export menu and the ⌘K actions copy or download the
// diagram as an SVG drawn from the model and layout, a PNG of it, or the PlantUML source.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { CHECKOUT, expect, node, open, openSample, P, segment, source, test } from './helpers';

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** Runs an Export menu item, or a setting in its `sub` submenu. */
async function exportMenu(page: Page, item: string, sub?: 'Background' | 'PNG size') {
  await page.getByRole('button', { name: 'Export' }).click();
  if (sub) await page.getByRole('menuitem', { name: sub }).hover();
  const named = { name: item, exact: true };
  await page.getByRole('menuitem', named).or(page.getByRole('menuitemcheckbox', named)).click();
}

/** Width and height of a PNG, from its header. */
const pngSize = (bytes: Buffer) => {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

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
    await exportMenu(page, bg, 'Background');
    await exportMenu(page, 'Copy as SVG');
    backgrounds[bg] = (await drawn(page, await clipboard(page))).background;
  }
  expect(backgrounds.Transparent).toBeNull();
  expect(backgrounds.Light).toBe(light.background);
  expect(backgrounds.Dark).not.toBe(backgrounds.Light);

  const png = await download(page, () => exportMenu(page, 'Download PNG'));
  expect(png.name).toBe('Harbor.png');
  expect(pngSize(png.bytes)).toEqual(light.size.map((n) => 2 * n));

  // Copied as PNG; other sizes.
  await exportMenu(page, 'Copy as PNG');
  await expect(page.getByRole('status')).toHaveText('Copied the diagram as PNG.');
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return [...new Uint8Array(await (await item.getType('image/png')).arrayBuffer())];
  });
  expect(pngSize(Buffer.from(copied))).toEqual(light.size.map((n) => 2 * n));
  for (const scale of [1, 4]) {
    await exportMenu(page, `${scale}×`, 'PNG size');
    expect(pngSize((await download(page, () => exportMenu(page, 'Download PNG'))).bytes)).toEqual(light.size.map((n) => scale * n));
  }

  // Fonts are embedded in an SVG only when asked.
  expect(svg).not.toContain('@font-face');
  await exportMenu(page, 'Embed fonts in SVG');
  await exportMenu(page, 'Copy as SVG');
  await expect.poll(() => clipboard(page)).toContain('@font-face');
  expect(await clipboard(page)).toContain('src:url(data:font/woff2;base64,');

  // Exporting never edits the text.
  expect(await source(page)).toBe(text);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('a sequence diagram exports as the drawing of its canvas, in resolved colours, and as a PNG of it', async ({ page }) => {
  await openSample(page, CHECKOUT);
  const model = await page.evaluate(() => window.__umlaut.sequence()!);
  await exportMenu(page, 'Copy as SVG');
  await expect(page.getByRole('status')).toHaveText('Copied the diagram as SVG.');
  const svg = await clipboard(page);
  const picture = await page.evaluate((svg) => {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    return {
      parsed: doc.documentElement.tagName === 'svg' && !doc.querySelector('parsererror'),
      participants: [...doc.querySelectorAll('[data-participant] text')].map((t) => t.textContent),
      messages: doc.querySelectorAll('[data-message]').length,
      bars: doc.querySelectorAll('[data-bar]').length,
      size: [Number(doc.documentElement.getAttribute('width')), Number(doc.documentElement.getAttribute('height'))],
    };
  }, svg);
  expect(picture.parsed).toBe(true);
  expect(picture.participants).toEqual(model.participants.map((p) => p.label));
  expect(picture.messages).toBe(15);
  expect(picture.bars).toBe(model.activations.length);
  // A file of its own: no colour is left to the page's theme, nothing takes clicks.
  expect(svg).not.toContain('var(--');
  expect(svg).not.toContain('seq-row');

  const png = await download(page, () => exportMenu(page, 'Download PNG'));
  expect(png.name).toBe('Harbor.png');
  expect(pngSize(png.bytes)).toEqual(picture.size.map((n) => 2 * n));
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

test('with a selection or a package selected, pictures show only it and the notes attached to it', async ({ page }) => {
  await open(page);
  const model = await page.evaluate(() => window.__umlaut.model()!);
  const inP = model.elements.filter((e) => e.package?.startsWith(P));
  const ids = new Set(inP.map((e) => e.id));
  const crate = inP.find((e) => e.name === 'Crate')!;
  const other = inP.find((e) => e !== crate && e.kind !== 'note')!.name;

  await node(page, crate.id).click();
  await page.getByRole('button', { name: 'Export' }).click();
  await expect(page.locator('.ctx-title')).toHaveText('Export Crate');
  await page.getByRole('menuitem', { name: 'Copy Crate as SVG' }).click();
  const one = await drawn(page, await clipboard(page));
  expect(one.texts).toContain('Crate');
  expect(one.texts).not.toContain(other);
  expect(one.relations).toBe(0);
  const file = await download(page, () => fromPalette(page, 'Download Crate as SVG'));
  expect(file.name).toBe('Harbor - Crate.svg');

  await segment(page, P).click();
  await exportMenu(page, `Copy package ${P.split('.').pop()} as SVG`);
  await expect(page.getByRole('status')).toHaveText('Copied the diagram as SVG.');
  const pkg = await drawn(page, await clipboard(page));
  expect(new Set(pkg.texts.filter((t) => model.elements.some((e) => e.name === t)))).toEqual(new Set(inP.filter((e) => e.kind !== 'note').map((e) => e.name)));
  expect(pkg.relations).toBe(model.relations.filter((r) => !r.hidden && ids.has(r.from) && ids.has(r.to)).length);

  // A selected class comes with its attached note and the note's link.
  await page.evaluate(() => window.__umlaut.setText('class Dock\nclass Ship\nnote right of Dock : moored here\nDock --> Ship\n'));
  await node(page, 'Dock').click();
  await exportMenu(page, 'Copy Dock as SVG');
  const docked = await drawn(page, await clipboard(page));
  expect(docked.texts).toContain('moored here');
  expect(docked.texts).not.toContain('Ship');
  expect(docked.relations).toBe(1);
});

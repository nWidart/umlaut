// Export (src/ExportDialog.tsx, src/exportImage.tsx): the toolbar's Export button opens a dialog
// that copies or saves the diagram as an SVG drawn from the model and layout, a PNG of it, or the
// PlantUML source or Mermaid text, with a live preview; the ⌘K actions do the same with the dialog's settings.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { CHECKOUT, expect, node, open, openSample, P, segment, source, test, toasts } from './helpers';

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export', exact: true });

interface Settings {
  format?: 'SVG' | 'PNG' | 'PlantUML' | 'Mermaid';
  scope?: string;
  background?: 'Light' | 'Dark' | 'Transparent';
  scale?: 1 | 2 | 4;
  embedFonts?: boolean;
  margin?: number;
}

/** Opens the Export dialog and picks `settings`; with `press`, presses that footer button. */
async function exportDialog(page: Page, settings: Settings = {}, press?: 'Copy' | 'Export') {
  await page.locator('.toolbar').getByRole('button', { name: 'Export', exact: true }).click();
  const d = dialog(page);
  await expect(d).toBeVisible();
  const { format, scope, background, scale, embedFonts, margin } = settings;
  if (format) await d.getByRole('radiogroup', { name: 'Format' }).getByRole('radio', { name: format }).click();
  if (scope) await d.getByRole('radiogroup', { name: 'What to export' }).getByRole('radio', { name: scope }).click();
  if (background) await d.getByRole('radiogroup', { name: 'Background' }).getByRole('radio', { name: background }).click();
  if (scale) await d.getByRole('radiogroup', { name: 'Scale' }).getByRole('radio', { name: `${scale}×` }).click();
  if (embedFonts !== undefined) {
    const box = d.getByRole('checkbox', { name: /Embed fonts/ });
    if ((await box.getAttribute('aria-checked')) !== String(embedFonts)) await box.click();
  }
  if (margin !== undefined) await d.getByRole('slider', { name: 'Margin' }).fill(String(margin));
  if (press) {
    await d.getByRole('button', { name: press, exact: true }).click();
    await expect(d).toBeHidden();
  }
  return d;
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

test('pictures: the dialog previews the SVG at its size, which draws every class, relation and package on the chosen background, margin and scale, and remembers its settings', async ({ page }) => {
  await open(page);
  const text = await source(page);
  const model = await page.evaluate(() => window.__umlaut.model()!);
  const names = model.elements.filter((e) => e.kind !== 'note').map((e) => e.name);
  const relations = model.relations.filter((r) => !r.hidden).length;
  const packages = await page.locator('.react-flow__node-package').count();

  // The preview and its size, then the picture copied.
  const d = await exportDialog(page, { format: 'SVG', background: 'Light' });
  await expect(d.getByRole('img', { name: 'Preview of the diagram' })).toBeVisible();
  await expect(d.getByTestId('export-bytes')).toHaveText(/\d+(\.\d)? KB/);
  await expect(d.locator('.export-dest code')).toHaveText('Harbor.svg');
  const shownSize = await d.getByTestId('export-size').textContent();
  await d.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(d).toBeHidden();
  await expect(toasts(page)).toHaveText('Copied the diagram as SVG.');
  const svg = await clipboard(page);
  const light = await drawn(page, svg);
  expect(light.parsed).toBe(true);
  expect(shownSize).toBe(`${light.size[0]} × ${light.size[1]} px`);
  expect(light.texts).toEqual(expect.arrayContaining(names));
  expect(light.relations).toBe(relations);
  expect(light.packages).toBe(packages);

  // The same picture as a file, from the dialog and from the palette.
  const file = await download(page, () => exportDialog(page, {}, 'Export'));
  expect(file.name).toBe('Harbor.svg');
  expect(file.bytes.toString('utf8')).toBe(svg);
  expect((await download(page, () => fromPalette(page, 'Download SVG'))).bytes.toString('utf8')).toBe(svg);

  // Each background: its own canvas colour, or none.
  const backgrounds: Record<string, string | null> = {};
  for (const background of ['Dark', 'Transparent', 'Light'] as const) {
    await exportDialog(page, { background }, 'Copy');
    backgrounds[background] = (await drawn(page, await clipboard(page))).background;
  }
  expect(backgrounds.Transparent).toBeNull();
  expect(backgrounds.Light).toBe(light.background);
  expect(backgrounds.Dark).not.toBe(backgrounds.Light);

  // The margin: 24 px on each side by default.
  await exportDialog(page, { margin: 0 }, 'Copy');
  await expect.poll(async () => (await drawn(page, await clipboard(page))).size).toEqual(light.size.map((n) => n - 48));
  await exportDialog(page, { margin: 24 }, 'Copy');

  // PNG: 2x by default, as the dialog says; other scales.
  const shown = await exportDialog(page, { format: 'PNG' });
  await expect(shown.getByTestId('export-size')).toHaveText(`${2 * light.size[0]} × ${2 * light.size[1]} px`);
  const png = await download(page, () => shown.getByRole('button', { name: 'Export', exact: true }).click());
  expect(png.name).toBe('Harbor.png');
  expect(pngSize(png.bytes)).toEqual(light.size.map((n) => 2 * n));
  await exportDialog(page, {}, 'Copy');
  await expect(toasts(page)).toHaveText('Copied the diagram as PNG.');
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return [...new Uint8Array(await (await item.getType('image/png')).arrayBuffer())];
  });
  expect(pngSize(Buffer.from(copied))).toEqual(light.size.map((n) => 2 * n));
  for (const scale of [1, 4] as const) {
    expect(pngSize((await download(page, () => exportDialog(page, { scale }, 'Export'))).bytes)).toEqual(light.size.map((n) => scale * n));
  }

  // Fonts are embedded in an SVG only when asked.
  expect(svg).not.toContain('@font-face');
  await exportDialog(page, { format: 'SVG', embedFonts: true }, 'Copy');
  await expect.poll(() => clipboard(page)).toContain('@font-face');
  expect(await clipboard(page)).toContain('src:url(data:font/woff2;base64,');

  // The settings stay across visits: the dialog opens on them, and Escape closes it.
  await page.reload();
  await expect(node(page, model.elements.find((e) => e.kind !== 'note')!.id)).toBeVisible();
  const again = await exportDialog(page);
  await expect(again.getByRole('radio', { name: 'SVG' })).toBeChecked();
  await expect(again.getByRole('radio', { name: 'Light' })).toBeChecked();
  await expect(again.getByRole('checkbox', { name: /Embed fonts/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(again).toBeHidden();

  // Exporting never edits the text.
  expect(await source(page)).toBe(text);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('a sequence diagram exports as the drawing of its canvas, in resolved colours, and as a PNG of it', async ({ page }) => {
  await openSample(page, CHECKOUT);
  const model = await page.evaluate(() => window.__umlaut.sequence()!);
  const d = await exportDialog(page, { format: 'SVG' });
  await expect(d.getByRole('radiogroup', { name: 'What to export' })).toHaveCount(0);
  await d.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(toasts(page)).toHaveText('Copied the diagram as SVG.');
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

  const png = await download(page, () => exportDialog(page, { format: 'PNG' }, 'Export'));
  expect(png.name).toBe('Harbor.png');
  expect(pngSize(png.bytes)).toEqual(picture.size.map((n) => 2 * n));
});

test('source: each source format previews, copies and saves its text; Mermaid writes the diagram type the text is', async ({ page }) => {
  await open(page);
  const text = await source(page);
  const formats = [
    { format: 'PlantUML', ext: 'puml', copied: 'the PlantUML source', expected: (shown: string) => expect(shown).toBe(text) },
    {
      format: 'Mermaid', ext: 'mmd', copied: 'the diagram as Mermaid',
      expected: (shown: string) => {
        expect(shown.startsWith('classDiagram\n')).toBe(true);
        expect(shown).toContain('  Crate ..|> Shipment\n');
      },
    },
  ] as const;
  for (const { format, ext, copied, expected } of formats) {
    const d = await exportDialog(page, { format });
    const shown = (await d.locator('.export-source').textContent())!;
    expected(shown);
    await expect(d.locator('.export-dest code')).toHaveText(`Harbor.${ext}`);
    await d.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(toasts(page).last()).toHaveText(`Copied ${copied}.`);
    expect(await clipboard(page)).toBe(shown);

    const file = await download(page, () => exportDialog(page, {}, 'Export'));
    expect(file.name).toBe(`Harbor.${ext}`);
    expect(file.bytes.toString('utf8')).toBe(shown);
    expect((await download(page, () => fromPalette(page, `Download .${ext}`))).bytes.toString('utf8')).toBe(shown);
  }

  await page.evaluate((t) => window.__umlaut.setText(t), CHECKOUT);
  const d = await exportDialog(page, { format: 'Mermaid' });
  await expect(d.locator('.export-source')).toContainText(/^sequenceDiagram\n/);
});

test('with a selection or a package selected, the dialog offers it first and pictures of it show only it and the notes attached to it', async ({ page }) => {
  await open(page);
  const model = await page.evaluate(() => window.__umlaut.model()!);
  const inP = model.elements.filter((e) => e.package?.startsWith(P));
  const ids = new Set(inP.map((e) => e.id));
  const crate = inP.find((e) => e.name === 'Crate')!;
  const other = inP.find((e) => e !== crate && e.kind !== 'note')!.name;

  await node(page, crate.id).click();
  const d = await exportDialog(page, { format: 'SVG' });
  await expect(d.getByRole('radio', { name: 'Crate' })).toBeChecked();
  await expect(d.getByRole('img', { name: 'Preview of Crate' })).toBeVisible();
  await expect(d.locator('.export-dest code')).toHaveText('Harbor - Crate.svg');
  // The whole diagram, picked instead, is a larger picture.
  const part = await d.getByTestId('export-size').textContent();
  await d.getByRole('radio', { name: 'Whole diagram' }).click();
  await expect(d.locator('.export-dest code')).toHaveText('Harbor.svg');
  await expect(d.getByTestId('export-size')).not.toHaveText(part!);
  await d.getByRole('radio', { name: 'Crate' }).click();
  await d.getByRole('button', { name: 'Copy', exact: true }).click();
  const one = await drawn(page, await clipboard(page));
  expect(one.texts).toContain('Crate');
  expect(one.texts).not.toContain(other);
  expect(one.relations).toBe(0);
  const file = await download(page, () => fromPalette(page, 'Download Crate as SVG'));
  expect(file.name).toBe('Harbor - Crate.svg');

  await segment(page, P).click();
  await exportDialog(page, { scope: `Package ${P.split('.').pop()}` }, 'Copy');
  await expect(toasts(page)).toHaveText('Copied the diagram as SVG.');
  const pkg = await drawn(page, await clipboard(page));
  expect(new Set(pkg.texts.filter((t) => model.elements.some((e) => e.name === t)))).toEqual(new Set(inP.filter((e) => e.kind !== 'note').map((e) => e.name)));
  expect(pkg.relations).toBe(model.relations.filter((r) => !r.hidden && ids.has(r.from) && ids.has(r.to)).length);

  // A selected class comes with its attached note and the note's link.
  await page.evaluate(() => window.__umlaut.setText('class Dock\nclass Ship\nnote right of Dock : moored here\nDock --> Ship\n'));
  await node(page, 'Dock').click();
  await exportDialog(page, {}, 'Copy');
  const docked = await drawn(page, await clipboard(page));
  expect(docked.texts).toContain('moored here');
  expect(docked.texts).not.toContain('Ship');
  expect(docked.relations).toBe(1);
});

import { center, edgePoint, expect, expectNotInSource, expectSource, frame, nameField, node, open, P, paletteOption, relationKey, test } from './helpers';
import type { Page } from '@playwright/test';

const palette = (page: Page) => page.locator('.palette');
const options = (page: Page) => palette(page).getByRole('option');
const labels = (page: Page) => palette(page).locator('.palette-label');

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByRole('combobox')).toBeFocused();
}

test('⌘K opens the palette with every action and its shortcut, under group headers; Esc closes it, even mid-search', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await expect(paletteOption(page, 'Diagram', 'New class')).toContainText('double-click');
  await expect(paletteOption(page, 'View', 'Hide source')).toContainText(/⌘\\|Ctrl\+\\/);
  await expect(paletteOption(page, 'Diagram', 'Auto layout')).toHaveCount(1);
  await expect(paletteOption(page, 'Diagram', 'New interface').locator('.palette-hint')).toHaveText('I');
  // Each group is listed once, under its header; rows do not repeat the group.
  await expect(palette(page).locator('.palette-heading')).toHaveText(['Diagram', 'View', 'Selection', 'Edit', 'Export', 'File', 'Versions']);
  await expect(palette(page).locator('.palette-group')).toHaveCount(0);
  await expect(palette(page).locator('.palette-foot')).toHaveText('↑↓ navigate↵ runEsc close');
  // Nothing is selected, so nothing acts on a class or relation.
  await expect(palette(page).getByRole('group', { name: /^(Class|Relation)$/ })).toHaveCount(0);
  await expect(palette(page).getByRole('combobox')).toHaveAttribute('data-1p-ignore');
  // One Escape closes it, even with a query and a highlighted entry.
  await page.keyboard.type('new');
  await expect(options(page).first()).toHaveAttribute('data-highlighted');
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  // ⌘K also works from the source editor.
  await page.locator('.cm-content').click();
  await openPalette(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette(page)).toHaveCount(0);
});

test('arrows move across groups, and wrap around', async ({ page }) => {
  await open(page);
  await openPalette(page);
  const diagram = palette(page).getByRole('group', { name: 'Diagram' }).getByRole('option');
  const last = await diagram.count();
  for (let i = 1; i < last; i++) await page.keyboard.press('ArrowDown');
  await expect(diagram.last()).toHaveAttribute('data-highlighted');
  await page.keyboard.press('ArrowDown');
  // The first action of the next group.
  await expect(palette(page).getByRole('group', { name: 'View' }).getByRole('option').first()).toHaveAttribute('data-highlighted');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(diagram.nth(last - 2)).toHaveAttribute('data-highlighted');
  for (let i = 0; i < last - 2; i++) await page.keyboard.press('ArrowUp');
  await expect(diagram.first()).toHaveAttribute('data-highlighted');
  await page.keyboard.press('ArrowUp');
  await expect(options(page).last()).toHaveAttribute('data-highlighted');
  const combobox = palette(page).getByRole('combobox');
  await expect(combobox).toHaveAttribute('aria-activedescendant', (await options(page).last().getAttribute('id'))!);
});

test('fuzzy search ranks word starts first, tags each row with its group and marks the matched letters', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await page.keyboard.type('nwint');
  await expect(palette(page).locator('.palette-heading')).toHaveCount(0); // ranked, not grouped
  await expect(labels(page).first()).toHaveText('New interface');
  await expect(options(page).first().locator('.palette-group')).toHaveText('Diagram');
  await expect(options(page).first().locator('.palette-hint')).toHaveText('I');
  await expect(options(page).first().locator('mark')).toHaveText(['N', 'w', 'int']);
  // The group is matched too.
  await palette(page).getByRole('combobox').fill('view fit');
  await expect(labels(page).first()).toHaveText('Fit view');
  await expect(options(page).first().locator('.palette-group mark')).toHaveText('View');
  await palette(page).getByRole('combobox').fill('zzqq');
  await expect(options(page)).toHaveCount(0);
  await expect(palette(page)).toContainText('No matching action');
});

test('Enter runs the highlighted action; arrows move the highlight', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await page.keyboard.type('new');
  await expect(options(page).nth(0)).toHaveAttribute('data-highlighted');
  await page.keyboard.press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('data-highlighted');
  await expect(labels(page).nth(1)).toHaveText('New interface');
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(nameField(page)).toBeFocused();
  await expectSource(page, 'interface NewInterface\n');
});

test('with a class selected, its actions appear, everyday ones first, and run on it', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Vessel`).click();
  await openPalette(page);
  // The everyday actions come first; one row per kind and per package after them.
  const classLabels = await palette(page).getByRole('group', { name: 'Class' }).locator('.palette-label').allTextContents();
  expect(classLabels.slice(0, 10)).toEqual(['Rename', 'Edit in inspector', 'Add member', 'Connect to…', 'Add note', 'Wrap in new package', 'Duplicate', 'Copy', 'Show in source', 'Delete']);
  expect(classLabels.slice(10).filter((l) => !/^(Change kind|Move) to /.test(l))).toEqual([]);
  await expect(paletteOption(page, 'Class', 'Rename')).toContainText('↵');
  await expect(paletteOption(page, 'Class', 'Delete')).toContainText('⌫');
  // The current kind is not offered.
  await expect(options(page).filter({ hasText: 'Change kind to entity' })).toHaveCount(0);
  await page.keyboard.type('kind interface');
  await page.keyboard.press('Enter');
  await expectSource(page, '            interface Vessel\n');
  await openPalette(page);
  await page.keyboard.type('move repository');
  await expect(labels(page).first()).toHaveText(`Move to ${P}.repository`);
  await expect(options(page).first().locator('.palette-group')).toHaveText('Class');
  await page.keyboard.press('Enter');
  await expectSource(page, 'package "repository" {\n            interface Vessel\n');
});

test('with a relation selected, its actions appear and change it', async ({ page }) => {
  await open(page);
  const p = await edgePoint(page, await relationKey(page, 'CrateRepository', 'CrateService'));
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  await openPalette(page);
  await expect(paletteOption(page, 'Relation', 'Change type to composition')).toContainText('3');
  await expect(palette(page).getByRole('group', { name: 'Class' })).toHaveCount(0);
  await page.keyboard.type('compos');
  await page.keyboard.press('Enter');
  await expectSource(page, '            CrateRepository *-- CrateService\n');
  await openPalette(page);
  await page.keyboard.type('delete');
  await expect(paletteOption(page, 'Relation', 'Delete')).toHaveAttribute('data-highlighted');
  await page.keyboard.press('Enter');
  await expectNotInSource(page, 'CrateRepository *-- CrateService');
});

test('searching finds elements and packages, by package when names repeat; picking one selects it, centres it at a readable zoom, shows it in the source and takes keys from the source editor', async ({ page }) => {
  await open(page);
  const zoom = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a);
  const centred = async (target: import('@playwright/test').Locator) => {
    const [c, view] = [await center(target), await center(page.locator('.react-flow'))];
    return Math.hypot(c.x - view.x, c.y - view.y) < 2;
  };
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(zoom).toBeLessThan(0.85);
  await page.locator('.cm-content').click();
  await openPalette(page);
  await page.keyboard.type('ManifestService');
  // Same-named classes are told apart by their package.
  const goTo = options(page).filter({ has: page.locator('.palette-group').getByText('Go to', { exact: true }) });
  await expect(goTo.filter({ hasText: /^ManifestService/ }).locator('.palette-detail')).toHaveText([
    `${P}.service`, 'org.example.harbor.integration.customs',
  ]);
  await goTo.filter({ hasText: 'integration.customs' }).click();
  await expect(palette(page)).toHaveCount(0);
  const customs = node(page, 'org.example.harbor.integration.customs.ManifestService');
  await expect(customs).toHaveClass(/selected/);
  await expect(customs).toBeFocused();
  await expect.poll(async () => (await centred(customs)) && (await zoom())).toBeCloseTo(0.85);
  await expect(page.locator('.cm-activeLine')).toHaveText(/^\s*class ManifestService$/);

  // A closer view keeps its zoom; packages are found too.
  await page.getByRole('button', { name: /^Zoom .*, reset to 100%$/ }).click();
  await expect.poll(zoom).toBe(1);
  await page.locator('.cm-content').click();
  await openPalette(page);
  await page.keyboard.type('gateway');
  await expect(options(page).first().locator('.palette-label')).toHaveText('gateway');
  await expect(options(page).first().locator('.palette-detail')).toHaveText(P);
  await page.keyboard.press('Enter');
  // The pan dips the zoom mid-animation: wait for it to settle.
  await expect.poll(async () => (await centred(frame(page, `${P}.gateway`))) && (await zoom())).toBe(1);
  await expect(customs).not.toHaveClass(/selected/);
  await expect(page.locator('.cm-activeLine')).toHaveText(/^\s*package "gateway" \{$/);
  await expect(page.locator('.cm-content')).not.toBeFocused();
});

test('the toolbar button opens the palette, and clicking an action runs it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /⌘K|Ctrl\+K/ }).click();
  await expect(palette(page)).toBeVisible();
  await paletteOption(page, 'View', 'Hide source').click();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator('.source-pane')).toHaveAttribute('inert');
});

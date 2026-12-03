import { edgePoint, expect, expectNotInSource, expectSource, node, open, P, relationKey, test } from './helpers';
import type { Page } from '@playwright/test';

const palette = (page: Page) => page.locator('dialog.palette[open]');
const options = (page: Page) => palette(page).getByRole('option');

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByRole('combobox')).toBeFocused();
}

test('⌘K opens the palette with every action and its shortcut; Esc closes it', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await expect(options(page).filter({ hasText: 'Diagram: New class' }).first()).toContainText('double-click');
  await expect(options(page).filter({ hasText: 'View: Hide source' })).toContainText(/⌘\\|Ctrl\+\\/);
  await expect(options(page).filter({ hasText: 'Diagram: Auto layout' })).toHaveCount(1);
  // Nothing is selected, so nothing acts on a class or relation.
  await expect(options(page).filter({ hasText: /^(Class|Relation):/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  // ⌘K also works from the source editor.
  await page.locator('.cm-content').click();
  await openPalette(page);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(palette(page)).toHaveCount(0);
});

test('fuzzy search ranks word starts first and marks the matched letters', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await page.keyboard.type('nwint');
  await expect(options(page).first()).toHaveText(/^Diagram: New interface/);
  await expect(options(page).first().locator('.palette-hint')).toHaveText('I');
  await expect(options(page).first().locator('mark')).toHaveText(['N', 'w', 'int']);
  await page.keyboard.press('Control+a');
  await page.keyboard.type('zzqq');
  await expect(options(page)).toHaveCount(0);
  await expect(palette(page)).toContainText('No matching action');
});

test('Enter runs the highlighted action; arrows move the highlight', async ({ page }) => {
  await open(page);
  await openPalette(page);
  await page.keyboard.type('new');
  await expect(options(page).nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(options(page).nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(options(page).nth(1)).toHaveText(/^Diagram: New interface/);
  await page.keyboard.press('Enter');
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator('dialog[open] h1')).toHaveText('New interface');
});

test('with a class selected, its actions appear and run on it', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Author`).click();
  await openPalette(page);
  await expect(options(page).filter({ hasText: 'Class: Edit…' })).toContainText('↵');
  await expect(options(page).filter({ hasText: 'Class: Delete' })).toContainText('⌫');
  // The current kind is not offered.
  await expect(options(page).filter({ hasText: 'Change kind to entity' })).toHaveCount(0);
  await page.keyboard.type('kind interface');
  await page.keyboard.press('Enter');
  await expectSource(page, '            interface Author\n');
  await openPalette(page);
  await page.keyboard.type('move repository');
  await expect(options(page).first()).toHaveText(`Class: Move to ${P}.repository`);
  await page.keyboard.press('Enter');
  await expectSource(page, 'package "repository" {\n            interface Author\n');
});

test('with a relation selected, its actions appear and change it', async ({ page }) => {
  await open(page);
  const p = await edgePoint(page, await relationKey(page, 'BookRepository', 'BookService'));
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  await openPalette(page);
  await expect(options(page).filter({ hasText: 'Relation: Change type to composition' })).toContainText('3');
  await expect(options(page).filter({ hasText: /^Class:/ })).toHaveCount(0);
  await page.keyboard.type('compos');
  await page.keyboard.press('Enter');
  await expectSource(page, '            BookRepository *-- BookService\n');
  await openPalette(page);
  await page.keyboard.type('delete');
  await expect(options(page).first()).toHaveText(/Relation: Delete/);
  await page.keyboard.press('Enter');
  await expectNotInSource(page, 'BookRepository *-- BookService');
});

test('the toolbar button opens the palette, and clicking an action runs it', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /⌘K|Ctrl\+K/ }).click();
  await expect(palette(page)).toBeVisible();
  await options(page).filter({ hasText: 'View: Hide source' }).click();
  await expect(palette(page)).toHaveCount(0);
  await expect(page.locator('.source-pane')).toHaveAttribute('inert');
});

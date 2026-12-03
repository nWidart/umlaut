import { dialog, edgePoint, expect, expectNotInSource, expectSource, open, P, relationKey, source, test } from './helpers';

async function selectEdge(page: import('@playwright/test').Page, from: string, to: string) {
  const key = await relationKey(page, from, to);
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  return key;
}

test('the toolbar names arrows as they will be written and changes the type', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  const buttons = page.locator('.edge-toolbar button');
  await expect(buttons.first()).toHaveAccessibleName('Inheritance (<|--) · 1'); // head stays on the left, as written
  await page.getByRole('button', { name: 'Composition (*--) · 3' }).click();
  await expectSource(page, '            BookRepository *-- BookService\n');
});

test('every relation button shows a preview, names its syntax, and one is active', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  const kinds = page.locator('.edge-toolbar button:has(> svg.relation-preview)');
  await expect(kinds).toHaveCount(8);
  const arrows = ['<|--', '<|..', '*--', 'o--', '<..', '--', '<--', '..'];
  for (const [i, arrow] of arrows.entries()) {
    const button = kinds.nth(i);
    await expect(button.locator('svg.relation-preview')).toBeVisible();
    await expect(button).toHaveAccessibleName(new RegExp(`\\(${arrow.replace(/[.*|]/g, '\\$&')}\\) · ${i + 1}$`));
  }
  await expect(page.locator('.edge-toolbar button.active')).toHaveCount(1);
  await expect(page.locator('.edge-toolbar button[aria-pressed="true"]')).toHaveAccessibleName('Directed association (<--) · 7');
});

test('number keys change the type of the selected relation', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  await page.keyboard.press('5');
  await expectSource(page, '            BookRepository <.. BookService\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '            BookRepository <-- BookService\n');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectSource(page, '            BookRepository <.. BookService\n');
});

test('swap reverses the ends', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  await page.getByRole('button', { name: 'Swap ends' }).click();
  await expectSource(page, '            BookService <-- BookRepository\n');
});

test('Backspace deletes the selected relation', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'BookRepository <-- BookService');
});

test('the relation editor sets type, cardinalities, label and direction', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'BookRepository', 'BookService');
  const p = await edgePoint(page, key);
  await page.mouse.dblclick(p.x, p.y);
  const d = dialog(page);
  await expect(d.locator('.meaning')).toHaveText('BookService navigates to BookRepository');
  await expect(d.getByLabel('Label', { exact: true })).toHaveCount(0); // on demand only
  await expect(d.getByRole('button', { name: 'Swap ends' }).locator('svg')).toHaveCount(1);
  await d.getByLabel('Type', { exact: true }).selectOption('composition');
  await expect(d.locator('.meaning')).toHaveText('BookRepository is composed of BookService');
  await d.getByRole('button', { name: '+ Cardinalities' }).click();
  await page.keyboard.type('1');
  await d.getByLabel('Cardinality at BookService').fill('*');
  await d.getByRole('button', { name: '+ Label' }).click();
  await page.keyboard.type('owns');
  await d.getByRole('button', { name: '+ Layout direction' }).click();
  await d.locator('.segmented label', { hasText: 'Left' }).click();
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, '            BookRepository "1" *-left- "*" BookService : owns\n');
});

test('a relation declared on the class opens the class editor', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'entity.Book', 'LibraryItem');
  const p = await edgePoint(page, key);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.locator('dialog[open] h1')).toHaveText('Edit Book');
  await expect(dialog(page).locator('.chip')).toHaveText(['LibraryItem']);
  await expect(dialog(page).locator('.chip').getByRole('button', { name: 'Remove LibraryItem' })).toBeVisible();
});

test('the relation menu lists every type by name', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'BookRepository', 'BookService');
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const items = page.locator('.ctx-menu .ctx-item');
  await expect(items.filter({ hasText: 'composition' })).toBeVisible();
  await items.filter({ hasText: 'aggregation' }).click();
  await expectSource(page, `            BookRepository o-- BookService\n`);
  expect(await source(page)).toContain(`package "${'repository'}"`);
  void P;
});

test('a selected relation stays the same relation when the source changes around it', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'BookRepository', 'BookService');
  await selectEdge(page, 'BookRepository', 'BookService');
  // A relation typed in the source pane above it shifts every relation after it in the model.
  await page.evaluate(() => {
    const text = window.__umlaut.getText();
    const at = text.indexOf('            BookRepository <-- BookService');
    window.__umlaut.edit(at, at, '            MagazineRepository ..> BookService\n');
  });
  // Once the canvas has caught up with the text (the new relation is in the model):
  await expect.poll(() => relationKey(page, 'MagazineRepository', 'BookService').catch(() => null)).not.toBeNull();
  expect(await relationKey(page, 'BookRepository', 'BookService')).toBe(key);
  await expect(page.locator(`.react-flow__edge[data-id="${key}"]`)).toHaveClass(/selected/);
  // Keys act on the relation that was selected, not on whatever now sits at its old index.
  await page.keyboard.press('3');
  await expectSource(page, 'MagazineRepository ..> BookService\n            BookRepository *-- BookService');
});

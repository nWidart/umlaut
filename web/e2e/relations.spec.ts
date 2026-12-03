import { dialog, edgePoint, expect, expectNotInSource, expectSource, open, P, relationIndex, source, test } from './helpers';

async function selectEdge(page: import('@playwright/test').Page, from: string, to: string) {
  const index = await relationIndex(page, from, to);
  const p = await edgePoint(page, index);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  return index;
}

test('the toolbar shows arrows as they will be written and changes the type', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'BookRepository', 'BookService');
  const buttons = page.locator('.edge-toolbar button');
  await expect(buttons.first()).toHaveText('<|--'); // head stays on the left, as written
  await page.locator('.edge-toolbar button', { hasText: '*--' }).click();
  await expectSource(page, '            BookRepository *-- BookService\n');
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
  const index = await relationIndex(page, 'BookRepository', 'BookService');
  const p = await edgePoint(page, index);
  await page.mouse.dblclick(p.x, p.y);
  const d = dialog(page);
  await expect(d.locator('.meaning')).toHaveText('BookService navigates to BookRepository');
  await expect(d.getByLabel('Label', { exact: true })).toHaveCount(0); // on demand only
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
  const index = await relationIndex(page, 'entity.Book', 'LibraryItem');
  const p = await edgePoint(page, index);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.locator('dialog[open] h1')).toHaveText('Edit Book');
  await expect(dialog(page).locator('.chip')).toHaveText(['LibraryItem✕']);
});

test('the relation menu lists every type by name', async ({ page }) => {
  await open(page);
  const index = await relationIndex(page, 'BookRepository', 'BookService');
  const p = await edgePoint(page, index);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const items = page.locator('.ctx-menu .ctx-item');
  await expect(items.filter({ hasText: 'composition' })).toBeVisible();
  await items.filter({ hasText: 'aggregation' }).click();
  await expectSource(page, `            BookRepository o-- BookService\n`);
  expect(await source(page)).toContain(`package "${'repository'}"`);
  void P;
});

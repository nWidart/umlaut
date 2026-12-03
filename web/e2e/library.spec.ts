// The library in the browser (src/LibraryPage.tsx over src/browserLibrary.ts): every test starts
// with a fresh browser, whose library holds only the example diagrams.
import type { Page } from '@playwright/test';
import { expect, source, test } from './helpers';

const cards = (page: Page) => page.locator('.card-name');
const EXAMPLES = ['Vertical farm', 'Visitor pattern', 'State pattern', 'Decorator pattern'];

async function openLibrary(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'All diagrams' })).toBeVisible();
}

async function create(page: Page, button: 'New diagram' | 'New folder', name: string) {
  await page.getByRole('button', { name: button, exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
}

test('a fresh library holds the examples, which open in the editor', async ({ page }) => {
  await openLibrary(page);
  await expect(cards(page)).toHaveText(EXAMPLES);
  await expect(page.locator('.card-folder').first()).toHaveText('Examples');
  await expect(page.locator('.card-badge').first()).toHaveText('25 classes'); // its preview is drawn
  await page.getByRole('button', { name: 'Open Vertical farm' }).click();
  await expect(page).toHaveURL(/#\/edit\/Examples%2FVertical%20farm\.puml$/);
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.doc-name')).toHaveText('Vertical farm.puml');
  await expect(page.getByText('No problems')).toBeVisible();
});

test('new diagrams open in the editor and save themselves', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await create(page, 'New folder', 'shop');
  await page.locator('.folder-tile', { hasText: 'shop' }).click();
  await expect(page.locator('h1')).toHaveText('Library/shop');
  await create(page, 'New diagram', 'Orders');
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toBe('@startuml\n\n@enduml\n');
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass Order\nclass LineItem\n@enduml\n'));

  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('h1')).toHaveText('Library/shop'); // back where it was
  await expect(page.locator('.card-badge')).toHaveText('2 classes');

  // Kept across reloads; the address names the open diagram.
  await page.getByRole('button', { name: 'Open Orders' }).click();
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toContain('class LineItem');
  await page.goBack();
  await expect(cards(page).first()).toBeVisible();
});

test('search looks in names and text; stars and sorting', async ({ page }) => {
  await openLibrary(page);
  await create(page, 'New diagram', 'Zebra');
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(cards(page)).toHaveText(['Zebra', ...EXAMPLES]); // last modified first
  await page.getByLabel('Sort by').selectOption('name');
  await expect(cards(page)).toHaveText(['Decorator pattern', 'State pattern', 'Vertical farm', 'Visitor pattern', 'Zebra']);

  await page.keyboard.press('/');
  await page.keyboard.type('peristalticpump');
  await expect(cards(page)).toHaveText(['Vertical farm']);
  await page.getByLabel('Search').fill('nothing like this');
  await expect(page.getByRole('heading', { name: 'No diagrams match “nothing like this”' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();

  await page.getByRole('button', { name: 'Star Zebra' }).click();
  await expect(page.getByRole('button', { name: 'Star Zebra' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Starred/ }).click();
  await expect(cards(page)).toHaveText(['Zebra']);
});

test('rename, move and delete', async ({ page }) => {
  await openLibrary(page);
  await create(page, 'New folder', 'archive');
  await page.getByRole('button', { name: 'More actions for Vertical farm' }).click();
  await page.getByText('Rename…').click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Greenhouse');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(cards(page)).toHaveText(['Greenhouse', 'Visitor pattern', 'State pattern', 'Decorator pattern']);

  await page.getByRole('button', { name: 'More actions for Greenhouse' }).click();
  await page.getByText('Move to…').click();
  await page.getByRole('combobox', { name: 'Folder' }).selectOption('archive');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Moved “Greenhouse” to “archive”.');
  await expect(page.locator('.card-folder').first()).toHaveText('archive');

  await page.getByRole('treeitem', { name: 'archive' }).getByRole('button').click();
  await page.getByRole('button', { name: 'More actions for Greenhouse' }).click();
  await page.getByText('Delete…').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This folder is empty' })).toBeVisible();
});

test('a new diagram starts from a template', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  const templates = page.getByRole('group', { name: 'Start from' }).getByRole('radio');
  await expect(templates).toHaveCount(3);
  await expect(page.getByRole('radio', { name: /^Blank/ })).toBeChecked();
  await page.getByRole('textbox', { name: 'Name' }).fill('Shop');
  await page.getByRole('radio', { name: /^Domain model/ }).check();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toContain('enum OrderStatus {');
  await expect(page.locator('.react-flow__node-element')).toHaveCount(5);
  await expect(page.getByText('No problems')).toBeVisible();

  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Orders');
  await page.getByRole('radio', { name: /^Layered service/ }).check();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.react-flow__node-element')).toHaveCount(4);
  await expect(page.locator('.uml-package-tab')).toHaveText(['api', 'service', 'repository']);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(page.getByText('No problems')).toBeVisible();
});

test('cards show the class count with their details, and the brand has its mark', async ({ page }) => {
  await openLibrary(page);
  await expect(page.locator('.lib-brand svg')).toBeVisible();
  const card = page.locator('.card').first();
  await expect(card.locator('.card-meta .card-badge')).toHaveText('25 classes');
  await expect(card.locator('.thumb .card-badge')).toHaveCount(0);
});

test('the theme toggle is reachable in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await openLibrary(page);
  const dark = page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' });
  await expect(dark).toBeVisible();
  await dark.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

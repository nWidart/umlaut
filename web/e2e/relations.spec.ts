import { dialog, edgePoint, expect, expectNotInSource, expectSource, node, open, P, relationKey, test } from './helpers';

async function selectEdge(page: import('@playwright/test').Page, from: string, to: string) {
  const key = await relationKey(page, from, to);
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  return key;
}

test('every relation button shows a preview, names its syntax, and one is active', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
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
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await page.keyboard.press('5');
  await expectSource(page, '            CrateRepository <.. CrateService\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '            CrateRepository <-- CrateService\n');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectSource(page, '            CrateRepository <.. CrateService\n');
});

test('swap reverses the ends', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await page.getByRole('button', { name: 'Swap ends' }).click();
  await expectSource(page, '            CrateService <-- CrateRepository\n');
});

test('Backspace deletes the selected relation', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'CrateRepository <-- CrateService');
});

test('the relation editor sets type, cardinalities, label and direction', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  const p = await edgePoint(page, key);
  await page.mouse.dblclick(p.x, p.y);
  const d = dialog(page);
  await expect(d.locator('.meaning')).toHaveText('CrateService navigates to CrateRepository');
  await expect(d.getByLabel('Label', { exact: true })).toHaveCount(0); // on demand only
  await expect(d.getByRole('button', { name: 'Swap ends' }).locator('svg')).toHaveCount(1);
  await d.getByLabel('Type', { exact: true }).selectOption('composition');
  await expect(d.locator('.meaning')).toHaveText('CrateRepository is composed of CrateService');
  await d.getByRole('button', { name: '+ Cardinalities' }).click();
  await page.keyboard.type('1');
  await d.getByLabel('Cardinality at CrateService').fill('*');
  await d.getByRole('button', { name: '+ Label' }).click();
  await page.keyboard.type('owns');
  await d.getByRole('button', { name: '+ Layout direction' }).click();
  await d.locator('.segmented label', { hasText: 'Left' }).click();
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, '            CrateRepository "1" *-left- "*" CrateService : owns\n');
});

test('a relation declared on the class opens the class editor', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'entity.Crate', 'Shipment');
  const p = await edgePoint(page, key);
  await page.mouse.dblclick(p.x, p.y);
  await expect(page.locator('dialog[open] h1')).toHaveText('Edit Crate');
  await expect(dialog(page).locator('.chip')).toHaveText(['Shipment']);
  await expect(dialog(page).locator('.chip').getByRole('button', { name: 'Remove Shipment' })).toBeVisible();
});

test('the relation menu changes the type', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const items = page.locator('.ctx-menu .ctx-item');
  await expect(items.filter({ hasText: 'composition' })).toBeVisible();
  await items.filter({ hasText: 'aggregation' }).click();
  await expectSource(page, '            CrateRepository o-- CrateService\n');
});

test('a selected relation stays the same relation when the source changes around it', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  await selectEdge(page, 'CrateRepository', 'CrateService');
  // A relation typed in the source pane above it shifts every relation after it in the model.
  await page.evaluate(() => {
    const text = window.__umlaut.getText();
    const at = text.indexOf('            CrateRepository <-- CrateService');
    window.__umlaut.edit(at, at, '            PalletRepository ..> CrateService\n');
  });
  // Once the canvas has caught up with the text (the new relation is in the model):
  await expect.poll(() => relationKey(page, 'PalletRepository', 'CrateService').catch(() => null)).not.toBeNull();
  expect(await relationKey(page, 'CrateRepository', 'CrateService')).toBe(key);
  await expect(page.locator(`.react-flow__edge[data-id="${key}"]`)).toHaveClass(/selected/);
  // Keys act on the relation that was selected, not on whatever now sits at its old index.
  await page.keyboard.press('3');
  await expectSource(page, 'PalletRepository ..> CrateService\n            CrateRepository *-- CrateService');
});

test('Connect to… (R or the palette) adds a relation of the last used type to the picked element, in one undo step, and selects it, named by short names', async ({ page }) => {
  await open(page);
  const picker = page.getByRole('dialog', { name: 'Connect to' });
  await node(page, `${P}.entity.Vessel`).click();
  await page.keyboard.press('r');
  await expect(picker.getByRole('combobox')).toBeFocused();
  await expect(picker.getByRole('combobox')).toHaveAttribute('placeholder', 'Connect Vessel to…');
  // Every element but the one connected from, listed before any query.
  const count = await page.evaluate(() => window.__umlaut.model()!.elements.length);
  await expect(picker.getByRole('option')).toHaveCount(count - 1);
  await expect(picker.locator('.palette-label').getByText('Vessel', { exact: true })).toHaveCount(0);
  await page.keyboard.type('TankService');
  await page.keyboard.press('Enter');
  await expect(picker).toHaveCount(0);
  await expectSource(page, 'Vessel --> TankService\n');
  const key = await relationKey(page, 'entity.Vessel', 'TankService');
  await expect(page.locator(`.react-flow__edge[data-id="${key}"]`)).toHaveClass(/selected/);
  await expect(page.locator(`.react-flow__edge[data-id="${key}"]`)).toHaveAttribute('aria-label', 'Relation from Vessel to TankService');
  await page.keyboard.press('3');
  await expectSource(page, 'Vessel --* TankService\n');
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expectNotInSource(page, 'Vessel --> TankService');

  // From the palette, with the type used last.
  await node(page, `${P}.entity.Pallet`).click();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('connect');
  await page.keyboard.press('Enter');
  await expect(picker.getByRole('combobox')).toBeFocused();
  await page.keyboard.type('VesselService');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Pallet *-- VesselService\n');
  await expect(page.locator('.edge-toolbar button[aria-pressed="true"]')).toHaveAccessibleName(/^Composition/);
});

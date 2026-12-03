import { center, dialog, drag, edgePoint, emptyCanvas, expect, expectNotInSource, expectSource, node, open, overlaps, P, relationKey, test } from './helpers';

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
  await expect(d.getByLabel('Type', { exact: true }).locator('option').first()).toContainText('Inheritance');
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

test('a note link has no type buttons, ignores number keys and opens its note’s editor from either end', async ({ page }) => {
  await open(page);
  for (const [from, to] of [['n2', 'Shipment'], ['Shipment', 'n2']]) {
    if (from === 'Shipment') {
      await page.evaluate(() => window.__umlaut.setText(window.__umlaut.getText().replace('n2 .. Shipment', 'Shipment .. n2')));
      await expect.poll(() => relationKey(page, from, to).catch(() => null)).not.toBeNull();
    }
    await selectEdge(page, from, to);
    await expect(page.locator('.edge-toolbar button:has(> svg.relation-preview)')).toHaveCount(0);
    await expect(page.locator('.edge-toolbar')).toContainText('note link');
    await page.keyboard.press('3');
    await page.keyboard.press('Enter');
    await expect(dialog(page).locator('h1')).toHaveText('Edit note');
    await expect(dialog(page).getByLabel('Text', { exact: true })).toHaveValue('Marker Interface');
    await expectSource(page, `            ${from} .. ${to}\n`);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);
  }
});

test('the edge toolbar stays inside the canvas, off the classes it connects and off the canvas controls', async ({ page }) => {
  await open(page, "@startuml\nclass A\nclass B\nA --> B\n' @pos A 0 0\n' @pos B 220 0\n@enduml\n");
  const key = await relationKey(page, 'A', 'B');
  const toolbar = page.locator('.edge-toolbar');
  const inside = async () => {
    const t = (await toolbar.boundingBox())!, c = (await page.locator('.react-flow').boundingBox())!;
    return t.x >= c.x && t.y >= c.y && t.x + t.width <= c.x + c.width && t.y + t.height <= c.y + c.height;
  };
  let p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y);
  await expect(toolbar).toBeVisible();
  const t = (await toolbar.boundingBox())!;
  for (const id of ['A', 'B']) {
    expect(overlaps(t, (await node(page, id).boundingBox())!), `toolbar over ${id}`).toBe(false);
  }
  expect(await inside()).toBe(true);

  // Panned so the edge sits by the canvas's left side, next to the source pane.
  const c = (await page.locator('.react-flow').boundingBox())!;
  const from = await emptyCanvas(page);
  await drag(page, from, { x: from.x - (p.x - c.x) + 30, y: from.y });
  p = await edgePoint(page, key);
  expect(p.x - c.x).toBeLessThan(60);
  await expect(toolbar).toBeVisible();
  expect(await inside()).toBe(true);

  // On a narrow canvas, with room between the classes, panned so the toolbar's usual spot above
  // the edge is under the viewport pill (then top-left) or the dock: it moves clear of both, so
  // its buttons take the clicks.
  await page.evaluate(() => window.__umlaut.setText("@startuml\nclass A\nclass B\nA --> B\n' @pos A 0 0\n' @pos B 600 0\n@enduml\n"));
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()!.elements.find((e) => e.id === 'B')!.position?.[0])).toBe(600);
  await page.setViewportSize({ width: 800, height: 650 });
  const pill = page.locator('.viewport-pill'), dock = page.getByRole('toolbar', { name: 'Create' });
  await expect.poll(async () => (await pill.boundingBox())!.y - (await page.locator('.react-flow').boundingBox())!.y).toBeLessThan(30);
  const wide = await relationKey(page, 'A', 'B');
  p = await edgePoint(page, wide);
  await page.mouse.click(p.x, p.y);
  for (const [control, button, arrow] of [[pill, /^Composition/, 'A --* B'], [dock, /^Aggregation/, 'A --o B']] as const) {
    const r = (await control.boundingBox())!;
    const target = { x: r.x + r.width / 2, y: control === pill ? r.y + r.height + 20 : r.y + 15 };
    p = await edgePoint(page, wide);
    // Grab empty canvas well above or below the edge, on the side away from the control.
    const off = control === pill ? 100 : -100;
    await drag(page, { x: p.x, y: p.y + off }, { x: target.x, y: target.y + off });
    expect(overlaps((await toolbar.boundingBox())!, r), 'toolbar under a control').toBe(false);
    await toolbar.getByRole('button', { name: button }).click();
    await expectSource(page, `${arrow}\n`);
  }
});

test('the relation menu changes the type', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  const items = page.locator('.ctx-menu .ctx-item');
  await expect(items.filter({ hasText: 'composition' })).toBeVisible();
  // UML names, as the edge toolbar and the relation editor use.
  await expect(items.filter({ hasText: 'Inheritance' })).toBeVisible();
  await expect(items.filter({ hasText: 'extension' })).toHaveCount(0);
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

test('Connect to… (R or the palette) adds a relation of the last used type to the picked element (never a note), in one undo step, and selects it, named by short names; links to notes are plain', async ({ page }) => {
  await open(page);
  const picker = page.getByRole('dialog', { name: 'Connect to' });
  await node(page, `${P}.entity.Vessel`).click();
  await page.keyboard.press('r');
  await expect(picker.getByRole('combobox')).toBeFocused();
  await expect(picker.getByRole('combobox')).toHaveAttribute('placeholder', 'Connect Vessel to…');
  // Every element but the one connected from and the notes, listed before any query.
  const count = await page.evaluate(() => window.__umlaut.model()!.elements.filter((e) => e.kind !== 'note').length);
  await expect(picker.getByRole('option')).toHaveCount(count - 1);
  await expect(picker.locator('.palette-label').getByText('Vessel', { exact: true })).toHaveCount(0);
  await expect(picker.locator('.palette-label').getByText('Marker Interface')).toHaveCount(0);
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

  // Dragged onto a note, the link is plain whatever the last type; from a note, a drop on empty
  // canvas creates nothing.
  const vessel = node(page, `${P}.entity.Vessel`), n2 = node(page, `${P}.entity.n2`);
  await vessel.hover();
  await drag(page, await center(vessel.locator('.react-flow__handle-bottom')), await center(n2));
  await expectSource(page, 'Vessel .. n2\n');
  const before = await page.evaluate(() => window.__umlaut.getText());
  await n2.hover();
  await drag(page, await center(n2.locator('.react-flow__handle-bottom')), await emptyCanvas(page));
  await expect(page.locator('.quick-create')).toHaveCount(0);
  expect(await page.evaluate(() => window.__umlaut.getText())).toBe(before);
});

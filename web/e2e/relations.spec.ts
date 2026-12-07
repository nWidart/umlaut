import { center, drag, edgePoint, emptyCanvas, expect, expectNotInSource, expectSource, inspector, node, open, overlaps, P, relationKey, test, viewSettled } from './helpers';

async function selectEdge(page: import('@playwright/test').Page, from: string, to: string) {
  const key = await relationKey(page, from, to);
  // The model changes before the canvas draws it.
  await expect(page.locator(`.react-flow__edge[data-id="${key}"] path.react-flow__edge-path`)).toHaveCount(1);
  const p = await edgePoint(page, key);
  await page.mouse.click(p.x, p.y);
  await expect(page.locator('.edge-toolbar')).toBeVisible();
  return key;
}

test('every relation button shows a preview and its number key, names its syntax, and one is active', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
  const kinds = page.locator('.edge-toolbar button:has(> svg.relation-preview)');
  await expect(kinds).toHaveCount(8);
  const arrows = ['<|--', '<|..', '*--', 'o--', '<..', '--', '<--', '..'];
  for (const [i, arrow] of arrows.entries()) {
    const button = kinds.nth(i);
    await expect(button.locator('svg.relation-preview')).toBeVisible();
    await expect(button.locator('.keycap')).toHaveText(String(i + 1));
    await expect(button).toHaveAccessibleName(new RegExp(`\\(${arrow.replace(/[.*|]/g, '\\$&')}\\) · ${i + 1}$`));
  }
  await expect(page.locator('.edge-toolbar button[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.locator('.edge-toolbar button[aria-pressed="true"]')).toHaveAccessibleName('Directed association (<--) · 7');
});

test('hovering a relation highlights it and names it; number keys change the type of the selected one, which the toolbar puts in a sentence', async ({ page }) => {
  await open(page);
  // Hovering highlights the edge and shows its sentence until it is selected.
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  const path = page.locator(`.react-flow__edge[data-id="${key}"] path.react-flow__edge-path`);
  const tooltip = page.locator('.edge-tooltip');
  await expect(path).toHaveCSS('stroke-width', '1.25px');
  const p = await edgePoint(page, key);
  await page.mouse.move(p.x, p.y);
  await expect(tooltip).toHaveText('CrateService navigates to CrateRepository');
  await expect(path).toHaveCSS('stroke-width', '1.75px');
  await page.mouse.move(5, 5);
  await expect(tooltip).toHaveCount(0);
  await expect(path).toHaveCSS('stroke-width', '1.25px');
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await expect(tooltip).toHaveCount(0);
  const sentence = page.locator('.edge-sentence');
  await expect(sentence).toHaveText('CrateService navigates to CrateRepository');
  // The whole of an aggregation comes first, wherever its diamond is written.
  await page.keyboard.press('4');
  await expectSource(page, '            CrateRepository o-- CrateService\n');
  await expect(sentence).toHaveText('CrateRepository aggregates CrateService');
  await page.keyboard.press('5');
  await expectSource(page, '            CrateRepository <.. CrateService\n');
  await expect(sentence).toHaveText('CrateService depends on CrateRepository');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '            CrateRepository o-- CrateService\n');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectSource(page, '            CrateRepository <.. CrateService\n');
});

test('swap reverses the ends', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await page.locator('.edge-toolbar').getByRole('button', { name: 'Swap ends' }).click();
  await expectSource(page, '            CrateService <-- CrateRepository\n');
});

test('Backspace deletes the selected relation', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'CrateRepository', 'CrateService');
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'CrateRepository <-- CrateService');
});

test('the relation inspector sets type, cardinalities, label and direction, one undo step each; a label gives the sentence its verb', async ({ page }) => {
  await open(page);
  const key = await relationKey(page, 'CrateRepository', 'CrateService');
  const p = await edgePoint(page, key);
  await page.mouse.dblclick(p.x, p.y);
  const d = inspector(page);
  const type = d.getByLabel('Type', { exact: true });
  await expect(type).toBeFocused();
  await expect(d.locator('.meaning')).toHaveText('CrateService navigates to CrateRepository');
  await expect(d.getByLabel('Label', { exact: true })).toHaveCount(0); // on demand only
  await expect(d.getByRole('button', { name: 'Swap ends' }).locator('svg')).toHaveCount(1);
  // The type is picked from the keyboard: the list opens on the current one, Escape closes the
  // list alone, arrows and Enter pick another.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox').getByRole('option').first()).toContainText('Inheritance');
  await expect(page.getByRole('option', { name: /^Directed association/ })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(type).toBeFocused();
  await expect(d.locator('.meaning')).toHaveText('CrateService navigates to CrateRepository');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: /^Directed association/ })).toBeFocused();
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('option', { name: /^Composition/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expectSource(page, '            CrateRepository *-- CrateService\n');
  await expect(d.locator('.meaning')).toHaveText('CrateRepository is composed of CrateService');
  await d.getByRole('button', { name: '+ Cardinalities' }).click();
  await page.keyboard.type('1');
  await d.getByLabel('Cardinality at CrateService').fill('*'); // the first one is written as it loses focus
  await d.getByRole('button', { name: '+ Label' }).click();
  await page.keyboard.type('owns');
  await page.keyboard.press('Enter');
  await expect(d.locator('.meaning')).toHaveText('CrateRepository owns CrateService (composition)');
  await d.getByRole('button', { name: '+ Layout direction' }).click();
  await d.getByRole('radio', { name: '← Left' }).click();
  await expectSource(page, '            CrateRepository "1" *-left- "*" CrateService : owns\n');
  for (const step of ['"1" *-- "*" CrateService : owns', '"1" *-- "*" CrateService', '"1" *-- CrateService', '*-- CrateService']) {
    await page.keyboard.press('ControlOrMeta+z');
    await expectSource(page, `            CrateRepository ${step}\n`);
  }
  for (let i = 0; i < 4; i++) await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectSource(page, '            CrateRepository "1" *-left- "*" CrateService : owns\n');

  // The toolbar says it too, class names in bold; a label pointing left reads right to left.
  await page.evaluate(() => window.__umlaut.setText(window.__umlaut.getText().replace(': owns\n', ': owns <\n')));
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()!.relations.some((r) => r.label === 'owns <'))).toBe(true);
  const owned = await selectEdge(page, 'CrateRepository', 'CrateService');
  await expect(page.locator('.edge-sentence')).toHaveText('CrateService owns CrateRepository (composition)');
  await expect(page.locator('.edge-sentence strong')).toHaveText(['CrateService', 'CrateRepository']);
  await expect(page.locator(`.react-flow__edge[data-id="${owned}"]`)).toHaveAttribute('aria-label', 'CrateService owns CrateRepository (composition)');
});

test('a relation declared on the class reads as a sentence and shows the class in the inspector', async ({ page }) => {
  await open(page);
  await selectEdge(page, 'entity.Crate', 'Shipment');
  await expect(page.locator('.edge-sentence')).toHaveText('Crate implements Shipment');
  const p = await edgePoint(page, await relationKey(page, 'entity.Crate', 'Shipment'));
  await page.mouse.dblclick(p.x, p.y);
  await expect(inspector(page).getByLabel('Name', { exact: true })).toHaveValue('Crate');
  await expect(inspector(page).locator('.chip')).toHaveText(['Shipment']);
  await expect(inspector(page).locator('.chip').getByRole('button', { name: 'Remove Shipment' })).toBeVisible();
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
    await expect(page.locator('.edge-sentence')).toHaveCount(0);
    await page.keyboard.press('3');
    await page.keyboard.press('Enter');
    const text = inspector(page).getByLabel('Text', { exact: true });
    await expect(text).toBeFocused();
    await expect(text).toHaveValue('Marker Interface');
    await expectSource(page, `            ${from} .. ${to}\n`);
    await page.keyboard.press('Escape');
    await expect(text).not.toBeFocused();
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

  // On a narrow canvas, with room between the classes, the edge moved so the toolbar's usual spot
  // above it is under the viewport pill (then top-left) or the dock, or the edge is at the very
  // bottom: the toolbar keeps clear of every canvas control (pills, dock), so its buttons take
  // the clicks, and stays near its edge.
  await page.evaluate(() => window.__umlaut.setText("@startuml\nclass A\nclass B\nA --> B\n' @pos A 0 0\n' @pos B 600 0\n@enduml\n"));
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()!.elements.find((e) => e.id === 'B')!.position?.[0])).toBe(600);
  await page.setViewportSize({ width: 800, height: 650 });
  const pill = page.locator('.viewport-pill'), dock = page.getByRole('toolbar', { name: 'Create' });
  const controls = page.locator('[data-canvas-control]');
  await expect.poll(async () => (await pill.boundingBox())!.y - (await page.locator('.react-flow').boundingBox())!.y).toBeLessThan(30);
  // Centred, so the drags below start inside the window wherever the view was left.
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await viewSettled(page);
  const wide = await relationKey(page, 'A', 'B');
  p = await edgePoint(page, wide);
  await page.mouse.click(p.x, p.y);
  const flow = (await page.locator('.react-flow').boundingBox())!;
  const [pr, dr] = [(await pill.boundingBox())!, (await dock.boundingBox())!];
  for (const { where, target, button, arrow } of [
    { where: 'below the pill', target: { x: pr.x + pr.width / 2, y: pr.y + pr.height + 20 }, button: /^Composition/, arrow: 'A --* B' },
    { where: 'in the dock', target: { x: dr.x + dr.width / 2, y: dr.y + 15 }, button: /^Aggregation/, arrow: 'A --o B' },
    { where: 'at the bottom', target: { x: dr.x + dr.width / 2, y: flow.y + flow.height - 4 }, button: /^Inheritance/, arrow: 'A --|> B' },
  ]) {
    // Rewrites the two layout lines (the relation, and so its selection, stay) so the edge's
    // middle is at `target` on screen.
    await page.evaluate(({ x, y }) => {
      const vp = new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform);
      const r = document.querySelector('.react-flow')!.getBoundingClientRect();
      const h = document.querySelector('.react-flow__node[data-id="A"]')!.getBoundingClientRect().height / vp.a;
      const fx = (x - r.left - vp.e) / vp.a, fy = (y - r.top - vp.f) / vp.a - h / 2;
      const text = window.__umlaut.getText(), at = text.indexOf("' @pos A");
      window.__umlaut.edit(at, text.indexOf('@enduml'), `' @pos A ${Math.round(fx - 300)} ${Math.round(fy)}\n' @pos B ${Math.round(fx + 190)} ${Math.round(fy)}\n`);
    }, target);
    // (The edge is redrawn on the way: it can be missing for a moment.)
    await expect.poll(async () => Math.abs((await edgePoint(page, wide).catch(() => ({ y: Infinity }))).y - target.y)).toBeLessThan(2);
    await expect(page.locator(`.react-flow__edge[data-id="${wide}"]`)).toHaveClass(/selected/);
    const t = (await toolbar.boundingBox())!;
    for (const c of await controls.all()) expect(overlaps(t, (await c.boundingBox())!), `toolbar under a control, edge ${where}`).toBe(false);
    // Just past whatever control is in the way, not across the canvas: the gap from the toolbar
    // to the edge's middle, both ways.
    const gap = Math.hypot(Math.max(t.x - target.x, 0, target.x - t.x - t.width), Math.max(t.y - target.y, 0, target.y - t.y - t.height));
    expect(gap, `toolbar far from the edge, edge ${where}`).toBeLessThan(100);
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
  await expect(page.locator(`.react-flow__edge[data-id="${key}"]`)).toHaveAttribute('aria-label', 'Vessel navigates to TankService');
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

  // Dragged onto a note, the link is plain whatever the last type; from a note, the hint and the
  // preview line say so, and a drop on empty canvas creates nothing.
  const vessel = node(page, `${P}.entity.Vessel`), n2 = node(page, `${P}.entity.n2`);
  await vessel.hover();
  await drag(page, await center(vessel.locator('.react-flow__handle-bottom')), await center(n2));
  await expectSource(page, 'Vessel .. n2\n');
  const before = await page.evaluate(() => window.__umlaut.getText());
  await n2.hover();
  const start = await center(n2.locator('.react-flow__handle-bottom')), end = await emptyCanvas(page);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 12 });
  await expect(page.locator('.hint-pill')).toHaveText('Release on a class to link this note');
  await expect(page.locator('.uml-connection-line')).toHaveAttribute('stroke-dasharray', /\d/);
  await expect(page.locator('.uml-connection-line')).not.toHaveAttribute('marker-start', /./);
  await expect(page.locator('.uml-connection-line')).not.toHaveAttribute('marker-end', /./);
  await page.mouse.up();
  await expect(page.locator('.quick-create')).toHaveCount(0);
  expect(await page.evaluate(() => window.__umlaut.getText())).toBe(before);
});

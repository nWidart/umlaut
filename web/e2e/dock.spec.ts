import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { center, dock, dockButton, edgePoint, emptyCanvas, expect, expectNotInSource, expectSource, HARBOR, header, inspector, nameField, nameNew, node, open, overlaps, P, relationKey, source, test, toasts } from './helpers';

const AB = '@startuml\nclass A\nclass B\nA --> B\n@enduml\n';

const moreMenu = (page: Page) => page.getByRole('menu', { name: 'More types' });
const hint = (page: Page) => page.locator('.hint-pill');
const zoomLevel = (page: Page) => page.locator('.viewport-pill .zoom-level');
/** Clicks a class's header beside its name: the middle of an empty class is its kind button. */
async function select(page: Page, id: string, modifiers: ('ControlOrMeta')[] = []) {
  const h = node(page, id).locator('.uml-header');
  const b = (await h.boundingBox())!;
  await h.click({ position: { x: b.width - 8, y: b.height / 2 }, modifiers });
}

const KINDS = [
  ['Class', 'class', 'NewClass'], ['Interface', 'interface', 'NewInterface'],
  ['Abstract class', 'abstract class', 'NewAbstractClass'], ['Enum', 'enum', 'NewEnum'],
] as const;

test('the dock’s kind buttons create each kind at once, named on the node; one undo takes back both', async ({ page }) => {
  await open(page, AB);
  for (const [i, [button, keyword, initial]] of KINDS.entries()) {
    const before = await source(page);
    await dockButton(page, button).click();
    await expectSource(page, `${keyword} ${initial}\n`);
    await expect(nameField(page)).toHaveValue(initial);
    await nameNew(page, `Made${i}`);
    await expectSource(page, `${keyword} Made${i}\n`);
    await expect(node(page, `Made${i}`)).toHaveClass(/selected/);
    await expect(node(page, `Made${i}`)).toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => source(page)).toBe(before);
  }
  // A refused name keeps the field open; Escape keeps the name the class was created with.
  await dockButton(page, 'Class').click();
  await nameField(page).fill('A');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText('`A` already exists');
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(nameField(page)).toHaveCount(0);
  await expectSource(page, 'class NewClass\n');
  await expect(node(page, 'NewClass')).toBeFocused();
});

test('elements created without a point go beside the selected class, else in free space mid-view, clear of others at their final size', async ({ page }) => {
  await open(page, "@startuml\nclass A\nclass B\n' @pos A 0 0\n' @pos B 370 0\n@enduml\n");
  // Room for a short name between A and B, not for this one.
  await select(page, 'A');
  await page.keyboard.press('c');
  await nameNew(page, 'PaymentAuthorizationRequest');
  await select(page, 'A');
  await page.keyboard.press('i');
  await nameNew(page, 'I1');
  const a = (await node(page, 'A').boundingBox())!, i1 = (await node(page, 'I1').boundingBox())!;
  expect(i1.x).toBeGreaterThan(a.x + a.width);
  expect(i1.y).toBeCloseTo(a.y, 0);
  // With nothing selected, from a key, the dock and the palette: each in its own spot.
  await page.keyboard.press('Escape');
  await page.keyboard.press('c');
  await nameNew(page, 'C1');
  await page.keyboard.press('Escape');
  await dockButton(page, 'Class').click();
  await nameNew(page, 'C2');
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('new enum');
  await page.keyboard.press('Enter');
  await nameNew(page, 'E1');
  const ids = ['A', 'B', 'PaymentAuthorizationRequest', 'I1', 'C1', 'C2', 'E1'];
  const text = await source(page);
  const positions = ids.map((id) => text.match(new RegExp(`' @pos ${id} (-?\\d+) (-?\\d+)\n`))?.slice(1).join(' '));
  expect(new Set(positions).size, positions.join(', ')).toBe(ids.length);
  const boxes = await Promise.all(ids.map(async (id) => (await node(page, id).boundingBox())!));
  for (const [n, p] of boxes.entries()) {
    for (const [m, q] of boxes.entries()) {
      expect(n < m && overlaps(p, q), `${ids[n]} overlaps ${ids[m]}`).toBe(false);
    }
  }
});

test('dock buttons show labels on a wide canvas and only icons on a narrow one', async ({ page }) => {
  await open(page, AB);
  const label = dockButton(page, 'Interface').locator('.dock-label');
  await expect(label).toBeVisible();
  // A laptop window with the source open (and the inspector hidden) still has room for labels.
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await page.setViewportSize({ width: 1360, height: 800 });
  await expect.poll(async () => (await page.locator('.canvas').boundingBox())!.width).toBeLessThan(800);
  await expect(label).toBeVisible();
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(label).toBeHidden();
});

test('a dock button shows its tooltip with its key on hover and on keyboard focus', async ({ page }) => {
  await open(page, AB);
  const tip = page.locator('.tip');
  for (const [name, key] of [['Class', 'C'], ['Interface', 'I']]) {
    await dockButton(page, name).hover();
    await expect(tip).toHaveText(`${name}${key}`);
    await expect(tip.locator('kbd')).toHaveText(key);
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
    await dockButton(page, name).focus();
    await expect(tip).toHaveText(`${name}${key}`);
    await page.keyboard.press('Escape');
    await expect(tip).toHaveCount(0);
  }
});

test('More types opens a menu of the other kinds; the pick joins the dock', async ({ page }) => {
  await open(page, AB);
  const trigger = dockButton(page, 'More types');
  // The popup mounts a frame or more after the press and then takes the focus: keys and a click
  // outside before that go to the page, not the menu.
  const openMenu = async () => {
    await trigger.click();
    await expect(moreMenu(page)).toBeFocused();
  };
  await openMenu();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(moreMenu(page).getByRole('menuitem')).toHaveText([/Entity$/, /Annotation$/, /Record$/, /Exception$/]);
  await expect(moreMenu(page)).toContainText('for all actions');
  await page.keyboard.press('ArrowDown');
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Entity' })).toBeFocused();

  // Escape closes it and gives focus back; so does a click outside.
  await page.keyboard.press('Escape');
  await expect(moreMenu(page)).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await openMenu();
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y);
  await expect(moreMenu(page)).toHaveCount(0);

  // From the keyboard: arrows move between the two columns, Enter picks.
  await openMenu();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Annotation' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Exception' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(moreMenu(page).getByRole('menuitem', { name: 'Record' })).toBeFocused();
  await page.keyboard.press('Enter');
  await nameNew(page, 'Rec');
  await expectSource(page, 'record Rec\n');

  // The pick stays in the dock as a fifth kind.
  await expect(moreMenu(page)).toHaveCount(0);
  await dockButton(page, 'Record').click();
  await nameNew(page, 'Rec2');
  await expectSource(page, 'record Rec2\n');
  await trigger.click();
  await moreMenu(page).getByRole('menuitem', { name: 'Annotation' }).click();
  await nameNew(page, 'Tag');
  await expectSource(page, 'annotation Tag\n');
  await expect(dockButton(page, 'Annotation')).toBeVisible();
  await expect(dockButton(page, 'Record')).toHaveCount(0); // one recent slot
});

test('the dock’s Note attaches to the one selected class, otherwise floats, clear of others at its final size', async ({ page }) => {
  await open(page, "@startuml\nclass A\nclass B\nA --> B\n' @pos A 0 0\n' @pos B 370 0\n@enduml\n");
  await dockButton(page, 'Note').click();
  await expectSource(page, 'note "New note" as N1\n');
  await expect(inspector(page).getByLabel('Text', { exact: true })).toBeFocused();
  await expect(inspector(page).getByLabel('Attached to', { exact: true })).toHaveCount(0);

  const h = await header(page, 'A');
  await page.mouse.click(h.x, h.y);
  await dockButton(page, 'Note on A').click();
  await expect(inspector(page).getByLabel('Attached to', { exact: true })).toHaveValue('A');
  await expectSource(page, 'note right of A : New note\n');
  expect(overlaps((await node(page, '__note1').boundingBox())!, (await node(page, 'B').boundingBox())!), 'note over B').toBe(false);
});

test('the dock’s Package creates an empty package, or wraps the selection', async ({ page }) => {
  await open(page, AB);
  await dockButton(page, 'Package').click();
  await expectSource(page, 'package newpackage {\n}\n');
  await expect(inspector(page).getByLabel('Name', { exact: true })).toBeFocused();

  await select(page, 'A');
  await select(page, 'B', ['ControlOrMeta']);
  const wrap = dockButton(page, 'Wrap 2 in new package');
  await expect(wrap.locator('.dock-label')).toHaveText('Wrap');
  await expect(wrap.locator('.count-badge')).toHaveText('2');
  await expect(wrap).toHaveClass(/\bon\b/);
  await wrap.click();
  await expect(node(page, 'newpackage2.A')).toBeVisible();
  await expect(node(page, 'newpackage2.B')).toBeVisible();
  await expect(inspector(page).getByRole('heading')).toHaveText('newpackage2');
});

test('Package and P explain why a selection with only-referenced classes is not wrapped, in a toast 8px above the hint pill, centred on the dock', async ({ page }) => {
  // B is only referenced, so it cannot move into a package.
  await open(page, '@startuml\nclass A\nA --> B\n@enduml\n');
  await select(page, 'A');
  await select(page, 'B', ['ControlOrMeta']);
  const toast = toasts(page);
  await page.keyboard.press('p');
  await expect(toast).toHaveText('B is only referenced, not declared. Declare it to wrap it in a package, or clear the selection for an empty package.');
  await expect.poll(async () => {
    const [t, h, d] = await Promise.all([toast, hint(page), dock(page)].map((l) => l.boundingBox()));
    return [Math.round(h!.y - t!.y - t!.height), Math.abs(t!.x + t!.width / 2 - d!.x - d!.width / 2) <= 1];
  }).toEqual([8, true]);

  await expect(toast).toHaveCount(0, { timeout: 6000 });
  await dockButton(page, 'Package').click();
  await expect(toast).toContainText('B is only referenced');
  await expectNotInSource(page, 'package');
});

test('single keys create elements, notes and packages', async ({ page }) => {
  await open(page, AB);
  for (const [key, keyword] of [['c', 'class NewClass'], ['i', 'interface NewInterface'], ['a', 'abstract class NewAbstractClass'], ['e', 'enum NewEnum']]) {
    await page.keyboard.press(key);
    await expect(nameField(page)).toBeFocused();
    await expectSource(page, `${keyword}\n`);
    await page.keyboard.press('Escape'); // keeps the name
    await page.keyboard.press('Escape'); // clears the selection
  }
  // Focus leaves the last new class, which would otherwise take it back and select it. Under load
  // it takes the focus back after the click, so click only once it holds the focus.
  await expect(node(page, 'NewEnum')).toBeFocused();
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y);
  for (const [key, field, value] of [['n', 'Text', 'New note'], ['p', 'Name', 'newpackage']]) {
    await page.keyboard.press(key);
    await expect(inspector(page).getByLabel(field, { exact: true })).toBeFocused();
    await expect(inspector(page).getByLabel(field, { exact: true })).toHaveValue(value);
    await page.keyboard.press('Escape'); // leaves the field
    await page.keyboard.press('Escape'); // clears the selection
  }
  await expectSource(page, 'note "New note" as N1\n', 'package newpackage {\n}\n');
  // With a class selected, N attaches the note and P wraps the class.
  await select(page, 'A');
  await page.keyboard.press('n');
  await expect(inspector(page).getByLabel('Attached to', { exact: true })).toHaveValue('A');
  await page.keyboard.press('Escape');
  await select(page, 'A');
  await page.keyboard.press('p');
  await expect(node(page, 'newpackage2.A')).toBeVisible();

  // Not while typing in the source, nor with ⌘ / Ctrl.
  const count = () => page.evaluate(() => window.__umlaut.model()!.elements.length);
  const before = await count();
  await page.keyboard.press('ControlOrMeta+c');
  await page.locator('.cm-content').click();
  await page.keyboard.press('End');
  await page.keyboard.type('c');
  await page.waitForTimeout(300);
  await expect(nameField(page)).toHaveCount(0);
  expect(await count()).toBe(before);
});

test('the canvas menu reaches every kind through More types', async ({ page }) => {
  await open(page, AB);
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.locator('.ctx-item', { hasText: 'New enum' })).toHaveCount(1);
  await page.locator('.ctx-item', { hasText: 'More types' }).hover();
  const sub = page.locator('.ctx-menu').nth(1);
  for (const kind of ['entity', 'annotation', 'record', 'exception']) await expect(sub.locator('.ctx-item', { hasText: `New ${kind}` })).toHaveCount(1);
  await sub.locator('.ctx-item', { hasText: 'New exception' }).click();
  await expect(nameField(page)).toBeFocused();
  await expectSource(page, 'exception NewException\n');
});

test('the viewport pill zooms, resets and fits, never past 100%', async ({ page }) => {
  await open(page, AB);
  await expect(zoomLevel(page)).toHaveText('100%'); // the first fit stops at 100%
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => parseInt((await zoomLevel(page).textContent())!)).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await expect(zoomLevel(page)).toHaveText('100%');
  await page.evaluate((text) => window.__umlaut.setText(text), HARBOR);
  await expect.poll(() => page.locator('.react-flow__node-element').count()).toBeGreaterThan(2);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect.poll(async () => parseInt((await zoomLevel(page).textContent())!)).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect.poll(async () => parseInt((await zoomLevel(page).textContent())!)).toBeLessThan(100);
  await zoomLevel(page).click();
  await expect(zoomLevel(page)).toHaveText('100%');
  await page.getByRole('button', { name: 'Fit view', exact: true }).click();
  await expect(zoomLevel(page)).not.toHaveText('100%'); // the sample does not fit at 100%
});

test('the minimap button shows the minimap, and the choice survives a reload', async ({ page }) => {
  await open(page);
  const button = page.getByRole('toolbar', { name: 'View' }).getByRole('button', { name: 'Minimap' });
  const minimap = page.locator('.react-flow__minimap');
  await expect(minimap).toHaveCount(0);
  for (const shown of [true, false]) {
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', String(shown));
    await expect(minimap).toHaveCount(shown ? 1 : 0);
    await page.reload();
    await page.waitForFunction(() => window.__umlaut?.ready());
    await expect(minimap).toHaveCount(shown ? 1 : 0);
    await expect(button).toHaveAttribute('aria-pressed', String(shown));
  }
});

test('zoomed out below 50%, cards show only their names at a fixed size on screen, and no name or package tab overlaps another (hover shows a hidden name); boxes and routes stay', async ({ page }) => {
  await open(page, readFileSync(new URL('../../fixtures/demos/vertical-farm.puml', import.meta.url), 'utf8'));
  const id = 'farm.verdant.domain.model.GrowTray';
  const members = node(page, id).locator('.uml-members').first();
  const labels = page.locator('.uml-edge-label');
  const name = node(page, id).locator('.uml-name');
  const geometry = () => page.evaluate(() => ({
    boxes: [...document.querySelectorAll<HTMLElement>('.react-flow__node')].map((n) => `${n.dataset.id} ${n.style.transform} ${n.style.width} ${n.style.height}`),
    routes: [...document.querySelectorAll('.react-flow__edge-path')].map((p) => p.getAttribute('d')),
  }));
  await zoomLevel(page).click();
  await expect(zoomLevel(page)).toHaveText('100%');
  await expect(members).toBeVisible();
  await expect(labels.first()).toBeVisible();
  await expect(name).toHaveCSS('font-size', '13px');
  const before = await geometry();
  while (parseInt((await zoomLevel(page).textContent())!) > 25) await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(page.locator('.canvas')).toHaveClass(/\bfar\b/);
  await expect(members).toBeHidden();
  for (const l of await labels.all()) await expect(l).toBeHidden();
  // Read together: the zoom-out animates on after the last click.
  const zoom = () => page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a);
  await expect.poll(async () => parseFloat(await name.evaluate((e) => getComputedStyle(e).fontSize)) * await zoom()).toBeCloseTo(10.5, 0);
  expect(await geometry()).toEqual(before);
  // Names that would overlap a more connected one are hidden, shown again on hover.
  const hiddenNames = () => page.evaluate(() => [...document.querySelectorAll('.uml-name')].filter((e) => getComputedStyle(e).visibility === 'hidden').length);
  await expect.poll(hiddenNames).toBeGreaterThan(0);
  // Package tabs count too: names give way to them.
  const overlaps = () => page.evaluate(() => {
    const shown = (e: Element) => getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).opacity !== '0';
    const boxes = [...document.querySelectorAll('.uml-package-tab, .uml-name')].filter(shown).map((e) => e.getBoundingClientRect());
    return boxes.filter((a, i) => boxes.some((b, j) => j > i && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length;
  });
  await expect.poll(overlaps).toBe(0);
  const hiddenId = await page.locator('.uml-name').evaluateAll((all) => all.find((e) => getComputedStyle(e).visibility === 'hidden')!.closest<HTMLElement>('.react-flow__node')!.dataset.id!);
  const card = node(page, hiddenId);
  await card.hover();
  await expect(card.locator('.uml-name')).toHaveCSS('visibility', 'visible');
  await zoomLevel(page).click();
  await expect(page.locator('.canvas')).not.toHaveClass(/\bfar\b/);
  await expect(members).toBeVisible();
  await expect.poll(hiddenNames).toBe(0);
});

test('the hint pill shows during a connection and on a selected edge, above the dock', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  await expect(hint(page)).toHaveCount(0);

  const fromNode = node(page, `${P}.gateway.TerminalBerthService`);
  await fromNode.hover();
  const start = await center(fromNode.locator('.react-flow__handle-bottom'));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 60, { steps: 5 });
  await expect(hint(page)).toContainText('Release on a class to connect');
  await page.mouse.up();
  await expect(hint(page)).toHaveCount(0);
  await page.keyboard.press('Escape'); // released on empty canvas: no new element

  const p = await edgePoint(page, await relationKey(page, 'CrateRepository', 'CrateService'));
  await page.mouse.click(p.x, p.y);
  await expect(hint(page)).toContainText('1–8 change type');
  const pill = (await hint(page).boundingBox())!, d = (await dock(page).boundingBox())!;
  expect(pill.y + pill.height).toBeLessThanOrEqual(d.y);
});

test('the edge toolbar stays clickable where it overlaps a class', async ({ page }) => {
  // C sits just above the middle of A --> B, where the selected edge's toolbar appears.
  await open(page, "@startuml\nclass A\nclass B\nclass C\nA --> B\n' @pos A 0 100\n' @pos B 500 100\n' @pos C 170 72\n@enduml\n");
  const p = await edgePoint(page, await relationKey(page, 'A', 'B'));
  await page.mouse.click(p.x, p.y);
  const button = page.getByRole('button', { name: 'Composition (--*) · 3' });
  const b = (await button.boundingBox())!, c = (await node(page, 'C').boundingBox())!;
  const mid = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  expect(mid.x > c.x && mid.x < c.x + c.width && mid.y > c.y && mid.y < c.y + c.height, 'button over C').toBe(true);
  await page.mouse.click(mid.x, mid.y);
  await expectSource(page, 'A --* B\n');
});


import { dock, emptyCanvas, emptyPointIn, expect, expectNotInSource, expectSource, expectToolbarKeys, header, node, open, P, source, test, HARBOR, toasts } from './helpers';

test('class menu changes the kind through a submenu', async ({ page }) => {
  await open(page);
  const h = await header(page, `${P}.entity.Vessel`);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  const kind = page.locator('.ctx-item', { hasText: 'Kind' });
  await kind.hover();
  await expect(kind).toHaveAttribute('aria-expanded', 'true');
  await page.locator('.ctx-item', { hasText: /^Interface$/ }).click();
  await expectSource(page, '            interface Vessel\n');
});

test('menus work from the keyboard; ArrowRight only opens submenus; a menu keeps its keys and Escape gives the focus back to its button; each toolbar of the class canvas is one tab stop whose buttons the arrows go through', async ({ page }) => {
  await open(page);
  const h = await header(page, `${P}.entity.Vessel`);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await page.keyboard.press('ArrowDown'); // Rename
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.uml-inline')).toHaveCount(0);
  await expect(page.locator('.ctx-menu')).toHaveCount(1);
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown'); // Edit in inspector, Add member, Kind ›
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.ctx-menu').nth(1).locator(':focus')).toHaveCount(1); // the submenu, focused
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.ctx-menu')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ctx-menu')).toHaveCount(0);

  // A dialog opened by its button keeps its keys (Delete does not delete the selected class), and
  // Escape gives the focus back to the button.
  const exportButton = page.locator('.toolbar').getByRole('button', { name: 'Export', exact: true });
  await exportButton.click();
  const exportDialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await page.keyboard.press('Delete');
  await expect(exportDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(exportDialog).toBeHidden();
  await expect(exportButton).toBeFocused();
  await expectSource(page, 'entity Vessel\n');

  await page.mouse.click(h.x, h.y); // the class bar shows on the selected class
  for (const bar of [dock(page), page.getByRole('toolbar', { name: 'View' }), page.getByRole('toolbar', { name: 'Vessel actions' })]) await expectToolbarKeys(page, bar);
});

async function moveViaMenu(page: import('@playwright/test').Page, id: string, target: string) {
  const h = await header(page, id);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await page.locator('.ctx-item', { hasText: 'Move to' }).hover();
  await page.locator('.ctx-item', { hasText: target }).click();
}

test('class menu moves a class to another package', async ({ page }) => {
  await open(page);
  await moveViaMenu(page, `${P}.entity.Vessel`, `${P}.repository`);
  await expectSource(page, 'package "repository" {\n            entity Vessel\n');
});

test('a refused move explains why', async ({ page }) => {
  await open(page);
  const before = await source(page);
  // `repository` uses Vessel before `service` starts; PlantUML needs entities declared first.
  await moveViaMenu(page, `${P}.entity.Vessel`, `${P}.service`);
  await expect(toasts(page)).toContainText('declare it before its first use');
  expect(await source(page)).toBe(before);
});

test('canvas menu creates in the package under the pointer', async ({ page }) => {
  await open(page);
  const at = await emptyPointIn(page, `${P}.service`);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.locator('.ctx-item').first()).toHaveText(/New class in service/);
  await page.locator('.ctx-item', { hasText: 'New interface in service' }).click();
  await expect(node(page, `${P}.service.NewInterface`).locator('.uml-name-input')).toBeFocused();
});

test('Delete removes the selected class with its relations', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Shipment`).click();
  await page.keyboard.press('Delete');
  await expectNotInSource(page, 'Shipment');
  await expectSource(page, '            entity Crate\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, 'interface Shipment {}');
});

test('undo and redo buttons follow the history', async ({ page }) => {
  await open(page);
  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled();
  await node(page, `${P}.entity.Crate`).click();
  await page.keyboard.press('Delete');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(redo).toBeEnabled();
  await expect.poll(() => source(page)).toContain('entity Crate implements Shipment');
});

test('the kind icon opens a kind picker', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  await node(page, `${P}.entity.Vessel`).getByRole('button', { name: /change kind/ }).click();
  await page.locator('.ctx-item', { hasText: /^Abstract class$/ }).click();
  await expectSource(page, '            abstract class Vessel\n');
});

test('the hint pill shows only while something is going on', async ({ page }) => {
  await open(page);
  const hint = page.locator('.hint-pill');
  await expect(hint).toHaveCount(0);
  await node(page, `${P}.entity.Crate`).click();
  await expect(hint).toHaveCount(0); // one selected class is the resting state
  await node(page, `${P}.entity.Vessel`).click({ modifiers: ['ControlOrMeta'] });
  await expect(hint).toContainText('2 selected');
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
});

test('⌘A selects every class, not the page; ⌘D and ⌘C ⌘V copy classes with the relations between them, one undo step each', async ({ page }) => {
  await open(page, "@startuml\nclass Order {\n  -id: long\n}\nclass Line\nclass Other\nOrder *-- Line : lines\nOrder --> Other\n' @pos Order 0 0\n' @pos Line 220 0\n' @pos Other 0 200\n@enduml\n");
  const selected = page.locator('.react-flow__node-element.selected');
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press('ControlOrMeta+a');
  await expect(selected).toHaveCount(3);
  expect(await page.evaluate(() => window.getSelection()!.toString())).toBe('');

  // Order and Line: copied beside them, with the relation between them but not the one to Other.
  const before = await source(page);
  await page.mouse.click(at.x, at.y);
  const o = await header(page, 'Order');
  await page.mouse.click(o.x, o.y);
  await node(page, 'Line').locator('.uml-name').click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+d');
  await expectSource(page, 'class Order2 {\n  -id: long\n}\n', 'class Line2\n', 'Order2 *-- Line2 : lines\n', "' @pos Order2 ", "' @pos Line2 ");
  expect(await source(page)).not.toContain('Order2 --> Other');
  await expect(selected).toHaveCount(2);
  await expect(node(page, 'Order2')).toHaveClass(/selected/);
  const ids = ['Order', 'Line', 'Other', 'Order2', 'Line2'];
  const boxes = await Promise.all(ids.map(async (id) => (await node(page, id).boundingBox())!));
  for (const [n, p] of boxes.entries()) {
    for (const [m, q] of boxes.entries()) {
      const overlap = n < m && p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
      expect(overlap, `${ids[n]} overlaps ${ids[m]}`).toBe(false);
    }
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).toBe(before);

  // ⌘C remembers Order; each ⌘V pastes another copy.
  await page.mouse.click(o.x, o.y);
  await page.keyboard.press('ControlOrMeta+c');
  await expect(toasts(page)).toContainText('Copied Order');
  await page.keyboard.press('ControlOrMeta+v');
  await expectSource(page, 'class Order2 {\n');
  await page.keyboard.press('ControlOrMeta+v');
  await expectSource(page, 'class Order3 {\n');
  await expect(node(page, 'Order3')).toHaveClass(/selected/);
  await page.keyboard.press('ControlOrMeta+z');
  await expectNotInSource(page, 'Order3');
  await expectSource(page, 'class Order2 {\n');
});

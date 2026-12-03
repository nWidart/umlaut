import { center, dialog, drag, emptyCanvas, expect, expectNotInSource, expectSource, frame, header, menu, node, open, P, paletteOption, source, test } from './helpers';
import type { Page } from '@playwright/test';

/** `a` and `a.b` only hold `a.b.c`: drawn as one frame labelled `a.b.c`. */
const DOTTED = `@startuml
package "a.b.c" {
    class Foo
}
class Bar
Bar --> a.b.c.Foo
@enduml
`;

const tab = (page: Page, pkg: string) => frame(page, pkg).locator('.uml-package-tab');
const segment = (page: Page, pkg: string) => page.locator(`.uml-package-tab [data-pkg="${pkg}"]`);
const item = (page: Page, text: string | RegExp) => page.locator('.ctx-item', { hasText: text });

test('creates an empty package from the canvas menu, drawn where it was asked for', async ({ page }) => {
  await open(page);
  const before = await source(page);
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await item(page, 'New package…').click();
  const d = dialog(page);
  await expect(d.locator('h1')).toHaveText('New package');
  await expect(d.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type('billing');
  await d.getByRole('button', { name: 'Create' }).click();
  await expect(d).toHaveCount(0);
  await expectSource(page, '@startuml\npackage "billing" {\n}\n', "' @pos billing ");
  await expect(frame(page, 'billing')).toBeVisible();
  await expect(frame(page, 'billing')).toContainText('empty');
  // Created where the menu was opened.
  const box = (await frame(page, 'billing').boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - at.x)).toBeLessThan(40);
  await page.keyboard.press('ControlOrMeta+z'); // one undo step
  await expect.poll(() => source(page)).toBe(before);
});

test('wraps the selected classes in a new package', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Vessel`).click();
  await node(page, `${P}.service.VesselService`).click({ modifiers: ['ControlOrMeta'] });
  const h = await header(page, `${P}.service.VesselService`);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await item(page, 'Wrap 2 in new package…').click();
  const d = dialog(page);
  await expect(d.locator('h1')).toHaveText('New package with 2 classes');
  await expect(d.locator('.context-line')).toContainText(P); // their common package
  await d.getByLabel('Name', { exact: true }).fill('identity');
  await expect(d.locator('.preview pre')).toContainText('entity Vessel');
  await d.getByRole('button', { name: 'Create' }).click();
  await expectSource(page, '        package "identity" {\n            class VesselService\n            entity Vessel\n        }\n');
  await expect(node(page, `${P}.identity.Vessel`)).toBeVisible();
  await expect(frame(page, `${P}.identity`)).toBeVisible();
});

test('double-clicking a package tab renames the package and every qualified name', async ({ page }) => {
  await open(page);
  await tab(page, `${P}.entity`).dblclick();
  const d = dialog(page);
  await expect(d.locator('h1')).toHaveText('Edit package entity');
  const name = d.getByLabel('Name', { exact: true });
  await name.fill('service');
  await expect(d.getByRole('alert')).toContainText('already exists');
  await expect(d.getByRole('button', { name: 'Save' })).toBeDisabled();
  await name.fill('model');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, '        package "model" { \n');
  await expect(node(page, `${P}.model.Crate`)).toBeVisible();
  await expect(frame(page, `${P}.model`)).toBeVisible();
});

test('renames one level of a dotted package name from its tab segment', async ({ page }) => {
  await open(page, DOTTED);
  await expect(tab(page, 'a.b.c')).toHaveText('a.b.c');
  await segment(page, 'a.b').dblclick();
  const d = dialog(page);
  await expect(d.locator('h1')).toHaveText('Edit package b');
  await expect(d.locator('.context-line')).toContainText('in a');
  await d.getByLabel('Name', { exact: true }).fill('x');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, 'package "a.x.c" {\n', 'Bar --> a.x.c.Foo\n');
  await expect(tab(page, 'a.x.c')).toHaveText('a.x.c');
});

test('a click selects a package; Enter edits it and Backspace deletes it when empty', async ({ page }) => {
  await open(page, `@startuml\nclass A\npackage empty {\n}\n' @pos empty 300 40\n@enduml\n`);
  await tab(page, 'empty').click();
  await expect(frame(page, 'empty').locator('.uml-package')).toHaveClass(/selected/);
  await expect(page.locator('.hint-pill')).toContainText('Package empty');
  await page.keyboard.press('Enter');
  await expect(dialog(page).locator('h1')).toHaveText('Edit package empty');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  await expect(frame(page, 'empty').locator('.uml-package')).toHaveClass(/selected/); // still selected
  await page.evaluate(() => new Promise(requestAnimationFrame)); // the app has seen the dialog close
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'package empty');
  await expectNotInSource(page, '@pos empty');
  await expect(frame(page, 'empty')).toHaveCount(0);
});

test('a package with classes cannot be deleted', async ({ page }) => {
  await open(page);
  await tab(page, `${P}.entity`).click({ button: 'right' });
  await expect(menu(page)).toBeVisible();
  await expect(item(page, 'Delete (only when empty)')).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('.hint-pill')).toContainText(`Package ${P}.entity`); // the right-click selected it
  const before = await source(page);
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(200);
  expect(await source(page)).toBe(before);
  await expect(node(page, `${P}.entity.Crate`)).toBeVisible();
});

test('the package menu moves a package to the diagram root', async ({ page }) => {
  await open(page);
  await tab(page, `${P}.entity`).click({ button: 'right' });
  await item(page, 'Move to').hover();
  await item(page, 'Diagram root').click();
  await expectSource(page, '@startuml\npackage "entity" { \n    interface Shipment {}\n');
  await expect(node(page, 'entity.Crate')).toBeVisible();
  await expect(frame(page, 'entity')).toBeVisible();
});

test('dragging a package tab onto another frame moves the package into it; a refused drop puts it back', async ({ page }) => {
  await open(page);
  // `repository` uses Vessel before `service` starts, so PlantUML refuses `entity` in `service`.
  const before = await source(page);
  const entity = async () => {
    const b = (await frame(page, `${P}.entity`).boundingBox())!;
    return [Math.round(b.x), Math.round(b.y)];
  };
  const start = await entity();
  const service = (await frame(page, `${P}.service`).boundingBox())!;
  const grab = await center(tab(page, `${P}.entity`));
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(service.x + service.width - 20, service.y + 30, { steps: 15 });
  await expect(frame(page, `${P}.service`).locator('.uml-package')).toHaveClass(/drop-refused/);
  await expect(page.locator('.hint-pill')).toContainText(`Can't move into ${P}.service:`);
  await page.mouse.up();
  await expect(page.locator('.toast')).toContainText(`Can't move ${P}.entity into ${P}.service`);
  await expect.poll(entity).toEqual(start);
  expect(await source(page)).toBe(before);

  const target = (await frame(page, `${P}.service`).boundingBox())!;
  const from = await center(tab(page, `${P}.repository`));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 30, target.y + target.height - 10, { steps: 15 });
  await expect(frame(page, `${P}.service`).locator('.uml-package')).toHaveClass(/drop-target/);
  await expect(page.locator('.hint-pill')).toContainText(`Drop to move into ${P}.service`);
  await page.mouse.up();
  await expectSource(page, '        package "service" {\n            package "repository" {\n');
  await expect(node(page, `${P}.service.repository.CrateRepository`)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z'); // move and positions are one step
  await expectSource(page, `        package "repository" {\n            class CrateRepository<Crate>\n`);
  expect(await source(page)).not.toContain('@pos');
});

test('the package dialog moves a package into another one', async ({ page }) => {
  await open(page);
  await tab(page, `${P}.gateway`).dblclick();
  const d = dialog(page);
  await d.getByRole('button', { name: 'change' }).click();
  const parent = d.getByLabel('Parent package', { exact: true });
  await expect(parent.locator('option', { hasText: `${P}.gateway` })).toHaveCount(0); // not into itself
  await parent.selectOption('org.example.harbor');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toHaveCount(0);
  await expect(node(page, 'org.example.harbor.gateway.TerminalManifestService')).toBeVisible();
});

test('a class dropped on an empty package moves into it', async ({ page }) => {
  await open(page, `@startuml\nclass A\npackage box {\n}\n' @pos A 0 0\n' @pos box 400 0\n@enduml\n`);
  const target = (await frame(page, 'box').boundingBox())!;
  await drag(page, await header(page, 'A'), { x: target.x + target.width / 2, y: target.y + target.height / 2 });
  await expectSource(page, 'package box {\n    class A\n}\n');
  await expect(node(page, 'box.A')).toBeVisible();
  await expect(frame(page, 'box')).not.toContainText('empty');
});

test('the dock’s Wrap button creates a package inside the selected classes’ package', async ({ page }) => {
  await open(page);
  await node(page, `${P}.repository.CrateRepository`).click();
  await page.getByRole('button', { name: 'Wrap in new package…' }).click();
  const d = dialog(page);
  await expect(d.locator('h1')).toHaveText('New package with 1 class');
  await expect(d.locator('.context-line')).toContainText(`${P}.repository`);
  await d.getByRole('button', { name: 'Create' }).click();
  await expect(node(page, `${P}.repository.newpackage.CrateRepository`)).toBeVisible();
});

test('the command palette offers the actions on the selected package', async ({ page }) => {
  await open(page);
  await tab(page, `${P}.entity`).click();
  await page.keyboard.press('ControlOrMeta+k');
  const palette = page.locator('dialog.palette[open]');
  await expect(paletteOption(page, 'Package', 'Rename or move…')).toContainText('↵');
  await page.keyboard.type('move package to diagram root');
  await expect(palette.locator('.palette-label').first()).toHaveText('Move package to diagram root');
  await expect(palette.getByRole('option').first().locator('.palette-group')).toHaveText('Package');
  await page.keyboard.press('Enter');
  await expectSource(page, '@startuml\npackage "entity" { \n');
});

test('frames are tinted by nesting depth, with the tab as a pill inset in the corner', async ({ page }) => {
  await open(page);
  const box = (pkg: string) => frame(page, pkg).locator('.uml-package');
  await expect(box('org.example.harbor')).toHaveAttribute('data-depth', '0');
  await expect(box(P)).toHaveAttribute('data-depth', '1');
  await expect(box(`${P}.entity`)).toHaveAttribute('data-depth', '2');
  await expect(box('org.example.harbor.integration.customs')).toHaveAttribute('data-depth', '1'); // a dotted chain is one level
  const fill = (pkg: string) => box(pkg).evaluate((e) => getComputedStyle(e).backgroundColor);
  expect(new Set([await fill('org.example.harbor'), await fill(P), await fill(`${P}.entity`)]).size).toBe(3);
  // The tab sits 6px inside the frame's corner (as tabRect in geometry.ts has it), with an icon.
  const zoom = await page.evaluate(() => new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform).a);
  const f = (await box(`${P}.entity`).boundingBox())!;
  const t = (await tab(page, `${P}.entity`).boundingBox())!;
  expect((t.x - f.x) / zoom).toBeCloseTo(6, 0);
  expect((t.y - f.y) / zoom).toBeCloseTo(6, 0);
  await expect(tab(page, `${P}.entity`).locator('svg')).toHaveCount(1);
});

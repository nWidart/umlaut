import { emptyPointIn, expect, expectNotInSource, expectSource, header, node, open, P, source, test } from './helpers';

test('class menu changes the kind through a submenu', async ({ page }) => {
  await open(page);
  const h = await header(page, `${P}.entity.Author`);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  const kind = page.locator('.ctx-item', { hasText: 'Kind' });
  await kind.hover();
  await expect(kind).toHaveAttribute('aria-expanded', 'true');
  await page.locator('.ctx-item', { hasText: /^Interface$/ }).click();
  await expectSource(page, '            interface Author\n');
});

test('menus work from the keyboard; ArrowRight only opens submenus', async ({ page }) => {
  await open(page);
  const h = await header(page, `${P}.entity.Author`);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await page.keyboard.press('ArrowDown'); // Edit…
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('ArrowDown'); // Kind ›
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.ctx-menu')).toHaveCount(2);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.ctx-menu')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.ctx-menu')).toHaveCount(0);
});

async function moveViaMenu(page: import('@playwright/test').Page, id: string, target: string) {
  const h = await header(page, id);
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await page.locator('.ctx-item', { hasText: 'Move to' }).hover();
  await page.locator('.ctx-item', { hasText: target }).click();
}

test('class menu moves a class to another package', async ({ page }) => {
  await open(page);
  await moveViaMenu(page, `${P}.entity.Author`, `${P}.repository`);
  await expectSource(page, 'package "repository" {\n            entity Author\n');
});

test('a refused move explains why', async ({ page }) => {
  await open(page);
  const before = await source(page);
  // `repository` uses Author before `service` starts; PlantUML needs entities declared first.
  await moveViaMenu(page, `${P}.entity.Author`, `${P}.service`);
  await expect(page.locator('.toast')).toContainText('declare it before its first use');
  expect(await source(page)).toBe(before);
});

test('canvas menu creates in the package under the pointer', async ({ page }) => {
  await open(page);
  const at = await emptyPointIn(page, `${P}.service`);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.locator('.ctx-item').first()).toHaveText(/New class in service/);
  await page.locator('.ctx-item', { hasText: 'New interface in service' }).click();
  await expect(page.locator('dialog[open] h1')).toHaveText('New interface');
});

test('Delete removes the selected class with its relations', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.LibraryItem`).click();
  await page.keyboard.press('Delete');
  await expectNotInSource(page, 'LibraryItem');
  await expectSource(page, '            entity Book\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, 'interface LibraryItem {}');
});

test('undo and redo buttons follow the history', async ({ page }) => {
  await open(page);
  const undo = page.getByRole('button', { name: 'Undo' });
  const redo = page.getByRole('button', { name: 'Redo' });
  await expect(undo).toBeDisabled();
  await node(page, `${P}.entity.Book`).click();
  await page.keyboard.press('Delete');
  await expect(undo).toBeEnabled();
  await undo.click();
  await expect(redo).toBeEnabled();
  await expect.poll(() => source(page)).toContain('entity Book implements LibraryItem');
});

test('the kind icon opens a kind picker', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Author`).getByRole('button', { name: /change kind/ }).click();
  await page.locator('.ctx-item', { hasText: /^Abstract class$/ }).click();
  await expectSource(page, '            abstract class Author\n');
});

test('the hint pill shows only while something is going on', async ({ page }) => {
  await open(page);
  const hint = page.locator('.hint-pill');
  await expect(hint).toHaveCount(0);
  await node(page, `${P}.entity.Book`).click();
  await expect(hint).toHaveCount(0); // one selected class is the resting state
  await node(page, `${P}.entity.Author`).click({ modifiers: ['ControlOrMeta'] });
  await expect(hint).toContainText('2 selected');
  await page.keyboard.press('Escape');
  await expect(hint).toHaveCount(0);
});

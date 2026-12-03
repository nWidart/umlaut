import { center, drag, emptyCanvas, emptyPointIn, expect, expectSource, frame, header, node, open, P, source, test } from './helpers';

test('dragging a class stores its position as one layout line', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Book`;
  const from = await header(page, id);
  await drag(page, from, { x: from.x + 80, y: from.y + 40 });
  await expectSource(page, `' @pos ${id} `);
  const text = await source(page);
  expect(text.match(/' @pos /g)).toHaveLength(1);
  expect(text.endsWith(`\n@enduml\n`)).toBe(true);
});

test('dragging a class past the edge of its package keeps it in that package', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Book`;
  const own = (await frame(page, `${P}.entity`).boundingBox())!;
  const from = await header(page, id);
  await drag(page, from, { x: from.x, y: own.y + own.height + 60 }); // into the parent frame
  await expectSource(page, `' @pos ${id} `);
  expect(await source(page)).toContain('            entity Book implements LibraryItem\n');
});

test('dragging a package tab moves everything in it in one edit', async ({ page }) => {
  await open(page);
  const tab = frame(page, `${P}.repository`).locator('.uml-package-tab');
  const from = await center(tab);
  await drag(page, from, { x: from.x + 60, y: from.y + 30 });
  for (const c of ['BookRepository', 'MagazineRepository', 'JournalRepository', 'AuthorRepository']) {
    await expectSource(page, `' @pos ${P}.repository.${c} `);
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).not.toContain('@pos'); // one undo step
});

test('dropping a class on a package frame moves its declaration there', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Author`;
  const target = (await frame(page, `${P}.repository`).boundingBox())!;
  const h = await header(page, id);
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + target.height - 12, { steps: 15 });
  await expect(frame(page, `${P}.repository`).locator('.uml-package')).toHaveClass(/drop-target/);
  await expect(page.locator('.hint-pill')).toContainText(`Drop to move into ${P}.repository`);
  await page.mouse.up();
  await expectSource(page, 'package "repository" {\n            entity Author\n');
  await expect(node(page, `${P}.repository.Author`)).toBeVisible();
});

test('dragging from a handle onto another class adds a relation and selects it', async ({ page }) => {
  await open(page);
  const fromNode = node(page, `${P}.entry.LegacyShelfService`);
  await fromNode.hover();
  const handle = fromNode.locator('.react-flow__handle-bottom');
  await drag(page, await center(handle), await center(node(page, `${P}.service.BookService`)));
  await expectSource(page, '            LegacyShelfService --> BookService\n');
  await expect(page.locator('.edge-toolbar')).toBeVisible();
});

test('double-clicking empty canvas starts a new class', async ({ page }) => {
  await open(page);
  const at = await emptyCanvas(page);
  await page.mouse.dblclick(at.x, at.y);
  await expect(page.locator('dialog[open] h1')).toHaveText('New class');
});

test('double-clicking inside a package frame creates the class in that package', async ({ page }) => {
  await open(page);
  const at = await emptyPointIn(page, `${P}.service`);
  await page.mouse.dblclick(at.x, at.y);
  await expect(page.locator('dialog[open] .context-line')).toContainText(`${P}.service`);
});

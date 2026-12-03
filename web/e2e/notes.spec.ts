import { center, drag, emptyCanvas, expect, expectNotInSource, expectSource, header, inspector, node, open, P, paletteOption, source, test } from './helpers';
import type { Page } from '@playwright/test';

const N2 = `${P}.entity.n2`; // note "Marker Interface" as n2, linked to Shipment

const noteText = (page: Page) => inspector(page).getByLabel('Text', { exact: true });

test('the canvas menu creates a floating note where it was opened, its text ready in the inspector', async ({ page }) => {
  await open(page, '@startuml\nclass A\n@enduml\n');
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.locator('.ctx-item', { hasText: 'New note' }).click();
  await expectSource(page, 'class A\nnote "New note" as N1\n', "' @pos N1 ");
  await expect(noteText(page)).toBeFocused();
  await page.keyboard.type('Remember this'); // replaces the selected text
  await page.keyboard.press('ControlOrMeta+Enter');
  await expectSource(page, 'class A\nnote "Remember this" as N1\n');
  await expect(node(page, 'N1')).toContainText('Remember this');
  await expect(node(page, 'N1')).toHaveClass(/selected/);
});

test('double-clicking a note edits its text; several lines become a block', async ({ page }) => {
  await open(page);
  await node(page, N2).locator('.uml-note').dblclick();
  const text = noteText(page);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue('Marker Interface');
  await expect(inspector(page).getByRole('textbox', { name: 'Alias' })).toHaveValue('n2'); // shown because it has a value
  await text.fill('Marker interface\nfor every document');
  await page.keyboard.press('Tab'); // leaving the field writes it
  await expectSource(page, '            note as n2\n              Marker interface\n              for every document\n            end note\n            n2 .. Shipment\n');
});

test('a note attached to a class from its menu, without connection handles and refusing links, then made floating and linked', async ({ page }) => {
  // B sits where a note beside A would go.
  await open(page, "@startuml\nclass A\nclass B\n' @pos A 0 0\n' @pos B 150 0\n@enduml\n");
  const h = await header(page, 'A');
  await page.mouse.click(h.x, h.y, { button: 'right' });
  await page.locator('.ctx-item', { hasText: 'Add note' }).click();
  await expect(inspector(page).getByLabel('Attached to', { exact: true })).toHaveValue('A');
  await expect(noteText(page)).toBeFocused();
  await page.keyboard.type('About A');
  await inspector(page).getByRole('radiogroup', { name: 'Side' }).getByText('top').click(); // the text is written first, on blur
  await expectSource(page, 'class A\nnote top of A : About A\nclass B\n');
  const noteNode = page.locator('.react-flow__node:has(.uml-note)');
  await noteNode.hover();
  await expect(noteNode.locator('.react-flow__handle')).toHaveCount(4);
  for (const h of await noteNode.locator('.react-flow__handle').all()) await expect(h).toBeHidden();
  // Nothing links to it: a connection dropped on it says why, as a sentence.
  await node(page, 'B').hover();
  await drag(page, await center(node(page, 'B').locator('.react-flow__handle-bottom')), await center(noteNode));
  await expect(page.locator('.toast')).toHaveText("Can't link to an attached note, which has no name: make it a floating note first");
  await expectNotInSource(page, ' .. ');
  const note = (await noteNode.boundingBox())!;
  for (const id of ['A', 'B']) {
    const b = (await node(page, id).boundingBox())!;
    expect(note.x < b.x + b.width && b.x < note.x + note.width && note.y < b.y + b.height && b.y < note.y + note.height, `note overlaps ${id}`).toBe(false);
  }

  // Its attachment is drawn as a link; Enter on it edits the note.
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.locator('.react-flow__edge').click({ force: true });
  await page.keyboard.press('Enter');
  await expect(noteText(page)).toBeFocused();
  await inspector(page).getByRole('button', { name: 'Remove attached to' }).click();
  await expectSource(page, 'note "About A" as N1\n');
  await inspector(page).getByRole('button', { name: '+ Links' }).click();
  await inspector(page).getByLabel('Link to').selectOption('B');
  // B is declared later: the link goes after it, or PlantUML would create B early.
  await expectSource(page, 'note "About A" as N1\nclass B\nN1 .. B\n');
  await expectNotInSource(page, 'top of A');
  await noteNode.hover();
  for (const h of await noteNode.locator('.react-flow__handle').all()) await expect(h).toBeVisible();
});

test('renaming a note alias rewrites its links', async ({ page }) => {
  await open(page);
  await node(page, N2).locator('.uml-note').dblclick();
  await inspector(page).getByRole('textbox', { name: 'Alias' }).fill('Marker');
  await page.keyboard.press('Enter');
  await expectSource(page, 'note "Marker Interface" as Marker\n            Marker .. Shipment\n');
  await expectNotInSource(page, 'n2');
});

test('the note inspector shows what PlantUML would refuse and writes none of it', async ({ page }) => {
  await open(page);
  const before = await source(page);
  await node(page, N2).locator('.uml-note').dblclick();
  const alert = inspector(page).getByRole('alert');
  await inspector(page).getByRole('textbox', { name: 'Alias' }).fill('Crate'); // a class already has that name
  await expect(alert).toContainText('already used');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape'); // drops the change
  await expect(alert).toHaveCount(0);
  await noteText(page).fill('a\nend note');
  await expect(alert).toContainText('end note');
  await page.keyboard.press('Tab');
  expect(await source(page)).toBe(before);
});

test('a selected note is deleted with its links by ⌫; Enter moves the keyboard to its text', async ({ page }) => {
  await open(page);
  await node(page, N2).locator('.uml-note').click();
  await page.keyboard.press('Enter');
  await expect(noteText(page)).toBeFocused();
  await page.keyboard.press('Escape'); // leaves the unchanged field
  await expect(noteText(page)).not.toBeFocused();
  const before = await source(page);
  await node(page, N2).locator('.uml-note').click();
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'Marker Interface');
  await expectNotInSource(page, 'n2 .. Shipment');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).toBe(before); // one undo step
});

test('note actions are in the palette and the note menu', async ({ page }) => {
  await open(page);
  await node(page, N2).locator('.uml-note').click({ button: 'right' });
  await expect(page.locator('.ctx-menu').first()).toContainText('Edit text');
  await expect(page.locator('.ctx-item', { hasText: 'Kind' })).toHaveCount(0); // not a class
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('note');
  await expect(paletteOption(page, 'Note', 'Edit text')).toHaveCount(1);
  await expect(paletteOption(page, 'Diagram', 'New note')).toHaveCount(1);
});

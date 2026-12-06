// Sequence diagrams (src/SequenceCanvas.tsx over src/seqLayout.ts): a text that is one is drawn on
// its own read-only canvas, in step with the source pane.
import type { Page } from '@playwright/test';
import { CHECKOUT, expect, node, openSample, test } from './helpers';

const canvas = (page: Page) => page.locator('.seq-canvas');

async function openSequence(page: Page, text = CHECKOUT) {
  await openSample(page, text);
  await expect(canvas(page)).toBeVisible();
}

/** The band that takes the clicks of the message labelled `label`. */
async function rowOf(page: Page, label: string) {
  const key = await page.locator('[data-message]', { hasText: label }).getAttribute('data-message');
  return page.locator(`.seq-row[data-seq-item="${key}"]`);
}

const selectedRows = (page: Page) => page.locator('.seq-row[aria-selected="true"]');
const activeLine = (page: Page) => page.locator('.cm-activeLine');

test('a sequence diagram is drawn on its own canvas: participants in order under a strip that stays in view, numbered messages, bars, frames, notes and undrawn lines as rows; it zooms, and has no class controls', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 600 });
  await openSequence(page);
  const model = await page.evaluate(() => window.__umlaut.sequence()!);
  await expect(page.locator('.react-flow')).toHaveCount(0);

  // A created participant's box is in the body, where its message creates it.
  await expect(page.locator('.seq-header [data-participant] text')).toHaveText(['Customer', 'Web shop', 'Checkout', 'Order store', 'Events', 'Workers', 'Courier']);
  await expect(page.locator('.seq-body [data-participant] text')).toHaveText(['Order']);
  await expect(page.locator('.seq-header [data-box]')).toHaveText('Order service');

  await expect(page.locator('[data-message] > text')).toHaveText([
    '1 Place order', '2 submit(cart)', '3 new', '4 save(order)', '5 saved', '6 OrderPlaced', '7 pack', '8 packed',
    '9 discard', '10 declined', '11 confirmation', '12 Thank you', '13 deliver', '14 signature', '15 Delivered',
  ]);
  expect(model.activations.length).toBe(3);
  await expect(page.locator('[data-bar]')).toHaveCount(3);
  await expect(page.locator('[data-group]')).toHaveCount(2);
  for (const label of ['alt', '[payment accepted]', '[payment declined]', 'loop', '[for each parcel]']) {
    await expect(page.locator('.seq-body').getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.locator('[data-note] text')).toHaveText(['Validates the cart first', 'The customer can trackthe parcel in the shop.']);
  await expect(page.locator('[data-divider] text')).toHaveText('Delivery');
  await expect(page.locator('[data-ref] text')).toHaveText(['ref', 'Hand over parcels']);
  // Statements that are not drawn show as rows of their text.
  await expect(page.locator('[data-raw] text')).toHaveText(['title Checkout', 'autonumber']);

  // The participants stay at the top while the body scrolls.
  const stripOffset = () => page.evaluate(() =>
    document.querySelector('.seq-header')!.getBoundingClientRect().top - document.querySelector('.seq-canvas')!.getBoundingClientRect().top);
  await canvas(page).evaluate((c) => { c.scrollTop = 200; });
  expect(await canvas(page).evaluate((c) => c.scrollTop)).toBe(200);
  expect(await stripOffset()).toBe(0);

  // The first view shows every participant; the pill zooms the drawing.
  const level = page.getByRole('button', { name: /^Zoom \d+%/ });
  const width = () => page.locator('.seq-body').evaluate((s) => s.getBoundingClientRect().width);
  expect(await canvas(page).evaluate((c) => c.scrollWidth <= c.clientWidth)).toBe(true);
  const fitted = await width();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  expect(await width()).toBeGreaterThan(fitted);
  await level.click();
  await expect(level).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(level).toHaveText('80%');

  // Nothing that only edits class diagrams.
  await expect(page.locator('.canvas-dock')).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'View' }).getByRole('button')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Inspector', exact: true })).toBeDisabled();
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0);
  await expect(page.getByText('No problems')).toBeVisible();
});

test('the selection goes both ways between the sequence canvas and the source, follows edits and clears with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 600 });
  await openSequence(page);

  // Canvas to source: a message, a participant, a frame's `else` line.
  const save = await rowOf(page, 'save(order)');
  await save.click();
  await expect(save).toHaveAttribute('aria-selected', 'true');
  await expect(activeLine(page)).toHaveText('Checkout -> Orders ++ : save(order)');
  await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();

  const courier = page.locator('[data-participant="Courier"]');
  await courier.click();
  await expect(courier).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(0);
  await expect(activeLine(page)).toHaveText('participant Courier order 10');

  await page.locator('.seq-row[data-type="group"][data-section="1"]').click();
  await expect(activeLine(page)).toHaveText('else payment declined');
  // The frame's head line and its `else` line.
  await expect(selectedRows(page)).toHaveCount(2);
  await expect(courier).toHaveAttribute('aria-selected', 'false');

  // Source to canvas: the item at the cursor, scrolled into view; a declaration selects its participant.
  const delivered = await rowOf(page, 'Delivered');
  await expect(delivered).not.toBeInViewport();
  await page.locator('.cm-line', { hasText: 'Customer <- Shop : Delivered' }).click();
  await expect(delivered).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(delivered).toBeInViewport();
  await page.locator('.cm-line', { hasText: 'boundary "Web shop" as Shop' }).click();
  await expect(page.locator('[data-participant="Shop"]')).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(0);

  // A line added above moves the text; the same message stays selected.
  await save.click();
  const declared = () => page.evaluate(() => window.__umlaut.sequence()!.participants[0].range.start);
  const before = await declared();
  await page.evaluate(() => window.__umlaut.edit(10, 10, "' a comment\n"));
  await expect.poll(declared).toBe(before + 12);
  await expect(await rowOf(page, 'save(order)')).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(selectedRows(page)).toHaveCount(0);
});

test('the text decides the canvas: messages alone make a sequence diagram, a class makes a class diagram, and a line that is not understood is a row with a warning', async ({ page }) => {
  await openSequence(page, '@startuml\nAlice --> Bob : hello\n@enduml\n');
  await expect(page.locator('[data-participant] text')).toHaveText(['Alice', 'Bob']);

  await page.evaluate(() => window.__umlaut.setText('@startuml\nAlice --> Bob : hello\nwhat is this\n@enduml\n'));
  await expect(page.locator('[data-raw] text')).toHaveText('what is this');
  await expect(page.locator('[data-message]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '1 warning' })).toBeVisible();

  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass Alice\nAlice --> Bob : hello\n@enduml\n'));
  await expect(canvas(page)).toHaveCount(0);
  await expect(node(page, 'Alice')).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect(page.locator('.canvas-dock')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Inspector', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCount(0);
});

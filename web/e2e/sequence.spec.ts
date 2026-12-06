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
/** Where the drawing is on the canvas: its body, the top of the participants' strip, and whether
 *  all its width is in view. */
const view = (page: Page) => page.evaluate(() => {
  const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  const c = rect('.seq-canvas'), b = rect('.seq-body');
  return { x: b.left - c.left, y: b.top - c.top, width: b.width, height: b.height, strip: rect('.seq-header').top - c.top, fits: b.left >= c.left && b.right <= c.right };
});
const activeLine = (page: Page) => page.locator('.cm-activeLine');

test('a sequence diagram is drawn on its own canvas: participants in order, all in the first view, numbered messages, bars, frames, notes and undrawn lines as rows; it has no class controls', async ({ page }) => {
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

  expect(await view(page)).toMatchObject({ fits: true, strip: 0 });

  // Nothing that only edits class diagrams.
  await expect(page.locator('.canvas-dock')).toHaveCount(0);
  await expect(page.getByRole('toolbar', { name: 'View' }).getByRole('button')).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Inspector', exact: true })).toBeDisabled();
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toHaveCount(0);
  await expect(page.getByText('No problems')).toBeVisible();
});

test('the sequence canvas pans with the wheel and with a drag, which keeps the selection; it zooms about the pointer with Ctrl and the wheel and with a pinch, and from the pill; the pill and the Fit view action fit it; the strip stays at the top and the pill is clear of it', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openSequence(page);
  const box = (await canvas(page).boundingBox())!;
  const save = await rowOf(page, 'save(order)');
  await save.click();
  const start = await view(page);
  expect(start.strip).toBe(0);
  const pill = (await page.getByRole('toolbar', { name: 'View' }).boundingBox())!;
  expect(pill.y).toBeGreaterThan(box.y + start.y);

  const x = box.x + 300, y = box.y + 300;
  await page.mouse.move(x, y);
  await page.mouse.wheel(120, 200);
  await expect.poll(() => view(page)).toMatchObject({ x: start.x - 120, y: start.y - 200, strip: 0 });
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 4 });
  await expect(canvas(page)).toHaveCSS('cursor', 'grabbing');
  await page.mouse.up();
  expect(await view(page)).toMatchObject({ x: start.x - 60, y: start.y - 160 });
  await expect(canvas(page)).toHaveCSS('cursor', 'grab');
  await expect(save).toHaveAttribute('aria-selected', 'true');

  // What is under the pointer, as a part of the body, stays under it.
  const under = async () => {
    const v = await view(page);
    return { v, at: [(300 - v.x) / v.width, (300 - v.y) / v.height] };
  };
  const before = await under();
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await view(page)).width).toBeGreaterThan(before.v.width);
  const wheeled = await under();
  // WebKit's pinch, which the desktop app on macOS gets.
  await canvas(page).evaluate((c, [clientX, clientY]) => {
    for (const [type, scale] of [['gesturestart', 1], ['gesturechange', 0.5]] as const) c.dispatchEvent(Object.assign(new Event(type), { scale, clientX, clientY }));
  }, [x, y]);
  await expect.poll(async () => (await view(page)).width).toBeCloseTo(wheeled.v.width / 2, 0);
  for (const zoomed of [wheeled, await under()]) {
    expect(zoomed.at[0]).toBeCloseTo(before.at[0], 2);
    expect(zoomed.at[1]).toBeCloseTo(before.at[1], 2);
  }

  const level = page.getByRole('button', { name: /^Zoom \d+%/ });
  await level.click();
  await expect(level).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(level).toHaveText('80%');
  expect(await view(page)).toMatchObject({ fits: false });
  // The button, then the action.
  await page.getByRole('button', { name: 'Fit view' }).click();
  expect(await view(page)).toMatchObject({ fits: true, strip: 0 });
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Fit view');
  await page.keyboard.press('Enter');
  await expect.poll(() => view(page)).toMatchObject({ fits: true, strip: 0 });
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

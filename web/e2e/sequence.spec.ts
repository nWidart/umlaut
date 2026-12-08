// Sequence diagrams (src/SequenceCanvas.tsx over src/seqLayout.ts): a text that is one is drawn on
// its own canvas, in step with the source pane; its participants are edited there.
import type { Locator, Page } from '@playwright/test';
import { CHECKOUT, center, dock, dockButton, drag, expect, expectNotInSource, expectSource, expectToolbarKeys, framesDrawn, inspector, menu, nameField, nameNew, node, openSample, overlaps, paletteOption, source, starters, test, toasts } from './helpers';

const canvas = (page: Page) => page.locator('.seq-canvas');

async function openSequence(page: Page, text = CHECKOUT, options?: { inspector: boolean }) {
  await openSample(page, text, options);
  await expect(canvas(page)).toBeVisible();
}

/** The band that takes the clicks of the message labelled `label`. */
async function rowOf(page: Page, label: string) {
  const key = await page.locator('[data-message]', { hasText: label }).getAttribute('data-message');
  return page.locator(`.seq-row[data-seq-item="${key}"]`);
}

const selectedRows = (page: Page) => page.locator('.seq-row[aria-selected="true"]');
/** Clicks the line of the source that holds `text`, scrolling the source pane to it. */
async function sourceLine(page: Page, text: string) {
  const line = page.locator('.cm-line', { hasText: text });
  for (const to of [0, 1e6]) {
    if (await line.count()) break;
    await page.locator('.cm-scroller').evaluate((el, top) => el.scrollTo(0, top), to);
  }
  await line.scrollIntoViewIfNeeded();
  await line.click();
}
/** Where the drawing is on the canvas: its body, the top of the participants' strip, and whether
 *  all its width is in view. */
const view = (page: Page) => page.evaluate(() => {
  const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  const c = rect('.seq-canvas'), b = rect('.seq-body');
  return { x: b.left - c.left, y: b.top - c.top, width: b.width, height: b.height, strip: rect('.seq-header').top - c.top, fits: b.left >= c.left && b.right <= c.right };
});
/** Pans the canvas until `edge` of `target` is `by` px past the same edge of the canvas. */
const panTo = (target: Locator, edge: 'left' | 'right' | 'bottom', by: number) => target.evaluate((t, [edge, by]) => {
  const el = t.closest('.seq-canvas')!, d = t.getBoundingClientRect()[edge] - el.getBoundingClientRect()[edge] + by;
  el.scrollBy(edge === 'bottom' ? 0 : d, edge === 'bottom' ? d : 0);
}, [edge, by] as const);
const head = (page: Page, id: string) => page.locator(`[data-participant="${id}"]`);
/** The zoom pill's level, which resets the zoom to 100%. */
const zoomLevel = (page: Page) => page.getByRole('button', { name: /^Zoom \d+%/ });
/** The names on the participants' boxes, in order. */
const heads = (page: Page) => page.locator('[data-participant] > text:last-of-type');
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' }).click();

/** Three participants that only messages name. */
const TALK = '@startuml\nAlice -> Bob : hello\nBob -> Carol : forward\nCarol --> Alice : done\n@enduml\n';
/** Declared participants, one with an alias, and one that only a message names. */
const SHOP = '@startuml\nactor Alice\nparticipant "Web shop" as Shop\n\nAlice -> Shop : order\nShop --> Alice : ok\nShop -> Mailer : notify\n@enduml\n';
const activeLine = (page: Page) => page.locator('.cm-activeLine');

test('a sequence diagram is drawn on its own canvas: its title over the participants (over the part in view on a narrow canvas), participants in order, numbered messages, bars, frames with their conditions at 12px, notes and undrawn lines as rows, long labels wrapped on the canvas only, a token with no place to break between its characters; its dock and inspector are for sequence diagrams; the dock and the zoom pill are each one tab stop the arrows go through; a click selects the title, which is no row: rows go under the declarations, Alt+↓ and Shift-click leave it out; Enter edits it in the inspector, which writes, removes and adds it, and Backspace deletes it', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 600 });
  await openSequence(page, CHECKOUT, { inspector: false });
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
  for (const condition of ['[payment accepted]', '[payment declined]']) await expect(page.locator('.seq-body').getByText(condition, { exact: true })).toHaveAttribute('font-size', '12');
  await expect(page.locator('[data-note] text')).toHaveText(['Validates the cart first', 'The customer can trackthe parcel in the shop.']);
  await expect(page.locator('[data-divider] text')).toHaveText('Delivery');
  await expect(page.locator('[data-ref] text')).toHaveText(['ref', 'Hand over parcels']);
  // The title is drawn over the participants, `autonumber` by the numbers; other statements that
  // are not drawn show as rows of their text.
  await expect(page.locator('.seq-header [data-seq-title] text')).toHaveText('Checkout');
  await expect(page.locator('[data-raw]')).toHaveCount(0);
  // On a canvas narrower than the drawing the title stays over the part in view as it pans.
  await page.setViewportSize({ width: 900, height: 600 });
  const titleInView = async () => {
    const [t, c] = [(await page.locator('[data-seq-title] text').boundingBox())!, (await canvas(page).boundingBox())!];
    return t.x >= c.x && t.x + t.width <= c.x + c.width;
  };
  // Panned to the drawing's left edge, then its right one.
  for (const edge of ['left', 'right'] as const) {
    await canvas(page).evaluate((el, side) => {
      el.scrollLeft += el.querySelector('.seq-header')!.getBoundingClientRect()[side] - el.getBoundingClientRect()[side];
    }, edge);
    await expect.poll(titleInView).toBe(true);
  }
  await page.setViewportSize({ width: 1600, height: 600 });

  // The dock creates participants, not classes; the inspector sums the diagram up.
  await expect(dock(page).getByRole('button')).toHaveText(['Participant', 'Actor', '', 'Message', 'Note', 'Group', '']);
  await expect(page.getByRole('toolbar', { name: 'View' }).getByRole('button')).toHaveCount(4);
  for (const bar of [dock(page), page.getByRole('toolbar', { name: 'View' })]) await expectToolbarKeys(page, bar);
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(inspector(page).locator('.diagram-stats')).toHaveText('Participants8Messages15');
  await expect(page.getByText('No problems')).toBeVisible();

  // The title: a click selects it and its line, Enter edits it in the inspector.
  const title = page.locator('.seq-title-hit');
  const field = inspector(page).getByRole('textbox', { name: 'Title' });
  await title.click();
  await expect(title).toHaveAttribute('aria-selected', 'true');
  await expect(activeLine(page)).toHaveText('title Checkout');
  // No row: M drafts above the first row drawn, under the declarations and `autonumber`; Alt+↓
  // moves nothing; a Shift-click selects the row clicked alone, which Backspace deletes alone.
  await page.keyboard.press('m');
  await page.keyboard.type('hi');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectSource(page, 'participant Courier order 10\n\nCustomer -> Shop : hi\nCustomer -> Shop ++ : Place order\n');
  await undo(page);
  expect(await source(page)).toBe(CHECKOUT);
  await title.click();
  await page.keyboard.press('Alt+ArrowDown');
  await (await rowOf(page, 'Delivered')).click({ modifiers: ['Shift'] });
  await expect(title).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'Delivered');
  expect(await source(page)).toBe(CHECKOUT.replace('Customer <- Shop : Delivered\n', ''));
  await undo(page);
  await title.click();
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Checkout');
  await field.fill('Shop checkout');
  await page.keyboard.press('Enter');
  await expectSource(page, "' A shop checkout: every kind of participant, a box, numbering, bars, groups and notes.\ntitle Shop checkout\nautonumber\n");
  await expect(page.locator('[data-seq-title] text')).toHaveText('Shop checkout');
  await field.fill('');
  await page.keyboard.press('Enter');
  await expectSource(page, 'and notes.\nautonumber\n');
  await expect(page.locator('[data-seq-title]')).toHaveCount(0);
  await field.fill('Again');
  await page.keyboard.press('Enter');
  await expectSource(page, '@startuml\ntitle Again\n');
  await page.locator('.seq-title-hit').click();
  await page.keyboard.press('Backspace');
  await expectSource(page, '@startuml\n\'');
  await expect(page.locator('[data-seq-title]')).toHaveCount(0);

  // ↓ from the title goes to the first head; ↑ from the first row drawn, to the head of its sender
  // (the title is no row).
  await page.evaluate((text) => window.__umlaut.setText(text), '@startuml\ntitle Talk\nparticipant Ann\nBob -> Carol : hi\n@enduml\n');
  await (await rowOf(page, 'hi')).click();
  await page.keyboard.press('ArrowUp');
  await expect(head(page, 'Bob')).toHaveAttribute('aria-selected', 'true');
  await page.locator('.seq-title-hit').click();
  await page.keyboard.press('ArrowDown');
  await expect(head(page, 'Ann')).toHaveAttribute('aria-selected', 'true');

  // A long label wraps at its spaces, a word too wide after a '/', a self-message's too, each line
  // at most 240 px: the columns stay close. A token with neither (a checksum) breaks between two
  // characters, never inside one (an accent on its letter). The text keeps its lines.
  const long = {
    spaced: 'Validate the cart against the catalogue, the stock levels and the current pricing rules',
    url: 'https://example.com/api/v1/orders/items/shipping/addresses/defaults',
    id: `sha256:${'9f86d081884c7d659a2feaa0c55ad015'.repeat(2)}${'e\u0301'.repeat(30)}`,
  };
  const wrapped = `@startuml\nAlice -> Bob : ${long.spaced}\nBob -> Bob : ${long.spaced}\nBob -> Alice : ${long.url}\nAlice -> Bob : first\\nsecond\nBob -> Alice : ${long.id}\n@enduml\n`;
  await page.evaluate((text) => window.__umlaut.setText(text), wrapped);
  await expect(page.locator('[data-message] > text')).toHaveCount(5);
  const zoom = Number((await zoomLevel(page).textContent())!.replace('%', '')) / 100;
  for (const [i, joined, by] of [[0, long.spaced, ' '], [1, long.spaced, ' '], [2, long.url, ''], [4, long.id, '']] as const) {
    const lines = page.locator('[data-message] > text').nth(i).locator('tspan');
    expect(await lines.count()).toBeGreaterThan(1);
    expect((await lines.allTextContents()).join(by)).toBe(joined);
    for (const text of await lines.allTextContents()) expect(text).not.toMatch(/^\p{M}/u);
    for (const box of await lines.evaluateAll((ts) => ts.map((t) => t.getBoundingClientRect().width))) expect(box).toBeLessThanOrEqual(240 * zoom + 1);
  }
  await expect(page.locator('[data-message] > text').nth(3).locator('tspan')).toHaveText(['first', 'second']);
  expect((await lifeline(page, 'Bob')) - (await lifeline(page, 'Alice'))).toBeLessThan(300 * zoom);
  await (await rowOf(page, 'first')).dblclick();
  await expect(labelField(page)).toHaveValue('first\\nsecond');
  await page.keyboard.press('Escape');
});

test('the sequence canvas opens at 80% at least, its left edge in view; it pans with the wheel and with a drag, which keeps the selection, and never past the drawing; it zooms about the pointer with Ctrl and the wheel and with a pinch, and from the pill, about the drawing; the pill and the Fit view action fit it, and so does a resize or the inspector, keeping the selection deep down in view, until the view is zoomed or panned, by a scroll of its own too; a shorter window keeps it in view too; the strip stays at the top, the pill is clear of it and of the dock and the hint inside the canvas at any width, cut between its parts only, whole at 1440px beside the source and the inspector', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await openSequence(page);
  const box = (await canvas(page).boundingBox())!;
  const level = zoomLevel(page);
  await expect(level).toHaveText('80%');
  const first = await view(page);
  expect(first).toMatchObject({ fits: false, strip: 0 });
  expect(first.x).toBeGreaterThanOrEqual(0);
  // Until the view is zoomed or panned, a wider canvas fits it again: centred, at up to 100%.
  await page.setViewportSize({ width: 2000, height: 600 });
  await expect.poll(async () => {
    const [v, c] = [await view(page), (await canvas(page).boundingBox())!];
    return v.fits && v.strip === 0 && Math.abs(v.x - (c.width - v.width) / 2) < 1;
  }).toBe(true);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(() => view(page)).toEqual(first);
  // A refit keeps the part of the drawing in view, and the selection: a row deep down selected in
  // the source stays in view through a resize and the inspector hidden and shown again.
  const scroll = () => canvas(page).evaluate((el) => [el.scrollLeft, el.scrollTop]);
  const canvasWidth = async () => (await canvas(page).boundingBox())!.width;
  const delivered = await rowOf(page, 'Delivered');
  const atFirst = await scroll();
  await sourceLine(page, 'Customer <- Shop : Delivered');
  await expect(delivered).toBeInViewport();
  for (const resize of [() => page.setViewportSize({ width: 800, height: 600 }), () => page.setViewportSize({ width: 1440, height: 600 }), () => page.keyboard.press('ControlOrMeta+i'), () => page.keyboard.press('ControlOrMeta+i')]) {
    const was = await canvasWidth();
    await resize();
    await expect.poll(canvasWidth).not.toBe(was);
    await framesDrawn(page);
    await expect(delivered).toBeInViewport();
  }
  // Shorter only, the window keeps it in view, from the bottom of the view.
  await panTo(delivered, 'bottom', 80);
  await page.setViewportSize({ width: 1440, height: 400 });
  await framesDrawn(page);
  const [row, shorter] = [(await delivered.boundingBox())!, (await canvas(page).boundingBox())!];
  expect(row.y >= shorter.y && row.y + row.height <= shorter.y + shorter.height).toBe(true);
  // A scroll of the canvas' own (a touch, its scrollbar) is a pan: a resize then leaves the view.
  await canvas(page).evaluate((el) => el.scrollBy(0, -40));
  const scrolled = await scroll();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(canvasWidth).toBe(box.width);
  await framesDrawn(page);
  expect(await scroll()).toEqual(scrolled);
  await canvas(page).evaluate((el, [left, top]) => el.scrollTo(left, top), atFirst);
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
  // Panned, a resize leaves the view where it is.
  const panned = await scroll();
  await page.setViewportSize({ width: 1400, height: 600 });
  await expect.poll(canvasWidth).toBeGreaterThan(box.width);
  await framesDrawn(page);
  expect(await scroll()).toEqual(panned);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(canvasWidth).toBe(box.width);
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

  // Fit in a taller window, then 100%: it zooms about the drawing, not the blank under it, whose
  // bottom stays where it is, under its strip.
  await page.setViewportSize({ width: 900, height: 1200 });
  await page.getByRole('button', { name: 'Fit view' }).click();
  const fitted = await view(page), tall = (await canvas(page).boundingBox())!;
  expect(fitted.y + fitted.height).toBeLessThan(tall.height / 2);
  await level.click();
  await expect(level).toHaveText('100%');
  const reset = await view(page);
  expect(reset.strip).toBe(0);
  expect(reset.y + reset.height).toBeCloseTo(fitted.y + fitted.height, 0);

  // A long pan either way stops with some of the drawing in view.
  await page.mouse.move(x, y);
  for (const way of [1, -1]) {
    for (let i = 0; i < 20; i++) await page.mouse.wheel(way * 1000, way * 1000);
    await expect.poll(async () => {
      const v = await view(page);
      return way > 0 ? v.x + v.width > 0 && v.y + v.height > 0 : v.x < tall.width && v.strip < tall.height;
    }).toBe(true);
  }

  // The pill and the dock (its rows' buttons and Wrap 2 shown) never meet, the source and the
  // inspector beside the canvas or not; the hint pill (a message's, the longest) stays inside it.
  await page.getByRole('button', { name: 'Fit view' }).click();
  const [p, d, h, c] = [page.getByRole('toolbar', { name: 'View' }), dock(page), page.locator('.hint-pill'), canvas(page)];
  for (const rows of [2, 1]) {
    await save.click();
    if (rows === 2) {
      await (await rowOf(page, 'saved')).click({ modifiers: ['Shift'] });
      await expect(dockButton(page, 'Wrap in group')).toContainText('2');
    } else await expect(h).toContainText('drag an end to another lifeline');
    for (const width of [1600, 1440, 1280, 1100, 1000, 900, 800, 700, 600, 520, 440, 360]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => {
        const [a, b, box] = [(await p.boundingBox())!, (await d.boundingBox())!, (await c.boundingBox())!];
        const inside = (r: { x: number; width: number }) => r.x >= box.x && r.x + r.width <= box.x + box.width;
        return !overlaps(a, b) && inside(b) && (rows === 2 || inside((await h.boundingBox())!));
      }, `the pill and the dock apart, inside the canvas with the hint, at ${width}px`).toBe(true);
      // The hint is never cut sideways (its parts that do not fit are left out); at 1440px beside
      // the source and the inspector, it shows whole.
      if (rows === 1) {
        const [wide, tall] = await h.evaluate((e) => [e.scrollWidth > e.clientWidth, e.scrollHeight > e.clientHeight]);
        expect([wide, width >= 1440 && tall]).toEqual([false, false]);
      }
    }
  }
});

test('the selection goes both ways between the sequence canvas and the source, an `else` band or line selecting its section alone, its part of the frame tinted (all of it for the whole frame), follows edits and clears with Escape, and scrolls into view: sideways the box it draws, a wide arrow\'s label or a wide frame\'s tab and condition, left of a floating inspector as it opens, up and down its own band or a note\'s box, clear of the controls at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 600 });
  await openSequence(page, CHECKOUT, { inspector: false });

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

  const declined = page.locator('.seq-row[data-type="group"][data-section="1"]');
  await declined.click();
  await expect(activeLine(page)).toHaveText('else payment declined');
  // Its band alone, as the hint says, and the part of the frame it takes, which goes with it.
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(declined).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.hint-pill')).toContainText('M message in else');
  await expect(courier).toHaveAttribute('aria-selected', 'false');
  const tint = page.locator('.seq-frame-picked');
  /** Whether the tint of the frame selected covers what message `label` draws, from top to bottom. */
  const tinted = async (label: string) => {
    const [t, m] = [(await tint.boundingBox())!, (await page.locator('[data-message]', { hasText: label }).boundingBox())!];
    return t.y <= m.y && t.y + t.height >= m.y + m.height;
  };
  expect([await tinted('discard'), await tinted('declined'), await tinted('OrderPlaced')]).toEqual([true, true, false]);
  // A whole frame: its head band, and all of the frame tinted.
  const frame = page.locator('.seq-row[data-type="group"]:not([data-section])').first();
  await frame.click();
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(frame).toHaveAttribute('aria-selected', 'true');
  expect([await tinted('discard'), await tinted('OrderPlaced')]).toEqual([true, true]);
  await declined.click();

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
  await page.locator('.cm-line', { hasText: 'else payment declined' }).click();
  await expect(declined).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(1);

  // A line added above moves the text; the same message stays selected.
  await save.click();
  const declared = () => page.evaluate(() => window.__umlaut.sequence()!.participants[0].range.start);
  const before = await declared();
  await page.evaluate(() => window.__umlaut.edit(10, 10, "' a comment\n"));
  await expect.poll(declared).toBe(before + 12);
  await expect(await rowOf(page, 'save(order)')).toHaveAttribute('aria-selected', 'true');
  await expect(selectedRows(page)).toHaveCount(1);

  // What an edit on the canvas writes is selected in the source too: a reply, a drafted message
  // (Escape then drops the next draft), a group wrapped around the row, an `else`.
  for (const [pick, make, line] of [
    [await rowOf(page, 'OrderPlaced'), () => page.keyboard.press('r'), 'Events --> Checkout : ok'],
    [save, () => page.keyboard.press('m'), 'Orders -> Checkout : ok'],
    [save, () => page.keyboard.press('g'), 'alt ok'],
    [frame, () => page.getByRole('button', { name: '+ else' }).click(), 'else ok'],
  ] as const) {
    await pick.click();
    await make();
    await page.keyboard.type('ok');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(activeLine(page)).toHaveText(line);
    await undo(page);
  }

  // So is what a move or a delete leaves: the participant moved or the one beside the one deleted,
  // the rows moved or unwrapped.
  const loop = page.locator('.seq-row[data-type="group"]:not([data-section])').nth(1);
  for (const [pick, act, line] of [
    [page.locator('[data-participant="Events"]'), () => page.keyboard.press('Alt+ArrowRight'), 'queue Events'],
    [courier, () => page.keyboard.press('Backspace'), 'collections Workers'],
    [delivered, () => page.keyboard.press('Alt+ArrowUp'), 'Customer <- Shop : Delivered'],
    [loop, () => page.keyboard.press('Shift+G'), '  Workers --> Events : packed'],
  ] as const) {
    await pick.click();
    await act();
    await expect(activeLine(page)).toHaveText(line);
    await undo(page);
  }
  // And each participant named in a row, Tab adding the next (last, so after Courier's `order`).
  await courier.click();
  await page.keyboard.press('p');
  await page.keyboard.type('Bank');
  await page.keyboard.press('Tab');
  await expect(activeLine(page)).toHaveText('participant Participant order 10');
  await page.keyboard.type('Mint');
  await page.keyboard.press('Enter');
  await expect(activeLine(page)).toHaveText('participant Mint order 10');
  await undo(page);
  await undo(page);
  await expectNotInSource(page, 'Bank');

  await page.keyboard.press('Escape');
  await expect(selectedRows(page)).toHaveCount(0);

  // On a canvas narrower than the drawing, what the source selects scrolls sideways into view: a
  // participant, a message; so does the lifeline a message is drafted to.
  await page.setViewportSize({ width: 900, height: 600 });
  const inView = async (target: Locator) => {
    const [t, c] = [(await target.boundingBox())!, (await canvas(page).boundingBox())!];
    return t.x >= c.x && t.x + t.width <= c.x + c.width && t.y >= c.y && t.y + t.height <= c.y + c.height;
  };
  const toLeft = () => canvas(page).evaluate((el) => el.scrollBy(-10000, 0));
  await toLeft();
  await expect.poll(() => inView(courier)).toBe(false);
  const declaration = page.locator('.cm-line', { hasText: 'participant Courier order 10' });
  await declaration.scrollIntoViewIfNeeded();
  await declaration.click();
  await expect.poll(() => inView(courier)).toBe(true);
  await toLeft();
  const pack = page.locator('[data-message]', { hasText: 'pack' }).first();
  await expect.poll(() => inView(pack)).toBe(false);
  await page.locator('.cm-line', { hasText: 'Events -> Workers : pack' }).click();
  await expect.poll(() => inView(pack)).toBe(true);
  await toLeft();
  await (await rowOf(page, 'Place order')).click();
  await page.keyboard.press('m');
  for (let i = 0; i < 7; i++) await page.keyboard.press('Tab');
  await expect.poll(() => inView(courier)).toBe(true);
  await page.keyboard.press('Escape');

  // So does the box of what is selected: a note (on a message or not, up and down too), a frame (of
  // one wider than the view, its tab and the condition selected), a ref, the label of a message to
  // self; of an arrow wider than the view, its label.
  const end = (await source(page)).lastIndexOf('@enduml');
  await page.evaluate((at) => window.__umlaut.edit(at, at, 'Courier -> Courier : recheck the parcel label\nnote left: Checked twice\nCustomer -> Courier : track the parcel\n'), end);
  const drawn = (kind: string, text: string) => page.locator(`[data-${kind}]`, { hasText: text }).first();
  const toRight = () => canvas(page).evaluate((el) => el.scrollBy(10000, 0));
  const toTop = () => canvas(page).evaluate((el) => el.scrollBy(0, -10000));
  /** Pans the frame of the `alt` wider than the view left, its tab out of view. */
  const pastTab = () => panTo(page.locator('[data-group]').first(), 'left', 120);
  const condition = (text: string) => page.locator('.seq-body text', { hasText: `[${text}]` });
  for (const [away, target, line] of [
    [toRight, drawn('note', 'Validates the cart'), 'note right: Validates the cart first'],
    [toTop, drawn('note', 'Checked twice'), 'note left: Checked twice'],
    [pastTab, condition('payment declined'), 'else payment declined'],
    [pastTab, condition('payment accepted'), 'alt payment accepted'],
    [toRight, drawn('note', 'The customer can track'), 'note over Customer, Shop'],
    [toLeft, page.locator('[data-group]').nth(1), 'loop for each parcel'],
    [toLeft, drawn('ref', 'Hand over parcels'), 'ref over Workers, Courier'],
    [toLeft, drawn('message', 'recheck').locator(':scope > text'), 'Courier -> Courier : recheck'],
    [() => courier.click(), drawn('message', 'track the parcel').locator('text'), 'Customer -> Courier : track'],
  ] as const) {
    await away();
    await expect.poll(() => inView(target)).toBe(false);
    await sourceLine(page, line);
    await expect.poll(() => inView(target)).toBe(true);
  }
  // Left of the floating inspector, which brings it out from under the inspector as it opens: a
  // message's label; on a phone, where the inspector leaves a strip of the canvas, a note's start.
  await sourceLine(page, 'Checkout -> Orders ++ : save(order)');
  const label = drawn('message', 'save(order)').locator('text');
  await panTo(label, 'right', 40);
  await page.keyboard.press('ControlOrMeta+i');
  const floating = async (target: Locator, whole: boolean) => {
    const [t, i] = [(await target.boundingBox())!, (await inspector(page).boundingBox())!];
    return (whole ? t.x + t.width : t.x) <= i.x;
  };
  await expect.poll(() => floating(label, true)).toBe(true);
  await page.keyboard.press('ControlOrMeta+i');
  await sourceLine(page, 'note right: Validates the cart first');
  await page.setViewportSize({ width: 390, height: 800 });
  const note = drawn('note', 'Validates the cart');
  await panTo(note, 'left', -150);
  await page.getByRole('button', { name: 'Show inspector' }).click();
  await expect.poll(() => floating(note, false)).toBe(true);
  await inspector(page).getByRole('button', { name: 'Hide inspector' }).click();

  // Up and down, it stays clear of the controls over the canvas' bottom: an `else` by its own band
  // (not its frame's head line, in view already), the last row on a phone, the reply ⌘Enter drafts.
  /** Whether `target` is above the zoom pill, the dock and the hint. */
  const clear = async (target: Locator) => {
    const b = (await target.boundingBox())!;
    const tops = await page.locator('.canvas-chrome [data-canvas-control]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
    return b.y + b.height <= Math.min(...tops);
  };
  await page.setViewportSize({ width: 900, height: 420 });
  await sourceLine(page, 'Customer -> Shop ++ : Place order');
  await expect(frame).toBeInViewport();
  await expect.poll(() => clear(declined)).toBe(false);
  await sourceLine(page, 'else payment declined');
  await expect(declined).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => clear(declined)).toBe(true);
  await expect(declined).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 800 });
  const last = await rowOf(page, 'track the parcel');
  await (await rowOf(page, 'Place order')).click();
  for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowDown');
  await expect(last).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => clear(last)).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  const above = await rowOf(page, 'Delivered');
  await above.click();
  // Scrolled to the canvas' bottom: the rows drafted below it are out of view.
  await panTo(above, 'bottom', 4);
  await page.keyboard.press('m');
  await page.keyboard.type('ask');
  await page.keyboard.press('ControlOrMeta+Enter');
  await expectSource(page, 'Customer <- Shop : Delivered\nCustomer -> Shop : ask\n');
  await expect.poll(() => clear(page.locator('.seq-draft'))).toBe(true);
  await page.keyboard.press('Escape');
});

test('the text decides the canvas: messages alone make a sequence diagram, a class makes a class diagram, and a line that is not understood is a row with a warning; a text that decides no type keeps the canvas of the last one, through undo and redo, which offers its first participant or class', async ({ page }) => {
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
  await expect(dockButton(page, 'Class')).toBeVisible();

  await undo(page);
  await expect(canvas(page)).toBeVisible();
  await expect(page.locator('.react-flow')).toHaveCount(0);

  // Its last participant deleted, the text decides nothing: the diagram stays a sequence diagram.
  const starter = (name: string) => starters(page).getByRole('button', { name, exact: true });
  await page.evaluate(() => window.__umlaut.setText('@startuml\nparticipant Alice\n@enduml\n'));
  await head(page, 'Alice').click();
  await page.keyboard.press('Backspace');
  await expect(starter('Participant')).toBeVisible();
  await expect(starter('Actor')).toBeVisible();
  expect(await page.evaluate(() => window.__umlaut.detect(window.__umlaut.getText()))).toBeNull();
  await expect(canvas(page)).toBeVisible();
  await expect(heads(page)).toHaveCount(0);
  await expect(dock(page).getByRole('button')).toHaveText(['Participant', 'Actor', '']);
  await undo(page);
  await expect(heads(page)).toHaveText(['Alice']);
  await expect(starter('Participant')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo' }).click();
  await starter('Participant').click();
  await nameNew(page, 'Bob');
  await expect(heads(page)).toHaveText(['Bob']);

  // A class declaration switches to the class canvas, where the emptied diagram then stays.
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass Order\n@enduml\n'));
  await expect(node(page, 'Order')).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
  await page.evaluate(() => window.__umlaut.setText('@startuml\n@enduml\n'));
  await expect(starter('Class')).toBeVisible();
  await expect(canvas(page)).toHaveCount(0);
});

test('a participant is added from the dock, its other kinds, the + after the strip or a key, and named on its box: Tab names it and adds the next, which Escape takes back while unnamed, a taken name is refused, and each one is one undo step; the + in a gap of the strip, Alt+Shift with an arrow from a head and its menu insert one there', async ({ page }) => {
  await openSequence(page, TALK);

  // The participants that only messages name are declared with it, to keep their places.
  await dockButton(page, 'Participant').click();
  await expect(nameField(page)).toBeFocused();
  await expect(nameField(page)).toHaveValue('Participant');
  await expectSource(page, '@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\nparticipant Participant\n\nAlice -> Bob : hello\n');
  await nameField(page).fill('Dave');
  await page.keyboard.press('Tab');
  await expectSource(page, 'participant Dave\nparticipant Participant\n\nAlice');
  // The next one's field is new, with its own name selected, though it takes the name the last one had.
  await expect(nameField(page)).toBeFocused();
  await expect(nameField(page)).toHaveValue('Participant');
  // A name of several words gets an alias for the messages to use.
  await page.keyboard.type('Order service');
  await page.keyboard.press('Enter');
  await expectSource(page, 'participant Dave\nparticipant "Order service" as OrderService\n\nAlice');
  await expect(heads(page)).toHaveText(['Alice', 'Bob', 'Carol', 'Dave', 'Order service']);
  await expect(head(page, 'OrderService')).toHaveAttribute('aria-selected', 'true');

  // Creating and naming undo together.
  await undo(page);
  await expect(heads(page)).toHaveText(['Alice', 'Bob', 'Carol', 'Dave']);
  await undo(page);
  expect(await source(page)).toBe(TALK);

  const made: [() => Promise<void>, string, string][] = [
    [() => page.getByRole('button', { name: 'Add participant' }).click(), 'participant', 'Participant'],
    [async () => {
      await dockButton(page, 'More kinds').click();
      await page.getByRole('menu', { name: 'More kinds' }).getByRole('menuitem', { name: 'Database' }).click();
    }, 'database', 'Database'],
    [() => dockButton(page, 'Database').click(), 'database', 'Database2'],
    [() => page.keyboard.press('a'), 'actor', 'Actor'],
  ];
  for (const [make, keyword, initial] of made) {
    await make();
    await expect(nameField(page)).toHaveValue(initial);
    await page.keyboard.press('Escape');
    await expect(nameField(page)).toHaveCount(0);
    await expectSource(page, `${keyword} ${initial}\n\nAlice`);
    await expect(head(page, initial)).toHaveAttribute('aria-selected', 'true');
  }

  await page.keyboard.press('p');
  await nameField(page).fill('Bob');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toContainText("Can't name it Bob: a participant named `Bob` is already there");
  await expect(nameField(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expectSource(page, 'participant Participant2\n\nAlice');

  // Escape on the one Tab added takes it back, a name typed on it or not: as if that Tab were
  // Enter. Redo does not bring it back.
  await page.keyboard.press('p');
  await nameField(page).fill('Bea');
  await page.keyboard.press('Tab');
  await nameField(page).fill('Cy');
  await page.keyboard.press('Tab');
  await expect(nameField(page)).toHaveValue('Participant3');
  await page.keyboard.type('Dee');
  await page.keyboard.press('Escape');
  await expect(nameField(page)).toHaveCount(0);
  await expectSource(page, 'participant Participant2\nparticipant Bea\nparticipant Cy\n\nAlice');
  await expect(head(page, 'Cy')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Redo' })).toBeDisabled();
  await undo(page);
  await expectSource(page, 'participant Participant2\nparticipant Bea\n\nAlice');
  await undo(page);

  // The + in the gap before a head shows under the pointer and inserts one there; Tab names it
  // and inserts the next one right of it.
  await page.evaluate((text) => window.__umlaut.setText(text), SHOP);
  const gap = page.getByRole('button', { name: 'Insert participant before Web shop' });
  await expect(gap.locator('circle')).toHaveCSS('opacity', '0');
  await gap.hover();
  await expect(gap.locator('circle')).toHaveCSS('opacity', '1');
  await gap.click();
  await expect(nameField(page)).toHaveValue('Participant');
  await expectSource(page, 'actor Alice\nparticipant Participant\nparticipant "Web shop" as Shop\n');
  await nameField(page).fill('Cart');
  await page.keyboard.press('Tab');
  await nameNew(page, 'Pay');
  await expectSource(page, 'actor Alice\nparticipant Cart\nparticipant Pay\nparticipant "Web shop" as Shop\n\nAlice');
  await expect(heads(page)).toHaveText(['Alice', 'Cart', 'Pay', 'Web shop', 'Mailer']);
  await undo(page);
  await expect(heads(page)).toHaveText(['Alice', 'Cart', 'Web shop', 'Mailer']);

  // From a head: Alt+Shift+→ after it, Alt+Shift+← before it, and the same from its menu.
  await head(page, 'Shop').click();
  await page.keyboard.press('Alt+Shift+ArrowRight');
  await expect(nameField(page)).toHaveValue('Participant');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Alt+Shift+ArrowLeft');
  await nameNew(page, 'Queue');
  await expect(heads(page)).toHaveText(['Alice', 'Cart', 'Web shop', 'Queue', 'Participant', 'Mailer']);
  await head(page, 'Alice').click({ button: 'right' });
  await menu(page).locator('.ctx-item', { hasText: 'Insert participant after' }).click();
  await nameNew(page, 'Front');
  await expect(heads(page)).toHaveText(['Alice', 'Front', 'Cart', 'Web shop', 'Queue', 'Participant', 'Mailer']);
  await head(page, 'Front').click({ button: 'right' });
  await expect(menu(page).locator('.ctx-item', { hasText: 'Insert participant' })).toHaveText([/before⌥⇧←|before.*Alt\+Shift\+←/, /after⌥⇧→|after.*Alt\+Shift\+→/]);
  await page.keyboard.press('Escape');
  expect(await source(page)).toContain('actor Alice\nparticipant Front\nparticipant Cart\nparticipant "Web shop" as Shop\nparticipant Queue\nparticipant Participant\n\nAlice -> Shop : order');
});

test('a participant is renamed on its box (Enter, F2, a double-click) and in the inspector, where an alias decides what the messages use; its kind changes from its icon, its menu and the inspector, which declares one that only messages name', async ({ page }) => {
  await openSequence(page, SHOP);

  // Without an alias the name is the one the messages use: they follow.
  const opens: [string, () => Promise<unknown>][] = [
    ['Ann', () => page.keyboard.press('Enter')],
    ['Anna', () => page.keyboard.press('F2')],
    ['Alice', async () => head(page, 'Anna').dblclick({ position: { x: 4, y: 4 } })],
  ];
  await head(page, 'Alice').click();
  for (const [name, open] of opens) {
    await open();
    await nameNew(page, name);
    await expectSource(page, `actor ${name}\n`, `${name} -> Shop : order\nShop --> ${name} : ok\n`);
    await expect(head(page, name)).toHaveAttribute('aria-selected', 'true');
  }
  // With one, only the name shown changes.
  await head(page, 'Shop').dblclick({ position: { x: 4, y: 4 } });
  await expect(nameField(page)).toHaveValue('Web shop');
  await nameNew(page, 'Store');
  await expectSource(page, 'participant "Store" as Shop\n\nAlice -> Shop : order\n');

  // The kind: the icon's popover, then the box's menu.
  await head(page, 'Alice').locator('[data-kind-of]').click();
  await expect(menu(page).locator('.ctx-item')).toHaveText(['Participant', 'Actor', 'Boundary', 'Control', 'Entity', 'Database', 'Collections', 'Queue']);
  await menu(page).locator('.ctx-item', { hasText: 'Boundary' }).click();
  await expectSource(page, 'boundary Alice\n');
  await head(page, 'Shop').click({ button: 'right', position: { x: 4, y: 4 } });
  await page.locator('.ctx-item', { hasText: 'Kind' }).hover();
  await page.locator('.ctx-item', { hasText: /^Queue$/ }).click();
  await expectSource(page, 'queue "Store" as Shop\n');

  // The inspector shows the participant right-clicked, which is selected.
  const name = inspector(page).getByLabel('Name');
  await expect(name).toHaveValue('Store');
  const alias = inspector(page).getByRole('textbox', { name: 'Alias' });
  await expect(alias).toHaveValue('Shop');
  await name.fill('Web store');
  await name.press('Enter');
  await expectSource(page, 'queue "Web store" as Shop\n');
  await inspector(page).getByLabel('Kind').click();
  await page.getByRole('option', { name: 'Database' }).click();
  await expectSource(page, 'database "Web store" as Shop\n');
  // Without the alias the messages use the name; with a new one, that.
  await inspector(page).getByRole('button', { name: 'Remove alias' }).click();
  await expectSource(page, 'database "Web store"\n\nAlice -> "Web store" : order\n"Web store" --> Alice : ok\n');
  await expect(head(page, 'Web store')).toHaveAttribute('aria-selected', 'true');
  await inspector(page).getByRole('button', { name: '+ Alias' }).click();
  await alias.fill('WS');
  await alias.press('Enter');
  await expectSource(page, 'database "Web store" as WS\n\nAlice -> WS : order\nWS --> Alice : ok\n');
  await alias.fill('Alice');
  await expect(inspector(page).getByRole('alert')).toHaveText('a participant named `Alice` is already there');

  // Only a declaration can hold an alias; a kind makes one.
  await head(page, 'Mailer').click();
  await expect(inspector(page).getByLabel('Name')).toHaveValue('Mailer');
  await expect(inspector(page).getByRole('button', { name: '+ Alias' })).toHaveCount(0);
  await inspector(page).getByLabel('Kind').click();
  await page.getByRole('option', { name: 'Queue' }).click();
  await expectSource(page, 'database "Web store" as WS\nqueue Mailer\n\nAlice -> WS : order\n');
  await expect(inspector(page).getByRole('button', { name: '+ Alias' })).toBeVisible();
});

/** A participant whose declaration holds every part, a plain one, and one only a message names. */
const PARTS = '@startuml\nparticipant Api << Service >> order 2 #LightBlue\nactor Ann\n\nAnn -> Api : call\nApi -> Db : query\n@enduml\n';

test('the inspector writes a participant\'s stereotype, order and colour into its declaration, each changed in place, added from its + button and removed with its ×: the box shows the stereotype and the colour, the columns sort by the order, and Declare declares a participant only messages name without moving it', async ({ page }) => {
  await openSequence(page, PARTS);
  const field = (name: string) => inspector(page).getByRole('textbox', { name });
  const button = (name: string) => inspector(page).getByRole('button', { name, exact: true });
  const tint = (id: string) => head(page, id).locator('[data-tint]');
  /** Types `value` into the field `name` and expects the reason it is refused for. */
  const refused = async (name: string, value: string, why: string) => {
    await field(name).fill(value);
    await expect(inspector(page).getByRole('alert')).toHaveText(why);
    await field(name).press('Escape');
  };

  await expect(heads(page)).toHaveText(['Ann', 'Db', 'Api']);
  await head(page, 'Api').click();
  await expect(field('Stereotype')).toHaveValue('Service');
  await expect(field('Order')).toHaveValue('2');
  await expect(field('Colour')).toHaveValue('#LightBlue');
  await expect(head(page, 'Api')).toContainText('«Service»');
  await expect(tint('Api')).toHaveAttribute('fill', 'LightBlue');

  // Each part is replaced where it is written: a swatch, then a colour typed.
  await button('Khaki').click();
  await expectSource(page, 'participant Api << Service >> order 2 #Khaki\n');
  await expect(button('Khaki')).toHaveAttribute('aria-pressed', 'true');
  await field('Colour').fill('99FF99');
  await field('Colour').press('Enter');
  await expectSource(page, 'participant Api << Service >> order 2 #99FF99\n');
  await expect(tint('Api')).toHaveAttribute('fill', '#99FF99');
  await refused('Colour', 'sky blue', 'a colour is a name or a hex code, like `LightBlue` or `99FF99`');
  await field('Stereotype').fill('Gateway, Edge');
  await field('Stereotype').press('Enter');
  await expectSource(page, 'participant Api << Gateway >> <<Edge>> order 2 #99FF99\n');
  await expect(head(page, 'Api')).toContainText('«Gateway, Edge»');
  await field('Order').fill('-1');
  await field('Order').press('Enter');
  await expectSource(page, 'participant Api << Gateway >> <<Edge>> order -1 #99FF99\n');
  await expect(heads(page)).toHaveText(['Api', 'Ann', 'Db']);
  await refused('Order', 'first', 'an order is a whole number of at most 7 digits, like 10');

  for (const [part, left] of [['order', 'participant Api << Gateway >> <<Edge>> #99FF99\n'], ['colour', 'participant Api << Gateway >> <<Edge>>\n'], ['stereotype', 'participant Api\n']]) {
    await button(`Remove ${part}`).click();
    await expectSource(page, left);
  }
  await expect(tint('Api')).toHaveCount(0);
  await expect(heads(page)).toHaveText(['Api', 'Ann', 'Db']);

  // Added in the order PlantUML reads them, whatever the order they are added in.
  await head(page, 'Ann').click();
  for (const [part, value, written] of [['Colour', 'pink', 'actor Ann #pink\n'], ['Stereotype', 'Customer', 'actor Ann <<Customer>> #pink\n'], ['Order', '5', 'actor Ann <<Customer>> order 5 #pink\n']]) {
    await button(`+ ${part}`).click();
    await expect(field(part)).toBeFocused();
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await expectSource(page, written);
  }
  await expect(heads(page)).toHaveText(['Api', 'Db', 'Ann']);

  await head(page, 'Db').click();
  await expect(button('+ Alias')).toHaveCount(0);
  await button('Declare').click();
  await expectSource(page, 'order 5 #pink\nparticipant Db\n\nAnn -> Api : call\n');
  await expect(heads(page)).toHaveText(['Api', 'Db', 'Ann']);
  await expect(button('Declare')).toHaveCount(0);
  await expect(button('+ Alias')).toBeVisible();
  await undo(page);
  await expectSource(page, 'order 5 #pink\n\nAnn -> Api : call\n');
});

test('a participant moves along the strip by a drag, which shows where it drops, or with Alt and an arrow, declaring the ones only messages name; deleting it says what goes with it; each is one undo step; a move an `order` refuses offers to remove it, which lets the move through', async ({ page }) => {
  await openSequence(page, TALK);

  await head(page, 'Carol').click();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(heads(page)).toHaveText(['Alice', 'Carol', 'Bob']);
  await expectSource(page, '@startuml\nparticipant Alice\nparticipant Carol\n\nAlice -> Bob : hello\n');
  await expect(head(page, 'Carol')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+ArrowRight');
  await expect(heads(page)).toHaveText(['Alice', 'Bob', 'Carol']);
  await undo(page);
  await undo(page);
  expect(await source(page)).toBe(TALK);

  // Dragged past Carol: the bar is after her until the release, and the canvas does not pan.
  const still = await view(page);
  const from = await center(head(page, 'Alice'));
  const carol = (await head(page, 'Carol').boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(carol.x + carol.width + 10, from.y, { steps: 10 });
  const bar = (await page.locator('.seq-drop').boundingBox())!;
  expect(bar.x).toBeGreaterThan(carol.x + carol.width);
  expect(await view(page)).toEqual(still);
  await page.mouse.up();
  await expect(page.locator('.seq-drop')).toHaveCount(0);
  await expect(heads(page)).toHaveText(['Bob', 'Carol', 'Alice']);
  await expect(head(page, 'Alice')).toHaveAttribute('aria-selected', 'true');
  // Dropped where it was: nothing is written.
  const moved = await source(page);
  await drag(page, await center(head(page, 'Carol')), { x: carol.x - 30, y: from.y });
  expect(await source(page)).toBe(moved);
  await undo(page);
  expect(await source(page)).toBe(TALK);

  // The label counts what goes with the participant, in the menu and in the inspector.
  await head(page, 'Bob').click({ button: 'right' });
  const remove = page.locator('.ctx-item', { hasText: 'Delete Bob and 2 messages' });
  await expect(inspector(page).getByRole('button', { name: 'Delete Bob and 2 messages' })).toBeVisible();
  await remove.click();
  await expect(heads(page)).toHaveText(['Alice', 'Carol']);
  await expectNotInSource(page, 'Bob');
  await undo(page);
  expect(await source(page)).toBe(TALK);
  await head(page, 'Carol').click();
  await page.keyboard.press('Backspace');
  await expect(heads(page)).toHaveText(['Alice', 'Bob']);
  await expectSource(page, 'Alice -> Bob : hello\n@enduml');

  // Only the `order` in the way goes: Carol keeps hers.
  const ordered = '@startuml\nparticipant Alice\nparticipant Bob order 5\nparticipant Carol order 5\nAlice -> Bob : hello\n@enduml\n';
  await page.evaluate((text) => window.__umlaut.setText(text), ordered);
  await expect(heads(page)).toHaveText(['Alice', 'Bob', 'Carol']);
  await head(page, 'Bob').click();
  await page.keyboard.press('Alt+ArrowLeft');
  const toast = toasts(page);
  await expect(toast).toContainText('The `order` of `Bob` fixes the places: remove it to move `Bob` there');
  expect(await source(page)).toBe(ordered);
  await toast.getByRole('button', { name: 'Remove order of Bob' }).click();
  await expect(toast).toHaveCount(0);
  await expectSource(page, '@startuml\nparticipant Bob\nparticipant Alice\nparticipant Carol order 5\nAlice -> Bob : hello\n');
  await expect(heads(page)).toHaveText(['Bob', 'Alice', 'Carol']);
  await expect(head(page, 'Bob')).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  expect(await source(page)).toBe(ordered);
});

/** A frame between two messages. */
const FRAMED = '@startuml\nAlice -> Bob : hello\nalt ok\n    Bob -> Carol : forward\nend\nCarol --> Alice : done\n@enduml\n';
/** Declared participants: an edit of a message does not have to keep their order. */
const DECLARED = '@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\n\nAlice -> Bob : hello\nBob -> Carol : forward\n@enduml\n';
const labelField = (page: Page) => page.locator('.seq-field').getByRole('textbox', { name: 'Label' });
const lifeline = async (page: Page, id: string) => (await center(head(page, id))).x;
/** The dot that shows on `id`'s lifeline with the pointer there at height `y`: where it is. */
async function dotOn(page: Page, id: string, y: number) {
  await page.mouse.move(await lifeline(page, id), y);
  return center(page.locator('.seq-dot-mark'));
}
/** The bottom of the row of the message labelled `label`: the gap under it. */
const under = async (page: Page, label: string) => {
  const box = (await (await rowOf(page, label)).boundingBox())!;
  return box.y + box.height;
};

test('a message is drawn from the dot on a lifeline, at the gap the pointer is at, to the lifeline it is released on or clicked next: an answer to the row above is a reply, one to its own lifeline a message to self, one past the last lifeline asks for a new participant; the badge naming the gap is clear of a message to self; its label is typed over it, and each is one undo step', async ({ page }) => {
  await openSequence(page, FRAMED);
  const still = await view(page);

  // Dragged from Bob to Alice right under Alice's call: the reply. The badge names the gap.
  let dot = await dotOn(page, 'Bob', await under(page, 'hello'));
  await page.mouse.move(dot.x, dot.y);
  await page.mouse.down();
  await page.mouse.move(await lifeline(page, 'Alice'), dot.y + 30, { steps: 8 });
  await expect(page.locator('.seq-scope')).toHaveText('Top level');
  expect(await view(page)).toEqual(still);
  await page.mouse.up();
  await expectSource(page, 'Alice -> Bob : hello\nBob --> Alice\nalt ok\n');
  await expect(labelField(page)).toBeFocused();
  await page.keyboard.type('hi');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bob : hello\nBob --> Alice : hi\nalt ok\n');
  await expect(await rowOf(page, 'hi')).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  expect(await source(page)).toBe(FRAMED);

  // Last in the frame, by two clicks: Escape gives up before the second; the message is
  // written with the frame's indent, and Escape in its field leaves it without a label.
  dot = await dotOn(page, 'Alice', await under(page, 'forward'));
  await page.mouse.click(dot.x, dot.y);
  await expect(page.locator('.seq-scope')).toHaveText('Inside alt [ok]');
  await page.keyboard.press('Escape');
  await expect(page.locator('.seq-scope')).toHaveCount(0);
  await page.mouse.click(dot.x, dot.y);
  await page.mouse.click(await lifeline(page, 'Carol'), dot.y + 40);
  await expect(labelField(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(labelField(page)).toHaveCount(0);
  await expectSource(page, '    Bob -> Carol : forward\n    Alice -> Carol\nend\n');

  // Released on its own lifeline, to the right: a message to self. The badge is clear of the loop.
  dot = await dotOn(page, 'Bob', await under(page, 'done'));
  await page.mouse.move(dot.x, dot.y);
  await page.mouse.down();
  await page.mouse.move(dot.x + 30, dot.y, { steps: 8 });
  const [badge, loop] = [page.locator('.seq-scope'), page.locator('.seq-preview')];
  await expect(badge).toHaveText('Top level');
  expect(overlaps((await badge.boundingBox())!, (await loop.boundingBox())!)).toBe(false);
  await page.mouse.up();
  await page.keyboard.type('think');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Carol --> Alice : done\nBob -> Bob : think\n@enduml');

  // Released past the last lifeline: the participant is named and declared with the message.
  const before = await source(page);
  dot = await dotOn(page, 'Carol', await under(page, 'think'));
  const add = (await page.getByRole('button', { name: 'Add participant' }).boundingBox())!;
  await drag(page, dot, { x: add.x + add.width + 30, y: dot.y });
  const quick = page.getByRole('dialog', { name: 'New participant, with a message from Carol' });
  await quick.getByLabel('Name').fill('Dave');
  await quick.getByTitle('Database').click();
  await page.keyboard.press('Enter');
  await expectSource(page, 'participant Carol\ndatabase Dave\n', 'Bob -> Bob : think\nCarol -> Dave\n@enduml');
  await page.keyboard.type('store');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Carol -> Dave : store\n@enduml');
  await expect(heads(page)).toHaveText(['Alice', 'Bob', 'Carol', 'Dave']);
  await undo(page);
  expect(await source(page)).toBe(before);

  // A dot shown in a gap that a deletion takes away goes with it.
  await page.locator('.seq-row[data-type="group"]:not([data-section])').click();
  await dotOn(page, 'Carol', await under(page, 'think'));
  await page.keyboard.press('Delete');
  await expectNotInSource(page, 'alt ok');
  await expect(await rowOf(page, 'think')).toBeVisible();
});

test('the selected message has a bar and keys for its arrow and its ends, a handle at each end to drag to another lifeline, a field over it for its label and its fields in the inspector; its menu and Backspace delete it; the bar is one tab stop the arrows go through, over the gutter\'s badge, its secondary buttons in a More actions menu on a narrow canvas; changing the first row leaves the drawing where it is', async ({ page }) => {
  await openSequence(page, DECLARED);
  const line = async (text: string) => {
    await expectSource(page, `participant Carol\n\n${text}\nBob -> Carol : forward\n`);
    await expect(selectedRows(page)).toHaveCount(1);
  };
  const bar = page.getByRole('toolbar', { name: 'Message actions' });
  const top = async () => (await page.locator('.seq-body').boundingBox())!.y;
  const natural = await top();
  await (await rowOf(page, 'hello')).click();

  // The arrow: keys, then the bar's buttons, which show the one in use.
  for (const [key, text] of [['2', 'Alice ->> Bob : hello'], ['3', 'Alice --> Bob : hello'], ['4', 'Alice -> Bob : hello'], ['s', 'Bob -> Alice : hello']]) {
    await page.keyboard.press(key);
    await line(text);
  }
  for (const [name, text] of [['Async', 'Bob ->> Alice : hello'], ['Dashed', 'Bob -->> Alice : hello'], ['Reply', 'Bob --> Alice : hello'], ['Swap ends', 'Alice --> Bob : hello']]) {
    await bar.getByRole('button', { name, exact: true }).click();
    await line(text);
  }
  await expect(bar.getByRole('button', { pressed: true })).toHaveText(['Reply3', 'Dashed4']);
  // The first row, in view under the strip, does not scroll the blank above the drawing in.
  expect(await top()).toBe(natural);
  // Under the first row, the bar stays over the badge the gutter's + shows at the gap it is in.
  const [body, picked] = [(await page.locator('.seq-body').boundingBox())!, (await selectedRows(page).boundingBox())!];
  await page.mouse.move(body.x + 12, picked.y + picked.height + 2);
  const badge = (await page.locator('.seq-scope').boundingBox())!, barBox = (await bar.boundingBox())!;
  expect(badge.y).toBeLessThan(barBox.y + barBox.height);
  // Which of the two is drawn on top at the badge's middle (the badge takes no pointer: let it).
  expect(await page.locator('.seq-scope').evaluate((el, [x, y]) => {
    (el as HTMLElement).style.pointerEvents = 'auto';
    return !!document.elementFromPoint(x, y)?.closest('.seq-bar');
  }, [badge.x + badge.width / 2, badge.y + badge.height / 2])).toBe(true);
  await page.mouse.move(body.x + body.width / 2, body.y + body.height + 40);
  await expectToolbarKeys(page, bar);

  // Panned until a message is just under the participants' strip, the bar goes under it, clear of
  // the strip; near either edge of the canvas, the whole bar stays inside it.
  await selectedRows(page).click();
  await page.keyboard.press('ArrowDown');
  await expect(inspector(page).getByLabel('Label')).toHaveValue('forward');
  const canvas = page.locator('.seq-canvas');
  const view = (await canvas.boundingBox())!;
  const scrolled = await canvas.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  const header = page.locator('.seq-header');
  const row = (await selectedRows(page).boundingBox())!;
  const strip = view.y + (await header.boundingBox())!.height;
  await canvas.evaluate((el, [dx, dy]) => el.scrollBy(dx, dy), [row.x + row.width / 2 - (view.x + view.width / 2), row.y - strip - 4]);
  await expect.poll(async () => {
    const h = (await header.boundingBox())!;
    return (await bar.boundingBox())!.y >= h.y + h.height;
  }).toBe(true);
  for (const edge of [view.x + 20, view.x + view.width - 20]) {
    const [a, b] = [await center(page.locator('.seq-handle[data-end="from"]')), await center(page.locator('.seq-handle[data-end="to"]'))];
    await canvas.evaluate((el, dx) => el.scrollBy(dx, 0), (a.x + b.x) / 2 - edge);
    await expect.poll(async () => {
      const box = (await bar.boundingBox())!;
      return box.x >= view.x && box.x + box.width <= view.x + view.width;
    }).toBe(true);
  }
  await canvas.evaluate((el, [left, top]) => el.scrollTo(left, top), scrolled);
  await page.keyboard.press('ArrowUp');
  await expect(inspector(page).getByLabel('Label')).toHaveValue('hello');

  // On a canvas narrower than the whole bar, as beside the source and the inspector at 1440 px,
  // its buttons keep their glyphs, their names in their tooltips, and all of it fits.
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(bar.getByText('Sync', { exact: true })).toBeHidden();
  const fits = async () => {
    const [c, b] = [(await canvas.boundingBox())!, (await bar.boundingBox())!];
    return b.x >= c.x && b.x + b.width <= c.x + c.width;
  };
  await expect.poll(fits).toBe(true);
  // Narrower still, down to a 340 px canvas, its arrows stay and the rest of what it does is in its
  // More actions menu, the message's menu; the arrows go through what it shows.
  const more = bar.getByRole('button', { name: 'More actions' });
  await expect(more).toBeHidden();
  for (const width of [480, 420, 376]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(more).toBeVisible();
    await expect.poll(fits, `the bar fits a ${(await canvas.boundingBox())!.width} px canvas`).toBe(true);
  }
  await expect(bar.getByRole('button')).toHaveCount(6);
  await expectToolbarKeys(page, bar);
  await more.click();
  await expect(menu(page).locator('.ctx-item')).toContainText(['Edit label', 'Activate target', 'Add reply', 'Delete']);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(page.locator('.app')).not.toHaveClass(/narrow/);

  // An end dragged to another lifeline.
  await drag(page, await center(page.locator('.seq-handle[data-end="to"]')), { x: await lifeline(page, 'Carol'), y: 400 });
  await line('Alice --> Carol : hello');
  await drag(page, await center(page.locator('.seq-handle[data-end="from"]')), { x: await lifeline(page, 'Bob'), y: 400 });
  await line('Bob --> Carol : hello');

  // The label: Enter, F2 or a double-click open its field. Shift+Enter breaks the line, Escape
  // leaves the label as it was, and an empty one leaves no colon.
  const opens: [() => Promise<unknown>, () => Promise<unknown>, string][] = [
    [() => page.keyboard.press('Enter'), async () => { await page.keyboard.type('hi'); await page.keyboard.press('Shift+Enter'); await page.keyboard.type('there'); await page.keyboard.press('Enter'); }, 'Bob --> Carol : hi\\nthere'],
    [() => page.keyboard.press('F2'), async () => { await page.keyboard.type('dropped'); await page.keyboard.press('Escape'); }, 'Bob --> Carol : hi\\nthere'],
    [async () => selectedRows(page).dblclick(), async () => { await labelField(page).fill(''); await page.keyboard.press('Enter'); }, 'Bob --> Carol'],
  ];
  for (const [open, type, text] of opens) {
    await open();
    await expect(labelField(page)).toBeFocused();
    await type();
    await expect(labelField(page)).toHaveCount(0);
    await line(text);
  }

  // The inspector: each field is its own edit.
  const fields = inspector(page);
  await fields.getByLabel('From').selectOption('Alice');
  await line('Alice --> Carol');
  await fields.getByLabel('To', { exact: true }).selectOption('Bob');
  await fields.getByLabel('Label').fill('ping');
  await fields.getByLabel('Label').press('Enter');
  await line('Alice --> Bob : ping');
  await fields.getByRole('radiogroup', { name: 'Line' }).getByText('Solid').click();
  await fields.getByRole('radiogroup', { name: 'Arrow' }).getByText('Async').click();
  await line('Alice ->> Bob : ping');
  await expect(fields.getByRole('radio', { name: 'Async' })).toBeChecked();
  // Arrow keys pick the arrow beside it, as they move the focus.
  await page.keyboard.press('ArrowLeft');
  await line('Alice -> Bob : ping');
  await expect(fields.getByRole('radio', { name: 'Sync', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await line('Alice ->> Bob : ping');

  // Its menu, then the key.
  const before = await source(page);
  await selectedRows(page).click({ button: 'right' });
  await expect(menu(page).locator('.ctx-item')).toHaveText([
    'Edit label↵', 'Add noteN', 'Sync (->)1', 'Async (->>)2', 'Reply (-->)3', 'Dashed line4', 'Activate targetX', /^Deactivate source(⇧X|Shift\+X)$/, 'Add replyR',
    'Swap endsS', 'Wrap in groupG', 'Insert below', 'Show in source', 'Delete⌫',
  ]);
  await menu(page).locator('.ctx-item', { hasText: 'Delete' }).click();
  await expectSource(page, 'participant Carol\n\nBob -> Carol : forward\n');
  await expect(selectedRows(page)).toHaveCount(0);
  await undo(page);
  expect(await source(page)).toBe(before);
  await (await rowOf(page, 'ping')).click();
  await page.keyboard.press('Backspace');
  await expectSource(page, 'participant Carol\n\nBob -> Carol : forward\n');

  // A `return` takes its ends and its arrow from the message it answers: their controls say so.
  const answered = '@startuml\nAlice -> Bob : call\nreturn done\n@enduml\n';
  await page.evaluate((text) => window.__umlaut.setText(text), answered);
  await (await rowOf(page, 'done')).click();
  const fixed = 'A `return` takes its ends and its arrow from the message it answers: only its label changes here';
  for (const name of ['Sync', 'Async', 'Swap ends']) {
    const button = bar.getByRole('button', { name, exact: true });
    await expect(button).toBeDisabled();
    await button.hover();
    await expect(page.locator('.tip')).toHaveText(fixed);
  }
  await expect(fields.getByLabel('From')).toHaveAttribute('title', fixed);
  // Deleting the message it answers would leave it answering another: the toast names it and
  // shows it in the source. (The bar of the selected `return` is over the row above.)
  await page.keyboard.press('Escape');
  await (await rowOf(page, 'call')).click();
  await page.keyboard.press('Backspace');
  const toast = toasts(page);
  await expect(toast).toHaveText('`return done` would answer another message: write it as an arrow in the source firstShow in source');
  expect(await source(page)).toBe(answered);
  await toast.getByRole('button', { name: 'Show in source' }).click();
  await expect(activeLine(page)).toHaveText('return done');
});

/** Declared participants, a message with a note, a frame with two sections. */
const MOVES = '@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\n\nAlice -> Bob : hello\nnote right: first\nalt ok\n  Bob -> Carol : forward\nelse no\n  Bob -> Alice : sorry\nend\nCarol --> Alice : done\n@enduml\n';
/** The middle of the label of the message labelled `label`: on what its row draws. */
const labelOf = (page: Page, label: string) => center(page.locator('[data-message] > text', { hasText: label }));

test('a row dragged up or down by what it draws (all of a label to self) or anywhere on its band once selected lifts, while a drag off an unselected one pans, shows the gap it drops into with a badge naming the frame (above the gap over a frame\'s head), and moves there with what depends on it; keys select rows above and below, Shift-click a range, and Alt with an arrow moves them a gap at a time into and out of frames; each move is one undo step and keeps the rows selected; a right-click on the rows selected keeps them, their menu and the inspector offer to wrap or delete them, and Backspace deletes them as one undo step', async ({ page }) => {
  await openSequence(page, MOVES);
  const scope = page.locator('.seq-scope');

  // Last in the frame's first section: the gap above its `else` line, not the one under the frame.
  const done = await labelOf(page, 'done');
  const forward = (await (await rowOf(page, 'forward')).boundingBox())!;
  await page.mouse.move(done.x, done.y);
  await page.mouse.down();
  await page.mouse.move(done.x, done.y - 10, { steps: 2 });
  // Lifted, it is selected: the inspector shows it.
  await expect(inspector(page).getByLabel('Label')).toHaveValue('done');
  const lifted = page.locator('.seq-lifted');
  const liftedAt = (await lifted.boundingBox())!.y;
  await page.mouse.move(done.x, forward.y + forward.height + 2, { steps: 8 });
  await expect(scope).toHaveText('Inside alt [ok]');
  // The lifted rows follow the pointer.
  const rise = done.y - 10 - (forward.y + forward.height + 2);
  expect(liftedAt - (await lifted.boundingBox())!.y).toBeCloseTo(rise, -1);
  await expect(page.locator('.seq-insert')).toBeVisible();
  await page.mouse.up();
  await expectSource(page, '  Bob -> Carol : forward\n  Carol --> Alice : done\nelse no\n');
  await expect(scope).toHaveCount(0);
  await expect(await rowOf(page, 'done')).toHaveAttribute('aria-selected', 'true');

  // A message with its note, under the frame: at the top level.
  const hello = await labelOf(page, 'hello');
  const frame = (await page.locator('[data-group]').boundingBox())!;
  await page.mouse.move(hello.x, hello.y);
  await page.mouse.down();
  await page.mouse.move(hello.x, frame.y + frame.height + 30, { steps: 10 });
  await expect(scope).toHaveText('Top level');
  await page.mouse.up();
  await expectSource(page, 'end\nAlice -> Bob : hello\nnote right: first\n@enduml');
  await undo(page);
  await undo(page);
  expect(await source(page)).toBe(MOVES);
  // Over the gap right above a frame, the badge is above the line, clear of the frame's tab and
  // of the label dragged under the line.
  const tab = (await page.locator('.seq-body text', { hasText: /^alt$/ }).boundingBox())!;
  await page.mouse.move(done.x, done.y);
  await page.mouse.down();
  await page.mouse.move(done.x, tab.y - 2, { steps: 10 });
  await expect(scope).toHaveText('Top level');
  const [badge, dragged] = [(await scope.boundingBox())!, (await page.locator('.seq-lifted text', { hasText: 'done' }).boundingBox())!];
  expect([overlaps(badge, tab), overlaps(badge, dragged)]).toEqual([false, false]);
  await page.keyboard.press('Escape');
  await page.mouse.up();

  // Off what a row draws, a drag pans; on the band of a row selected, it lifts that row.
  const sorry = (await (await rowOf(page, 'sorry')).boundingBox())!;
  const blank = { x: ((await lifeline(page, 'Bob')) + (await lifeline(page, 'Carol'))) / 2, y: sorry.y + sorry.height / 2 };
  const dragBlank = async (shown: number) => {
    await page.mouse.move(blank.x, blank.y);
    await page.mouse.down();
    await page.mouse.move(blank.x, blank.y - 12, { steps: 3 });
    await expect(lifted).toHaveCount(shown);
    await page.mouse.move(blank.x, blank.y, { steps: 3 });
    await page.mouse.up();
  };
  await (await rowOf(page, 'hello')).click();
  await dragBlank(0);
  await expect(await rowOf(page, 'hello')).toHaveAttribute('aria-selected', 'true');
  await (await rowOf(page, 'sorry')).click();
  await dragBlank(1);
  await expect(await rowOf(page, 'sorry')).toHaveAttribute('aria-selected', 'true');
  expect(await source(page)).toBe(MOVES);

  // ↑ and ↓ select the row above and below; Alt+↑ takes a row out of its frame, Alt+↓ back in.
  await (await rowOf(page, 'hello')).click();
  await page.keyboard.press('ArrowDown');
  await expect(selectedRows(page)).toHaveCount(1); // the frame's head line
  await page.keyboard.press('ArrowDown');
  await expect(await rowOf(page, 'forward')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Alt+ArrowUp');
  await expectSource(page, 'note right: first\nBob -> Carol : forward\nalt ok\nelse no\n');
  await page.keyboard.press('Alt+ArrowDown');
  expect(await source(page)).toBe(MOVES);
  await expect(await rowOf(page, 'forward')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(await rowOf(page, 'hello')).toHaveAttribute('aria-selected', 'true');

  // Shift-click selects the rows between, and their text from the first one's to the last one's;
  // they move together, by a key or by a drag.
  await page.locator('.seq-row[data-type="group"][data-section="1"]').click({ modifiers: ['Shift'] });
  await expect(selectedRows(page)).toHaveCount(2); // hello, the frame's head line
  const lineOf = async (text: string) => (await page.locator('.cm-line').filter({ hasText: new RegExp(`^${text}$`) }).boundingBox())!;
  const [first, last] = [await lineOf('Alice -> Bob : hello'), await lineOf('end')];
  /** How far the selection in the source is from the top of the first row's line and the bottom of the last one's. */
  const off = () => page.locator('.cm-selectionBackground').evaluateAll((els, [top, bottom]) => {
    const rects = els.map((e) => e.getBoundingClientRect());
    return [Math.min(...rects.map((r) => r.top)) - top, Math.max(...rects.map((r) => r.bottom)) - bottom].map((d) => Math.abs(Math.round(d)) < 3);
  }, [first.y, last.y + last.height]);
  await expect.poll(off).toEqual([true, true]);
  await page.keyboard.press('Alt+ArrowDown');
  await expectSource(page, 'participant Carol\n\nCarol --> Alice : done\nAlice -> Bob : hello\nnote right: first\nalt ok\n');
  await expect(selectedRows(page)).toHaveCount(2);
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // A right-click on one of the rows selected keeps them all; its menu and the inspector offer to
  // wrap or delete them, and Backspace deletes them all as one undo step.
  await (await rowOf(page, 'hello')).click();
  await page.locator('.seq-row[data-type="group"][data-section="1"]').click({ modifiers: ['Shift'] });
  await (await rowOf(page, 'hello')).click({ button: 'right' });
  await expect(menu(page).getByRole('menuitem')).toHaveText([/^Wrap in group/, /^Delete 2 rows/]);
  await page.keyboard.press('Escape');
  await expect(selectedRows(page)).toHaveCount(2);
  await expect(inspector(page).getByRole('heading')).toHaveText('2 rows selected');
  await expect(inspector(page).locator('.inspector-body').getByRole('button')).toHaveText([/^Wrap in group/, /^Delete 2 rows/]);
  await page.keyboard.press('Backspace');
  expect(await source(page)).toBe('@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\n\nCarol --> Alice : done\n@enduml\n');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // From an `else` selected, Shift-click a row in it selects that row alone.
  await page.locator('.seq-row[data-type="group"][data-section="1"]').click();
  await (await rowOf(page, 'sorry')).click({ modifiers: ['Shift'] });
  await expect(selectedRows(page)).toHaveCount(1);
  await expect(await rowOf(page, 'sorry')).toHaveAttribute('aria-selected', 'true');

  // A message to self lifts by all of its label, however long.
  const self = '@startuml\nAlice -> Bob : hello\nBob -> Bob : checks every item of the order against the stock, the prices and the discounts\n@enduml\n';
  await page.evaluate((t) => window.__umlaut.setText(t), self);
  const checks = (await page.locator('[data-message] > text', { hasText: 'checks' }).boundingBox())!;
  const end = { x: checks.x + checks.width - 4, y: checks.y + checks.height / 2 };
  await page.mouse.move(end.x, end.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y - 12, { steps: 3 });
  await expect(lifted).toBeVisible();
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await page.mouse.up();
  await expect(await rowOf(page, 'checks')).toHaveAttribute('aria-selected', 'true');
  expect(await source(page)).toBe(self);
});

test('a message is drafted with the keyboard below the selection: typed, aimed with Tab and Alt+arrows, past the last lifeline at a new participant named there, written by Enter with the next one drafted from its target or by ⌘Enter with the reply drafted; the columns stay while it is typed; Escape drops the draft and selects the last written; the dock\'s Message drafts as M does, the inspector showing the draft\'s ends, read-only; each written message is one undo step', async ({ page }) => {
  await openSequence(page, DECLARED);
  const field = page.getByRole('textbox', { name: 'New message label' });
  const carol = async () => (await head(page, 'Carol').boundingBox())!.x;

  // Nothing selected: last in the body, from the first participant.
  await page.keyboard.press('m');
  await expect(field).toBeFocused();
  await page.keyboard.press('Alt+ArrowRight');
  await page.keyboard.press('Tab');
  const x = await carol();
  await page.keyboard.type('a label long enough to need wider columns');
  expect(await carol()).toBe(x);
  await page.keyboard.press('Enter');
  await expectSource(page, 'Bob -> Carol : forward\nBob -> Carol : a label long enough to need wider columns\n@enduml');
  await expect.poll(carol).toBeGreaterThan(x);

  // Chained from Carol, to Bob; Tab past the last lifeline drafts a participant, named on its box.
  await expect(field).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(page.locator('.seq-name').getByRole('textbox')).toBeFocused();
  await page.keyboard.type('Dave');
  await page.keyboard.press('Enter');
  await expect(field).toBeFocused();
  await page.keyboard.type('store');
  await page.keyboard.press('Enter');
  await expectSource(page, 'participant Carol\nparticipant Dave\n', 'columns\nCarol -> Dave : store\n@enduml');

  // From Dave, back to Carol; with ⌘ the reply is drafted, then written.
  await page.keyboard.type('stored');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.keyboard.type('thanks');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Carol -> Dave : store\nDave -> Carol : stored\nCarol --> Dave : thanks\n@enduml');

  // Escape drops the draft; the dock's Message drafts below the selection, from the target of the
  // message there.
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(await rowOf(page, 'thanks')).toHaveAttribute('aria-selected', 'true');
  await (await rowOf(page, 'hello')).click();
  await dockButton(page, 'Message').click();
  await expect(field).toBeFocused();
  // The inspector shows the draft, not the message selected before it.
  const fields = inspector(page);
  await expect(fields.getByRole('heading')).toHaveText('New message');
  for (const [end, name] of [['From', 'Bob'], ['To', 'Alice']]) {
    await expect(fields.getByLabel(end, { exact: true })).toBeDisabled();
    await expect(fields.getByLabel(end, { exact: true })).toHaveText(name);
  }
  await expect(fields.getByLabel('Label')).toHaveCount(0);
  await page.keyboard.type('back');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bob : hello\nBob -> Alice : back\nBob -> Carol : forward\n');
  await page.keyboard.press('Escape');

  const written = await source(page);
  await undo(page);
  expect(await source(page)).not.toContain('Bob -> Alice : back');
  await undo(page);
  expect(await source(page)).toBe(written.replace('Bob -> Alice : back\n', '').replace('Carol --> Dave : thanks\n', ''));
});

test('the heads are one tab stop, named by name and kind: the arrows go between them and down into the rows and back, the focus following the selection and the source; Enter renames, Alt with an arrow moves, the menu key opens the menu, M drafts from the head, and Delete deletes, each returning the focus to a head', async ({ page }) => {
  await openSequence(page, DECLARED);
  const focused = (name: string) => expect(page.getByRole('option', { name })).toBeFocused();
  const add = page.getByRole('button', { name: 'Add participant' });

  // Shift+Tab from the + lands on the first head, which is selected; one more leaves the strip.
  await add.focus();
  await page.keyboard.press('Shift+Tab');
  await focused('Alice, participant');
  await expect(head(page, 'Alice')).toHaveAttribute('aria-selected', 'true');
  await expect(head(page, 'Alice').locator('.seq-focus')).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[data-participant]:focus')).toHaveCount(0);
  // That is the source, where Tab indents. Escape collapses the selection there (Alice's
  // statement), a second one lets the next Tab leave.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await focused('Alice, participant');

  // ←/→ go along the strip, no further than its ends; the source follows.
  for (const [key, name] of [['ArrowRight', 'Bob'], ['ArrowRight', 'Carol'], ['ArrowRight', 'Carol'], ['ArrowLeft', 'Bob']]) {
    await page.keyboard.press(key);
    await focused(`${name}, participant`);
    await expect(head(page, name)).toHaveAttribute('aria-selected', 'true');
    await expect(activeLine(page)).toHaveText(`participant ${name}`);
  }
  await expect(page.locator('.hint-pill')).toContainText('←/→ select · ↓ rows');

  // Enter renames on the box, Alt+← moves; the head keeps the focus.
  await page.keyboard.press('Enter');
  await nameNew(page, 'Bert');
  await focused('Bert, participant');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(heads(page)).toHaveText(['Bert', 'Alice', 'Carol']);
  await focused('Bert, participant');

  // ↓ goes to the first row about the participant; ↑ from the top row back to its head.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(await rowOf(page, 'forward')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.seq-body')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(await rowOf(page, 'hello')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowUp');
  await focused('Carol, participant');

  // The menu key and Shift+F10 open the participant's menu; Escape gives the focus back.
  for (const key of ['ContextMenu', 'Shift+F10']) {
    await page.keyboard.press(key);
    await expect(page.locator('.ctx-menu')).toHaveCount(1);
    await expect(menu(page).locator('.ctx-title')).toHaveText('Carol');
    await page.keyboard.press('Escape');
    await expect(menu(page)).toHaveCount(0);
    await focused('Carol, participant');
  }
  // So does the command palette.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await focused('Carol, participant');

  // M drafts from the head; Escape drops the draft and goes back to the head.
  await page.keyboard.press('m');
  await page.keyboard.press('Escape');
  await focused('Carol, participant');

  // Delete takes Carol and her message; the head beside her takes the focus, and drafts from there.
  await page.keyboard.press('Delete');
  await expect(heads(page)).toHaveText(['Bert', 'Alice']);
  await expectNotInSource(page, 'Carol');
  await focused('Alice, participant');
  await page.keyboard.press('m');
  await page.keyboard.type('ping');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bert : hello\nAlice -> Bert : ping\n@enduml');
});

test('the gutter\'s + at a gap, D and . below the selection, a row\'s Insert below, the palette and the dock\'s More rows write a divider or a delay there with its label typed over it, or draft a message there; a label is edited in place, a row deleted from its menu or with Backspace, and each is one undo step', async ({ page }) => {
  await openSequence(page, MOVES);
  const plus = page.locator('.seq-gutter');
  const band = (type: 'divider' | 'delay') => page.locator(`.seq-row[data-type="${type}"]`);
  const field = (name: string) => page.getByRole('textbox', { name });
  /** Opens the gutter's menu at the gap under the message labelled `label`. */
  const insertUnder = async (label: string) => {
    const row = (await (await rowOf(page, label)).boundingBox())!;
    const body = (await page.locator('.seq-body').boundingBox())!;
    await page.mouse.move(body.x + 12, row.y + row.height + 2);
    await expect(page.locator('.seq-scope')).toHaveText('Inside alt [ok]');
    await plus.click();
    await expect(menu(page).locator('.ctx-item')).toHaveText(['MessageM', 'NoteN', 'DividerD', 'Delay.', 'GroupG']);
  };

  // From the gutter, last in the frame's first section: a divider with its label, then a delay
  // left without one, then a message drafted from the target of the one above, back to its source.
  await insertUnder('forward');
  await menu(page).getByText('Divider').click();
  await expect(field('Divider label')).toBeFocused();
  await page.keyboard.type('Paid');
  await page.keyboard.press('Enter');
  await expectSource(page, '  Bob -> Carol : forward\n  == Paid ==\nelse no\n');
  await expect(band('divider')).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  expect(await source(page)).toBe(MOVES);
  await insertUnder('forward');
  await menu(page).getByText('Delay').click();
  await page.keyboard.press('Escape');
  await expectSource(page, '  Bob -> Carol : forward\n  ...\nelse no\n');
  await undo(page);
  await insertUnder('forward');
  await menu(page).getByText('Message').click();
  await page.keyboard.type('retry');
  await page.keyboard.press('Enter');
  await expectSource(page, '  Bob -> Carol : forward\n  Carol -> Bob : retry\nelse no\n');
  await page.keyboard.press('Escape');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // The keys, below the selected row and what depends on it; then the label edited in place.
  await (await rowOf(page, 'hello')).click();
  await page.keyboard.press('d');
  await page.keyboard.type('Start');
  await page.keyboard.press('Enter');
  await page.keyboard.press('.');
  await expect(field('Delay label')).toBeFocused();
  await page.keyboard.type('later');
  await page.keyboard.press('Enter');
  await expectSource(page, 'note right: first\n== Start ==\n...later...\nalt ok\n');
  await band('divider').dblclick();
  await expect(field('Divider label')).toHaveValue('Start');
  await page.keyboard.type('Begin');
  await page.keyboard.press('Enter');
  await expectSource(page, '== Begin ==\n...later...\n');
  await band('delay').click();
  await page.keyboard.press('Enter');
  await expect(field('Delay label')).toHaveValue('later');
  await page.keyboard.press('Escape');

  // Backspace deletes the delay; the divider's menu deletes it.
  await page.keyboard.press('Backspace');
  await expectSource(page, 'note right: first\n== Begin ==\nalt ok\n');
  await band('divider').click({ button: 'right' });
  await expect(menu(page).locator('.ctx-item')).toHaveText(['Edit label↵', 'Wrap in groupG', 'Insert below', 'Show in source', 'Delete⌫']);
  await menu(page).getByText('Delete').click();
  await expectSource(page, 'note right: first\nalt ok\n');
  for (let i = 0; i < 3; i++) await undo(page);
  await expectSource(page, 'note right: first\n== Start ==\n...later...\nalt ok\n');
  await undo(page);
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // A row's menu inserts below it; the palette below the selection.
  await (await rowOf(page, 'done')).click({ button: 'right' });
  await menu(page).getByText('Insert below').click();
  await page.locator('.ctx-menu .ctx-item', { hasText: 'Divider' }).click();
  await page.keyboard.press('Escape');
  await expectSource(page, 'Carol --> Alice : done\n== ==\n@enduml');
  await page.keyboard.press('ControlOrMeta+k');
  await paletteOption(page, 'Diagram', 'New delay').click();
  await page.keyboard.press('Escape');
  await expectSource(page, 'Carol --> Alice : done\n== ==\n...\n@enduml');
  for (const [name, line] of [['Divider', '== End =='], ['Delay', '...End...']]) {
    await dockButton(page, 'More rows').click();
    await menu(page).getByText(name, { exact: true }).click();
    await page.keyboard.type('End');
    await page.keyboard.press('Enter');
    await expectSource(page, `\n${line}\n@enduml`);
  }
});

test('X and Shift+X, the bar, the menu and the inspector start a bar on a message\'s receiver and end its sender\'s, as `++` and `--` or the `activate` lines the text has; R writes the reply below with its label typed over it; the diagram\'s Autonumber switch writes a plain `autonumber`; `autoactivate on` and a custom `autonumber` stay the source\'s, and each edit is one undo step', async ({ page }) => {
  const text = '@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\n\nAlice -> Bob : order\nBob -> Carol : check\n\' Carol answers\nactivate Carol\n@enduml\n';
  await openSequence(page, text);
  const bar = page.getByRole('toolbar', { name: 'Message actions' });
  const bars = page.locator('[data-bar]');
  const fields = inspector(page);
  await expect(bars).toHaveCount(1);

  // The suffix: a key, then the bar's toggle, which shows it pressed; the bar on Bob is drawn.
  await (await rowOf(page, 'order')).click();
  await page.keyboard.press('x');
  await expectSource(page, '\nAlice -> Bob ++ : order\n');
  await expect(bars).toHaveCount(2);
  await expect(bar.getByRole('button', { name: 'Activate target' })).toHaveAttribute('aria-pressed', 'true');
  await expect(fields.getByRole('checkbox', { name: 'Activate target' })).toBeChecked();
  // Alice has no bar to end: Shift+X writes nothing, and the bar and the inspector say why.
  const idle = '`Alice` is not active here: it has no bar to end';
  await page.keyboard.press('Shift+X');
  await bar.getByRole('button', { name: 'Deactivate source' }).hover();
  await expect(page.locator('.tip')).toHaveText(idle);
  await expect(fields.getByRole('checkbox', { name: 'Deactivate source' })).toBeDisabled();
  await expect(fields.getByText(idle)).toBeVisible();
  expect(await source(page)).toContain('\nAlice -> Bob ++ : order\n');
  await fields.getByRole('checkbox', { name: 'Activate target' }).uncheck();
  await expectSource(page, '\nAlice -> Bob : order\n');
  await expect(bars).toHaveCount(1);
  await undo(page);
  await expectSource(page, '\nAlice -> Bob ++ : order\n');
  await expect(bars).toHaveCount(2);

  // A message with an `activate` line: the line goes, then a `deactivate` line comes, from the
  // menu. (The keys select it: the bar is over it.)
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('x');
  await expectSource(page, 'Bob -> Carol : check\n\' Carol answers\n@enduml');
  await expect(bars).toHaveCount(1);
  await undo(page);
  await selectedRows(page).click({ button: 'right' });
  await menu(page).locator('.ctx-item', { hasText: 'Deactivate source' }).click();
  await expectSource(page, 'Bob -> Carol : check\ndeactivate Bob\n\' Carol answers\nactivate Carol\n');

  // R: the reply below the message, with its label typed over it, as one undo step. It ends the
  // bar the message opened, unless something below ends it (here `deactivate Bob`).
  const reply = async (written: string) => {
    await page.keyboard.press('r');
    await expect(labelField(page)).toBeFocused();
    await page.keyboard.type('ok');
    await page.keyboard.press('Enter');
    await expectSource(page, `\nAlice -> Bob ++ : order\n${written}\nBob -> Carol : check\n`);
    await expect(selectedRows(page)).toHaveCount(1);
    await expect(fields.getByLabel('Label')).toHaveValue('ok');
    await undo(page);
    await expectNotInSource(page, 'Bob --> Alice');
  };
  await page.keyboard.press('ArrowUp');
  await reply('Bob --> Alice : ok');
  await undo(page);
  await expectNotInSource(page, 'deactivate Bob');
  await page.keyboard.press('Escape');
  await (await rowOf(page, 'order')).click();
  await reply('Bob --> Alice -- : ok');
  // With its reply right below, R selects that reply.
  await page.keyboard.press('r');
  await page.keyboard.type('done');
  await page.keyboard.press('Enter');
  const replied = await source(page);
  await (await rowOf(page, 'order')).click();
  await page.keyboard.press('r');
  await expect(await rowOf(page, 'done')).toHaveAttribute('aria-selected', 'true');
  await expect(labelField(page)).toHaveCount(0);
  expect(await source(page)).toBe(replied);
  await undo(page);
  // Further down, past a round trip of the receiver's, R selects the reply there too.
  const nested = '@startuml\nClient -> API ++ : pay\nAPI -> DB : query\nDB --> API : rows\nAPI --> Client : receipt\n@enduml\n';
  await page.evaluate((t) => window.__umlaut.setText(t), nested);
  await (await rowOf(page, 'pay')).click();
  await page.keyboard.press('r');
  await expect(await rowOf(page, 'receipt')).toHaveAttribute('aria-selected', 'true');
  await expect(labelField(page)).toHaveCount(0);
  expect(await source(page)).toBe(nested);
  await page.keyboard.press('Escape');

  // `autoactivate on` activates every message: its toggle says why it is off.
  await page.evaluate((t) => window.__umlaut.setText(t), '@startuml\nautoactivate on\nAlice -> Bob : call\n@enduml\n');
  await (await rowOf(page, 'call')).click();
  const auto = '`autoactivate on` activates the receiver of every message: change it in the source';
  await bar.getByRole('button', { name: 'Activate target' }).hover();
  await expect(page.locator('.tip')).toHaveText(auto);
  await expect(fields.getByRole('checkbox', { name: 'Activate target' })).toBeDisabled();
  await expect(fields.getByText(auto)).toBeVisible();
  await page.keyboard.press('x');
  await bar.getByRole('button', { name: 'Activate target' }).click();
  expect(await source(page)).toBe('@startuml\nautoactivate on\nAlice -> Bob : call\n@enduml\n');

  // Autonumber, with nothing selected: on, off; one that says more is the source's.
  await page.evaluate((t) => window.__umlaut.setText(t), text);
  await page.keyboard.press('Escape');
  const numbering = fields.getByRole('switch', { name: 'Autonumber' });
  await expect(numbering).not.toBeChecked();
  await numbering.check();
  await expectSource(page, 'participant Carol\n\nautonumber\nAlice -> Bob : order\n');
  await expect(page.locator('[data-message]', { hasText: 'order' })).toContainText('1');
  await numbering.uncheck();
  expect(await source(page)).toBe(text);
  await undo(page);
  await expect(numbering).toBeChecked();
  await page.evaluate((t) => window.__umlaut.setText(t), text.replace('\nAlice', '\nautonumber 10\nAlice'));
  await expect(numbering).toBeChecked();
  await expect(numbering).toBeDisabled();
  await fields.getByRole('button', { name: 'Show in source' }).click();
  await expect(activeLine(page)).toHaveText('autonumber 10');
});

test('N and the dock\'s Note write a note right of the selected message or over the selected participant, the gutter\'s + one over the message above the gap, its text typed over it (Shift+Enter breaks the line, up to `end note`) and edited in place; the inspector and the menu change its place and shape, Backspace and the menu delete it; each is one undo step', async ({ page }) => {
  await openSequence(page, MOVES);
  const field = page.getByRole('textbox', { name: 'Note text' });
  /** The band that takes the clicks of the note that says `text`: its own on a message, its row else. */
  const noteOf = async (text: string) => {
    const key = await page.locator('[data-note]', { hasText: text }).getAttribute('data-note');
    return page.locator(`[data-seq-item="${key}"]`);
  };
  const box = (text: string) => page.locator('[data-note]', { hasText: text }).locator('rect, path').first();

  // N on a message: a note right of it, after the note it has; Shift+Enter writes lines up to
  // `end note`. The note is selected, apart from its message.
  await (await rowOf(page, 'hello')).click();
  await page.keyboard.press('n');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Note');
  await page.keyboard.type('checks');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('stock');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bob : hello\nnote right: first\nnote right\nchecks\nstock\nend note\nalt ok\n');
  await expect(box('stock')).toHaveAttribute('stroke-width', '1.5');
  await expect(box('first')).toHaveAttribute('stroke-width', '1');
  await expect(selectedRows(page)).toHaveCount(0);
  await expect(inspector(page).getByRole('textbox', { name: 'Text' })).toHaveValue('checks\nstock');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // The dock's Note on a participant: a note over it, last; Escape keeps the text it was written with.
  await head(page, 'Carol').click();
  await dockButton(page, 'Note').click();
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expectSource(page, 'Carol --> Alice : done\nnote over Carol: Note\n@enduml');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // The gutter's +, with no participant selected: over the ends of the message above the gap,
  // inside the frame.
  await page.keyboard.press('Escape');
  const row = (await (await rowOf(page, 'forward')).boundingBox())!;
  const body = (await page.locator('.seq-body').boundingBox())!;
  await page.mouse.move(body.x + 12, row.y + row.height + 2);
  await page.locator('.seq-gutter').click();
  await menu(page).getByText('Note', { exact: true }).click();
  await page.keyboard.type('both');
  await page.keyboard.press('Enter');
  await expectSource(page, '  Bob -> Carol : forward\n  note over Bob, Carol: both\nelse no\n');

  // Edited in place: a line more goes up to `end note`, one line goes back after a colon.
  await (await noteOf('first')).dblclick();
  await expect(field).toHaveValue('first');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('second');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bob : hello\nnote right\nfirst\nsecond\nend note\nalt ok\n');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('first\nsecond');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('only');
  await page.keyboard.press('Enter');
  await expectSource(page, 'Alice -> Bob : hello\nnote right: only\nalt ok\n');

  // A note on a message is left or right of it: the inspector offers those two.
  const placement = inspector(page).getByRole('radiogroup', { name: 'Side of the message' });
  await expect(placement.getByRole('radio')).toHaveCount(2);
  await placement.getByText('Left').click();
  await expectSource(page, 'Alice -> Bob : hello\nnote left: only\nalt ok\n');

  // A note of its own: beside one participant, over several, across, as a hexagon.
  await (await noteOf('both')).click();
  await inspector(page).getByRole('radiogroup', { name: 'Placement' }).getByText('Left').click();
  await expectSource(page, '  note left of Bob: both\n');
  await inspector(page).getByLabel('Beside').selectOption('Carol');
  await expectSource(page, '  note left of Carol: both\n');
  await (await noteOf('both')).click({ button: 'right' });
  await expect(menu(page).locator('.ctx-item')).toHaveText(['Edit text↵', 'Placement', 'Shape', 'Insert below', 'Show in source', 'Delete⌫']);
  await menu(page).getByText('Placement').click();
  await page.locator('.ctx-menu .ctx-item', { hasText: 'Across' }).click();
  await expectSource(page, '  note across: both\n');
  await inspector(page).getByRole('radiogroup', { name: 'Shape' }).getByText('Hexagon').click();
  await expectSource(page, '  hnote across: both\n');

  // Backspace deletes the note on a message, which selects that message; the menu the other.
  await (await noteOf('only')).click();
  await page.keyboard.press('Backspace');
  await expectSource(page, 'Alice -> Bob : hello\nalt ok\n');
  await expect(await rowOf(page, 'hello')).toHaveAttribute('aria-selected', 'true');
  await (await noteOf('both')).click({ button: 'right' });
  await menu(page).getByText('Delete').click();
  await expectNotInSource(page, 'both');
  // Each was one step.
  for (let i = 0; i < 10; i++) await undo(page);
  expect(await source(page)).toBe(MOVES);
});

test('G and the dock\'s Wrap wrap the selected rows in a group, whose kind is picked (a click, ↑/↓, or the first word typed in any case, as the hint says; beside its field, clear of the rows around it, else under it where the strip leaves no room above) and label typed over its tab as one undo step; a group\'s kind, label and else sections are edited from its menu, its tab, its + else and its bands; a section selected by its band or by the box of an empty one is named in its menu, shown alone in the source and deleted alone with its rows, has its label edited by Enter and the message M drafts last in it, its field under the `else` line, also once relabelled or picked in the source; it unwraps keeping its rows selected, and an empty one from the gutter takes rows dropped into it', async ({ page }) => {
  await openSequence(page, MOVES);
  const field = (name: string) => page.getByRole('textbox', { name });
  const groupHead = (n: number) => page.locator('.seq-row[data-type="group"]:not([data-section])').nth(n);

  // A range wrapped: a kind picked and a label typed, written with it as one undo step.
  const kind = (k: string) => page.locator('.seq-kinds').getByRole('button', { name: k });
  await (await rowOf(page, 'hello')).click();
  await (await rowOf(page, 'done')).click({ modifiers: ['Shift'] });
  await expect(dockButton(page, 'Wrap in group')).toHaveText('Wrap3');
  await page.keyboard.press('g');
  await expect(field('Group label')).toBeFocused();
  await expect(page.locator('.hint-pill')).toContainText('↑/↓ or a first word (loop, opt…) picks the kind');
  // Panned as far right as it goes, the field and its kinds slide to stay inside the canvas.
  const kinds = page.locator('.seq-kinds'), box = (await canvas(page).boundingBox())!;
  const left = await canvas(page).evaluate((el) => el.scrollLeft);
  await canvas(page).evaluate((el) => el.scrollBy(-el.clientWidth, 0));
  await expect.poll(async () => {
    const [k, f] = [(await kinds.boundingBox())!, (await field('Group label').boundingBox())!];
    return k.x >= box.x && k.x + k.width <= box.x + box.width && f.x + f.width <= box.x + box.width;
  }).toBe(true);
  await canvas(page).evaluate((el, x) => el.scrollTo({ left: x }), left);
  await kinds.getByRole('button', { name: 'loop' }).click();
  await expect(field('Group label')).toBeFocused();
  await page.keyboard.type('ret');
  await page.keyboard.press('ArrowDown');
  await expect(kind('par')).toHaveAttribute('aria-pressed', 'true');
  await expectSource(page, '\npar ret\n');
  await page.keyboard.press('ArrowUp');
  await expect(kind('loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(field('Group label')).toBeFocused();
  await page.keyboard.type('ry');
  await page.keyboard.press('Enter');
  await expectSource(page, '\nloop retry\n  Alice -> Bob : hello\n  note right: first\n  alt ok\n    Bob -> Carol : forward\n  else no\n    Bob -> Alice : sorry\n  end\n  Carol --> Alice : done\nend\n@enduml');
  await expect(groupHead(0)).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  expect(await source(page)).toBe(MOVES);
  // Beside its field, the kinds cover neither the frame above nor the row wrapped.
  await (await rowOf(page, 'done')).click();
  await page.keyboard.press('g');
  const k = (await kinds.boundingBox())!;
  for (const row of [page.locator('[data-group]').first(), page.locator('[data-message]', { hasText: 'done' })]) expect(overlaps(k, (await row.boundingBox())!)).toBe(false);
  await page.keyboard.press('Escape');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // The dock's Wrap: a first word that is a kind is the kind.
  await (await rowOf(page, 'hello')).click();
  await dockButton(page, 'Wrap in group').click();
  await page.keyboard.type('Loop 3 times');
  await page.keyboard.press('Enter');
  await expectSource(page, '\nloop 3 times\n  Alice -> Bob : hello\n  note right: first\nend\nalt ok\n');
  await undo(page);
  expect(await source(page)).toBe(MOVES);

  // One row, left without a label; its menu changes the kind, a double-click on its tab the label.
  // The first row's frame has its field and its kinds clear of the participants' strip.
  await (await rowOf(page, 'hello')).click();
  await page.keyboard.press('g');
  const strip = (await page.locator('.seq-header').boundingBox())!, labelBox = (await field('Group label').boundingBox())!;
  expect((await kinds.boundingBox())!.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  expect(labelBox.y).toBeGreaterThanOrEqual(strip.y + strip.height);
  // On a canvas with no room beside it, under it.
  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => (await kinds.boundingBox())!.y > (await field('Group label').boundingBox())!.y).toBe(true);
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.keyboard.press('Escape');
  await expectSource(page, '\nalt\n  Alice -> Bob : hello\n  note right: first\nend\nalt ok\n');
  await groupHead(0).click({ button: 'right' });
  await expect(menu(page).locator('.ctx-item').last()).toHaveText('Delete group and 1 row⌫');
  await menu(page).getByText('Kind').click();
  await page.locator('.ctx-menu .ctx-item', { hasText: /^opt$/ }).click();
  await expectSource(page, '\nopt\n  Alice -> Bob : hello\n');
  await groupHead(0).dblclick();
  await expect(field('Group label')).toHaveValue('');
  await page.keyboard.type('maybe');
  await page.keyboard.press('Enter');
  await expectSource(page, '\nopt maybe\n  Alice -> Bob : hello\n');

  // An `else` selected: its menu, the inspector and Delete take it with its rows and comments, not
  // the group.
  await page.evaluate(() => {
    const at = window.__umlaut.getText().indexOf('else no\n') + 'else no\n'.length;
    window.__umlaut.edit(at, at, "  ' why not\n");
  });
  const no = page.locator('.seq-row[data-type="group"][data-section="1"]');
  await no.click({ button: 'right' });
  await expect(menu(page).locator('.ctx-title')).toHaveText('else [no]');
  await expect(menu(page).locator('.ctx-item').last()).toHaveText('Delete else and 1 row⌫');
  await page.keyboard.press('Escape');
  await expect(inspector(page).getByRole('button', { name: 'Delete else and 1 row' })).toBeVisible();
  // Show in source selects the `else` line, not the group.
  await inspector(page).getByRole('button', { name: 'Show in source' }).click();
  await expect(activeLine(page)).toHaveText('else no');
  await no.click();
  // Alt+↑/↓ leave it where it is; G and the dock's Group write a group inside it, as M does.
  const withElse = await source(page);
  await page.keyboard.press('Alt+ArrowUp');
  await page.keyboard.press('Alt+ArrowDown');
  expect(await source(page)).toBe(withElse);
  for (const make of [() => page.keyboard.press('g'), () => dockButton(page, 'Group').click()]) {
    await make();
    await expect(field('Group label')).toBeFocused();
    await page.keyboard.press('Escape');
    await expectSource(page, "else no\n  ' why not\n  Bob -> Alice : sorry\n  alt\n  end\nend\n");
    await undo(page);
    await no.click();
  }
  await page.keyboard.press('Backspace');
  await expectSource(page, 'alt ok\n  Bob -> Carol : forward\nend\nCarol');
  await expectNotInSource(page, 'why not');
  await expect(groupHead(1)).toHaveAttribute('aria-selected', 'true');
  await undo(page);
  await expectSource(page, "else no\n  ' why not\n  Bob -> Alice : sorry\nend\n");
  await undo(page);
  await expectSource(page, 'else no\n  Bob -> Alice : sorry\nend\n');

  // The selected alt's + else adds a section, labelled over its band; a double-click on the band
  // edits it, and the inspector lists it.
  await groupHead(1).click();
  await page.getByRole('button', { name: '+ else' }).click();
  await expect(field('Else label')).toBeFocused();
  await page.keyboard.type('later');
  await page.keyboard.press('Enter');
  await expectSource(page, '  Bob -> Alice : sorry\nelse later\nend\n');
  await page.locator('.seq-row[data-type="group"][data-section="2"]').dblclick();
  await expect(field('Else label')).toHaveValue('later');
  await page.keyboard.type('never');
  await page.keyboard.press('Enter');
  await expectSource(page, '  Bob -> Alice : sorry\nelse never\nend\n');
  await expect(inspector(page).getByRole('textbox', { name: 'Else 2 label' })).toHaveValue('never');
  await inspector(page).getByRole('button', { name: 'Remove else 1, keep its rows' }).click();
  await expectSource(page, 'alt ok\n  Bob -> Carol : forward\n  Bob -> Alice : sorry\nelse never\nend\n');

  // A section selected, by its band or by the box of an empty one: Enter edits its label, and M
  // drafts the message last in it.
  const elseBand = page.locator('.seq-row[data-type="group"][data-section="1"]');
  await expect(page.locator('.seq-drop-zone')).toHaveCount(1);
  for (const pick of [elseBand, page.locator('.seq-drop-zone')]) {
    await pick.click();
    await page.keyboard.press('Enter');
    await expect(field('Else label')).toHaveValue('never');
    await page.keyboard.press('Escape');
    await page.keyboard.press('m');
    // Its field is under the `else` line.
    const [line, draft] = [(await elseBand.boundingBox())!, (await page.locator('.seq-draft').boundingBox())!];
    expect(draft.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
    await page.keyboard.type('why');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expectSource(page, 'else never\n  Alice -> Bob : why\nend\n');
    await undo(page);
  }
  // Relabelled, or its line picked in the source, it stays selected for M and the dock's Message.
  await elseBand.click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('nope');
  await page.keyboard.press('Enter');
  await expectSource(page, 'else nope\nend\n');
  await expect(elseBand).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('m');
  await page.keyboard.type('why');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectSource(page, 'else nope\n  Alice -> Bob : why\nend\n');
  await undo(page);
  await undo(page);
  await page.locator('.cm-line', { hasText: 'else never' }).click();
  await expect(elseBand).toHaveAttribute('aria-selected', 'true');
  await dockButton(page, 'Message').click();
  await page.keyboard.type('why');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectSource(page, 'else never\n  Alice -> Bob : why\nend\n');
  await undo(page);

  // Unwrapped from its menu: its rows stay, selected.
  await groupHead(0).click({ button: 'right' });
  await menu(page).getByText('Unwrap').click();
  await expectSource(page, 'participant Carol\n\nAlice -> Bob : hello\nnote right: first\nalt ok\n');
  await expect(await rowOf(page, 'hello')).toHaveAttribute('aria-selected', 'true');

  // An empty group from the gutter shows where rows go; one dropped there goes in.
  const done = (await (await rowOf(page, 'done')).boundingBox())!;
  const body = (await page.locator('.seq-body').boundingBox())!;
  await page.mouse.move(body.x + 12, done.y + done.height + 2);
  await page.locator('.seq-gutter').click();
  await menu(page).getByText('Group').click();
  await page.keyboard.press('Escape');
  await expectSource(page, 'Carol --> Alice : done\nalt\nend\n@enduml');
  // The emptied `else` has one too.
  const zone = page.locator('.seq-drop-zone').last();
  await expect(page.locator('.seq-drop-zone')).toHaveCount(2);
  await expect(zone).toHaveText('Drop rows here or press M');
  const from = await labelOf(page, 'done'), to = await center(zone);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, to.y, { steps: 10 });
  await expect(page.locator('.seq-scope')).toHaveText('Inside alt');
  await page.mouse.up();
  await expectSource(page, '\nalt\n  Carol --> Alice : done\nend\n@enduml');
  await expect(page.locator('.seq-drop-zone')).toHaveCount(1);
  for (let i = 0; i < 9; i++) await undo(page);
  expect(await source(page)).toBe(MOVES);

  // M in an empty `else` drafts from the message above it in the text: from its receiver, back.
  await page.evaluate((text) => window.__umlaut.setText(text), '@startuml\nAlice -> Bob : hello\nalt ok\n  Bob -> Carol : forward\nelse no\nend\n@enduml\n');
  await expect(page.locator('[data-message]')).toHaveCount(2);
  await elseBand.click();
  await expect(elseBand).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('m');
  await expect(page.getByRole('textbox', { name: 'New message label' })).toBeFocused();
  await page.keyboard.type('why');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectSource(page, 'else no\n  Carol -> Bob : why\nend\n');
});

// Versions of a diagram in the browser (src/VersionsPanel.tsx over src/browserLibrary.ts): release,
// list, restore, edit, duplicate and delete, what each version changed, how versions follow the
// diagram in the library, and comparing them on the canvas from the timeline (src/Timeline.tsx).
// The desktop host's side is in desktop.spec.ts.
import type { Locator, Page } from '@playwright/test';
import { CHECKOUT, HARBOR, expect, expectTabKeptIn, openSample, source, test, toasts } from './helpers';

const panel = (page: Page) => page.getByRole('dialog', { name: 'Versions' });
/** A version in the list, by tag (its name is the tag, then the label). */
const version = (page: Page, tag: string) => panel(page).getByRole('listitem', { name: new RegExp(`^${tag.replace('.', '\\.')}(,|$)`) });
const tags = (page: Page) => panel(page).locator('.version-tag');
const setText = (page: Page, text: string) => page.evaluate((t) => window.__umlaut.setText(t), text);
const EDITED = HARBOR.replace('class VesselService\n', 'class VesselService {\n+sail()\n}\n').replace('@enduml', 'class Lighthouse\n@enduml');
/** The line comparing the current text with the newest version. */
const current = (page: Page) => panel(page).getByRole('region', { name: 'Current text' });
/** The summary of what a version (or the current text) changed: a button when there is a list. */
const summary = (scope: Locator) => scope.locator('.changes-summary, .changes-toggle');
/** Opens the list of changes in `scope` from the keyboard and returns its lines. */
/** The sequence sample with a message added, one removed in a nested group and one relabelled. */
const SEQ_EDITED = CHECKOUT
  .replace('Checkout -> Order ** : new', 'Checkout -> Checkout : check fraud\nCheckout -> Order ** : new')
  .replace('    Workers --> Events : packed\n', '')
  .replace(': Thank you', ': Thanks');
const timeline = (page: Page) => page.getByRole('toolbar', { name: 'Timeline' });
/** A stop of the timeline, by tag: its name is the tag, then the label and the summary. */
const stop = (page: Page, tag: string) => timeline(page).getByRole('button', { name: new RegExp(`^${tag}(:|,|$)`) });
const compareLine = (page: Page) => page.getByRole('group', { name: 'Comparison' });
/** What the compare line says is compared, and what that changed (a button when there is a list). */
const compared = (page: Page) => compareLine(page).locator('.compare-what, .changes-summary, .changes-toggle');
const comparison = (page: Page) => page.locator('.compare-canvas');
/** The dots under a stop: one per kind of change since the stop before, or `none`. */
const kinds = (page: Page, tag: string) => stop(page, tag).locator('.timeline-kinds span');
/** Which of the changes marked is stepped to, as `2 / 3`. */
const count = (page: Page) => compareLine(page).locator('.compare-count');
/** The outline on the change stepped to. */
const focused = (page: Page) => comparison(page).locator('.change-focus');
/** Releases the text as it is, with the suggested tag, from the versions panel. */
async function release(page: Page) {
  await page.getByRole('button', { name: 'Versions' }).click();
  await panel(page).getByRole('button', { name: 'Release' }).click();
  await expect(toasts(page)).toContainText('Released');
  await page.keyboard.press('Escape');
}

async function changes(scope: Locator) {
  const toggle = scope.locator('.changes-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return scope.getByRole('list', { name: 'Changes' }).getByRole('listitem');
}

test('release, see what each version and the current text changed, compare one on the canvas with the dots under its stops, restore and undo, edit details, delete and duplicate a version', async ({ page }) => {
  await openSample(page);
  // One click and Enter: the tag is suggested.
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(panel(page).getByText('A version is a snapshot of this diagram')).toBeVisible();
  const tag = panel(page).getByRole('textbox', { name: 'Tag' });
  await expect(tag).toBeFocused();
  await expect(tag).toHaveValue('v1');
  await page.keyboard.press('Enter');
  await expect(toasts(page)).toHaveText('Released v1.');
  // The toast stands above the open dialog and its backdrop: it is what its centre shows.
  await expect.poll(() => toasts(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  })).toBe(true);
  await expect(tags(page)).toHaveText(['v1']);
  await expect(tag).toHaveValue('v2');
  await expect(tag).toBeFocused();
  // Its thumbnail draws the snapshot; the oldest has nothing to compare with.
  await expect(version(page, 'v1').locator('.thumb-box').first()).toBeVisible();
  await expect(summary(version(page, 'v1'))).toHaveText('First version');
  await expect(summary(current(page))).toHaveText('No changes');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Versions' })).toBeFocused();

  // A second one, of other text, with a label and notes; newest first.
  await setText(page, EDITED);
  await page.getByRole('button', { name: 'Versions' }).click();
  // What a release would contain.
  await expect(current(page)).toContainText('compared with v1');
  await expect(summary(current(page))).toHaveText('1 added, 1 changed');
  await expect(await changes(current(page))).toHaveText(['+VesselService: added member +sail()', '+Added class Lighthouse']);
  await panel(page).getByRole('textbox', { name: 'Label' }).fill('With a lighthouse');
  await panel(page).getByRole('textbox', { name: 'Notes' }).fill('Adds the lighthouse.');
  await panel(page).getByRole('button', { name: 'Release' }).click();
  await expect(tags(page)).toHaveText(['v2', 'v1']);
  await expect(version(page, 'v2')).toContainText('With a lighthouse');
  await expect(version(page, 'v2')).toContainText('Adds the lighthouse.');
  await expect(summary(version(page, 'v2'))).toHaveText('1 added, 1 changed');
  await expect(summary(version(page, 'v1'))).toHaveText('First version');
  await expect(summary(current(page))).toHaveText('No changes');

  // Compared on the canvas (class-compare.spec below has the marks).
  await panel(page).getByRole('button', { name: 'Compare v2 on canvas' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(stop(page, 'v2')).toHaveAttribute('aria-pressed', 'true');
  await expect(compared(page)).toHaveText(['v1 → v2', '1 added, 1 changed']);
  await expect(comparison(page).locator('[data-element="Lighthouse"]')).toBeVisible();
  // The dots under each stop: what it changed; a hollow one when the current text is the newest.
  await expect(kinds(page, 'v1')).toHaveCount(0);
  await expect(kinds(page, 'v2')).toHaveClass(['added', 'changed']);
  await expect(kinds(page, 'Current')).toHaveClass(['none']);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(timeline(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Versions' }).click();

  // Restore is one undoable edit; the versions stay as they were.
  await panel(page).getByRole('button', { name: 'Restore v1' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(toasts(page)).toHaveText('Restored v1. Undo brings back the text from before.');
  await expect.poll(() => source(page)).toBe(HARBOR);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => source(page)).toBe(EDITED);

  // Edit details: a taken tag is refused, Escape leaves the form only.
  await page.getByRole('button', { name: 'Versions' }).click();
  await panel(page).getByRole('button', { name: 'Edit details of v1' }).click();
  const editTag = version(page, 'v1').getByRole('textbox', { name: 'Tag' });
  await expect(editTag).toBeFocused();
  await editTag.fill('V2');
  await editTag.press('Enter');
  await expect(version(page, 'v1').getByRole('alert')).toHaveText('A version tagged V2 already exists.');
  await editTag.press('Escape');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Edit details of v1' })).toBeFocused();
  await panel(page).getByRole('button', { name: 'Edit details of v1' }).click();
  await editTag.fill('v1.0');
  await version(page, 'v1').getByRole('textbox', { name: 'Label' }).fill('First draft');
  await editTag.press('Enter');
  await expect(tags(page)).toHaveText(['v2', 'v1.0']);
  await expect(version(page, 'v1.0')).toContainText('First draft');

  // Delete asks first.
  await panel(page).getByRole('button', { name: 'Delete v2' }).click();
  await version(page, 'v2').getByRole('button', { name: 'Cancel' }).click();
  await expect(tags(page)).toHaveText(['v2', 'v1.0']);
  await panel(page).getByRole('button', { name: 'Delete v2' }).click();
  await version(page, 'v2').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(toasts(page)).toHaveText('Deleted v2.');
  await expect(tags(page)).toHaveText(['v1.0']);
  await expect(panel(page).getByRole('textbox', { name: 'Tag' })).toHaveValue('v2');
  // The current text is compared with the newest left.
  await expect(current(page)).toContainText('compared with v1.0');
  await expect(summary(current(page))).toHaveText('1 added, 1 changed');

  // Versions are kept: they are there after a reload.
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(tags(page)).toHaveText(['v1.0']);

  // Duplicate makes a new library diagram of the snapshot and opens it.
  await panel(page).getByRole('button', { name: 'Duplicate v1.0 as new diagram' }).click();
  await expect(page).toHaveURL(/#\/edit\/Harbor%20v1\.0\.puml$/);
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect.poll(() => source(page)).toBe(HARBOR);
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(panel(page).getByText('A version is a snapshot of this diagram')).toBeVisible();
});

/** A class diagram before and after: a package and its class removed, one added with its class,
 *  members added, removed (two alike) and changed, a class renamed (same place), one only moved, a
 *  relation added and one removed, a package left empty, and two packages one in the other and a
 *  class added without a place in a diagram whose boxes have theirs. */
const CLASSES_BEFORE = `@startuml
package legacy {
  class Old
}
package archive {
  class Gone
}
class Order {
  +id: int
  +total(): int
  -purge()
  -purge()
}
class Customer
class Cart
class Line
Customer --> Order
Cart --> Order : holds
' @pos legacy.Old 420 0
' @pos Order 0 0
' @pos Customer 420 240
' @pos Cart 0 240
' @pos Line 840 0
' @pos archive.Gone 0 420
@enduml
`;
const CLASSES_AFTER = `@startuml
package billing {
  class Invoice
}
package archive {
}
package shop {
  package cart {
    class Basket
  }
}
class Fresh
class Order {
  +id: long
  +total(): int
  +place()
}
class Client
class Cart
class Line
Client --> Order
Order --> Invoice
' @pos billing.Invoice 840 420
' @pos Order 0 0
' @pos Client 420 240
' @pos Cart 0 240
' @pos Line 840 120
@enduml
`;

test('compare a class diagram on the canvas: added, removed (where it was) and changed boxes, members, relations and packages marked, a class laid out off the saved ones, a move shown when stepped to, every change stepped to in reading order and from its line of the list, the words for a change on hover, Clean and Space without marks in the same view, identical versions unmarked, the step kept while a version comes and goes', async ({ page }) => {
  await openSample(page, CLASSES_BEFORE);
  await release(page);
  await setText(page, CLASSES_AFTER);
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(compared(page)).toHaveText(['v1 → Current', '7 added, 2 changed, 4 removed, 1 moved']);
  await expect(compareLine(page).getByText('Changes are listed in Versions')).toHaveCount(0);

  const box = (id: string) => comparison(page).locator(`[data-element="${id}"]`);
  const mark = (selector: string) => comparison(page).locator(selector).getAttribute('data-change');
  for (const [selector, status] of [
    ['[data-element="billing.Invoice"]', 'added'], ['[data-package="billing"]', 'added'], ['[data-change-id="l:a:1"]', 'added'],
    ['[data-element="legacy.Old"]', 'removed'], ['[data-package="legacy"]', 'removed'], ['[data-change-id="l:b:1"]', 'removed'],
    ['[data-element="Order"]', 'changed'], ['[data-element="Client"]', 'changed'], ['[data-element="Line"]', 'moved'],
    // A frame for two packages, one in the other, both added.
    ['[data-package="shop.cart"]', 'added'],
  ]) expect(await mark(selector), selector).toBe(status);
  // Unchanged things are not marked.
  await expect(box('Cart')).not.toHaveAttribute('data-change');
  // Marked relations have a badge; a removed one keeps its solid line, faded.
  for (const key of ['a:1', 'b:1']) await expect(comparison(page).locator(`[data-words="l:${key}"] .change-badge`)).toHaveCount(1);
  await expect(comparison(page).locator('[data-relation="b:1"]')).not.toHaveAttribute('stroke-dasharray');
  await expect(comparison(page).locator('[data-change-id="l:b:1"]')).toHaveAttribute('opacity', '0.7');
  // The removed box is drawn where it was: above the renamed one, saved at the same x.
  const [old, client] = [(await box('legacy.Old').boundingBox())!, (await box('Client').boundingBox())!];
  expect(Math.abs(old.x - client.x)).toBeLessThan(2);
  expect(old.y).toBeLessThan(client.y);
  // The classes without a saved place are laid out clear of the boxes that have one.
  const outlines = await comparison(page).locator('[data-element] [data-outline]').evaluateAll((rs) => rs.map((r) => {
    const b = r.getBoundingClientRect();
    return { id: r.closest('[data-element]')!.getAttribute('data-element'), x: b.x, y: b.y, right: b.right, bottom: b.bottom };
  }));
  for (const fresh of outlines.filter((o) => o.id === 'Fresh' || o.id === 'shop.cart.Basket')) {
    for (const o of outlines.filter((o) => o !== fresh)) {
      expect(fresh.x >= o.right || o.x >= fresh.right || fresh.y >= o.bottom || o.y >= fresh.bottom, `${fresh.id} over ${o.id}`).toBe(true);
    }
  }
  // The renamed box shows its old name struck through; members are marked in place.
  await expect(box('Client').locator('[data-old-name]')).toHaveText('Customer');
  const members = box('Order').locator('[data-member-change]');
  await expect(members).toHaveText(['+id: long~', '-purge()−', '-purge()−', '+place()+']);
  expect(await members.evaluateAll((ms) => ms.map((m) => m.getAttribute('data-member-change')))).toEqual(['changed', 'removed', 'removed', 'added']);
  // Hovering a member says what changed about it, until the drawing changes (Space held).
  const tip = comparison(page).getByRole('list', { name: 'What changed' });
  await comparison(page).click({ position: { x: 5, y: 5 } });
  await members.first().hover();
  await expect(tip).toHaveText('~Order: changed member +id: int to +id: long');
  await page.keyboard.down('Space');
  await expect(tip).toHaveCount(0);
  await page.keyboard.up('Space');
  // Where the moved box was shows only when it is stepped to.
  const trail = comparison(page).locator('.move-trail');
  await expect(trail).toHaveCSS('opacity', '0');

  // The stepper goes through packages, boxes in reading order, then relations; the frame of two
  // packages once for each.
  const order = [
    'k:legacy', 'k:shop.cart', 'k:shop.cart', 'k:billing', 'e:Fresh', 'e:Order', 'e:legacy.Old', 'e:Line', 'e:shop.cart.Basket', 'e:Client',
    'e:archive.Gone', 'e:billing.Invoice', 'l:b:1', 'l:a:1',
  ];
  for (const [k, id] of order.entries()) {
    await page.keyboard.press('n');
    await expect(count(page)).toHaveText(`${k + 1} / ${order.length}`);
    await expect(focused(page)).toHaveAttribute('data-focus', id);
    if (id === 'e:Line') await expect(trail).toHaveCSS('opacity', '1');
  }
  // Every line of the list steps to its change, the second of two alike too.
  await compareLine(page).locator('.changes-toggle').click();
  const picks = compareLine(page).getByRole('list', { name: 'Changes' }).getByRole('button');
  const lines = await picks.allTextContents();
  expect(lines.length).toBeGreaterThan(order.length);
  /** The step a line of the list is, by what it names. */
  const stepOf = (line: string) => {
    const pkg = line.match(/ package (\S+)$/)?.[1];
    if (pkg) return pkg === 'shop' ? order.indexOf('k:shop.cart') : order.lastIndexOf(`k:${pkg}`);
    if (line.includes(' relation ')) return order.indexOf(line.includes('Invoice') ? 'l:a:1' : 'l:b:1');
    const name = line.match(/^Renamed \w+ to (\w+)/)?.[1] ?? line.match(/^(\w+):/)?.[1] ?? line.match(/ (\w+)( on the canvas)?$/)![1];
    return order.findIndex((id) => id === `e:${name}` || id.endsWith(`.${name}`));
  };
  for (const [k, line] of lines.entries()) {
    await page.keyboard.press('n');
    await picks.nth(k).click();
    await expect(count(page), line).toHaveText(`${stepOf(line) + 1} / ${order.length}`);
  }
  await picks.getByText('Renamed Customer to Client').click();
  await expect(focused(page)).toHaveAttribute('data-focus', 'e:Client');

  // Clean, and Space held, show the after side without marks or what was removed, in the same
  // view: the package left empty too.
  const view = async () => [await comparison(page).locator('svg').first().getAttribute('viewBox'), await box('Cart').locator('[data-outline]').boundingBox()];
  const changes = await view();
  await expect(box('archive.Gone')).toHaveCount(1);
  await page.getByRole('radio', { name: 'Clean' }).click();
  await expect(box('Order')).toBeVisible();
  await expect(comparison(page).locator('[data-change]')).toHaveCount(0);
  await expect(box('legacy.Old')).toHaveCount(0);
  await expect(comparison(page).locator('[data-package="archive"]')).toBeVisible();
  expect(await view()).toEqual(changes);
  await page.getByRole('radio', { name: 'Changes' }).click();
  await comparison(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.down('Space');
  await expect(comparison(page).locator('[data-change]')).toHaveCount(0);
  expect(await view()).toEqual(changes);
  await page.keyboard.up('Space');
  await expect(box('legacy.Old')).toHaveAttribute('data-change', 'removed');

  // The current text released as it is: identical to it, nothing is marked, dimmed or stepped.
  await page.getByRole('button', { name: 'Versions' }).click();
  await panel(page).getByRole('button', { name: 'Release' }).click();
  await expect(tags(page)).toHaveText(['v2', 'v1']);
  await panel(page).getByRole('button', { name: 'Close versions' }).click();
  await expect(compared(page)).toHaveText(['v2 → Current', 'No changes']);
  await expect(comparison(page).locator('[data-change], [style*="opacity"]')).toHaveCount(0);
  await expect(compareLine(page).locator('.compare-steps, .compare-toggle')).toHaveCount(0);
  // Deleted again, the comparison before it comes back at the change it was stepped to.
  await page.getByRole('button', { name: 'Versions' }).click();
  await panel(page).getByRole('button', { name: 'Delete v2' }).click();
  await version(page, 'v2').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(tags(page)).toHaveText(['v1']);
  await panel(page).getByRole('button', { name: 'Close versions' }).click();
  await expect(compared(page)).toHaveText(['v1 → Current', '7 added, 2 changed, 4 removed, 1 moved']);
  await expect(count(page)).toHaveText(`${order.indexOf('e:Client') + 1} / ${order.length}`);
});

test('the library shows the latest tag of a diagram with versions, which follow it through renames, moves and deletion', async ({ page }) => {
  await openSample(page);
  await page.getByRole('button', { name: 'Versions' }).click();
  for (const t of ['v1', 'v2']) {
    await expect(panel(page).getByRole('textbox', { name: 'Tag' })).toHaveValue(t);
    await panel(page).getByRole('button', { name: 'Release' }).click();
    await expect(tags(page).first()).toHaveText(t);
  }
  await page.keyboard.press('Escape');

  // Renamed from the toolbar.
  await page.locator('.doc-name').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Port');
  await page.keyboard.press('Enter');
  await expect(page.locator('.doc-name')).toHaveText('Port.puml');
  await page.getByRole('button', { name: 'Library' }).click();
  const badge = (name: string) => page.locator('.card', { hasText: name }).locator('.version-badge');
  await expect(badge('Port')).toHaveText('v2');
  await expect(badge('Vertical farm')).toHaveCount(0);
  // The list view shows it too.
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('row', { name: /Port/ }).locator('.version-badge')).toHaveText('v2');
  await page.getByRole('button', { name: 'Grid', exact: true }).click();

  // Moved into a folder from the library.
  await page.getByRole('button', { name: 'More actions for Port' }).click();
  await page.getByText('Move to…').click();
  await page.getByRole('combobox', { name: 'Folder' }).selectOption('Examples');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(badge('Port')).toHaveText('v2');
  await page.getByRole('button', { name: 'Open Port' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(tags(page)).toHaveText(['v2', 'v1']);
  await page.keyboard.press('Escape');

  // Deleted with the diagram: a new one of the same name starts without versions.
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'More actions for Port' }).click();
  await page.getByText('Delete…').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'More actions for Vertical farm' }).click();
  await page.getByText('Rename…').click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Port');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(page.locator('.card-name', { hasText: 'Port' })).toBeVisible();
  await expect(page.locator('.version-badge')).toHaveCount(0);
});

test('a sequence diagram has versions too, with what each changed; the palette releases one and shows them; Tab and Shift+Tab keep the focus in the palette and the panel', async ({ page }) => {
  await openSample(page, CHECKOUT);
  await page.keyboard.press('ControlOrMeta+k');
  await expectTabKeptIn(page.getByRole('dialog', { name: 'Command palette' }));
  await page.keyboard.type('Release version');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('textbox', { name: 'Tag' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tags(page)).toHaveText(['v1']);
  await expect(version(page, 'v1').locator('.thumb [data-participant]').first()).toBeVisible();
  // Single-key shortcuts stay with the panel: P does not add a participant.
  const participants = await page.evaluate(() => window.__umlaut.sequence()!.participants.length);
  await panel(page).getByRole('button', { name: 'Restore v1' }).focus();
  await page.keyboard.press('p');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__umlaut.sequence()!.participants.length)).toBe(participants);

  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Show versions');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('button', { name: 'Restore v1' })).toBeFocused();
  await expect(summary(current(page))).toHaveText('No changes');
  await expectTabKeptIn(panel(page));
  await page.keyboard.press('Escape');

  // A message added, one removed in a nested group, one relabelled; `autonumber` renumbers the
  // ones below the new one, which is not a change.
  await setText(page, CHECKOUT
    .replace('Checkout -> Order ** : new', 'Checkout -> Checkout : check fraud\nCheckout -> Order ** : new')
    .replace('    Workers --> Events : packed\n', '')
    .replace(': Thank you', ': Thanks'));
  await page.getByRole('button', { name: 'Versions' }).click();
  const lines = [
    '+Added message Checkout -> Checkout : check fraud',
    '−Removed message Workers --> Events : packed',
    '~Changed message Shop --> Customer : Thanks (label Thank you → Thanks)',
  ];
  await expect(summary(current(page))).toHaveText('1 added, 1 changed, 1 removed');
  await expect(await changes(current(page))).toHaveText(lines);
  await panel(page).getByRole('button', { name: 'Release' }).click();
  await expect(tags(page)).toHaveText(['v2', 'v1']);
  await expect(summary(version(page, 'v2'))).toHaveText('1 added, 1 changed, 1 removed');
  await expect(await changes(version(page, 'v2'))).toHaveText(lines);
});

test('compare a sequence diagram on the canvas: it opens on the latest change, hover previews, a click pins, Shift-click compares a range, every change marked in place and in view, the dots under each stop, the list of changes, Next, Previous and a line of the list stepping to a change, Clean and holding Space to peek at it, versions released meanwhile, Restore with its undo', async ({ page }) => {
  await openSample(page, CHECKOUT);
  await release(page);
  await setText(page, SEQ_EDITED);
  await release(page);
  const now = SEQ_EDITED
    .replace('else payment declined', 'else payment refused')
    .replace('@enduml', 'participant Bank\nCheckout -> Bank : charge\n@enduml');
  await setText(page, now);

  // The timeline replaces the dock: the versions oldest first, then the current text, which is
  // pinned: it differs from the newest version.
  await page.getByRole('button', { name: 'Compare' }).click();
  await expect(page.getByRole('toolbar', { name: 'Create' })).toHaveCount(0);
  await expect(timeline(page).getByRole('button')).toHaveText(['v1', 'v2', 'Current']);
  await expect(stop(page, 'v2')).toHaveAccessibleName('v2: 1 added, 1 changed, 1 removed');
  await expect(stop(page, 'Current')).toHaveAccessibleName('Current: 2 added, 1 changed');
  await expect(stop(page, 'Current')).toHaveAttribute('aria-pressed', 'true');
  await expect(compared(page)).toHaveText(['v2 → Current', '2 added, 1 changed']);
  await expect(page.getByText('Comparing v2 → Current · 2 added, 1 changed')).toBeAttached();
  // An `else` line whose label changed is marked.
  await expect(comparison(page).locator('[data-section-change="changed"]')).toBeVisible();
  // The dots under each stop: the kinds of change since the stop before.
  await expect(kinds(page, 'v1')).toHaveCount(0);
  await expect(kinds(page, 'v2')).toHaveClass(['added', 'removed', 'changed']);
  await expect(kinds(page, 'Current')).toHaveClass(['added', 'changed']);

  // Hovering a stop previews what it changed; leaving the bar shows the pinned pair again.
  await stop(page, 'v2').hover();
  await expect(compareLine(page).getByText('Preview')).toBeVisible();
  await expect(compared(page)).toHaveText(['v1 → v2', '1 added, 1 changed, 1 removed']);
  await expect(page.locator('.timeline-tip')).toContainText('v2');
  await page.mouse.move(400, 300);
  await expect(compareLine(page).getByText('Preview')).toHaveCount(0);
  await expect(compared(page)).toHaveText(['v2 → Current', '2 added, 1 changed']);

  // A click pins it. Added, removed (in its place) and changed rows are marked; unchanged rows too.
  await stop(page, 'v2').click();
  await page.mouse.move(400, 300);
  await expect(page.getByText('Comparing v1 → v2 · 1 added, 1 changed, 1 removed')).toBeAttached();
  const row = (change: string) => comparison(page).locator(`[data-change="${change}"]`);
  await expect(row('added')).toHaveCount(1);
  await expect(row('added')).toContainText('check fraud');
  await expect(row('removed')).toHaveCount(1);
  await expect(row('removed')).toContainText('packed');
  await expect(row('changed').locator('tspan[data-old]')).toHaveText('Thank you');
  await expect(row('changed')).toContainText('Thanks');
  await expect(row('unchanged').first()).toBeVisible();
  const y = async (label: RegExp) => (await comparison(page).locator('[data-message]', { hasText: label }).boundingBox())!.y;
  const [pack, packed, discard] = [await y(/\bpack$/), await y(/packed$/), await y(/discard$/)];
  expect(packed).toBeGreaterThan(pack);
  expect(packed).toBeLessThan(discard);
  // Hovering a changed row says what changed.
  // (Clear of the timeline and its line over the bottom of the canvas.)
  await row('changed').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const changed = (await row('changed').boundingBox())!;
  await page.mouse.move(changed.x + changed.width / 2, changed.y + changed.height / 2);
  await expect(comparison(page).getByRole('list', { name: 'What changed' })).toHaveText('~Changed message Shop --> Customer : Thanks (label Thank you → Thanks)');
  // The summary lists every change.
  await compareLine(page).getByRole('button', { name: '1 added, 1 changed, 1 removed' }).click();
  await expect(compareLine(page).getByRole('list', { name: 'Changes' }).getByRole('listitem')).toHaveCount(3);

  // Next and Previous (N, Shift+N) step through the changes in drawing order, each outlined in view;
  // a line of the summary goes to its change.
  await expect(count(page)).toHaveText('– / 3');
  await compareLine(page).getByRole('button', { name: 'Next change' }).click();
  await expect(count(page)).toHaveText('1 / 3');
  await expect(focused(page)).toHaveAttribute('data-focus', /^r:/);
  const first = await focused(page).getAttribute('data-focus');
  await page.keyboard.press('n');
  await expect(count(page)).toHaveText('2 / 3');
  await expect(focused(page)).not.toHaveAttribute('data-focus', first!);
  await page.keyboard.press('Shift+N');
  await expect(count(page)).toHaveText('1 / 3');
  await expect(focused(page)).toHaveAttribute('data-focus', first!);
  await compareLine(page).getByRole('button', { name: /^Changed message Shop --> Customer/ }).click();
  await expect(count(page)).toHaveText('3 / 3');
  await expect(focused(page)).toBeInViewport();
  const outline = (await focused(page).boundingBox())!, thanks = (await row('changed').boundingBox())!;
  expect(outline.y).toBeLessThanOrEqual(thanks.y);
  expect(outline.y + outline.height).toBeGreaterThanOrEqual(thanks.y + thanks.height);

  // Clean draws the after side without marks.
  await page.getByRole('radio', { name: 'Clean' }).click();
  await expect(comparison(page).locator('[data-message]').first()).toBeVisible();
  await expect(comparison(page).locator('[data-change]')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Changes' }).click();
  await expect(row('removed')).toHaveCount(1);
  // Holding Space (outside a button) peeks at Clean, as the toggle's tooltip says.
  await expect(page.getByRole('radiogroup', { name: 'Show' })).toHaveAttribute('title', 'Hold Space to peek at Clean');
  await page.getByRole('radio', { name: 'Changes' }).focus();
  await page.keyboard.down('Space');
  await expect(row('removed')).toHaveCount(1);
  await page.keyboard.up('Space');
  await comparison(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.down('Space');
  await expect(comparison(page).locator('[data-change]')).toHaveCount(0);
  await page.keyboard.up('Space');
  await expect(row('removed')).toHaveCount(1);

  // The first version alone marks nothing; Shift-click compares the range from it, fitted so that
  // every participant is in view, the one added included.
  await stop(page, 'v1').click();
  await expect(compared(page)).toHaveText(['v1', 'First version']);
  await expect(comparison(page).locator('[data-change]')).toHaveCount(0);
  await stop(page, 'Current').click({ modifiers: ['Shift'] });
  await page.mouse.move(400, 300);
  await expect(compared(page)).toHaveText(['v1 → Current', '3 added, 2 changed, 1 removed']);
  await expect(comparison(page).locator('[data-participant="Bank"][data-change="added"]')).toBeInViewport({ ratio: 1 });
  const view = (await comparison(page).boundingBox())!;
  for (const head of await comparison(page).locator('[data-participant]').all()) {
    const b = (await head.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(view.x);
    expect(b.x + b.width).toBeLessThanOrEqual(view.x + view.width);
  }
  for (const tag of ['v1', 'v2', 'Current']) await expect(stop(page, tag)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^Restore/ })).toHaveCount(0);

  // A version released from the panel meanwhile joins the timeline; the panel's Compare pins one.
  await page.getByRole('button', { name: 'Versions' }).click();
  await panel(page).getByRole('button', { name: 'Release' }).click();
  await expect(tags(page)).toHaveText(['v3', 'v2', 'v1']);
  await panel(page).getByRole('button', { name: 'Compare v2 on canvas' }).click();
  await expect(timeline(page).getByRole('button')).toHaveText(['v1', 'v2', 'v3', 'Current']);
  await expect(compared(page)).toHaveText(['v1 → v2', '1 added, 1 changed, 1 removed']);

  // Restore brings back the after side as one undoable edit and leaves compare mode.
  await page.getByRole('button', { name: 'Restore v2' }).click();
  await expect(timeline(page)).toHaveCount(0);
  await expect(toasts(page)).toHaveText('Restored v2. Undo brings back the text from before.');
  await expect.poll(() => source(page)).toBe(SEQ_EDITED);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => source(page)).toBe(now);
});

test('compare mode from the keyboard: arrows pin, Shift extends, the canvas and source stay read only, Escape leaves all as it was and the keyboard on Compare', async ({ page }) => {
  await openSample(page, CHECKOUT);
  await release(page);
  await setText(page, SEQ_EDITED);
  await release(page);
  await setText(page, CHECKOUT);
  await page.keyboard.press('ControlOrMeta+k');
  await page.keyboard.type('Compare versions');
  await page.keyboard.press('Enter');

  await expect(stop(page, 'Current')).toBeFocused();
  await expect(compared(page)).toHaveText(['v2 → Current', '1 added, 1 changed, 1 removed']);
  await page.keyboard.press('ArrowLeft');
  await expect(stop(page, 'v2')).toBeFocused();
  await expect(stop(page, 'v2')).toHaveAttribute('aria-pressed', 'true');
  await expect(compared(page)).toHaveText(['v1 → v2', '1 added, 1 changed, 1 removed']);
  await page.keyboard.press('Home');
  await expect(compared(page)).toHaveText(['v1', 'First version']);
  await page.keyboard.press('End');
  await expect(stop(page, 'v1')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(stop(page, 'v1')).toBeFocused();
  await expect(compared(page)).toHaveText(['v1 → Current', 'No changes']);
  await expect(stop(page, 'v1')).toHaveAttribute('aria-pressed', 'true');

  // Nothing edits the diagram meanwhile: not the canvas's keys, the source, nor undo.
  const participants = await page.evaluate(() => window.__umlaut.sequence()!.participants.length);
  await page.keyboard.press('p');
  await page.locator('.cm-content').click();
  await page.keyboard.type('x');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(page.getByText('The current text, read only while comparing versions')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Format' })).toBeDisabled();
  expect(await source(page)).toBe(CHECKOUT);
  expect(await page.evaluate(() => window.__umlaut.sequence()!.participants.length)).toBe(participants);

  // Escape leaves compare mode: the dock is back, the text and its history as they were.
  await page.keyboard.press('Escape');
  await expect(timeline(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compare' })).toBeFocused();
  await expect(page.getByRole('toolbar', { name: 'Create' })).toBeVisible();
  expect(await source(page)).toBe(CHECKOUT);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => source(page)).toBe(SEQ_EDITED);
});

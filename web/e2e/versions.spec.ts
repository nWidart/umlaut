// Versions of a diagram in the browser (src/VersionsPanel.tsx over src/browserLibrary.ts): release,
// list, restore, edit, duplicate and delete, what each version changed, and how versions follow the
// diagram in the library.
// The desktop host's side is in desktop.spec.ts.
import type { Locator, Page } from '@playwright/test';
import { CHECKOUT, HARBOR, expect, openSample, source, test } from './helpers';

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
async function changes(scope: Locator) {
  const toggle = scope.locator('.changes-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.focus();
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  return scope.getByRole('list', { name: 'Changes' }).getByRole('listitem');
}

test('release, see what each version and the current text changed, restore and undo, edit details, delete and duplicate a version', async ({ page }) => {
  await openSample(page);
  // One click and Enter: the tag is suggested.
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(panel(page).getByText('A version is a snapshot of this diagram')).toBeVisible();
  const tag = panel(page).getByRole('textbox', { name: 'Tag' });
  await expect(tag).toBeFocused();
  await expect(tag).toHaveValue('v1');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByRole('status')).toHaveText('Released v1.');
  await expect(tags(page)).toHaveText(['v1']);
  await expect(tag).toHaveValue('v2');
  await expect(tag).toBeFocused();
  // Its thumbnail draws the snapshot; the oldest has nothing to compare with.
  await expect(version(page, 'v1').locator('.thumb-box').first()).toBeVisible();
  await expect(summary(version(page, 'v1'))).toHaveText('First version');
  await expect(summary(current(page))).toHaveText('No changes');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);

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

  // Restore is one undoable edit; the versions stay as they were.
  await panel(page).getByRole('button', { name: 'Restore v1' }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Restored v1. Undo brings back the text from before.');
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
  await expect(panel(page).getByRole('status')).toHaveText('Deleted v2.');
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

test('a sequence diagram has versions too, with what each changed; the palette releases one and shows them', async ({ page }) => {
  await openSample(page, CHECKOUT);
  await page.keyboard.press('ControlOrMeta+k');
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

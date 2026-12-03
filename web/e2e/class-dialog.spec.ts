import { dialog, emptyCanvas, expect, expectNotInSource, expectSource, node, open, openClassEditor, P, source, test } from './helpers';

test('creates a class with members from an empty spot', async ({ page }) => {
  await open(page);
  const before = await source(page);
  const at = await emptyCanvas(page);
  await page.mouse.dblclick(at.x, at.y);
  const d = dialog(page);
  await expect(d.getByLabel('Name', { exact: true })).toBeFocused();
  await page.keyboard.type('VoyageExporter');
  await d.getByRole('combobox', { name: 'Kind', exact: true }).click();
  await d.getByRole('option', { name: 'Interface' }).click();
  await d.getByRole('button', { name: '+ Add member' }).click();
  await page.keyboard.type('+export(id: Long): Manifest');
  await page.keyboard.press('Enter'); // next member line
  await page.keyboard.type('+count(): int');
  await d.getByRole('button', { name: 'Create' }).click();
  await expect(d).toHaveCount(0);
  await expectSource(page, 'interface VoyageExporter {\n    +export(id: Long): Manifest\n    +count(): int\n}\n');
  await expect(node(page, 'VoyageExporter')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z'); // creation is one undo step
  await expect.poll(() => source(page)).toBe(before);
});

test('shows only essential fields until more are asked for', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.entity.Vessel`);
  const d = dialog(page);
  await expect(d.getByLabel('Name', { exact: true })).toBeVisible();
  await expect(d.getByLabel('Type parameters', { exact: true })).toHaveCount(0);
  await expect(d.getByLabel('Extends', { exact: true })).toHaveCount(0);
  await d.getByRole('button', { name: '+ Type parameters' }).click();
  await expect(d.getByLabel('Type parameters', { exact: true })).toBeFocused();
  await expect(d.getByRole('button', { name: '+ Type parameters' })).toHaveCount(0);
  await d.getByRole('button', { name: 'Remove type parameters' }).click();
  await expect(d.getByLabel('Type parameters', { exact: true })).toHaveCount(0);
});

test('fields with a value are shown from the start', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.repository.CrateRepository`);
  await expect(dialog(page).getByLabel('Type parameters', { exact: true })).toHaveValue('Crate');
});

test('offers to create a missing type named in the type parameters', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.repository.CrateRepository`);
  const d = dialog(page);
  await d.getByLabel('Type parameters', { exact: true }).fill('Crate, Voyage');
  // Type-parameter mentions do not block saving, so they start collapsed.
  await d.locator('.refs-quiet summary').click();
  const missing = d.locator('.ref.missing', { hasText: 'Voyage' });
  await expect(missing).toBeVisible();
  await missing.getByRole('checkbox').check();
  await d.getByLabel('Kind of Voyage').selectOption('entity');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, 'class CrateRepository<Crate, Voyage>', '            entity Voyage\n');
  await expect(node(page, `${P}.repository.Voyage`)).toBeVisible();
});

test('validates the name before saving', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.repository.CrateRepository`);
  const d = dialog(page);
  const save = d.getByRole('button', { name: 'Save' });
  await d.getByLabel('Name', { exact: true }).fill('1bad');
  await expect(d.locator('.field-error')).toBeVisible();
  await expect(save).toBeDisabled();
  await d.getByLabel('Name', { exact: true }).fill('PalletRepository');
  await expect(d.getByRole('alert')).toContainText('already exists');
  await expect(save).toBeDisabled();
  await d.getByLabel('Name', { exact: true }).fill('CrateStore');
  await expect(save).toBeEnabled();
});

test('moves and renames a class in one save', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.entity.Vessel`);
  const d = dialog(page);
  await d.getByRole('button', { name: 'change' }).click();
  await expect(d.getByLabel('Package', { exact: true })).toBeFocused();
  await d.getByLabel('Package', { exact: true }).selectOption(`${P}.repository`);
  await d.getByLabel('Name', { exact: true }).fill('Identity');
  await d.getByRole('button', { name: 'Save' }).click();
  await expect(d).toHaveCount(0);
  await expectSource(page, 'package "repository" {\n            entity Identity\n', 'VesselRepository *- Identity\n');
  await expect(node(page, `${P}.repository.Identity`)).toBeVisible();
  await expect(page.locator('.toast')).toHaveCount(0);
});

test('edits extends and implements, creating a missing interface', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.entity.Vessel`);
  const d = dialog(page);
  await d.getByRole('button', { name: '+ Implements' }).click();
  await page.keyboard.type('Shipment');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Auditable');
  await page.keyboard.press('Enter');
  await expect(d.getByRole('alert')).toContainText('Auditable is not in the diagram');
  const missing = d.locator('.ref.missing', { hasText: 'Auditable' });
  await missing.getByRole('checkbox').check();
  await expect(d.getByLabel('Kind of Auditable')).toHaveValue('interface');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, 'entity Vessel implements Shipment, Auditable\n', 'interface Auditable\n');
});

test('member keyboard: Enter adds, Backspace on an empty line removes, Alt+arrows reorder', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.gateway.TerminalBerthService`);
  const d = dialog(page);
  const rows = d.locator('.members input');
  await rows.first().click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('-cache: Map');
  await expect(rows).toHaveCount(2);
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rows.first()).toHaveValue('-cache: Map');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Backspace');
  await expect(rows).toHaveCount(2);
  await d.locator('.members .vis').first().click();
  await expect(rows.first()).toHaveValue('#cache: Map');
  await d.getByRole('button', { name: 'Save' }).click();
  await expectSource(page, 'class TerminalBerthService {\n                #cache: Map\n                +getBerthWithCrates(berthNumber): Future<Berth>\n            }');
});

test('library types are mentioned quietly and do not block saving', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.gateway.TerminalManifestService`);
  const quiet = dialog(page).locator('.refs-quiet');
  await expect(quiet).toContainText('2 types not in the diagram: Future, Manifest');
  await expect(quiet).not.toHaveAttribute('open', '');
});

test('closing with unsaved changes asks first', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.entity.Vessel`);
  const d = dialog(page);
  await d.getByLabel('Name', { exact: true }).fill('Changed');
  await page.keyboard.press('Escape');
  await expect(d.getByText('Discard your changes?')).toBeVisible();
  await d.getByRole('button', { name: 'Keep editing' }).click();
  await expect(d.getByLabel('Name', { exact: true })).toHaveValue('Changed');
  await d.getByRole('button', { name: 'Cancel' }).click();
  await d.getByRole('button', { name: 'Discard' }).click();
  await expect(d).toHaveCount(0);
  await expectNotInSource(page, 'Changed');
});

test('Enter on a selected class opens its editor', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Crate`).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog[open] h1')).toHaveText('Edit Crate');
});

test('remove buttons are named icons, and dialogs blur what is behind them', async ({ page }) => {
  await open(page);
  await openClassEditor(page, `${P}.entity.Vessel`);
  const d = dialog(page);
  await expect(d.getByRole('button', { name: 'Remove member 1' })).toHaveCount(0); // Vessel has no members
  await d.getByRole('button', { name: '+ Add member' }).click();
  await page.keyboard.type('+name: String');
  const remove = d.getByRole('button', { name: 'Remove member 1' });
  await expect(remove.locator('svg')).toHaveCount(1);
  await expect(remove).toHaveText('');
  expect(await d.evaluate((e) => getComputedStyle(e, '::backdrop').backdropFilter)).toBe('blur(4px)');
  await d.getByRole('button', { name: '+ Type parameters' }).click();
  await expect(d.getByRole('button', { name: 'Remove type parameters' })).toHaveText('');
  await remove.click();
  await expect(d.getByRole('button', { name: 'Remove member 1' })).toHaveCount(0);
});

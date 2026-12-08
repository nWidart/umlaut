import { emptyCanvas, expect, nameNew, expectNotInSource, expectSource, header, inlineName, inspectClass, inspector, node, open, P, source, test } from './helpers';
import type { Page } from '@playwright/test';

/** Selects a class by a click beside its name; the inspector shows it. */
async function select(page: Page, id: string) {
  const h = await header(page, id);
  await page.mouse.click(h.x, h.y);
  await expect(node(page, id)).toHaveClass(/selected/);
}

test('a class named on its node gets its kind and members in the inspector, one undo step each', async ({ page }) => {
  await open(page);
  const before = await source(page);
  const at = await emptyCanvas(page);
  await page.mouse.dblclick(at.x, at.y);
  await nameNew(page, 'VoyageExporter');
  await expectSource(page, 'class VoyageExporter\n');
  const ins = inspector(page);
  await ins.getByRole('combobox', { name: 'Kind: Class', exact: true }).click();
  await page.getByRole('option', { name: 'Interface' }).click();
  await expect(ins.getByRole('combobox', { name: 'Kind: Interface', exact: true })).toBeVisible();
  await ins.getByLabel('New member').click();
  await page.keyboard.type('+export(id: Long): Manifest');
  await page.keyboard.press('Enter'); // written; the field empties for the next one
  await page.keyboard.type('+count(): int');
  await page.keyboard.press('Enter');
  await expectSource(page, 'interface VoyageExporter {\n    +export(id: Long): Manifest\n    +count(): int\n}\n');
  await expect(node(page, 'VoyageExporter')).toBeVisible();
  // ⌘Z in a field without a change of its own undoes the diagram, one edit at a time.
  for (const step of ['interface VoyageExporter {\n    +export(id: Long): Manifest\n}\n', 'interface VoyageExporter\n', 'class VoyageExporter\n']) {
    await page.keyboard.press('ControlOrMeta+z');
    await expectSource(page, step);
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).toBe(before);
});

test('shows only essential fields until more are asked for', async ({ page }) => {
  await open(page);
  await select(page, `${P}.entity.Vessel`);
  const ins = inspector(page);
  await expect(ins.getByLabel('Name', { exact: true })).toHaveValue('Vessel');
  await expect(ins.getByLabel('Type parameters', { exact: true })).toHaveCount(0);
  await expect(ins.getByLabel('Extends', { exact: true })).toHaveCount(0);
  await ins.getByRole('button', { name: '+ Type parameters' }).click();
  await expect(ins.getByLabel('Type parameters', { exact: true })).toBeFocused();
  await expect(ins.getByRole('button', { name: '+ Type parameters' })).toHaveCount(0);
  await ins.getByRole('button', { name: 'Remove type parameters' }).click();
  await expect(ins.getByLabel('Type parameters', { exact: true })).toHaveCount(0);
});

test('fields with a value are shown from the start', async ({ page }) => {
  await open(page);
  await select(page, `${P}.repository.CrateRepository`);
  await expect(inspector(page).getByLabel('Type parameters', { exact: true })).toHaveValue('Crate');
});

test('offers to create a missing type named in the type parameters', async ({ page }) => {
  await open(page);
  await select(page, `${P}.repository.CrateRepository`);
  const ins = inspector(page);
  await ins.getByLabel('Type parameters', { exact: true }).fill('Crate, Voyage');
  await page.keyboard.press('Tab'); // leaving the field writes it
  await expectSource(page, 'class CrateRepository<Crate, Voyage>');
  // Type-parameter mentions are fine to leave unresolved, so they start collapsed.
  await ins.locator('.refs-quiet summary').click();
  const missing = ins.locator('.ref.missing', { hasText: 'Voyage' });
  await missing.getByLabel('Kind of Voyage').click();
  await page.getByRole('listbox').getByRole('option', { name: 'Entity' }).click();
  await missing.getByRole('button', { name: 'Create Voyage' }).click();
  await expectSource(page, '            entity Voyage\n');
  await expect(node(page, `${P}.repository.Voyage`)).toBeVisible();
});

test('a refused name shows why under the field and is not written', async ({ page }) => {
  await open(page);
  await select(page, `${P}.repository.CrateRepository`);
  const before = await source(page);
  const name = inspector(page).getByLabel('Name', { exact: true });
  await name.fill('Crate-Repo');
  const alert = inspector(page).getByRole('alert');
  await expect(alert).toContainText('not a valid name');
  // The field is marked invalid and described by the reason.
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAttribute('aria-describedby', (await alert.getAttribute('id'))!);
  await name.fill('PalletRepository');
  await expect(alert).toContainText('already exists');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(name).toHaveValue('PalletRepository'); // kept, to fix
  await expect(alert).toContainText('already exists');
  expect(await source(page)).toBe(before);
  await name.fill('CrateStore');
  await expect(alert).toHaveCount(0);
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await page.keyboard.press('Enter');
  await expectSource(page, 'class CrateStore<Crate>\n');
});

test('a field is written when it loses focus, Escape drops its change, and each field is one undo step', async ({ page }) => {
  await open(page);
  await select(page, `${P}.entity.Vessel`);
  const ins = inspector(page);
  // The whole package is shown; Escape closes its picker without a change.
  const pkg = ins.getByRole('button', { name: `in ${P}.entity`, exact: true });
  await pkg.click();
  await expect(ins.getByLabel('Package', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(ins.getByLabel('Package', { exact: true })).toHaveCount(0);
  await expect(pkg).toBeFocused();
  await pkg.click();
  await expect(ins.getByLabel('Package', { exact: true })).toBeFocused();
  await ins.getByLabel('Package', { exact: true }).selectOption(`${P}.repository`);
  await expectSource(page, 'package "repository" {\n            entity Vessel\n', 'VesselRepository *- Vessel\n');
  const name = ins.getByLabel('Name', { exact: true });
  await name.fill('Changed');
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Vessel');
  await name.fill('Identity');
  // Clicking the canvas moves focus away first: the name is written, then the selection clears.
  const at = await emptyCanvas(page);
  await page.mouse.click(at.x, at.y);
  await expectSource(page, 'package "repository" {\n            entity Identity\n', 'VesselRepository *- Identity\n');
  await expectNotInSource(page, 'Changed');
  await expect(node(page, `${P}.repository.Identity`)).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, 'package "repository" {\n            entity Vessel\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '            entity Vessel\n        }\n        package "repository" {');
});

test('edits extends and implements, creating a missing interface', async ({ page }) => {
  await open(page);
  await select(page, `${P}.entity.Vessel`);
  const ins = inspector(page);
  await ins.getByRole('button', { name: '+ Implements' }).click();
  await page.keyboard.type('Shipment');
  await page.keyboard.press('Enter');
  await expectSource(page, 'entity Vessel implements Shipment\n');
  await page.keyboard.type('Auditable');
  await page.keyboard.press('Enter');
  const missing = ins.locator('.ref.missing', { hasText: 'Auditable' });
  await expect(missing).toContainText('Auditable is not in the diagram');
  await expect(missing.getByLabel('Kind of Auditable')).toHaveText('Interface');
  await missing.getByRole('button', { name: 'Create Auditable' }).click();
  await expectSource(page, 'entity Vessel implements Shipment, Auditable\n', 'interface Auditable\n');
  await expect(missing).toHaveCount(0);
});

test('long package and type names fit the inspector: nothing overflows its right edge', async ({ page }) => {
  const pkg = 'com.example.logistics.harbor.operations.scheduling.internal.berths';
  await open(page, `@startuml\npackage "${pkg}" {\n  class BerthAllocationCoordinator\n}\n@enduml\n`);
  await select(page, `${pkg}.BerthAllocationCoordinator`);
  const ins = inspector(page);
  await ins.getByRole('button', { name: '+ Implements' }).click();
  // A type in another package: its chip and its card show the full name.
  await page.keyboard.type('com.example.logistics.harbor.operations.compliance.AuditableAllocationPolicyContract');
  await page.keyboard.press('Enter');
  await expect(ins.locator('.ref.missing')).toBeVisible();
  const overflowing = await ins.locator('.inspector-body').evaluate((body) => {
    const right = body.getBoundingClientRect().right;
    return [...body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > right + 0.5).map((e) => e.outerHTML.slice(0, 80));
  });
  expect(overflowing).toEqual([]);
});

test('members: Enter writes a line, Backspace on an empty line removes it, Alt+arrows reorder, one undo step each, a row hides the marker its picker shows, long lines wrap', async ({ page }) => {
  await open(page);
  await select(page, `${P}.gateway.TerminalBerthService`);
  const ins = inspector(page);
  const rows = ins.locator('.members li:not(.new-member) textarea');
  await ins.getByLabel('New member').click();
  await page.keyboard.type('-cache: Map');
  await page.keyboard.press('Enter');
  await expect(rows).toHaveCount(2);
  await page.keyboard.press('ArrowUp');
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(rows.first()).toHaveValue('cache: Map');
  await expect(rows.first()).toBeFocused();
  await ins.getByRole('combobox', { name: 'Visibility of member 1: private' }).click();
  await page.getByRole('option', { name: 'protected' }).click();
  await expect(ins.getByRole('combobox', { name: 'Visibility of member 1: protected' })).toHaveText('#');
  await expectSource(page, 'class TerminalBerthService {\n                #cache: Map\n                +getBerthWithCrates(berthNumber): Future<Berth>\n            }');
  await rows.nth(1).fill('');
  await page.keyboard.press('Backspace');
  await expectSource(page, 'class TerminalBerthService {\n                #cache: Map\n            }');
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '                #cache: Map\n                +getBerthWithCrates(berthNumber): Future<Berth>\n');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, '                -cache: Map\n                +getBerthWithCrates(berthNumber): Future<Berth>\n');

  // A long member wraps and its field grows to show all of it; Enter writes it, keeping the
  // picker's marker, and goes on.
  const long = 'getItemsForBranchNumber(branchNumber: String, includeArchived: boolean): List<Item>';
  await rows.first().fill(long.replace(" String", "\nString")); // a line break becomes a space
  await expect(rows.first()).toHaveValue(long);
  await page.keyboard.press('Enter');
  await expectSource(page, `                -${long}\n                +getBerthWithCrates`);
  // A marker typed in the row replaces the picker's.
  await rows.first().fill(`#${long}`);
  await page.keyboard.press('Enter');
  await expectSource(page, `                #${long}\n                +getBerthWithCrates`);
  await expect(rows.first()).toHaveValue(long);
  await expect(rows.nth(1)).toBeFocused();
  const fits = await rows.first().evaluate((el) => ({ height: el.clientHeight, scroll: el.scrollHeight }));
  expect(fits.height).toBeGreaterThan(40);
  expect(fits.scroll).toBeLessThanOrEqual(fits.height);
  // Up and down move within a wrapped row; they leave it only from its start or end.
  const caret = (at: number | 'end') => rows.first().evaluate((el: HTMLTextAreaElement, at) => {
    el.focus();
    const i = at === 'end' ? el.value.length : at;
    el.setSelectionRange(i, i);
  }, at);
  await caret('end');
  await page.keyboard.press('ArrowUp');
  await expect(rows.first()).toBeFocused();
  await caret(0);
  await page.keyboard.press('ArrowDown');
  await expect(rows.first()).toBeFocused();
  await caret('end');
  await page.keyboard.press('ArrowDown');
  await expect(rows.nth(1)).toBeFocused();
});

test('library types are mentioned quietly, collapsed', async ({ page }) => {
  await open(page);
  await select(page, `${P}.gateway.TerminalManifestService`);
  const quiet = inspector(page).locator('.refs-quiet');
  await expect(quiet).toContainText('2 types not in the diagram: Future, Manifest');
  await expect(quiet).not.toHaveAttribute('open', '');
});

test('Enter on a selected class edits its name in place: Escape cancels, Enter renames in one undo step', async ({ page }) => {
  await open(page);
  await select(page, `${P}.entity.Crate`);
  const before = await source(page);
  await page.keyboard.press('Enter');
  const field = node(page, `${P}.entity.Crate`).locator('.uml-inline-name');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Crate');
  await page.keyboard.type('Box');
  await page.keyboard.press('Escape');
  await expect(field).toHaveCount(0);
  expect(await source(page)).toBe(before);

  await page.keyboard.press('Enter');
  await page.keyboard.type('Box-1');
  await expect(page.getByRole('alert')).toContainText('not a valid name');
  await page.keyboard.press('Enter'); // refused: stays open
  await expect(inlineName(page)).toBeFocused();
  await inlineName(page).fill('Box');
  await page.keyboard.press('Enter');
  await expectSource(page, 'entity Box implements Shipment\n');
  await expect(node(page, `${P}.entity.Box`)).toHaveClass(/selected/);
  await expect(inspector(page).getByLabel('Name', { exact: true })).toHaveValue('Box');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).toBe(before);
});

test('double-clicking a member edits it in place; emptied, it is deleted', async ({ page }) => {
  await open(page, '@startuml\nclass Carrier {\n    +findByIdWithVoyages(carrierId): Carrier\n    +count(): int\n}\n@enduml\n');
  await node(page, 'Carrier').locator('.uml-member').first().dblclick();
  const field = page.getByRole('textbox', { name: 'Member 1', exact: true }).and(page.locator('.uml-inline'));
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('+findByIdWithVoyages(carrierId): Carrier');
  await page.keyboard.type('+findById(id): Carrier');
  await page.keyboard.press('Enter');
  await expectSource(page, 'class Carrier {\n    +findById(id): Carrier\n    +count(): int\n}');
  await node(page, 'Carrier').locator('.uml-member').first().dblclick();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await expectSource(page, 'class Carrier {\n    +count(): int\n}');
});

test('a class with over 12 members shows 11 and a count of the rest; selected, it shows them all past its box, where they edit in place', async ({ page }) => {
  const fields = Array.from({ length: 20 }, (_, i) => `    +f${i}: int\n`).join('');
  await open(page, `@startuml\nclass Crate {\n${fields}}\n@enduml\n`);
  const crate = node(page, 'Crate');
  const members = crate.locator('.uml-member');
  await expect(members).toHaveCount(12);
  await expect(members.last()).toHaveText('\u2026 9 more');
  const box = (await crate.boundingBox())!.height;
  await select(page, 'Crate');
  await expect(members).toHaveCount(20);
  // The node keeps its size (frames and routes stay); the card is drawn past it.
  expect((await crate.boundingBox())!.height).toBe(box);
  expect((await crate.locator('.uml-class').boundingBox())!.height).toBeGreaterThan(box * 1.5);
  await members.last().dblclick();
  await expect(page.getByRole('textbox', { name: 'Member 20', exact: true }).and(page.locator('.uml-inline'))).toBeFocused();
  await page.keyboard.type('+last: int');
  await page.keyboard.press('Enter');
  await expectSource(page, '    +f18: int\n    +last: int\n}');
});

test('one selected class shows a bar of its actions; + Member adds members in place until Escape', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Vessel`;
  const bar = page.getByRole('toolbar', { name: 'Vessel actions' });
  await expect(bar).toHaveCount(0);
  await select(page, id);
  await expect(bar.getByRole('button')).toHaveText(['+ Member', 'Kind', 'Note', 'Wrap', 'Focus', 'Inspect', 'Delete']);
  await bar.getByRole('button', { name: '+ Member' }).click();
  const field = page.getByRole('textbox', { name: 'New member', exact: true }).and(page.locator('.uml-inline'));
  await expect(field).toBeFocused();
  await expect(bar).toHaveCount(0); // hidden while editing
  await page.keyboard.type('+name: String');
  await page.keyboard.press('Enter');
  await page.keyboard.type('+tonnage: int');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expectSource(page, 'entity Vessel {\n                +name: String\n                +tonnage: int\n            }');
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Inspect' }).click();
  await expect(inspector(page).getByLabel('Name', { exact: true })).toBeFocused();
  // Several classes: no bar.
  await node(page, `${P}.entity.Crate`).click({ modifiers: ['ControlOrMeta'] });
  await expect(bar).toHaveCount(0);
});

test('double-clicking a class beside its name moves the keyboard to its inspector; remove buttons there are named icons', async ({ page }) => {
  await open(page);
  await inspectClass(page, `${P}.entity.Vessel`);
  const ins = inspector(page);
  await expect(ins.getByRole('button', { name: 'Remove member 1' })).toHaveCount(0); // Vessel has no members
  await ins.getByLabel('New member').fill('+name: String');
  await page.keyboard.press('Enter');
  const remove = ins.getByRole('button', { name: 'Remove member 1' });
  await expect(remove.locator('svg')).toHaveCount(1);
  await expect(remove).toHaveText('');
  await ins.getByRole('button', { name: '+ Type parameters' }).click();
  await expect(ins.getByRole('button', { name: 'Remove type parameters' })).toHaveText('');
  await remove.click();
  await expect(ins.getByRole('button', { name: 'Remove member 1' })).toHaveCount(0);
  await expectSource(page, '            entity Vessel\n');
});

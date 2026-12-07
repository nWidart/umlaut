// The library in the browser (src/LibraryPage.tsx over src/browserLibrary.ts): every test starts
// with a fresh browser, whose library holds only the example diagrams.
import type { Page } from '@playwright/test';
import { BLANK, TEMPLATES } from '../src/library';
import { center, expect, expectTabKeptIn, openSample, source, starters, test, toasts } from './helpers';

const cards = (page: Page) => page.locator('.card-name');
const EXAMPLES = ['Vertical farm', 'Visitor pattern', 'State pattern', 'Decorator pattern'];

async function openLibrary(page: Page) {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'All diagrams' })).toBeVisible();
}

async function create(page: Page, button: 'New diagram' | 'New folder', name: string) {
  await page.getByRole('button', { name: button, exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
}

test('a fresh library holds the examples, which open in the editor', async ({ page }) => {
  await openLibrary(page);
  await expect(cards(page)).toHaveText(EXAMPLES);
  const folder = page.locator('.card-folder').first();
  await expect(folder).toHaveText('Examples');
  // Readable, not squeezed by the card's other details.
  expect(await folder.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  // Its preview is drawn; the class count sits with the card's details, not on the thumbnail.
  const card = page.locator('.card').first();
  await expect(card.locator('.card-meta .card-badge')).toHaveText('25 classes');
  await expect(card.locator('.thumb .card-badge')).toHaveCount(0);
  // The card's name opens it too, not only the preview.
  await card.locator('.card-name').click();
  await expect(page).toHaveURL(/#\/edit\/Examples%2FVertical%20farm\.puml$/);
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.doc-name')).toHaveText('Vertical farm.puml');
  await expect(page.getByText('No problems')).toBeVisible();
});

test('the card of a sequence diagram draws its participants and counts them', async ({ page }) => {
  await openSample(page, '@startuml\nactor Alice\nAlice -> Bob : hello\nBob --> Alice : hi\n@enduml\n');
  await page.getByRole('button', { name: 'Library' }).click();
  const card = page.locator('.card', { hasText: 'Harbor' });
  await expect(card.locator('.card-badge')).toHaveText('2 participants');
  await expect(card.locator('.thumb [data-participant] text')).toHaveText(['Alice', 'Bob']);
  await expect(card.locator('.thumb [data-message]')).toHaveCount(2);
});

test('new diagrams open in the editor and save themselves', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await create(page, 'New folder', 'shop');
  await page.locator('.folder-tile', { hasText: 'shop' }).click();
  await expect(page.locator('h1')).toHaveText('Library/shop');
  await create(page, 'New diagram', 'Orders');
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toBe('@startuml\n\n@enduml\n');
  // The toolbar says when the change is stored: saving while the save waits, then saved.
  const shown = await page.evaluate(async () => {
    window.__umlaut.setText('@startuml\nclass Order\nclass LineItem\n@enduml\n');
    await new Promise(requestAnimationFrame);
    return document.querySelector('.doc-save')?.textContent;
  });
  expect(shown).toBe('Saving…');
  await expect(page.locator('.doc-save')).toHaveText('Saved');
  // ⌘S saves at once, also from the source pane, instead of the browser saving the page.
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass Order\nclass LineItem\nclass Invoice\n@enduml\n'));
  await page.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+s');
  await expect(toasts(page)).toHaveText('Saved.');
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('umlaut-library'); r.onsuccess = () => resolve(r.result); });
    return new Promise<string>((resolve) => {
      const r = db.transaction('entries').objectStore('entries').get('shop/Orders.puml');
      r.onsuccess = () => { db.close(); resolve(r.result.text); };
    });
  });
  expect(stored).toContain('class Invoice');

  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.locator('h1')).toHaveText('Library/shop'); // back where it was
  await expect(page.locator('.card-badge')).toHaveText('3 classes');

  // Kept across reloads; the address names the open diagram.
  await page.getByRole('button', { name: 'Open Orders' }).click();
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toContain('class LineItem');
  await page.goBack();
  await expect(cards(page).first()).toBeVisible();
});

test('the open diagram renames from the toolbar; the library and address follow, a taken name is refused', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'Open Vertical farm' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  const name = page.getByRole('textbox', { name: 'Diagram name' });

  await page.locator('.doc-name').click();
  await name.fill('Visitor pattern');
  await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('A folder or diagram with that name already exists.');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await name.press('Escape');
  await expect(page.locator('.doc-name')).toHaveText('Vertical farm.puml');

  await page.locator('.doc-name').click();
  await name.fill('Greenhouse');
  await name.press('Enter');
  await expect(page.locator('.doc-name')).toHaveText('Greenhouse.puml');
  await expect(page).toHaveURL(/#\/edit\/Examples%2FGreenhouse\.puml$/);
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.doc-name')).toHaveText('Greenhouse.puml');
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(cards(page)).toHaveText(['Greenhouse', 'Visitor pattern', 'State pattern', 'Decorator pattern']);
});

test('search looks in names and text and says what the text matched; back from a diagram the library is as left; stars and sorting', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 500 });
  await openLibrary(page);
  await create(page, 'New diagram', 'Zebra');
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(cards(page)).toHaveText(['Zebra', ...EXAMPLES]); // last modified first
  await page.getByLabel('Sort by').selectOption('name');
  await expect(cards(page)).toHaveText(['Decorator pattern', 'State pattern', 'Vertical farm', 'Visitor pattern', 'Zebra']);

  await page.keyboard.press('/');
  await page.keyboard.type('peristalticpump');
  await expect(cards(page)).toHaveText(['Vertical farm']);
  await expect(page.locator('.card .item-match')).toHaveText('matches PeristalticPumpDriver');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.locator('.lib-table .item-match')).toHaveText('matches PeristalticPumpDriver');
  await page.getByRole('button', { name: 'Grid', exact: true }).click();
  // A class rather than the comment that mentions "grow trays" first.
  await page.getByLabel('Search').fill('tray');
  await expect(page.locator('.card', { hasText: 'Vertical farm' }).locator('.item-match')).toHaveText('matches GrowTray');

  // A matched name opens the diagram there: its class selected and centred; a member's line is
  // selected in the source.
  for (const [query, symbol, line] of [['tray', 'GrowTray', null], ['yieldgrams', 'yieldGrams', '+harvest(yieldGrams: int)']]) {
    await page.getByLabel('Search').fill(query);
    await page.getByRole('button', { name: `Open Vertical farm at ${symbol}` }).click();
    await page.waitForFunction(() => window.__umlaut?.ready());
    const node = page.locator('.react-flow__node.selected');
    await expect(node).toHaveAttribute('data-id', /\.GrowTray$/);
    if (line) await expect(page.locator('.cm-activeLine')).toHaveText(line);
    await expect.poll(async () => {
      const [n, c] = await Promise.all([center(node), center(page.locator('.react-flow'))]);
      return Math.hypot(n.x - c.x, n.y - c.y);
    }).toBeLessThan(2);
    await page.getByRole('button', { name: 'Library' }).click();
  }

  // Every name holds an "e": nothing to explain. Back from the last one, the search, the scroll
  // and the focused card are as they were.
  await page.getByLabel('Search').fill('e');
  await expect(cards(page)).toHaveCount(5);
  await expect(page.locator('.item-match')).toHaveCount(0);
  const content = page.locator('.lib-content');
  await content.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  const scrolled = await content.evaluate((e) => e.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Open Zebra' }).press('Enter');
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.getByRole('button', { name: 'Library' }).click();
  await expect(page.getByLabel('Search')).toHaveValue('e');
  await expect(page.getByRole('button', { name: 'Open Zebra' })).toBeFocused();
  expect(await content.evaluate((e) => e.scrollTop)).toBe(scrolled);
  await page.getByLabel('Search').fill('nothing like this');
  await expect(page.getByRole('heading', { name: 'No diagrams match “nothing like this”' })).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();

  await page.getByRole('button', { name: 'Star Zebra' }).click();
  await expect(page.getByRole('button', { name: 'Star Zebra' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^Starred/ }).click();
  await expect(cards(page)).toHaveText(['Zebra']);
});

test('rename, move and delete', async ({ page }) => {
  await openLibrary(page);
  await create(page, 'New folder', 'archive');
  await page.getByRole('button', { name: 'More actions for Vertical farm' }).click();
  await page.getByText('Rename…').click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Greenhouse');
  await page.getByRole('button', { name: 'Rename' }).click();
  await expect(cards(page)).toHaveText(['Greenhouse', 'Visitor pattern', 'State pattern', 'Decorator pattern']);

  // From the keyboard: Enter opens the menu on its first item, Escape gives the focus back.
  const more = page.getByRole('button', { name: 'More actions for Greenhouse' });
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Open' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Star', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await page.getByText('Move to…').click();
  await page.getByRole('combobox', { name: 'Folder' }).selectOption('archive');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(toasts(page)).toHaveText('Moved “Greenhouse” to “archive”.');
  await expect(page.locator('.card-folder').first()).toHaveText('archive');

  // Escape cancels a dialog and gives the focus back.
  await page.getByRole('treeitem', { name: 'archive' }).getByRole('button').click();
  const deleteDialog = page.getByRole('dialog', { name: 'Delete “Greenhouse”?' });
  await page.getByRole('button', { name: 'More actions for Greenhouse' }).click();
  await page.getByText('Delete…').click();
  await expect(deleteDialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(deleteDialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'More actions for Greenhouse' })).toBeFocused();
  await page.getByRole('button', { name: 'More actions for Greenhouse' }).click();
  await page.getByText('Delete…').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'This folder is empty' })).toBeVisible();
});

test('a new diagram starts from a template of the chosen diagram type, class at first and then the type chosen last; a sequence template opens on the sequence canvas, a blank one too, also after a reload; the dialog opens on its name, selected; Tab and Shift+Tab keep the focus in the dialog', async ({ page }) => {
  await openLibrary(page);
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toBeFocused();
  expect(await name.evaluate((i: HTMLInputElement) => [i.selectionStart, i.selectionEnd])).toEqual([0, 'Untitled'.length]);
  await expectTabKeptIn(page.getByRole('dialog', { name: 'New diagram' }));
  const type = (name: string) => page.getByRole('radiogroup', { name: 'Diagram type' }).getByRole('radio', { name });
  const templates = page.getByRole('radiogroup', { name: 'Start from' });
  await expect(type('Class diagram')).toBeChecked();
  await expect(templates.locator('.template-name')).toHaveText(['Blank', 'Layered service', 'Domain model']);
  await expect(page.getByRole('radio', { name: /^Blank/ })).toBeChecked();
  await page.getByRole('textbox', { name: 'Name' }).fill('Shop');
  await page.getByRole('radio', { name: /^Domain model/ }).check();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toContain('enum OrderStatus {');
  await expect(page.locator('.react-flow__node-element')).toHaveCount(5);
  await expect(page.getByText('No problems')).toBeVisible();

  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Orders');
  await page.getByRole('radio', { name: /^Layered service/ }).check();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.react-flow__node-element')).toHaveCount(4);
  await expect(page.locator('.uml-package-tab')).toHaveText(['api', 'service', 'repository']);
  await expect(page.locator('.react-flow__edge')).toHaveCount(3);
  await expect(page.getByText('No problems')).toBeVisible();

  // Every template's text makes the diagram type it is listed under; the blank ones make none.
  const texts = TEMPLATES.map((t) => t.text);
  expect(await page.evaluate((all) => all.map((t) => window.__umlaut.detect(t)), texts))
    .toEqual(TEMPLATES.map((t) => (t.text === BLANK ? null : t.diagram)));

  // The arrow keys switch the type; its templates replace the others, the first one chosen.
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  await type('Class diagram').press('ArrowRight');
  await expect(type('Sequence diagram')).toBeChecked();
  await expect(templates.locator('.template-name')).toHaveText(['Blank', 'Request and reply', 'Login with alt']);
  await expect(page.getByRole('radio', { name: /^Blank/ })).toBeChecked();
  // A blank sequence diagram is one: its text decides no type, the library keeps it, through a reload.
  await page.getByRole('textbox', { name: 'Name' }).fill('Flow');
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await page.waitForFunction(() => window.__umlaut?.ready());
    }
    await expect.poll(() => source(page)).toBe(BLANK);
    await expect(page.locator('.seq-canvas')).toBeVisible();
    await expect(starters(page).getByRole('button')).toHaveText(['Participant', 'Actor']);
  }

  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Name' }).fill('Checkout');
  await page.getByRole('radio', { name: /^Request and reply/ }).check();
  await page.getByRole('button', { name: 'Create' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect(page.locator('.seq-canvas [data-participant] text')).toHaveText(['User', 'API', 'Database']);
  await expect(page.locator('.seq-canvas [data-type="message"]')).toHaveCount(4);
  await expect(page.getByText('No problems')).toBeVisible();

  // The dialog opens on the type chosen last.
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'New diagram', exact: true }).first().click();
  await expect(type('Sequence diagram')).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Blank/ })).toBeChecked();
});

test('the Import button copies a PlantUML file into the library with LF line endings and opens it', async ({ page }) => {
  await openLibrary(page);
  await page.getByLabel('Import files').setInputFiles({
    name: 'food.puml',
    mimeType: 'text/plain',
    buffer: Buffer.from('@startuml\r\nclass Dish\r\n@enduml\r\n'),
  });
  await expect(page).toHaveURL(/#\/edit\/food\.puml$/);
  await page.waitForFunction(() => window.__umlaut?.ready());
  expect(await source(page)).toBe('@startuml\nclass Dish\n@enduml\n');

  await page.getByRole('button', { name: 'Library' }).click();
  await expect(cards(page).first()).toHaveText('food');
});

test('files dropped on the library import into the current folder; other drops do nothing', async ({ page }) => {
  await openLibrary(page);
  await create(page, 'New folder', 'menus');
  await page.getByRole('treeitem', { name: 'menus' }).getByRole('button').click();
  const files = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['@startuml\nclass Dish\n@enduml\n'], 'dishes.puml'));
    dt.items.add(new File(['@startuml\nclass Drink\nclass Glass\n@enduml\n'], 'drinks.plantuml'));
    dt.items.add(new File(['not a diagram'], 'notes.txt'));
    return dt;
  });
  await page.locator('.lib-content').dispatchEvent('dragenter', { dataTransfer: files });
  await expect(page.getByText('Drop to import into “menus”')).toBeVisible();
  await page.locator('.file-drop').dispatchEvent('drop', { dataTransfer: files });
  await expect(page.locator('.file-drop')).toHaveCount(0);
  await expect(toasts(page)).toHaveText('Imported 2 diagrams. Skipped 1 file that is not PlantUML.');
  await page.getByRole('combobox').selectOption('name');
  await expect(cards(page)).toHaveText(['dishes', 'drinks']);
  await expect(page.locator('.card-badge')).toHaveText(['1 class', '2 classes']);

  // A drag that leaves without dropping imports nothing, and a file dropped on the editor does
  // not replace the app.
  await page.locator('.lib-content').dispatchEvent('dragenter', { dataTransfer: files });
  await page.locator('.file-drop').dispatchEvent('dragleave', { dataTransfer: files });
  await expect(page.locator('.file-drop')).toHaveCount(0);
  await page.getByRole('button', { name: 'Open dishes' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  const dropped = await page.evaluate((dt) => {
    const e = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
    document.querySelector('.react-flow__pane')!.dispatchEvent(e);
    return e.defaultPrevented;
  }, files);
  expect(dropped).toBe(true);
});

test('the theme toggle is reachable in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 900 });
  await openLibrary(page);
  const dark = page.getByRole('group', { name: 'Theme' }).getByRole('button', { name: 'Dark' });
  await expect(dark).toBeVisible();
  await dark.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

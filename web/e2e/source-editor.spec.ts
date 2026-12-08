import { expect, expectSource, open, paletteOption, source, test } from './helpers';

test('highlights PlantUML keywords, arrows and comments', async ({ page }) => {
  await open(page, "@startuml\n' a comment\nclass A <<Entity>>\nclass B\nA <|-- B\nA -up-> B\n@enduml\n");
  const editor = page.locator('.cm-content');
  await expect(editor.locator('.tok-keyword', { hasText: /^class$/ })).toHaveCount(2);
  await expect(editor.locator('.tok-operator', { hasText: /^<\|--$/ })).toHaveCount(1);
  await expect(editor.locator('.tok-operator', { hasText: /^-up->$/ })).toHaveCount(1);
  await expect(editor.locator('.tok-meta', { hasText: /^@startuml$/ })).toHaveCount(1);
  await expect(editor.locator('.tok-meta', { hasText: /^<<Entity>>$/ })).toHaveCount(1);
  await expect(editor.locator('.tok-comment', { hasText: "' a comment" })).toHaveCount(1);
});

test('dims the layout comments the app writes', async ({ page }) => {
  await open(page, "@startuml\nclass A\n' @pos A 10 20\n' a comment\n@enduml\n");
  const posLine = page.locator('.cm-line', { hasText: '@pos A 10 20' });
  await expect(posLine).toHaveClass(/cm-pos-line/);
  await expect(posLine).toHaveCSS('opacity', '0.42');
  await expect(page.locator('.cm-line', { hasText: 'a comment' })).not.toHaveClass(/cm-pos-line/);
});

test('hides the diagnostics strip when there are none', async ({ page }) => {
  await open(page, '@startuml\nclass A\n@enduml\n');
  await expect(page.locator('.diagnostics')).toHaveCount(0);
  await expect(page.locator('.cm-lintRange-error')).toHaveCount(0);
});

test('shows diagnostics inline and in a collapsible strip, by line; Enter on one focuses its statement in the source', async ({ page }) => {
  await open(page, '@startuml\nenum Color { RED }\nclass A\n@enduml\n');
  // Inline: an underline on the statement and a marker in the gutter.
  const underline = page.locator('.cm-lintRange-error');
  await expect(underline).toHaveCount(1);
  await expect(page.locator('.cm-lint-marker-error')).toHaveCount(1);
  await underline.hover();
  await expect(page.locator('.cm-tooltip-lint')).toContainText('members on the');

  // The status bar and the strip count them; the strip collapses.
  await expect(page.getByRole('button', { name: /1 error/ })).toBeVisible();
  const strip = page.locator('.diagnostics');
  await expect(strip.locator('summary')).toHaveText(/Problems\s*1/);
  const entry = strip.locator('.diag.error');
  await expect(entry).toContainText('members on the');
  await expect(entry.locator('.diag-line')).toHaveText('L2');
  await strip.locator('summary').click();
  await expect(entry).toBeHidden();
  await strip.locator('summary').click();

  // Activating an entry selects its statement in the source and moves focus there.
  await entry.press('Enter');
  await expect(page.locator('.cm-content')).toBeFocused();
  await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('RED');

  // Typing before the statement keeps the underline on the offending member; fixing the text clears everything.
  await page.evaluate(() => window.__umlaut.edit(0, 0, "' moved\n"));
  await expect(underline).toHaveText('RED');
  const text = await page.evaluate(() => window.__umlaut.getText());
  await page.evaluate((t) => window.__umlaut.setText(t.replace('enum Color { RED }', 'enum Color')), text);
  await expect(strip).toHaveCount(0);
  await expect(underline).toHaveCount(0);
});

test('completes names as they resolve from the package typed in', async ({ page }) => {
  await open(page, '@startuml\npackage shop {\n  class Order\n}\npackage crm {\n  class Order\n}\n@enduml\n');
  await page.locator('.cm-line', { hasText: 'class Order' }).first().click();
  await page.keyboard.press('End');
  await page.keyboard.type('\nOrder --> Ord');
  // Inside `shop`, its own `Order` by its short name; the other by its id.
  const options = page.locator('.cm-tooltip-autocomplete li');
  await expect(options).toHaveText(['Ordershop', 'crm.Ordercrm']);
  // A click: CodeMirror ignores the keys that pick one for 75 ms after the list opens.
  await options.filter({ hasText: 'crm.Order' }).click();
  await expectSource(page, 'package shop {\n  class Order\n  Order --> crm.Order\n}');
});

test('Tab inserts two spaces at the cursor and indents selected lines; Shift+Tab outdents them', async ({ page }) => {
  await open(page, '@startuml\nclass A\nclass B\n@enduml\n');
  await page.locator('.cm-line', { hasText: 'class A' }).click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Tab');
  await expectSource(page, '@startuml\n  class A\nclass B');
  await expect(page.locator('.cm-content')).toBeFocused();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Tab');
  await expectSource(page, '@startuml\n    class A\n  class B');
  await page.keyboard.press('Shift+Tab');
  await expectSource(page, '@startuml\n  class A\nclass B');
});

test('Format code, by its shortcut, the palette or the button over the source, re-indents by nesting and trims blank lines and trailing spaces, as one undo step', async ({ page }) => {
  const messy = '@startuml\n\npackage shop {\n    class Order {   \n        + id : int\n    }\n\n\n    class Line\n}\n\n@enduml\n';
  const tidy = '@startuml\npackage shop {\n  class Order {\n    + id : int\n  }\n\n  class Line\n}\n@enduml\n';
  await open(page, messy);
  const viaShortcut = async () => {
    await page.locator('.cm-line', { hasText: 'class Line' }).click();
    await page.keyboard.press('Alt+Shift+F');
  };
  const viaPalette = async () => {
    await page.keyboard.press('ControlOrMeta+k');
    await expect(paletteOption(page, 'Edit', 'Format code').locator('.palette-hint')).toHaveText(/^(⌥⇧F|Alt\+Shift\+F)$/);
    await paletteOption(page, 'Edit', 'Format code').click();
  };
  const viaButton = () => page.getByRole('toolbar', { name: 'Source' }).getByRole('button', { name: 'Format' }).click();
  for (const run of [viaShortcut, viaPalette, viaButton]) {
    await run();
    await expect.poll(() => source(page)).toBe(tidy);
    await page.locator('.cm-content').focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => source(page)).toBe(messy);
  }
});

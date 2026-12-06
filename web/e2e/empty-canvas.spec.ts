import type { Page } from '@playwright/test';
import { expect, expectSource, header, inspector, nameNew, node, openSample, starters as overlay, test } from './helpers';

const EMPTY = '@startuml\n@enduml\n';

const button = (page: Page, name: string) => overlay(page).getByRole('button', { name, exact: true });

/** Opens the app and replaces the sample with `source`, waiting until the sample is gone. */
async function openText(page: Page, source: string) {
  await openSample(page);
  await page.evaluate((s) => window.__umlaut.setText(s), source);
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()?.elements.length)).toBe(0);
}

test('an empty diagram shows the start prompt: of no known type, with the first elements of both types; of a class diagram, with classes', async ({ page }) => {
  // A file the library keeps no type for (an import, an older diagram) offers both.
  await openSample(page, EMPTY);
  const group = (name: string) => overlay(page).getByRole('group', { name });
  await expect(group('Class diagram').getByRole('button')).toHaveText(['Class', 'Interface', 'Package']);
  await expect(group('Sequence diagram').getByRole('button')).toHaveText(['Participant', 'Actor']);
  await expect(overlay(page).locator('kbd')).toHaveText(['C', 'I', 'E', 'P', 'A', /^(⌘K|Ctrl\+K)$/]);
  await expect(overlay(page).locator('.empty-canvas-hint')).toContainText('The first class or participant decides the diagram type · press C, I, E, P, A or ');
  // It clears the dock and the viewport pill at any width.
  for (const width of [1400, 700]) {
    await page.setViewportSize({ width, height: 800 });
    const o = (await overlay(page).locator('.empty-canvas-tracks').boundingBox())!;
    const hint = (await overlay(page).locator('.empty-canvas-hint').boundingBox())!;
    for (const other of ['Create', 'View']) {
      const b = (await page.getByRole('toolbar', { name: other }).boundingBox())!;
      for (const r of [o, hint]) {
        const apart = r.x + r.width <= b.x || b.x + b.width <= r.x || r.y + r.height <= b.y || b.y + b.height <= r.y;
        expect(apart, `${other} toolbar clear of the prompt at ${width}px`).toBe(true);
      }
    }
  }

  // Once a class diagram, emptied, it offers classes only.
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass A\n@enduml\n'));
  await expect(overlay(page)).toHaveCount(0);
  await page.evaluate((s) => window.__umlaut.setText(s), EMPTY);
  await expect(overlay(page).getByRole('heading')).toHaveText('Start your diagram');
  await expect(overlay(page).getByRole('group')).toHaveCount(0);
  await expect(overlay(page).getByRole('button')).toHaveText(['Class', 'Interface', 'Package']);
  await expect(overlay(page).locator('kbd')).toHaveText(['C', 'I', 'E', /^(⌘K|Ctrl\+K)$/]);
  await expect(overlay(page).locator('.empty-canvas-hint')).toContainText('Double-click anywhere to place a class · press C, I, E or ');
});

/** Reloads once the text is saved (a frame after a change, the toolbar says it is saving). */
async function reload(page: Page) {
  await page.evaluate(() => new Promise(requestAnimationFrame));
  await expect(page.locator('.doc-save')).toHaveText('Saved');
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
}

test('on a file of no known type, the first participant makes a sequence diagram, which it stays once undone and after a reload, until its text makes a class diagram', async ({ page }) => {
  await openSample(page, EMPTY);
  await overlay(page).getByRole('group', { name: 'Sequence diagram' }).getByRole('button', { name: 'Participant' }).click();
  await nameNew(page, 'Alice');
  await expect(page.locator('.seq-canvas [data-participant] text')).toHaveText(['Alice']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => page.evaluate(() => window.__umlaut.getText())).toBe(EMPTY);
  for (const again of [false, true]) {
    if (again) await reload(page);
    await expect(page.locator('.seq-canvas')).toBeVisible();
    await expect(overlay(page).getByRole('button')).toHaveText(['Participant', 'Actor']);
  }

  // The text decides over the kept type, which follows it.
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass A\n@enduml\n'));
  await expect(page.locator('.seq-canvas')).toHaveCount(0);
  await page.evaluate((s) => window.__umlaut.setText(s), EMPTY);
  await reload(page);
  await expect(overlay(page).getByRole('button')).toHaveText(['Class', 'Interface', 'Package']);
});

for (const [name, keyword] of [['Class', 'class'], ['Interface', 'interface'], ['Package', 'package']]) {
  test(`the prompt’s ${name} button creates a new ${keyword}`, async ({ page }) => {
    await openText(page, EMPTY);
    await button(page, name).focus(); // reachable from the keyboard
    await page.keyboard.press('Enter');
    await expect(overlay(page)).toHaveCount(0);
    if (keyword === 'package') {
      // Named in the inspector.
      await expect(inspector(page).getByLabel('Name', { exact: true })).toBeFocused();
      await page.keyboard.type('Made');
      await page.keyboard.press('Enter');
    } else {
      await nameNew(page, 'Made'); // named on its node
    }
    await expectSource(page, `${keyword} Made`);
  });
}

test('double-click through the prompt still places a class', async ({ page }) => {
  await openText(page, EMPTY);
  // The middle of the prompt, between its title and buttons: the pane gets the double-click.
  const h = (await overlay(page).getByRole('heading').boundingBox())!;
  await page.mouse.dblclick(h.x + h.width / 2, h.y + h.height + 4);
  await nameNew(page, 'Placed');
  await expectSource(page, 'class Placed');
});

test('the prompt hides once something exists and returns when everything is deleted', async ({ page }) => {
  await openText(page, EMPTY);
  await page.keyboard.press('c');
  await nameNew(page, 'A');
  await expect(overlay(page)).toHaveCount(0);
  await expect(node(page, 'A')).toBeVisible();

  const h = await header(page, 'A');
  await page.mouse.click(h.x, h.y);
  await page.keyboard.press('Backspace');
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()?.elements.length)).toBe(0);
  await expect(overlay(page)).toBeVisible();

  // An empty package counts as content too.
  await page.evaluate(() => window.__umlaut.setText('@startuml\npackage p {\n}\n@enduml\n'));
  await expect(overlay(page)).toHaveCount(0);
});

test('the prompt is hidden while the document has errors', async ({ page }) => {
  await openText(page, EMPTY);
  await expect(overlay(page)).toBeVisible();
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass {\n@enduml\n'));
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()!.diagnostics.some((d) => d.severity === 'error'))).toBe(true);
  await expect(page.locator('.diag-count.has-errors')).toBeVisible();
  await expect(overlay(page)).toHaveCount(0);
});

import type { Page } from '@playwright/test';
import { SAMPLE_URL, dialog, expect, expectSource, header, node, test } from './helpers';

const EMPTY = '@startuml\n@enduml\n';

const overlay = (page: Page) => page.getByRole('region', { name: 'Start your diagram' });
const button = (page: Page, name: string) => overlay(page).getByRole('button', { name, exact: true });

/** Opens the app and replaces the sample with `source`, waiting until the sample is gone. */
async function openText(page: Page, source: string) {
  await page.goto(SAMPLE_URL);
  await page.waitForFunction(() => window.__umlaut?.ready());
  await page.evaluate((s) => window.__umlaut.setText(s), source);
  await expect.poll(() => page.evaluate(() => window.__umlaut.model()?.elements.length)).toBe(0);
}

async function create(page: Page, name: string) {
  await dialog(page).getByLabel('Name', { exact: true }).fill(name);
  await dialog(page).getByRole('button', { name: 'Create', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
}

test('an empty diagram shows the start prompt', async ({ page }) => {
  await openText(page, EMPTY);
  await expect(overlay(page)).toBeVisible();
  await expect(overlay(page).getByRole('heading')).toHaveText('Start your diagram');
  await expect(overlay(page).locator('kbd')).toHaveText(['C', 'I', 'E', /^(⌘K|Ctrl\+K)$/]);
  await expect(overlay(page).locator('.empty-canvas-hint')).toContainText('Double-click anywhere to place a class · press C, I, E or ');
  // It clears the dock and the viewport pill at any width.
  for (const width of [1400, 700]) {
    await page.setViewportSize({ width, height: 800 });
    const o = (await overlay(page).locator('.empty-canvas-buttons').boundingBox())!;
    const hint = (await overlay(page).locator('.empty-canvas-hint').boundingBox())!;
    for (const other of ['Create', 'View']) {
      const b = (await page.getByRole('toolbar', { name: other }).boundingBox())!;
      for (const r of [o, hint]) {
        const apart = r.x + r.width <= b.x || b.x + b.width <= r.x || r.y + r.height <= b.y || b.y + b.height <= r.y;
        expect(apart, `${other} toolbar clear of the prompt at ${width}px`).toBe(true);
      }
    }
  }
});

for (const [name, title, keyword] of [['Class', 'New class', 'class'], ['Interface', 'New interface', 'interface'], ['Package', 'New package', 'package']]) {
  test(`the prompt’s ${name} button creates a new ${keyword}`, async ({ page }) => {
    await openText(page, EMPTY);
    await button(page, name).focus(); // reachable from the keyboard
    await page.keyboard.press('Enter');
    await expect(dialog(page).locator('h1')).toHaveText(title);
    await create(page, 'Made');
    await expectSource(page, `${keyword} Made`);
    await expect(overlay(page)).toHaveCount(0);
  });
}

test('double-click through the prompt still places a class', async ({ page }) => {
  await openText(page, EMPTY);
  // The middle of the prompt, between its title and buttons: the pane gets the double-click.
  const h = (await overlay(page).getByRole('heading').boundingBox())!;
  await page.mouse.dblclick(h.x + h.width / 2, h.y + h.height + 4);
  await expect(dialog(page).locator('h1')).toHaveText('New class');
  await create(page, 'Placed');
  await expectSource(page, 'class Placed');
});

test('the prompt hides once something exists and returns when everything is deleted', async ({ page }) => {
  await openText(page, EMPTY);
  await page.keyboard.press('c');
  await create(page, 'A');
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

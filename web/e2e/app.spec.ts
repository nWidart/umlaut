import { CHECKOUT, HARBOR, center, dock, drag, expect, expectSource, inspector, node, open, overlaps, P, source, test } from './helpers';

test('renders the sample diagram', async ({ page }) => {
  await open(page);
  await expect(page.locator('.react-flow__node-element')).toHaveCount(22);
  await expect.poll(() => page.locator('.react-flow__edge').count()).toBeGreaterThan(20);
  const tabs = page.locator('.uml-package-tab');
  await expect(tabs.filter({ hasText: /^org\.example\.harbor$/ })).toHaveCount(1); // dotted chain drawn as one frame
  await expect(tabs.filter({ hasText: /^integration\.customs$/ })).toHaveCount(1);
  await expect(page.getByText('No problems')).toBeVisible();
  await expect(node(page, `${P}.repository.CrateRepository`)).toContainText('Crate'); // generics badge
});

test('editing the source redraws the canvas', async ({ page }) => {
  await open(page, '@startuml\nclass A\nclass B\nA --> B\n@enduml\n');
  await expect(page.locator('.react-flow__node-element')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass A\nclass B\nclass C\nA --> B\nB --> C\n@enduml\n'));
  await expect(page.locator('.react-flow__node-element')).toHaveCount(3);
  await expect(page.locator('.react-flow__edge')).toHaveCount(2);
});

test('moving the editor cursor selects the class on the canvas', async ({ page }) => {
  await open(page);
  await page.locator('.cm-line', { hasText: 'class TerminalBerthService {' }).click();
  await expect(node(page, `${P}.gateway.TerminalBerthService`)).toHaveClass(/selected/);
});

test('clicking a class selects its declaration in the source', async ({ page }) => {
  await open(page);
  await node(page, `${P}.entity.Vessel`).click();
  await expect(page.locator('.cm-selectionBackground').first()).toBeVisible();
  expect(await page.evaluate(() => {
    const sel = window.getSelection()?.toString() ?? '';
    return sel || document.querySelector('.cm-activeLine')?.textContent || '';
  })).toContain('Vessel');
});

test('the source pane resizes, collapses and remembers it', async ({ page }) => {
  await open(page);
  const pane = page.locator('.source-pane');
  const before = (await pane.boundingBox())!.width;
  const splitter = page.getByRole('separator', { name: 'Resize source' });
  const s = await center(splitter);
  await drag(page, s, { x: s.x + 60, y: s.y });
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeGreaterThan(before + 40);

  await drag(page, await center(splitter), { x: 40, y: s.y });
  await expect.poll(async () => (await pane.boundingBox())!.width).toBe(0);
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect.poll(async () => (await pane.boundingBox())!.width).toBe(0);

  await page.locator('.splitter-open').click();
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeGreaterThan(200);
  await page.keyboard.press('ControlOrMeta+\\');
  await expect.poll(async () => (await pane.boundingBox())!.width).toBe(0);
  await page.keyboard.press('ControlOrMeta+\\');
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeGreaterThan(200);

  // Beside the docked inspector the canvas keeps 480px; a narrower window clamps the pane further,
  // and widening brings it back.
  const canvas = page.locator('.canvas');
  await drag(page, await center(splitter), { x: 900, y: s.y });
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeGreaterThan(600);
  const wide = (await pane.boundingBox())!.width;
  expect((await canvas.boundingBox())!.width).toBeGreaterThanOrEqual(480);
  await page.setViewportSize({ width: 1050, height: 1000 });
  await expect.poll(async () => (await pane.boundingBox())!.width).toBeLessThanOrEqual(525);
  expect((await canvas.boundingBox())!.width).toBeGreaterThanOrEqual(480);
  await expect(page.getByRole('complementary', { name: 'Inspector' })).toBeVisible();
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect.poll(async () => (await pane.boundingBox())!.width).toBe(wide);
});

test('a narrow window shows the source and the canvas as tabs that keep the selection in sync and that the arrow keys switch', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 800 });
  await open(page);
  const pane = page.locator('.source-pane');
  const canvas = page.locator('.canvas');
  const tab = (name: string) => page.getByRole('tab', { name });
  await expect(tab('Canvas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('separator', { name: 'Resize source' })).toHaveCount(0);
  await expect(pane).toBeHidden();
  await expect(canvas).toBeVisible();

  // Selecting on the canvas moves the cursor, shown on the Source tab.
  await node(page, `${P}.entity.Vessel`).click();
  await tab('Source').click();
  await expect(pane).toBeVisible();
  await expect(canvas).toBeHidden();
  await expect(page.locator('.cm-activeLine')).toHaveText(/^\s*entity Vessel$/);

  // Moving the cursor selects on the canvas; ⌘\ switches back and takes the focus there.
  await page.locator('.cm-line', { hasText: 'entity Crate implements' }).click();
  await page.keyboard.press('ControlOrMeta+\\');
  await expect(tab('Canvas')).toHaveAttribute('aria-selected', 'true');
  await expect(pane).toBeHidden();
  await expect(node(page, `${P}.entity.Crate`)).toHaveClass(/selected/);
  await expect(node(page, `${P}.entity.Crate`)).toBeFocused();

  // The arrow keys go from tab to tab, each showing its view, and wrap.
  await tab('Canvas').focus();
  for (const [name, shown, hidden] of [['Source', pane, canvas], ['Canvas', canvas, pane]] as const) {
    await page.keyboard.press('ArrowLeft');
    await expect(tab(name)).toBeFocused();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(shown).toBeVisible();
    await expect(hidden).toBeHidden();
  }

  // Wide enough for both (800 px still is): side by side again.
  await page.setViewportSize({ width: 800, height: 640 });
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.getByRole('separator', { name: 'Resize source' })).toBeVisible();
  await expect(pane).toBeVisible();
  await expect(canvas).toBeVisible();
});

test('the toolbar fits every width, the actions on its right in a More menu where they do not fit (Undo and Redo too on the narrowest), which stays last, the count of problems on one line, the name truncated with its full name in a tooltip; a click opens the theme\'s submenu, the pointer resting on it or not; the floating inspector leaves the controls at the canvas\' bottom clear', async ({ page }) => {
  await open(page);
  const toolbar = page.locator('.toolbar');
  const button = (name: string) => toolbar.getByRole('button', { name, exact: true });
  const more = toolbar.getByRole('button', { name: /^More actions/ });
  const search = toolbar.getByRole('button', { name: /^Search/ });
  const popup = page.getByRole('menu').last();
  const item = (name: string | RegExp) => popup.locator('[role^="menuitem"]', { hasText: name });
  const docName = toolbar.locator('.doc-name');
  const right = ['Versions', 'Compare', 'Export'];
  for (const text of [null, CHECKOUT]) {
    if (text) {
      await page.evaluate((t) => window.__umlaut.setText(t), text);
      await expect.poll(() => page.evaluate(() => !!window.__umlaut.sequence())).toBe(true);
    }
    for (const width of [1440, 1024, 800, 600, 390, 320]) {
      const [narrow, tiny] = [width < 720, width < 360];
      await page.setViewportSize({ width, height: 700 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      for (const name of ['Library', 'Inspector', ...(tiny ? [] : ['Undo', 'Redo'])]) await expect(button(name)).toBeInViewport({ ratio: 1 });
      await expect(button('Inspector').locator('svg')).toBeVisible();
      await expect(narrow ? toolbar.getByRole('tab', { name: 'Source' }) : button('Source')).toBeInViewport({ ratio: 1 });
      await expect(docName).toBeInViewport({ ratio: 1 });
      expect((await docName.boundingBox())!.width).toBeGreaterThan(50);
      if (width >= 1180) {
        for (const name of [...right, 'Dark']) await expect(button(name)).toBeInViewport({ ratio: 1 });
        await expect(search).toBeInViewport({ ratio: 1 });
        await expect(more).toHaveCount(0);
        continue;
      }
      for (const name of [...right, 'Dark', ...(tiny ? ['Undo', 'Redo'] : [])]) await expect(button(name)).toHaveCount(0);
      await expect(more).toBeInViewport({ ratio: 1 });
      await expect(search).toHaveCount(narrow ? 0 : 1);
      // The More menu opens from the keyboard, holds the rest, and gives the keyboard back.
      await more.press('Enter');
      await expect(popup.locator('.ctx-label')).toHaveText([...(tiny ? ['Undo', 'Redo'] : []), ...(narrow ? ['Search all actions', 'No problems'] : []), 'Versions…', 'Compare versions', 'Export…', 'Theme']);
      await expect(popup).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Escape');
      await expect(more).toBeFocused();

      if (width === 800 || width === 390) {
        // Floating over the canvas, the inspector ends above the dock, and on a sequence diagram
        // above its zoom pill and its hint (a participant's), stacked over the dock where narrow.
        if (text) await page.locator('[data-participant="Customer"]').click();
        await page.getByRole('button', { name: 'Show inspector' }).click();
        await expect(inspector(page)).toBeVisible();
        await expect(dock(page)).toBeInViewport({ ratio: 1 });
        const bottom = [dock(page), ...(text ? [page.getByRole('toolbar', { name: 'View' }), page.locator('.hint-pill')] : [])];
        for (const control of bottom) expect(overlaps((await inspector(page).boundingBox())!, (await control.boundingBox())!)).toBe(false);
        await inspector(page).getByRole('button', { name: 'Hide inspector' }).click();
        await page.keyboard.press('Escape');
      }
    }
  }

  // At 320px: the name is cut short and its tooltip holds it whole.
  await docName.hover();
  expect(await docName.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  await expect(page.locator('.tip')).toHaveText('Harbor.puml: click to rename');
  // The menu's items run: the theme (its submenu opened by a click, also with the pointer resting
  // on it as the menu opens), Undo, Compare (whose end gives the keyboard back to More), Export.
  await more.click();
  const theme = (await item('Theme').boundingBox())!;
  await page.keyboard.press('Escape');
  await page.mouse.move(theme.x + theme.width / 2, theme.y + theme.height / 2);
  await more.press('Enter');
  await page.mouse.down();
  await page.mouse.up();
  await item('Dark').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.evaluate((t) => window.__umlaut.setText(t), HARBOR);
  await more.click();
  await item('Undo').click();
  await expect.poll(() => source(page)).toBe(CHECKOUT);
  await more.click();
  await item('Compare versions').click();
  await expect(page.getByRole('toolbar', { name: 'Timeline' }).getByRole('button', { name: /^Current/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('toolbar', { name: 'Timeline' })).toHaveCount(0);
  await expect(more).toBeFocused();
  await more.click();
  await item('Export…').click();
  await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  // A narrow toolbar's More button tells of errors, and its item shows them in the source.
  await page.evaluate(() => window.__umlaut.setText('@startuml\nclass A {\n@enduml\n'));
  await expect(more).toHaveAccessibleName(/^More actions, \d+ errors?$/);
  await expect(more).toHaveClass(/has-errors/);
  await more.click();
  await item(/^Show \d+ errors?$/).click();
  await expect(toolbar.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true');
  // Wider, the count takes one line, before the More button.
  for (const width of [1100, 900, 720]) {
    await page.setViewportSize({ width, height: 700 });
    const [count, button] = [(await toolbar.locator('.diag-count').boundingBox())!, (await more.boundingBox())!];
    expect(count.height).toBeLessThan(button.height * 1.5);
    expect(count.x).toBeLessThan(button.x);
  }
});

test('the inspector docks beside the canvas, hides to a rail, and floats over a canvas too narrow for it, hidden while a narrow window shows the source (Show in source switches to it)', async ({ page }) => {
  await open(page);
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  const rail = page.getByRole('button', { name: 'Show inspector' });
  const canvas = page.locator('.canvas');
  await expect(inspector).toBeVisible();
  await expect(rail).toHaveCount(0);
  const docked = (await canvas.boundingBox())!.width;
  await page.getByRole('button', { name: 'Inspector', exact: true }).click();
  await expect(inspector).toHaveCount(0);
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(docked + 200);
  await page.keyboard.press('ControlOrMeta+i');
  await expect(inspector).toBeVisible();

  // Too narrow to dock it: a rail, whose button shows it over the canvas, which keeps its width.
  await page.setViewportSize({ width: 900, height: 800 });
  await expect(inspector).toHaveCount(0);
  const narrow = (await canvas.boundingBox())!.width;
  expect(narrow).toBeGreaterThanOrEqual(480);
  await rail.click();
  await expect(inspector).toBeVisible();
  expect((await canvas.boundingBox())!.width).toBe(narrow);
  const i = (await inspector.boundingBox())!, c = (await canvas.boundingBox())!;
  expect(i.x).toBeLessThan(c.x + c.width); // over the canvas
  await inspector.getByRole('button', { name: 'Hide inspector' }).click();
  await expect(inspector).toHaveCount(0);
  // On a narrow window, its Show in source leaves the source tab clear.
  await node(page, `${P}.entity.Crate`).click();
  await page.setViewportSize({ width: 390, height: 800 });
  await rail.click();
  await inspector.getByRole('button', { name: 'Show in source' }).click();
  await expect(page.getByRole('tab', { name: 'Source' })).toHaveAttribute('aria-selected', 'true');
  await expect(inspector).toBeHidden();
  await page.getByRole('tab', { name: 'Canvas' }).click();
  await expect(inspector).toBeVisible();
  // Widened again, it docks: it was never closed.
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(inspector).toBeVisible();
});

test('auto layout writes a position for every element', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Auto layout' }).click();
  await expect.poll(async () => ((await source(page)).match(/^' @pos /gm) ?? []).length).toBe(22);
  await expectSource(page, `' @pos ${P}.entity.Crate `);
});

test('layout packs unrelated classes into rows and lays a chain of tall classes side by side', async ({ page }) => {
  const fields = Array.from({ length: 12 }, (_, i) => `    +f${i}: int\n`).join('');
  const loose = Array.from({ length: 9 }, (_, i) => `  class L${i}\n`).join('');
  await open(page, `@startuml\npackage loose {\n${loose}}\npackage chain {\n${['A', 'B', 'C'].map((n) => `  class ${n} {\n${fields}  }\n`).join('')}}\nchain.A --> chain.B\nchain.B --> chain.C\nchain.C --> chain.A\n@enduml\n`);
  const boxes = async (ids: string[]) => Promise.all(ids.map(async (id) => (await node(page, id).boundingBox())!));
  const rows = new Set((await boxes(Array.from({ length: 9 }, (_, i) => `loose.L${i}`))).map((b) => Math.round(b.y)));
  expect(rows.size).toBeGreaterThan(1);
  expect(rows.size).toBeLessThan(9);
  // Side by side: each starts right of the one before it, and they share their height.
  const chain = (await boxes(['chain.A', 'chain.B', 'chain.C'])).sort((a, b) => a.x - b.x);
  for (let i = 1; i < 3; i++) {
    expect(chain[i].x).toBeGreaterThan(chain[i - 1].x + chain[i - 1].width);
    expect(chain[i].y).toBeLessThan(chain[i - 1].y + chain[i - 1].height);
    expect(chain[i - 1].y).toBeLessThan(chain[i].y + chain[i].height);
  }
});

test('the browser loads no desktop code', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await open(page);
  expect(requests.filter((url) => /tauri/i.test(url))).toEqual([]);
});

test('the splitters are hairlines with a wider grip, accented while hovered; the inspector resizes by drag and keys, remembers it and resets on double-click', async ({ page }) => {
  await open(page);
  const panel = inspector(page);
  const width = async (l: typeof panel) => (await l.boundingBox())!.width;
  const splitter = (name: string) => page.getByRole('separator', { name });
  // Dragging the source's splitter right widens it; the inspector's, left.
  for (const [name, resized, dx] of [['Resize source', page.locator('.source-pane'), 64], ['Resize inspector', panel, -64]] as const) {
    expect((await splitter(name).boundingBox())!.width).toBe(1);
    const before = await splitter(name).evaluate((e) => getComputedStyle(e).backgroundColor);
    // Grabbed 4px off the line: the hit area is wider than what is drawn.
    const s = await center(splitter(name));
    await page.mouse.move(s.x + 4, s.y);
    await expect.poll(() => splitter(name).evaluate((e) => getComputedStyle(e).backgroundColor)).not.toBe(before);
    const w = await width(resized);
    await drag(page, { x: s.x + 4, y: s.y }, { x: s.x + 4 + dx, y: s.y });
    await expect.poll(() => width(resized)).toBeGreaterThan(w + 40);
  }

  const dragged = await width(panel);
  await page.reload();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expect.poll(() => width(panel)).toBe(dragged);

  // Left widens it, right narrows it (by more with Shift), Home takes it to its narrowest.
  const handle = splitter('Resize inspector');
  await handle.focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => width(panel)).toBe(dragged + 16);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => width(panel)).toBe(dragged - 32);
  await expect(handle).toHaveAttribute('aria-valuenow', String(dragged - 32));
  await page.keyboard.press('Home');
  await expect.poll(() => width(panel)).toBe(260);
  await handle.dblclick();
  await expect.poll(() => width(panel)).toBe(288);
});

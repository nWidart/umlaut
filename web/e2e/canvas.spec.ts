import { center, drag, emptyCanvas, emptyPointIn, expect, expectNotInSource, expectSource, frame, header, nameField, node, open, P, paletteOption, relationKey, source, test, viewSettled, HARBOR } from './helpers';
import type { Page } from '@playwright/test';

/** Keydowns dispatched together, with no frame in between: `focus` is the focused element. */
type Key = [target: 'focus' | 'source', init: KeyboardEventInit];
const keys = (page: Page, list: Key[]) => page.evaluate((list) => {
  for (const [target, init] of list) {
    const el = target === 'source' ? document.querySelector('.cm-content')! : document.activeElement!;
    el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  }
}, list);
const right = (repeat: boolean): Key => ['focus', { key: 'ArrowRight', repeat }];

test('dragging a class stores its position as one layout line', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Crate`;
  const from = await header(page, id);
  await drag(page, from, { x: from.x + 80, y: from.y + 40 });
  await expectSource(page, `' @pos ${id} `);
  const text = await source(page);
  expect(text.match(/' @pos /g)).toHaveLength(1);
  expect(text.endsWith(`\n@enduml\n`)).toBe(true);
});

test('arrow keys move the selected class, written at once from the current text, one undo step per burst of presses', async ({ page }) => {
  await open(page, "@startuml\nclass A\nclass B\n' @pos A 0 0\n' @pos B 300 0\n@enduml\n");
  const undo = page.getByRole('button', { name: 'Undo' }), redo = page.getByRole('button', { name: 'Redo' });
  const h = await header(page, 'A');
  await page.mouse.click(h.x, h.y);
  // On a fresh diagram, undo right after the first press takes it back.
  await expect(undo).toBeDisabled();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(redo).toBeEnabled();
  await expect(undo).toBeDisabled();
  expect(await source(page)).toContain("' @pos A 0 0\n");

  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await expectSource(page, "' @pos A 15 0\n");
  await page.waitForTimeout(600); // a pause ends the burst
  await page.keyboard.press('Shift+ArrowDown');
  await expectSource(page, "' @pos A 15 20\n");
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, "' @pos A 15 0\n");
  // A press right after an undo moves from the undone position.
  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ArrowLeft');
  await expectSource(page, "' @pos A -5 0\n");
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, "' @pos A 0 0\n");
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expectSource(page, "' @pos A -5 0\n");

  // Moving other boxes starts a new undo step, however soon.
  await page.keyboard.press('ArrowRight');
  const hb = await header(page, 'B');
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(hb.x, hb.y);
  await page.keyboard.up('ControlOrMeta');
  await page.keyboard.press('ArrowRight');
  await expectSource(page, "' @pos A 5 0\n' @pos B 305 0\n");
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, "' @pos A 0 0\n' @pos B 300 0\n");

  // Saved at once: the browser's back button right after a press keeps it.
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: 'Open Harbor' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await viewSettled(page); // the first fit moves the classes
  const a = await header(page, 'A');
  await page.mouse.click(a.x, a.y);
  await page.keyboard.press('ArrowLeft');
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Open Harbor' })).toBeVisible();
  await page.getByRole('button', { name: 'Open Harbor' }).click();
  await page.waitForFunction(() => window.__umlaut?.ready());
  await expectSource(page, "' @pos A -5 0\n");

  // A press right after typing in the source, before it is parsed, moves from the typed position.
  const b2 = await header(page, 'B');
  await page.mouse.click(b2.x, b2.y);
  // One task, so the 150 ms parse cannot run between the edit and the press.
  await page.evaluate(() => {
    const text = window.__umlaut.getText(), at = text.indexOf("' @pos B 300 0");
    window.__umlaut.edit(at, at + "' @pos B 300 0".length, "' @pos B 300 40");
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'ArrowRight' }));
  });
  await expectSource(page, "' @pos B 305 40\n");
});

test('held arrow keys never write after a later change: a delete or an undo in the source', async ({ page }) => {
  // Key repeats are written on the next frame; a change made before then drops them.
  await open(page, '@startuml\nclass A\nclass B\n@enduml\n');
  const frames = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  // After a delete (of a laid-out class, with no layout line of its own)...
  const la = await header(page, 'A');
  await page.mouse.click(la.x, la.y);
  await page.keyboard.press('ArrowRight');
  await expectSource(page, "' @pos A ");
  await keys(page, [right(true), ['focus', { key: 'Delete' }]]);
  await frames();
  expect(await source(page)).not.toContain('A');
  await page.keyboard.press('ControlOrMeta+z');
  await expectSource(page, 'class A\n');
  expect((await source(page)).match(/' @pos A /g)).toHaveLength(1);
  // ...nor after an undo in the source pane.
  const before = await source(page);
  const ra = await header(page, 'A');
  await page.mouse.click(ra.x, ra.y);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => source(page)).not.toBe(before);
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'));
  await keys(page, [right(true), ['source', { key: 'z', metaKey: mac, ctrlKey: !mac }]]);
  await frames();
  expect(await source(page)).toBe(before);
});

test('the canvas is one tab stop: Alt+arrows select the nearest element, L walks its relations, Escape goes back, ⌘K lists the keys, arrows still move and focus survives a delete', async ({ page }) => {
  await open(page, "@startuml\nclass A\nclass B\nclass C\nA --> B\nC --> A\n' @pos A 0 0\n' @pos B 300 0\n' @pos C 0 200\n@enduml\n");
  const hint = page.locator('.hint-pill');
  const edge = async (from: string, to: string) => page.locator(`.react-flow__edge[data-id="${await relationKey(page, from, to)}"]`);
  const inCanvas = page.locator('.react-flow__node:focus, .react-flow__edge:focus');
  // From the source, Tab skips every relation and lands on the first element, selecting it.
  await page.locator('.cm-content').focus();
  await page.keyboard.press('Tab');
  await expect(node(page, 'A')).toBeFocused();
  await expect(node(page, 'A')).toHaveClass(/selected/);
  await expect(hint).toContainText('arrows select the next element · arrows move it · L its relations');
  await page.keyboard.press('Tab');
  await expect(inCanvas).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(node(page, 'A')).toBeFocused();
  // ⌘K lists the keys too.
  await page.keyboard.press('ControlOrMeta+k');
  await expect(paletteOption(page, 'Selection', 'Select the element below').locator('.palette-hint')).toHaveText(/^(⌥↓|Alt\+↓)$/);
  await expect(paletteOption(page, 'Selection', 'Next relation of A').locator('.palette-hint')).toHaveText('L');
  await page.keyboard.press('Escape');
  await expect(node(page, 'A')).toBeFocused();

  for (const [key, id] of [['Alt+ArrowRight', 'B'], ['Alt+ArrowLeft', 'A'], ['Alt+ArrowDown', 'C'], ['Alt+ArrowUp', 'A']]) {
    await page.keyboard.press(key);
    await expect(node(page, id)).toBeFocused();
    await expect(node(page, id)).toHaveClass(/selected/);
  }

  for (const [key, from, to] of [['l', 'A', 'B'], ['l', 'C', 'A'], ['l', 'A', 'B'], ['Shift+L', 'C', 'A']]) {
    await page.keyboard.press(key);
    await expect(await edge(from, to)).toBeFocused();
    await expect(await edge(from, to)).toHaveClass(/selected/);
  }
  await expect(hint).toContainText('Esc back to A');
  await page.keyboard.press('Escape');
  await expect(node(page, 'A')).toBeFocused();
  await expect(node(page, 'A')).toHaveClass(/selected/);

  // Arrows still move it, and only arrows did: Alt+arrows left every element in place.
  await page.keyboard.press('ArrowRight');
  await expectSource(page, "' @pos A 5 0\n", "' @pos B 300 0\n", "' @pos C 0 200\n");

  // Deleting the focused relation hands the focus back to the element, not to the page.
  await page.keyboard.press('l');
  await expect(await edge('A', 'B')).toBeFocused();
  await page.keyboard.press('Backspace');
  await expectNotInSource(page, 'A --> B');
  await expect(node(page, 'A')).toBeFocused();
});

test('a class dragged a little past its package stays in it; far past, or with Alt, it leaves the frame and moves to the parent unless refused', async ({ page }) => {
  await open(page, "@startuml\nclass Order\npackage shop {\n  class Order\n  class Line\n}\n' @pos Order 0 300\n' @pos shop.Order 0 0\n' @pos shop.Line 200 0\n@enduml\n");
  const hint = page.locator('.hint-pill');
  const press = async (id: string) => {
    const h = await header(page, id);
    await page.mouse.move(h.x, h.y);
    await page.mouse.down();
    await page.mouse.move(h.x + 5, h.y + 5, { steps: 2 });
    return h;
  };
  const below = async (by: number) => {
    const f = (await frame(page, 'shop').boundingBox())!;
    return f.y + f.height + by;
  };

  // A little past the edge: the frame grows to keep it.
  let h = await press('shop.Line');
  await page.mouse.move(h.x, await below(30), { steps: 10 });
  await expect(hint).toContainText('Drag past the frame of shop, or hold');
  await page.mouse.up();
  await expectSource(page, "' @pos shop.Line ");
  expect(await source(page)).toContain('  class Line\n}');

  // Far past it: to the diagram root.
  h = await press('shop.Line');
  await page.mouse.move(h.x, await below(140), { steps: 15 });
  await expect(hint).toHaveText('Drop to move to the diagram root');
  // The frame no longer stretches to hold it.
  const f = (await frame(page, 'shop').boundingBox())!;
  expect((await node(page, 'shop.Line').boundingBox())!.y).toBeGreaterThan(f.y + f.height);
  await page.mouse.up();
  await expectSource(page, '@startuml\nclass Line\n', 'package shop {\n  class Order\n}\n');
  await expect(node(page, 'Line')).toHaveClass(/selected/);

  // With Alt, without leaving the frame; the root already has an Order, so it is refused.
  const before = await source(page);
  const start = (await node(page, 'shop.Order').boundingBox())!;
  await page.keyboard.down('Alt');
  h = await press('shop.Order');
  await page.mouse.move(h.x + 10, h.y + 10, { steps: 4 });
  await expect(hint).toHaveText("Can't move to the diagram root: `Order` already exists");
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await expect(page.locator('.toast')).toContainText("Can't move Order to the diagram root");
  await expect.poll(async () => (await node(page, 'shop.Order').boundingBox())!.x).toBeCloseTo(start.x, 0);
  expect(await source(page)).toBe(before);
});

test('dragging a package tab moves everything in it in one edit', async ({ page }) => {
  await open(page);
  const tab = frame(page, `${P}.repository`).locator('.uml-package-tab');
  const from = await center(tab);
  await drag(page, from, { x: from.x + 60, y: from.y + 30 });
  for (const c of ['CrateRepository', 'PalletRepository', 'TankRepository', 'VesselRepository']) {
    await expectSource(page, `' @pos ${P}.repository.${c} `);
  }
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).not.toContain('@pos'); // one undo step
});

test('dropping a class on a package frame moves its declaration there; a refused drop puts it back', async ({ page }) => {
  await open(page);
  const id = `${P}.entity.Vessel`;
  const hint = page.locator('.hint-pill');
  // `repository` uses Vessel before `service` starts, so PlantUML refuses Vessel in `service`.
  const before = await source(page);
  const box = async () => {
    const b = (await node(page, id).boundingBox())!;
    return [Math.round(b.x), Math.round(b.y)];
  };
  const start = await box();
  const refused = await emptyPointIn(page, `${P}.service`);
  const grab = await header(page, id);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(refused.x, refused.y, { steps: 15 });
  await expect(frame(page, `${P}.service`).locator('.uml-package')).toHaveClass(/drop-refused/);
  await expect(hint).toContainText(`Can't move into ${P}.service: PlantUML rejects declaring`);
  await expect(hint).not.toContainText('not possible');
  await page.mouse.up();
  await expect(page.locator('.toast')).toContainText('declare it before its first use');
  await expect.poll(box).toEqual(start);
  expect(await source(page)).toBe(before);

  const target = (await frame(page, `${P}.repository`).boundingBox())!;
  const h = await header(page, id);
  await page.mouse.move(h.x, h.y);
  await page.mouse.down();
  await page.mouse.move(target.x + 40, target.y + target.height - 12, { steps: 15 });
  await expect(frame(page, `${P}.repository`).locator('.uml-package')).toHaveClass(/drop-target/);
  await expect(hint).toContainText(`Drop to move into ${P}.repository`);
  await page.mouse.up();
  await expectSource(page, 'package "repository" {\n            entity Vessel\n');
  await expect(node(page, `${P}.repository.Vessel`)).toBeVisible();
});

test('dragging from a handle onto another class adds a relation and selects it', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  const fromNode = node(page, `${P}.gateway.TerminalBerthService`);
  await fromNode.hover();
  const handle = fromNode.locator('.react-flow__handle-bottom');
  await drag(page, await center(handle), await center(node(page, `${P}.service.CrateService`)));
  await expectSource(page, '            TerminalBerthService --> CrateService\n');
  await expect(page.locator('.edge-toolbar')).toBeVisible();
});

test('dropping a connection on empty canvas names a new element; Enter or Create adds it and the relation as one undo step, Escape adds nothing; the popover stays on screen', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  const before = await source(page);
  const fromId = `${P}.gateway.TerminalBerthService`;
  const quick = page.getByRole('dialog', { name: 'New element connected from TerminalBerthService' });
  const connectToEmpty = async (at?: { x: number; y: number }) => {
    await node(page, fromId).hover();
    const start = await center(node(page, fromId).locator('.react-flow__handle-bottom'));
    const end = at ?? await emptyCanvas(page);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 12 });
    // The preview line carries the marker of the relation it will add (directed association).
    await expect(page.locator('.uml-connection-line')).toHaveAttribute('marker-end', 'url(#uml-arrow-accent)');
    await page.mouse.up();
    await expect(quick.getByLabel('Name')).toBeFocused();
  };

  await connectToEmpty();
  await page.keyboard.type('Berth');
  await page.keyboard.press('Escape');
  await expect(quick).toHaveCount(0);
  expect(await source(page)).toBe(before);

  await connectToEmpty();
  await page.keyboard.type('Berth-1'); // the core refuses it, inline
  await expect(quick.getByRole('alert')).toContainText('is not a valid name');
  await quick.getByLabel('Name').fill('Berth');
  await expect(quick.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight');
  await expect(quick.getByRole('radio', { name: 'Interface' })).toBeChecked();
  await page.keyboard.press('Enter');
  await expect(quick).toHaveCount(0);
  await expectSource(page, 'interface Berth\n', 'TerminalBerthService --> Berth\n');
  await expect(node(page, 'Berth')).toHaveClass(/selected/);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => source(page)).toBe(before);

  // Dropped by the bottom-right corner: on screen with the error line shown and after a resize.
  await page.setViewportSize({ width: 1100, height: 700 });
  const corner = await page.evaluate(async () => {
    // The source pane narrows with the window a render later, moving the canvas: wait for it.
    const pane = document.querySelector('.react-flow__pane')!;
    for (let left = NaN; left !== pane.getBoundingClientRect().left;) {
      left = pane.getBoundingClientRect().left;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    const b = pane.getBoundingClientRect();
    // Just past xyflow's auto-pan margin (40px), so the view holds still under the drag, and clear
    // of every box by more than its connection radius (20px), so the drop connects to none.
    const free = (x: number, y: number) => document.elementFromPoint(x, y)?.classList.contains('react-flow__pane');
    const around = [[0, 0], [32, 0], [-32, 0], [0, 32], [0, -32], [32, 32], [-32, -32], [32, -32], [-32, 32]];
    for (let d = 48; d < 400; d += 8) {
      const x = b.right - d, y = b.bottom - d;
      if (around.every(([dx, dy]) => free(x + dx, y + dy))) return { x, y };
    }
    throw new Error('no empty corner');
  });
  const onScreen = async () => {
    const q = (await quick.boundingBox())!, v = page.viewportSize()!;
    return q.x >= 0 && q.y >= 0 && q.x + q.width <= v.width && q.y + q.height <= v.height;
  };
  await connectToEmpty(corner);
  await page.keyboard.type('Berth one'); // as typed: the core says why spaces are refused
  await expect(quick.getByRole('alert')).toContainText('`Berth one` is not a valid name');
  expect(await onScreen()).toBe(true);
  await page.setViewportSize({ width: 900, height: 560 });
  await expect.poll(onScreen).toBe(true);
  await quick.getByLabel('Name').fill(' Berth ');
  await quick.getByRole('button', { name: 'Create' }).click();
  await expect(quick).toHaveCount(0);
  await expectSource(page, 'class Berth\n', 'TerminalBerthService --> Berth\n');
});

test('double-clicking empty canvas creates a class under the pointer', async ({ page }) => {
  await open(page);
  const at = await emptyCanvas(page);
  await page.mouse.dblclick(at.x, at.y);
  await expect(nameField(page)).toBeFocused();
  await expectSource(page, '\nclass NewClass\n');
  const b = (await node(page, 'NewClass').boundingBox())!;
  expect(at.x > b.x && at.x < b.x + b.width && at.y > b.y && at.y < b.y + b.height).toBe(true);
});

test('double-clicking inside a package frame creates the class in that package', async ({ page }) => {
  await open(page);
  const at = await emptyPointIn(page, `${P}.service`);
  await page.mouse.dblclick(at.x, at.y);
  await expect(node(page, `${P}.service.NewClass`)).toBeVisible();
});

test('hovering a class fades the edges that do not touch it', async ({ page }) => {
  await open(page);
  const dimmed = page.locator('.react-flow__edge-path.dimmed');
  await expect(dimmed).toHaveCount(0);
  const id = `${P}.service.CrateService`;
  await header(page, id).then((p) => page.mouse.move(p.x, p.y));
  const total = await page.locator('.react-flow__edge').count();
  // CrateService touches its repository and the terminal document service (and its interface).
  await expect.poll(() => dimmed.count()).toBeGreaterThan(total - 5);
  const touching = await page.evaluate((id) => window.__umlaut.model()!.relations.filter((r) => !r.hidden && (r.from === id || r.to === id)).map((r) => r.key), id);
  expect(touching.length).toBeGreaterThan(0);
  for (const key of touching) await expect(page.locator(`.react-flow__edge[data-id="${key}"] .react-flow__edge-path`)).not.toHaveClass(/dimmed/);
  await expect.poll(() => dimmed.first().evaluate((e) => getComputedStyle(e).opacity)).toBe('0.35');
  await page.mouse.move(5, 300);
  await expect(dimmed).toHaveCount(0);
});

test('focus mode fades what is not related to the selection, then what is not within two steps, until it is cleared; F, the toolbar, menu and palette step it', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  const id = `${P}.service.CrateService`;
  const { related, twoSteps, touching } = await page.evaluate((id) => {
    const rels = window.__umlaut.model()!.relations.filter((r) => !r.hidden);
    const near = (ids: string[]) => [...new Set([...ids, ...rels.filter((r) => ids.includes(r.from) || ids.includes(r.to)).flatMap((r) => [r.from, r.to])])];
    const related = near([id]);
    return { related, twoSteps: near(related), touching: rels.filter((r) => r.from === id || r.to === id).map((r) => r.key) };
  }, id);
  const total = await page.locator('.react-flow__node-element').count();
  expect(related.length).toBeGreaterThan(2);
  expect(twoSteps.length).toBeGreaterThan(related.length);
  expect(twoSteps.length).toBeLessThan(total);
  const dimmedNodes = page.locator('.react-flow__node-element.dimmed');
  const faintNodes = page.locator('.react-flow__node-element.faint');
  const dimmedEdges = page.locator('.react-flow__edge-path.dimmed');
  const hint = page.locator('.hint-pill');
  // On the class bar for one class, on the selection's toolbar for several.
  const focusButton = page.locator('.selection-toolbar, .class-bar').getByRole('button', { name: 'Focus' });
  const selectClass = async () => {
    await header(page, id).then((p) => page.mouse.click(p.x, p.y));
    await page.mouse.move(5, 300); // off the class, which would fade edges as hovered
  };

  await selectClass();
  await expect(dimmedNodes).toHaveCount(0);
  await page.keyboard.press('f');
  await expect(focusButton).toHaveAttribute('aria-pressed', 'true');
  await expect(dimmedNodes).toHaveCount(total - related.length);
  await expect(faintNodes).toHaveCount(0);
  for (const r of related) await expect(node(page, r)).not.toHaveClass(/dimmed/);
  // Frames holding something related stay; the others fade.
  await expect(frame(page, `${P}.service`)).not.toHaveClass(/dimmed/);
  await expect(frame(page, `${P}.entity`)).toHaveClass(/dimmed/);
  for (const key of touching) await expect(page.locator(`.react-flow__edge[data-id="${key}"] .react-flow__edge-path`)).not.toHaveClass(/dimmed/);
  await expect(dimmedEdges).toHaveCount(await page.locator('.react-flow__edge').count() - touching.length);
  await expect(hint).toHaveText(`Focus: ${related.length - 1} related to CrateService · F widens to 2 steps · Esc exits`);

  // F again keeps two steps, the second one fainter.
  await page.keyboard.press('f');
  await expect(dimmedNodes).toHaveCount(total - twoSteps.length);
  await expect(faintNodes).toHaveCount(twoSteps.length - related.length);
  for (const r of related) await expect(node(page, r)).not.toHaveClass(/dimmed|faint/);
  await expect(hint).toHaveText(`Focus: ${twoSteps.length - 1} within 2 steps of CrateService · F or Esc exits`);
  await page.keyboard.press('Escape'); // clears the selection, and focus with it
  await expect(dimmedNodes).toHaveCount(0);
  await expect(page.locator('.react-flow__node-package.dimmed')).toHaveCount(0);
  await expect(dimmedEdges).toHaveCount(0);

  // Each way steps it: one step, two steps, off.
  const steps = {
    key: () => page.keyboard.press('f'),
    toolbar: () => focusButton.click(),
    menu: async () => {
      await node(page, id).click({ button: 'right' });
      await page.locator('.ctx-item', { hasText: /^(Focus on related elements|Widen focus to 2 steps|Exit focus)/ }).click();
    },
    palette: async () => {
      await page.keyboard.press('ControlOrMeta+k');
      await page.keyboard.type('focus');
      await page.keyboard.press('Enter');
    },
  };
  await selectClass();
  for (const [how, step] of Object.entries(steps)) {
    await test.step(how, async () => {
      for (const kept of [related, twoSteps, null]) {
        await step();
        await expect(focusButton).toHaveAttribute('aria-pressed', String(!!kept));
        await expect(dimmedNodes).toHaveCount(kept ? total - kept.length : 0);
      }
    });
  }
});

test('relation labels are pills over the canvas; cardinalities are plain text', async ({ page }) => {
  await open(page, '@startuml\nclass A\nclass B\nA "1" --> "*" B : uses\n@enduml\n');
  const label = page.locator('.uml-edge-label.main');
  await expect(label).toHaveText('uses');
  const style = await label.evaluate((e) => { const s = getComputedStyle(e); return { radius: parseFloat(s.borderTopLeftRadius), border: s.borderTopWidth }; });
  expect(style.radius).toBeGreaterThan(8);
  expect(style.border).toBe('1px');
  // Not styled as a library card (they share no class).
  const cards = page.locator('.uml-edge-label.cardinality');
  await expect(cards).toHaveText(['1', '*']);
  for (const c of await cards.all()) expect((await c.boundingBox())!.width).toBeLessThan(30);
});

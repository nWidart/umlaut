// The desktop app's file handling (src/tauriHost.ts), run in the browser against a fake of the
// Tauri IPC: the Rust side's commands and the native dialogs are answered by the test. The Rust
// side itself is tested in desktop/src-tauri.
import type { Page } from '@playwright/test';
import { expect, expectSource, source, test, toasts } from './helpers';

const A = '@startuml\nclass Alpha\n@enduml\n';
const B = '@startuml\nclass Beta\nclass Gamma\n@enduml\n';

interface Fake {
  calls: [string, Record<string, unknown>][];
  /** Answers of the next native dialogs (message, open, save), in order. */
  answers: unknown[];
  files: Record<string, string>;
  /** Path of the open file: the last one loaded or saved. */
  current: string;
  /** Exported files written: the path header and the bytes. */
  exports: { path: string; bytes: number[] }[];
  /** Versions released, by file: the details given and the file's text then. */
  versions: Record<string, { id: string; tag: string; createdAt: number; text: string }[]>;
  emit(event: string, payload?: unknown): void;
}
declare global {
  interface Window {
    __fake: Fake;
  }
}

/** Installs the fake before the app loads; `startup` hands over `initial` (a path in `files`).
 *  Without one the app starts on the library; `blank` then opens a new, untitled diagram. */
async function openDesktop(page: Page, files: Record<string, string>, initial: string | null, blank = true) {
  await page.addInitScript(([files, initial]) => {
    const callbacks = new Map<number, (e: unknown) => void>();
    const listeners = new Map<string, number[]>();
    let next = 1;
    const loaded = (path: string) => {
      fake.current = path;
      return { path, name: path.slice(path.lastIndexOf('/') + 1), text: fake.files[path] };
    };
    const fake: Fake = {
      calls: [],
      answers: [],
      files,
      current: '',
      exports: [],
      versions: {},
      emit(event, payload) {
        for (const id of listeners.get(event) ?? []) callbacks.get(id)?.({ event, id, payload });
      },
    };
    const commands: Record<string, (args: Record<string, unknown>) => unknown> = {
      'plugin:event|listen': (a) => {
        listeners.set(a.event as string, [...(listeners.get(a.event as string) ?? []), a.handler as number]);
        return next++;
      },
      'plugin:dialog|message': () => fake.answers.shift(),
      'plugin:dialog|open': () => fake.answers.shift(),
      'plugin:dialog|save': () => fake.answers.shift(),
      startup: () => (initial ? loaded(initial) : null),
      open_file: (a) => {
        if (!(a.path as string in fake.files)) throw new Error(`Could not open ${a.path}`);
        return loaded(a.path as string);
      },
      save_file: (a) => {
        fake.files[a.path as string] = a.text as string;
        return loaded(a.path as string);
      },
      // The open file is the last one loaded or saved.
      rename_file: (a) => {
        const path = fake.current.replace(/[^/]*$/, a.name as string);
        if (path in fake.files) throw 'A folder or file with that name already exists.';
        fake.files[path] = fake.files[fake.current];
        delete fake.files[fake.current];
        fake.current = path;
        return { path, name: a.name };
      },
      write_export: () => undefined,
      new_file: () => { fake.current = ''; },
      // Versions of the open file, released from its text on disk.
      versions_list: () => fake.versions[fake.current] ?? [],
      versions_read: (a) => fake.versions[fake.current].find((v) => v.id === a.id)!.text,
      versions_release: (a) => {
        const list = (fake.versions[fake.current] ??= []);
        const v = { id: String(list.length + 1), tag: (a.details as { tag: string }).tag, createdAt: Date.now(), text: fake.files[fake.current] };
        list.push(v);
        return v;
      },
      // The library folder is /lib: every file under it is listed.
      library_list: () => ({
        root: '/lib',
        starred: [],
        entries: Object.keys(fake.files).filter((p) => p.startsWith('/lib/')).map((p) => ({
          path: p.slice(5), kind: 'diagram', modified: 0, created: 0, text: fake.files[p],
        })),
      }),
      library_open: (a) => loaded(`/lib/${a.path}`),
    };
    Object.assign(window, {
      __fake: fake,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { windowLabel: 'main', label: 'main' } },
        transformCallback(cb: (e: unknown) => void) {
          const id = next++;
          callbacks.set(id, cb);
          return id;
        },
        unregisterCallback(id: number) {
          callbacks.delete(id);
        },
        async invoke(cmd: string, args: Record<string, unknown> | Uint8Array = {}, options?: { headers: Record<string, string> }) {
          if (args instanceof Uint8Array) {
            fake.exports.push({ path: decodeURIComponent(options!.headers.path), bytes: [...args] });
            args = {};
          }
          fake.calls.push([cmd, args]);
          return commands[cmd]?.(args) ?? null;
        },
      },
    });
  }, [files, initial] as const);
  if (initial) {
    await page.goto('/');
    await page.waitForFunction(() => window.__umlaut?.ready());
  } else {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'All diagrams' })).toBeVisible();
    if (blank) {
      await page.evaluate(() => window.__fake.emit('menu', 'new'));
      await page.waitForFunction(() => window.__umlaut?.ready());
    }
  }
}

const calls = (page: Page, cmd: string) =>
  page.evaluate((c) => window.__fake.calls.filter(([name]) => name === c).map(([, args]) => args), cmd);
const lastDirty = async (page: Page) => (await calls(page, 'set_dirty')).at(-1)?.dirty ?? false;
const emit = (page: Page, event: string, payload?: unknown) =>
  page.evaluate(([e, p]) => window.__fake.emit(e, p), [event, payload] as const);
const answer = (page: Page, ...answers: unknown[]) =>
  page.evaluate((a) => window.__fake.answers.push(...a), answers);
const setText = (page: Page, text: string) => page.evaluate((t) => window.__umlaut.setText(t), text);
const classes = (page: Page) => page.locator('.react-flow__node-element');

test('opens the file given at startup, tracks unsaved changes and saves the exact text', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  expect(await source(page)).toBe(A);
  await expect(classes(page)).toHaveCount(1);

  const edited = "@startuml\n' a comment\nclass Alpha\nclass Delta\n@enduml\n";
  await setText(page, edited);
  await expect.poll(() => lastDirty(page)).toBe(true);
  await expect(page.locator('.doc-save')).toHaveText('Unsaved');
  await setText(page, A);
  await expect.poll(() => lastDirty(page)).toBe(false); // back to what is on disk
  await expect(page.locator('.doc-save')).toHaveText('Saved');

  await setText(page, edited);
  await emit(page, 'menu', 'save');
  await expect.poll(() => lastDirty(page)).toBe(false);
  expect(await calls(page, 'save_file')).toEqual([{ path: '/d/a.puml', text: edited }]);
});

test('Save As on a new file asks where, then saves there', async ({ page }) => {
  await openDesktop(page, {}, null);
  expect(await source(page)).toBe('@startuml\n\n@enduml\n');
  // Named by saving: until then the name cannot be renamed.
  await expect(page.getByRole('button', { name: 'Untitled' })).toHaveCount(0);
  await setText(page, A);
  await answer(page, null); // cancelled
  await emit(page, 'menu', 'save');
  await expect.poll(() => calls(page, 'plugin:dialog|save')).toHaveLength(1);
  expect(await lastDirty(page)).toBe(true);

  await answer(page, '/d/new.puml');
  await emit(page, 'menu', 'save');
  await expect.poll(() => page.evaluate(() => window.__fake.files['/d/new.puml'])).toBe(A);
  await expect.poll(() => lastDirty(page)).toBe(false);
  await expect(page.getByRole('button', { name: 'new.puml' })).toBeVisible();
});

test('renames the open file from the toolbar, refusing a taken name; Save writes the new file', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A, '/d/taken.puml': B }, '/d/a.puml');
  const name = page.getByRole('textbox', { name: 'Diagram name' });
  await page.locator('.doc-name').click();
  await name.fill('taken');
  await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('A folder or file with that name already exists.');
  expect(await calls(page, 'plugin:dialog|message')).toEqual([]); // shown by the name, not in a dialog

  await name.fill('b');
  await name.press('Enter');
  await expect(page.locator('.doc-name')).toHaveText('b.puml');
  expect(await calls(page, 'rename_file')).toEqual([{ name: 'taken.puml' }, { name: 'b.puml' }]);

  await setText(page, B);
  await emit(page, 'menu', 'save');
  await expect.poll(() => page.evaluate(() => window.__fake.files['/d/b.puml'])).toBe(B);
});

test('exports go where the save dialog says, beside the diagram by default', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  await expect(classes(page)).toHaveText(['Alpha']); // laid out, so the picture has it
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  /** Picks `format` in the Export dialog and presses Export. */
  const exportAs = async (format: string) => {
    await page.locator('.toolbar').getByRole('button', { name: 'Export', exact: true }).click();
    await dialog.getByRole('radio', { name: format }).click();
    await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  };
  for (const [format, file] of [['SVG', '/d/out é.svg'], ['PlantUML', '/d/copy.puml']]) {
    await answer(page, file);
    await exportAs(format);
    await expect(toasts(page)).toHaveText(`Exported “a.${file.split('.').pop()}”.`);
    await expect(dialog).toBeHidden();
  }
  await answer(page, null); // cancelled: nothing written, the dialog stays
  await exportAs('PNG');
  await expect.poll(() => calls(page, 'plugin:dialog|save')).toHaveLength(3);
  await expect(dialog).toBeVisible();

  expect((await calls(page, 'plugin:dialog|save')).map((a) => (a.options as { defaultPath: string }).defaultPath))
    .toEqual(['/d/a.svg', '/d/a.puml', '/d/a.png']);
  const exports = await page.evaluate(() => window.__fake.exports.map((e) => ({ path: e.path, text: new TextDecoder().decode(new Uint8Array(e.bytes)) })));
  expect(exports.map((e) => e.path)).toEqual(['/d/out é.svg', '/d/copy.puml']);
  expect(exports[0].text).toMatch(/^<\?xml[\s\S]*Alpha/);
  expect(exports[1].text).toBe(A);
});

test('a clean file changed on disk reloads as an undoable edit', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  await emit(page, 'file-changed', B);
  await expectSource(page, 'class Gamma');
  await expect(classes(page)).toHaveCount(2);
  expect(await calls(page, 'plugin:dialog|message')).toEqual([]);
  expect(await lastDirty(page)).toBe(false);

  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => source(page)).toBe(A);
  await expect.poll(() => lastDirty(page)).toBe(true); // differs from the disk now
});

test('a dirty file changed on disk asks: keep mine or reload', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  const mine = '@startuml\nclass Mine\n@enduml\n';
  await setText(page, mine);
  await expect.poll(() => lastDirty(page)).toBe(true);

  await answer(page, 'Keep Mine');
  await emit(page, 'file-changed', B);
  await expect.poll(() => calls(page, 'plugin:dialog|message')).toHaveLength(1);
  expect(await source(page)).toBe(mine);
  expect(await lastDirty(page)).toBe(true);

  await answer(page, 'Reload');
  await emit(page, 'file-changed', B);
  await expect.poll(() => source(page)).toBe(B);
  await expect.poll(() => lastDirty(page)).toBe(false);
});

test('opening another file asks about unsaved changes and starts a fresh history', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A, '/d/b.puml': B }, '/d/a.puml');
  await setText(page, '@startuml\nclass Changed\n@enduml\n');
  await expect.poll(() => lastDirty(page)).toBe(true);

  await answer(page, 'Cancel');
  await emit(page, 'open-path', '/d/b.puml');
  await expect.poll(() => calls(page, 'plugin:dialog|message')).toHaveLength(1);
  expect(await calls(page, 'open_file')).toEqual([]);

  await answer(page, '/d/b.puml', 'Don’t Save');
  await emit(page, 'menu', 'open');
  await expect.poll(() => source(page)).toBe(B);
  await expect(classes(page)).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled();
  expect(await calls(page, 'save_file')).toEqual([]);
});

test('a file that cannot be opened is reported and the document stays', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  await answer(page, undefined); // the error message's OK
  await emit(page, 'open-path', '/d/gone.puml');
  await expect.poll(() => calls(page, 'plugin:dialog|message')).toHaveLength(1);
  expect((await calls(page, 'plugin:dialog|message'))[0]).toMatchObject({ kind: 'error' });
  expect(await source(page)).toBe(A);
});

test('closing with unsaved changes offers to save first', async ({ page }) => {
  await openDesktop(page, {}, null);
  await setText(page, A);
  await expect.poll(() => lastDirty(page)).toBe(true);

  await answer(page, 'Save', '/d/kept.puml');
  await emit(page, 'close-requested');
  await expect.poll(() => calls(page, 'close_window')).toHaveLength(1);
  expect(await page.evaluate(() => window.__fake.files['/d/kept.puml'])).toBe(A);
});

test('New asks about unsaved changes, then shows an empty diagram', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  await setText(page, B);
  await answer(page, 'Don’t Save');
  await emit(page, 'menu', 'new');
  await expect.poll(() => source(page)).toBe('@startuml\n\n@enduml\n');
  expect(await calls(page, 'new_file')).toHaveLength(1);
  await expect(classes(page)).toHaveCount(0);
});

test('starts on the library; opens its diagrams and goes back, asking about unsaved changes', async ({ page }) => {
  await openDesktop(page, { '/lib/shop/orders.puml': A }, null, false);
  await expect(page.getByText('/lib')).toBeVisible();
  await page.getByRole('button', { name: 'Open orders' }).click();
  await expect(classes(page)).toHaveCount(1);
  expect(await calls(page, 'library_open')).toEqual([{ path: 'shop/orders.puml' }]);
  await expect(page.locator('.doc-name')).toHaveText('orders.puml');

  await setText(page, B);
  await expect.poll(() => lastDirty(page)).toBe(true);
  await answer(page, 'Cancel');
  await page.getByRole('button', { name: 'Library' }).click();
  await expect.poll(() => calls(page, 'plugin:dialog|message')).toHaveLength(1);
  await expect(classes(page)).toHaveCount(2); // still editing

  await answer(page, 'Don’t Save');
  await emit(page, 'menu', 'library');
  await expect(page.getByRole('heading', { name: 'All diagrams' })).toBeVisible();
  expect(await calls(page, 'new_file')).toHaveLength(1); // the file is closed and no longer watched
  expect(await page.evaluate(() => window.__fake.files['/lib/shop/orders.puml'])).toBe(A);
});

test('releasing a version saves unsaved changes first; a new file is saved where the user says before its first one', async ({ page }) => {
  await openDesktop(page, { '/d/a.puml': A }, '/d/a.puml');
  const panel = page.getByRole('dialog', { name: 'Versions' });
  await setText(page, B);
  await expect.poll(() => lastDirty(page)).toBe(true);
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(panel.getByRole('textbox', { name: 'Tag' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel.locator('.version-tag')).toHaveText(['v1']);
  const order = await page.evaluate(() => window.__fake.calls.map(([c]) => c).filter((c) => c === 'save_file' || c === 'versions_release'));
  expect(order).toEqual(['save_file', 'versions_release']);
  expect(await page.evaluate(() => window.__fake.versions['/d/a.puml'][0].text)).toBe(B);
  await expect.poll(() => lastDirty(page)).toBe(false);
  await page.keyboard.press('Escape');

  // An untitled diagram has none, and is saved (Save As) by its first release.
  await emit(page, 'menu', 'new');
  await page.waitForFunction(() => window.__umlaut?.ready() && window.__umlaut.getText() === '@startuml\n\n@enduml\n');
  await setText(page, A);
  await page.getByRole('button', { name: 'Versions' }).click();
  await expect(panel.getByText('A version is a snapshot of this diagram')).toBeVisible();
  await answer(page, null); // Save As cancelled: nothing released
  await page.keyboard.press('Enter');
  await expect(panel.getByRole('alert').first()).toHaveText('Save the diagram to release a version of it.');
  expect(await calls(page, 'versions_release')).toHaveLength(1);
  await answer(page, '/d/new.puml');
  await panel.getByRole('button', { name: 'Release' }).click();
  await expect(panel.locator('.version-tag')).toHaveText(['v1']);
  expect(await page.evaluate(() => window.__fake.versions['/d/new.puml'][0].text)).toBe(A);
});

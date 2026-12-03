// The desktop app's host: files are read, written and watched by the Rust side (desktop/src-tauri),
// which also keeps the library folder; this side decides what to do and asks the user. Loaded only
// inside the desktop app.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { message, open, save } from '@tauri-apps/plugin-dialog';
import type { Host, HostDocument, HostWorkspace } from './host';
import { BLANK, EXTENSIONS, type Library, type Listing } from './library';

/** A file as the Rust side hands it over (text with LF line endings). */
interface Loaded {
  path: string;
  name: string;
  text: string;
}

const FILTERS = [{ name: 'PlantUML', extensions: EXTENSIONS }];

/** Errors from the Rust side arrive as strings, already worded for the user. */
const library: Library = {
  trash: true,
  list: () => invoke<Listing>('library_list'),
  createFolder: (path) => invoke('library_create_folder', { path }),
  createDiagram: (folder, name) => invoke<string>('library_create_diagram', { folder, name, text: BLANK }),
  rename: (from, to) => invoke('library_rename', { from, to }),
  remove: (path) => invoke('library_trash', { path }),
  setStarred: (path, starred) => invoke('library_set_starred', { path, starred }),
  changeLocation: async () => {
    const path = await open({ directory: true, multiple: false, title: 'Choose the library folder' });
    if (!path) return false;
    await invoke('library_set_root', { path });
    return true;
  },
};

export async function createTauriHost(): Promise<Host> {
  /** Null while the library is shown. */
  let doc: HostDocument | null = null;
  let docId = 0;
  let path: string | null = null;
  /** The text as last loaded or saved: the editor is dirty when its text differs. */
  let saved = BLANK;
  let dirty = false;
  let workspace: HostWorkspace | null = null;
  const subscribers = new Set<() => void>();

  const text = () => workspace?.getText() ?? doc?.text ?? BLANK;

  const setDirty = (d: boolean) => {
    if (d === dirty) return;
    dirty = d;
    void invoke('set_dirty', { dirty: d });
  };

  const load = (file: Loaded | null) => {
    path = file?.path ?? null;
    saved = file?.text ?? BLANK;
    doc = { id: ++docId, text: saved, name: file?.name ?? 'Untitled' };
    dirty = false; // the Rust side resets it with the file
    subscribers.forEach((f) => f());
  };

  const showError = (e: unknown) => message(String(e), { title: 'umlaut', kind: 'error' });

  const showLibrary = async () => {
    if (!doc || !(await confirmDiscard())) return;
    await invoke('new_file'); // forgets the file and stops watching it
    doc = null;
    dirty = false;
    subscribers.forEach((f) => f());
  };

  /** Saves to the open file, or asks where (always for "Save As"). Returns false when cancelled
   *  or failed. */
  const saveFile = async (as: boolean): Promise<boolean> => {
    if (!doc) return false; // the library is shown
    let target = as ? null : path;
    target ??= await save({ defaultPath: path ?? 'Untitled.puml', filters: FILTERS });
    if (!target) return false;
    const current = text();
    try {
      const file = await invoke<Loaded>('save_file', { path: target, text: current });
      path = file.path;
      saved = current;
      if (file.name !== doc.name) {
        doc = { ...doc, name: file.name }; // same id: the workspace stays
        subscribers.forEach((f) => f());
      }
      setDirty(text() !== saved); // typing may have gone on while saving
      return true;
    } catch (e) {
      await showError(e);
      return false;
    }
  };

  /** Whether unsaved changes may go: saved, or the user chose not to keep them. */
  const confirmDiscard = async (): Promise<boolean> => {
    if (!dirty) return true;
    const answer = await message(`Do you want to save the changes you made to “${doc?.name}”?`, {
      title: 'umlaut',
      kind: 'warning',
      buttons: { yes: 'Save', no: 'Don’t Save', cancel: 'Cancel' },
    });
    if (answer === 'Save') return saveFile(false);
    return answer === 'Don’t Save';
  };

  const openPath = async (p: string) => {
    if (!(await confirmDiscard())) return;
    try {
      load(await invoke<Loaded>('open_file', { path: p }));
    } catch (e) {
      await showError(e);
    }
  };

  const openDiagram = async (p: string) => {
    if (!(await confirmDiscard())) return;
    try {
      load(await invoke<Loaded>('library_open', { path: p }));
    } catch (e) {
      await showError(e);
    }
  };

  const actions: Record<string, () => Promise<unknown>> = {
    new: async () => {
      if (!(await confirmDiscard())) return;
      await invoke('new_file');
      load(null);
    },
    open: async () => {
      const p = await open({ multiple: false, directory: false, filters: FILTERS });
      if (p) await openPath(p);
    },
    save: () => saveFile(false),
    'save-as': () => saveFile(true),
    library: showLibrary,
  };

  /** Another program changed the file. A clean editor follows silently (as an undoable edit); a
   *  dirty one asks. */
  const fileChanged = async (disk: string) => {
    if (!doc) return;
    if (dirty) {
      const answer = await message(`“${doc.name}” changed on disk. Reload it and lose your unsaved changes?`, {
        title: 'umlaut',
        kind: 'warning',
        buttons: { ok: 'Reload', cancel: 'Keep Mine' },
      });
      if (answer !== 'Reload') return;
    }
    saved = disk;
    if (workspace) workspace.replaceText(disk);
    else load({ path: path!, name: doc.name, text: disk });
    setDirty(text() !== saved);
  };

  // One thing at a time: a menu command waits for the dialog of the previous one.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = (task: () => Promise<unknown>) => {
    queue = queue.then(task).catch(showError);
  };

  await Promise.all([
    listen<string>('menu', (e) => { const act = actions[e.payload]; if (act) serial(act); }),
    listen<string>('open-path', (e) => serial(() => openPath(e.payload))),
    listen<string>('file-changed', (e) => serial(() => fileChanged(e.payload))),
    listen('close-requested', () => serial(async () => {
      if (await confirmDiscard()) await invoke('close_window');
    })),
  ]);

  // Listeners first: a file handed over by the OS after this point arrives as 'open-path'.
  try {
    const initial = await invoke<Loaded | null>('startup');
    if (initial) load(initial);
  } catch (e) {
    void showError(e);
  }

  return {
    library,
    document: () => doc,
    subscribe: (onLoad) => {
      subscribers.add(onLoad);
      return () => subscribers.delete(onLoad);
    },
    connect: (w) => {
      workspace = w;
      return () => { if (workspace === w) workspace = null; };
    },
    textChanged: (t) => setDirty(t !== saved),
    openDiagram: (p) => serial(() => openDiagram(p)),
    showLibrary: () => serial(showLibrary),
  };
}

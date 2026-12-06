// The desktop app's host: files are read, written and watched by the Rust side (desktop/src-tauri),
// which also keeps the library folder; this side decides what to do and asks the user. Loaded only
// inside the desktop app.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { message, open, save } from '@tauri-apps/plugin-dialog';
import { patched, taskQueue, type Host, type HostDocument, type HostWorkspace } from './host';
import { BLANK, EXTENSIONS, extensionOf, type Library, type Listing, type Version } from './library';
import type { DiagramKind } from './model';

/** A file as the Rust side hands it over (text with LF line endings), with the type kept for it
 *  when it is a library diagram. */
interface Loaded {
  path: string;
  name: string;
  text: string;
  diagram?: DiagramKind;
}

const FILTERS = [{ name: 'PlantUML', extensions: EXTENSIONS }];

/** Errors from the Rust side arrive as strings, already worded for the user. */
const library: Library = {
  trash: true,
  list: () => invoke<Listing>('library_list'),
  createFolder: (path) => invoke('library_create_folder', { path }),
  createDiagram: (folder, name, text, diagram) => invoke<string>('library_create_diagram', { folder, name, text, diagram }),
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
  /** The type the open document is shown as, once known (see Host.diagramChanged). */
  let shown: DiagramKind | undefined;
  let workspace: HostWorkspace | null = null;
  const subscribers = new Set<() => void>();

  const text = () => workspace?.getText() ?? doc?.text ?? BLANK;
  const notify = () => subscribers.forEach((f) => f());

  /** Updates the open document in place (same id: the workspace stays); notifies only on a change. */
  const update = (change: Partial<HostDocument>) => {
    const next = patched(doc, change);
    if (next) {
      doc = next;
      notify();
    }
  };

  const setDirty = (d: boolean) => {
    if (d === dirty) return;
    dirty = d;
    update({ save: d ? 'unsaved' : 'saved' });
    void invoke('set_dirty', { dirty: d });
  };

  const load = (file: Loaded | null, focus?: string) => {
    path = file?.path ?? null;
    shown = file?.diagram;
    saved = file?.text ?? BLANK;
    doc = { id: ++docId, text: saved, name: file?.name ?? 'Untitled', save: 'saved', renamable: !!file, focus, diagram: file?.diagram };
    dirty = false; // the Rust side resets it with the file
    notify();
  };

  /** Has the Rust side keep the type shown, for a library diagram; a file elsewhere keeps none. */
  const keepDiagram = () => {
    if (path && shown) invoke('library_set_diagram', { path, diagram: shown }).catch((e) => console.warn('Could not keep the diagram type:', e));
  };

  const showError = (e: unknown) => message(String(e), { title: 'umlaut', kind: 'error' });

  const showLibrary = async () => {
    if (!doc || !(await confirmDiscard())) return;
    await invoke('new_file'); // forgets the file and stops watching it
    doc = null;
    dirty = false;
    notify();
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
      const moved = file.path !== path;
      path = file.path;
      if (moved) keepDiagram(); // a new file saved into the library keeps its type there
      saved = current;
      update({ name: file.name, renamable: true });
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

  const openDiagram = async (p: string, focus?: string) => {
    if (!(await confirmDiscard())) return;
    try {
      load(await invoke<Loaded>('library_open', { path: p }), focus);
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
    else load({ path: path!, name: doc.name, text: disk, diagram: shown });
    setDirty(text() !== saved);
  };

  // One thing at a time: a menu command waits for the dialog of the previous one. `run` hands
  // the result to the caller; `serial` shows a failure in a dialog.
  const run = taskQueue();
  const serial = (task: () => Promise<unknown>) => void run(() => task().catch(showError));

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
    diagramChanged: (diagram) => {
      shown = diagram;
      keepDiagram();
    },
    // The versions of the open file; the Rust side knows which file that is.
    versions: {
      list: () => invoke<Version[]>('versions_list'),
      read: (id) => invoke<string>('versions_read', { id }),
      // A version is a copy of the saved file: unsaved changes, or a new file, are saved first.
      release: (details) => run(async () => {
        if ((dirty || !path) && !(await saveFile(false))) throw 'Save the diagram to release a version of it.';
        return invoke<Version>('versions_release', { details });
      }),
      update: (id, details) => invoke<Version>('versions_update', { id, details }),
      remove: (id) => invoke('versions_delete', { id }),
    },
    openDiagram: (p, focus) => serial(() => openDiagram(p, focus)),
    showLibrary: () => serial(showLibrary),
    // Errors go back to the caller, which shows them by the name, not in a dialog.
    renameDocument: (name) => run(async () => {
      const file = await invoke<{ path: string; name: string }>('rename_file', { name });
      path = file.path;
      update({ name: file.name });
    }),
    saveExport: async (name, data) => {
      const ext = extensionOf(name).slice(1);
      const target = await save({
        // Beside the diagram's file (Windows paths use backslashes).
        defaultPath: path ? path.replace(/[^/\\]*$/, name) : name,
        filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
      });
      if (!target) return false;
      await invoke('write_export', new Uint8Array(await data.arrayBuffer()), { headers: { path: encodeURIComponent(target) } });
      return true;
    },
  };
}

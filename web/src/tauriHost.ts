// The desktop app's host: files are read, written and watched by the Rust side (desktop/src-tauri);
// this side decides what to do and asks the user. Loaded only inside the desktop app.
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { message, open, save } from '@tauri-apps/plugin-dialog';
import type { Host, HostDocument, HostWorkspace } from './host';

/** A file as the Rust side hands it over (text with LF line endings). */
interface Loaded {
  path: string;
  name: string;
  text: string;
}

const BLANK = '@startuml\n\n@enduml\n';
const FILTERS = [{ name: 'PlantUML', extensions: ['puml', 'plantuml', 'pu', 'iuml', 'wsd'] }];

export async function createTauriHost(): Promise<Host> {
  let doc: HostDocument = { id: 0, text: BLANK };
  let path: string | null = null;
  let name = 'Untitled';
  /** The text as last loaded or saved: the editor is dirty when its text differs. */
  let saved = BLANK;
  let dirty = false;
  let workspace: HostWorkspace | null = null;
  const subscribers = new Set<() => void>();

  const text = () => workspace?.getText() ?? doc.text;

  const setDirty = (d: boolean) => {
    if (d === dirty) return;
    dirty = d;
    void invoke('set_dirty', { dirty: d });
  };

  const load = (file: Loaded | null) => {
    path = file?.path ?? null;
    name = file?.name ?? 'Untitled';
    saved = file?.text ?? BLANK;
    doc = { id: doc.id + 1, text: saved };
    dirty = false; // the Rust side resets it with the file
    subscribers.forEach((f) => f());
  };

  const showError = (e: unknown) => message(String(e), { title: 'umlaut', kind: 'error' });

  /** Saves to the open file, or asks where (always for "Save As"). Returns false when cancelled
   *  or failed. */
  const saveFile = async (as: boolean): Promise<boolean> => {
    let target = as ? null : path;
    target ??= await save({ defaultPath: path ?? 'Untitled.puml', filters: FILTERS });
    if (!target) return false;
    const current = text();
    try {
      const file = await invoke<Loaded>('save_file', { path: target, text: current });
      path = file.path;
      name = file.name;
      saved = current;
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
    const answer = await message(`Do you want to save the changes you made to “${name}”?`, {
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
  };

  /** Another program changed the file. A clean editor follows silently (as an undoable edit); a
   *  dirty one asks. */
  const fileChanged = async (disk: string) => {
    if (dirty) {
      const answer = await message(`“${name}” changed on disk. Reload it and lose your unsaved changes?`, {
        title: 'umlaut',
        kind: 'warning',
        buttons: { ok: 'Reload', cancel: 'Keep Mine' },
      });
      if (answer !== 'Reload') return;
    }
    saved = disk;
    if (workspace) workspace.replaceText(disk);
    else load({ path: path!, name, text: disk });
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
  };
}

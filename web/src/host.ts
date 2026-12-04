// Where diagrams come from and go to. The app shows either the library or one open document.
// In the browser, the library lives in IndexedDB and edits save themselves; the desktop app (Tauri)
// keeps the library in a folder on disk, and opens, saves and watches files. The Tauri host is
// loaded only inside the desktop app, so the browser build never runs Tauri code.
import { BrowserLibrary } from './browserLibrary';
import { baseName, joinPath, parentOf, type Library } from './library';

/** Whether the open document's text is stored: `saving` while the browser's automatic save is
 *  pending, `unsaved` while the desktop file has changes not saved yet. */
export type SaveState = 'saved' | 'saving' | 'unsaved';

/** A document to show. A new `id` means another file was loaded: the workspace starts over. */
export interface HostDocument {
  id: number;
  text: string;
  /** File name, for the toolbar. */
  name: string;
  save: SaveState;
  /** Whether `renameDocument` can rename it (a new desktop diagram gets its name when saved). */
  renamable: boolean;
  /** A class or member name to select and show once the diagram is drawn. */
  focus?: string;
}

/** What the host may do with the mounted workspace. */
export interface HostWorkspace {
  getText(): string;
  /** Replaces the whole text as one undoable edit. */
  replaceText(text: string): void;
}

export interface Host {
  library: Library;
  /** The open document, or null while the library is shown. */
  document(): HostDocument | null;
  /** Calls `onLoad` whenever `document()` changes; returns the unsubscribe. */
  subscribe(onLoad: () => void): () => void;
  /** Called by the workspace once its editor exists; returns the cleanup. */
  connect(workspace: HostWorkspace): () => void;
  /** Called on every text change. */
  textChanged(text: string): void;
  /** Opens a library diagram, at the class or member named `focus` when given. */
  openDiagram(path: string, focus?: string): void;
  /** Closes the document (asking about unsaved changes first) and shows the library. */
  showLibrary(): void;
  /** Renames the open document's file to `name` (with its extension) where it is; rejects with a
   *  message for the user (name taken or invalid). */
  renameDocument(name: string): Promise<void>;
  /** Saves an exported file named `name`: a download in the browser, where the user chooses in
   *  the desktop app's save dialog. Resolves false when the user cancelled. */
  saveExport(name: string, data: Blob): Promise<boolean>;
  /** Saves the open document now; rejects with a message when it could not. Only where saving
   *  is otherwise automatic (the browser): the desktop app saves from its File menu. */
  saveNow?(): Promise<void>;
}

/** Runs tasks one at a time, in the order given; a failed task does not stop the next. */
export function taskQueue() {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const done = queue.then(task);
    queue = done.catch(() => undefined);
    return done;
  };
}

/** `doc` with `change` applied, or null when that changes nothing (so the host need not notify). */
export const patched = (doc: HostDocument | null, change: Partial<HostDocument>): HostDocument | null =>
  !doc || Object.entries(change).every(([k, v]) => doc[k as keyof HostDocument] === v) ? null : { ...doc, ...change };

/** Hands `data` to the browser as a download named `name`. */
function download(name: string, data: Blob) {
  const url = URL.createObjectURL(data);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** In the browser the address names the open diagram (`#/edit/<path>`), so reloading and the
 *  back button work; any other address shows the library. */
const EDIT = '#/edit/';
const pathInUrl = () => (location.hash.startsWith(EDIT) ? decodeURIComponent(location.hash.slice(EDIT.length)) : null);
export const editUrl = (path: string) => EDIT + encodeURIComponent(path);

const SAVE_DELAY = 300;

async function createBrowserHost(): Promise<Host> {
  const library = await BrowserLibrary.open();
  let doc: HostDocument | null = null;
  let path: string | null = null;
  let id = 0;
  let unsaved: { path: string; text: string } | null = null;
  /** Where openDiagram asked the next diagram to open; a reload shows the whole diagram. */
  let focus: string | undefined;
  let timer: number | undefined;
  const subscribers = new Set<() => void>();
  const notify = () => subscribers.forEach((f) => f());

  /** Updates the open document in place (same id: the workspace stays); notifies only on a change,
   *  as every keystroke sets the save state. */
  const update = (change: Partial<HostDocument>) => {
    const next = patched(doc, change);
    if (next) {
      doc = next;
      notify();
    }
  };

  // Loads, renames and saves run one at a time, in the order asked.
  const serial = taskQueue();

  const flush = async () => {
    clearTimeout(timer);
    const job = unsaved;
    unsaved = null;
    if (!job) return true;
    try {
      await library.write(job.path, job.text);
      if (!unsaved && job.path === path) update({ save: 'saved' });
      return true;
    } catch (e) {
      console.warn('Could not save the diagram:', e);
      unsaved ??= job; // tried again with the next change or ⌘S
      if (job.path === path) update({ save: 'unsaved' });
      return false;
    }
  };

  const follow = async () => {
    await flush();
    const want = pathInUrl();
    const at = focus;
    focus = undefined;
    if (want === path && (doc || !want)) return;
    const entry = want ? await library.read(want) : undefined;
    if (want && !entry) history.replaceState(null, '', '#/'); // gone: show the library instead
    path = entry ? want : null;
    doc = entry ? { id: ++id, text: entry.text ?? '', name: baseName(entry.path), save: 'saved', renamable: true, focus: at } : null;
    notify();
  };

  const rename = async (name: string) => {
    if (!path || !doc) throw 'No diagram is open.';
    const from = path, to = joinPath(parentOf(from), name);
    await flush();
    await library.rename(from, to);
    path = to;
    // Text typed meanwhile is saved under the new name.
    if (unsaved?.path === from) unsaved.path = to;
    history.replaceState(null, '', editUrl(to));
    update({ name: baseName(to) });
  };

  const sync = () => serial(follow).catch((e) => console.warn('Could not open the diagram:', e));
  addEventListener('hashchange', () => void sync());
  addEventListener('pagehide', () => void flush());
  await sync();

  return {
    library,
    document: () => doc,
    subscribe: (onLoad) => {
      subscribers.add(onLoad);
      return () => subscribers.delete(onLoad);
    },
    connect: () => () => {},
    textChanged: (text) => {
      if (!path) return;
      unsaved = { path, text };
      update({ save: 'saving' });
      clearTimeout(timer);
      timer = window.setTimeout(() => void serial(flush), SAVE_DELAY);
    },
    openDiagram: (p, at) => {
      focus = at;
      location.hash = editUrl(p);
    },
    showLibrary: () => { location.hash = '#/'; },
    renameDocument: (name) => serial(() => rename(name)),
    saveNow: async () => {
      if (!(await serial(flush))) throw new Error('The diagram could not be saved. Your changes are kept; try again.');
    },
    saveExport: async (name, data) => {
      download(name, data);
      return true;
    },
  };
}

export async function createHost(): Promise<Host> {
  if ('__TAURI_INTERNALS__' in window) {
    const { createTauriHost } = await import('./tauriHost');
    return createTauriHost();
  }
  return createBrowserHost();
}

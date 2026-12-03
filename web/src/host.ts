// Where diagrams come from and go to. The app shows either the library or one open document.
// In the browser, the library lives in IndexedDB and edits save themselves; the desktop app (Tauri)
// keeps the library in a folder on disk, and opens, saves and watches files. The Tauri host is
// loaded only inside the desktop app, so the browser build never runs Tauri code.
import { BrowserLibrary } from './browserLibrary';
import { baseName, type Library } from './library';

/** A document to show. A new `id` means another file was loaded: the workspace starts over. */
export interface HostDocument {
  id: number;
  text: string;
  /** File name, for the toolbar. */
  name: string;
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
  /** Opens a library diagram. */
  openDiagram(path: string): void;
  /** Closes the document (asking about unsaved changes first) and shows the library. */
  showLibrary(): void;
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
  let timer: number | undefined;
  const subscribers = new Set<() => void>();

  const flush = async () => {
    clearTimeout(timer);
    const job = unsaved;
    unsaved = null;
    if (job) await library.write(job.path, job.text);
  };

  const follow = async () => {
    await flush();
    const want = pathInUrl();
    if (want === path && (doc || !want)) return;
    const entry = want ? await library.read(want) : undefined;
    if (want && !entry) history.replaceState(null, '', '#/'); // gone: show the library instead
    path = entry ? want : null;
    doc = entry ? { id: ++id, text: entry.text ?? '', name: baseName(entry.path) } : null;
    subscribers.forEach((f) => f());
  };
  // One load at a time, in the order the address changed.
  let queue = Promise.resolve();
  const sync = () => (queue = queue.then(follow).catch((e) => console.warn('Could not open the diagram:', e)));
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
      clearTimeout(timer);
      timer = window.setTimeout(() => void flush(), SAVE_DELAY);
    },
    openDiagram: (p) => { location.hash = editUrl(p); },
    showLibrary: () => { location.hash = '#/'; },
  };
}

export async function createHost(): Promise<Host> {
  if ('__TAURI_INTERNALS__' in window) {
    const { createTauriHost } = await import('./tauriHost');
    return createTauriHost();
  }
  return createBrowserHost();
}

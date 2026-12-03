// The library in the browser: folders and diagrams in IndexedDB, private to this browser. The
// first visit seeds it with the example diagrams.
import verticalFarm from '../../fixtures/demos/vertical-farm.puml?raw';
import visitor from '../../fixtures/demos/visitor.puml?raw';
import state from '../../fixtures/demos/state.puml?raw';
import decorator from '../../fixtures/demos/decorator.puml?raw';
import { freeName, isInside, pathError, parentOf, type Library, type LibraryEntry, type Listing } from './library';

const EXAMPLES_FOLDER = 'Examples';

/** The diagrams the first visit finds in the library, most recent first. */
const EXAMPLES: [string, string][] = [
  ['Vertical farm', verticalFarm],
  ['Visitor pattern', visitor],
  ['State pattern', state],
  ['Decorator pattern', decorator],
];

const ENTRIES = 'entries';
const META = 'meta';

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('The library could not be saved.'));
  });
}

function openDb(): Promise<IDBDatabase> {
  const r = indexedDB.open('umlaut-library', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore(ENTRIES, { keyPath: 'path' });
    r.result.createObjectStore(META);
  };
  return request(r);
}

export class BrowserLibrary implements Library {
  readonly trash = false;
  private constructor(private db: IDBDatabase) {}

  static async open(): Promise<BrowserLibrary> {
    const lib = new BrowserLibrary(await openDb());
    await lib.seed();
    return lib;
  }

  private async seed() {
    const tx = this.db.transaction([ENTRIES, META], 'readwrite');
    const meta = tx.objectStore(META);
    if (!(await request(meta.get('seeded')))) {
      const now = Date.now();
      const entries = tx.objectStore(ENTRIES);
      entries.put({ path: EXAMPLES_FOLDER, kind: 'folder', modified: now, created: now, text: null } satisfies LibraryEntry);
      EXAMPLES.forEach(([name, text], i) => {
        const at = now - i; // keeps the listed order when sorted by last modified
        entries.put({ path: `${EXAMPLES_FOLDER}/${name}.puml`, kind: 'diagram', modified: at, created: at, text } satisfies LibraryEntry);
      });
      meta.put(true, 'seeded');
    }
    await done(tx);
  }

  private async all(): Promise<LibraryEntry[]> {
    return request(this.db.transaction(ENTRIES).objectStore(ENTRIES).getAll());
  }

  private async starred(): Promise<string[]> {
    return (await request(this.db.transaction(META).objectStore(META).get('starred'))) ?? [];
  }

  async list(): Promise<Listing> {
    const [entries, starred] = await Promise.all([this.all(), this.starred()]);
    return { root: null, entries, starred };
  }

  async read(path: string): Promise<LibraryEntry | undefined> {
    const e: LibraryEntry | undefined = await request(this.db.transaction(ENTRIES).objectStore(ENTRIES).get(path));
    return e?.kind === 'diagram' ? e : undefined;
  }

  /** Saves a diagram's text; does nothing if it is gone. */
  async write(path: string, text: string): Promise<void> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    const e: LibraryEntry | undefined = await request(store.get(path));
    if (e && e.text !== text) store.put({ ...e, text, modified: Date.now() });
    await done(tx);
  }

  /** Checks that `path` can be created: a valid name in an existing folder, not taken. */
  private async checkNew(store: IDBObjectStore, path: string) {
    const err = pathError(path);
    if (err) throw err;
    const parent = parentOf(path);
    if (parent && (await request(store.get(parent)))?.kind !== 'folder') throw 'That folder no longer exists.';
    const taken = (await request(store.getAllKeys())) as string[];
    if (taken.some((k) => k.toLowerCase() === path.toLowerCase())) throw 'A folder or diagram with that name already exists.';
  }

  async createFolder(path: string): Promise<void> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    await this.checkNew(store, path);
    const now = Date.now();
    store.put({ path, kind: 'folder', modified: now, created: now, text: null } satisfies LibraryEntry);
    await done(tx);
  }

  /** Keeps LF line endings, as the editor expects (the desktop app converts when it loads a file). */
  async createDiagram(folder: string, name: string, text: string): Promise<string> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    // A free name, so checkNew only checks the name and that the folder exists.
    const path = freeName((await request(store.getAllKeys())) as string[], folder, name, '.puml');
    await this.checkNew(store, path);
    const now = Date.now();
    store.put({ path, kind: 'diagram', modified: now, created: now, text: text.replace(/\r\n/g, '\n') } satisfies LibraryEntry);
    await done(tx);
    return path;
  }

  /** Applies `move` to the path of `path` and everything under it (null deletes), stars included. */
  private async remap(path: string, move: ((p: string) => string) | null, check?: (store: IDBObjectStore) => Promise<void>) {
    const tx = this.db.transaction([ENTRIES, META], 'readwrite');
    const store = tx.objectStore(ENTRIES);
    const meta = tx.objectStore(META);
    await check?.(store);
    const affected = (e: { path: string }) => e.path === path || isInside(e.path, path);
    const all: LibraryEntry[] = await request(store.getAll());
    if (!all.some((e) => e.path === path)) throw 'That folder or diagram no longer exists.';
    for (const e of all.filter(affected)) {
      store.delete(e.path);
      if (move) store.put({ ...e, path: move(e.path) });
    }
    const starred: string[] = (await request(meta.get('starred'))) ?? [];
    meta.put(starred.flatMap((s) => (affected({ path: s }) ? (move ? [move(s)] : []) : [s])), 'starred');
    await done(tx);
  }

  rename(from: string, to: string): Promise<void> {
    if (to === from) return Promise.resolve();
    if (isInside(to, from)) return Promise.reject('A folder cannot move into itself.');
    return this.remap(from, (p) => to + p.slice(from.length), async (store) => {
      // A change of case only is the same entry.
      if (to.toLowerCase() !== from.toLowerCase()) await this.checkNew(store, to);
      else { const err = pathError(to); if (err) throw err; }
    });
  }

  remove(path: string): Promise<void> {
    return this.remap(path, null);
  }

  async setStarred(path: string, on: boolean): Promise<void> {
    const tx = this.db.transaction(META, 'readwrite');
    const meta = tx.objectStore(META);
    const starred: string[] = ((await request(meta.get('starred'))) ?? []).filter((s: string) => s !== path);
    meta.put(on ? [...starred, path] : starred, 'starred');
    await done(tx);
  }
}


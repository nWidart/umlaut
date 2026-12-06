// The library in the browser: folders and diagrams in IndexedDB, private to this browser. The
// first visit seeds it with the example diagrams.
import verticalFarm from '../../fixtures/demos/vertical-farm.puml?raw';
import visitor from '../../fixtures/demos/visitor.puml?raw';
import state from '../../fixtures/demos/state.puml?raw';
import decorator from '../../fixtures/demos/decorator.puml?raw';
import type { DiagramKind } from './model';
import { checkDetails, freeName, isInside, pathError, parentOf, versionId, type Library, type LibraryEntry, type Listing, type Version, type VersionDetails } from './library';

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
/** Versions of the diagrams: their details (VersionRecord) and, apart so that listing them loads
 *  no text, their snapshots (SnapshotRecord). Both are keyed by [diagram path, version id]. */
const VERSIONS = 'versions';
const SNAPSHOTS = 'snapshots';

type VersionRecord = Version & { path: string };
interface SnapshotRecord {
  path: string;
  id: string;
  text: string;
}

/** Key ranges of the versions of the diagram `path` and of every diagram under it (a folder). */
const versionsOf = (path: string) => [IDBKeyRange.bound([path], [path, []]), IDBKeyRange.bound([`${path}/`], [`${path}0`])];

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
  const r = indexedDB.open('umlaut-library', 2);
  r.onupgradeneeded = (e) => {
    const db = r.result;
    if (e.oldVersion < 1) {
      db.createObjectStore(ENTRIES, { keyPath: 'path' });
      db.createObjectStore(META);
    }
    if (e.oldVersion < 2) {
      db.createObjectStore(VERSIONS, { keyPath: ['path', 'id'] });
      db.createObjectStore(SNAPSHOTS, { keyPath: ['path', 'id'] });
    }
  };
  return request(r);
}

/** The details of the versions of the diagram `path` in `store`, oldest first. */
async function versionsIn(store: IDBObjectStore, path: string): Promise<Version[]> {
  const records: VersionRecord[] = await request(store.getAll(versionsOf(path)[0]));
  return records.map(({ path: _, ...v }) => v).sort((a, b) => a.createdAt - b.createdAt);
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
    const [entries, starred, versions] = await Promise.all([
      this.all(),
      this.starred(),
      request<VersionRecord[]>(this.db.transaction(VERSIONS).objectStore(VERSIONS).getAll()),
    ]);
    const summaries = new Map<string, { count: number; latest: Version }>();
    for (const v of versions) {
      const s = summaries.get(v.path);
      if (!s) summaries.set(v.path, { count: 1, latest: v });
      else summaries.set(v.path, { count: s.count + 1, latest: v.createdAt >= s.latest.createdAt ? v : s.latest });
    }
    return {
      root: null,
      starred,
      entries: entries.map((e) => {
        const s = summaries.get(e.path);
        return s ? { ...e, versions: { count: s.count, latest: s.latest.tag } } : e;
      }),
    };
  }

  /** The versions of the diagram `path`, oldest first. */
  async versions(path: string): Promise<Version[]> {
    return versionsIn(this.db.transaction(VERSIONS).objectStore(VERSIONS), path);
  }

  async readVersion(path: string, id: string): Promise<string> {
    const s: SnapshotRecord | undefined = await request(this.db.transaction(SNAPSHOTS).objectStore(SNAPSHOTS).get([path, id]));
    if (!s) throw 'That version no longer exists.';
    return s.text;
  }

  /** Releases a version of the diagram `path`: a snapshot of its saved text. */
  async release(path: string, details: VersionDetails): Promise<Version> {
    const tx = this.db.transaction([ENTRIES, VERSIONS, SNAPSHOTS], 'readwrite');
    const versions = tx.objectStore(VERSIONS);
    const entry: LibraryEntry | undefined = await request(tx.objectStore(ENTRIES).get(path));
    if (entry?.kind !== 'diagram') throw 'That diagram no longer exists.';
    const all = await versionsIn(versions, path);
    const createdAt = Date.now();
    const version: Version = { ...checkDetails(details, all), id: versionId(all, createdAt), createdAt };
    versions.put({ ...version, path } satisfies VersionRecord);
    tx.objectStore(SNAPSHOTS).put({ path, id: version.id, text: entry.text ?? '' } satisfies SnapshotRecord);
    await done(tx);
    return version;
  }

  async updateVersion(path: string, id: string, details: VersionDetails): Promise<Version> {
    const tx = this.db.transaction(VERSIONS, 'readwrite');
    const store = tx.objectStore(VERSIONS);
    const all = await versionsIn(store, path);
    const old = all.find((v) => v.id === id);
    if (!old) throw 'That version no longer exists.';
    const version: Version = { id, createdAt: old.createdAt, ...checkDetails(details, all, id) };
    store.put({ ...version, path } satisfies VersionRecord);
    await done(tx);
    return version;
  }

  async deleteVersion(path: string, id: string): Promise<void> {
    const tx = this.db.transaction([VERSIONS, SNAPSHOTS], 'readwrite');
    tx.objectStore(VERSIONS).delete([path, id]);
    tx.objectStore(SNAPSHOTS).delete([path, id]);
    await done(tx);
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

  /** Keeps the type the diagram `path` is shown as (see LibraryEntry.diagram); does nothing if it
   *  is gone. Not an edit: the diagram keeps its last modified time. */
  async setDiagram(path: string, diagram: DiagramKind): Promise<void> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    const e: LibraryEntry | undefined = await request(store.get(path));
    if (e && e.diagram !== diagram) store.put({ ...e, diagram });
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
  async createDiagram(folder: string, name: string, text: string, diagram?: DiagramKind): Promise<string> {
    const tx = this.db.transaction(ENTRIES, 'readwrite');
    const store = tx.objectStore(ENTRIES);
    // A free name, so checkNew only checks the name and that the folder exists.
    const path = freeName((await request(store.getAllKeys())) as string[], folder, name, '.puml');
    await this.checkNew(store, path);
    const now = Date.now();
    store.put({ path, kind: 'diagram', modified: now, created: now, text: text.replace(/\r\n/g, '\n'), diagram } satisfies LibraryEntry);
    await done(tx);
    return path;
  }

  /** Applies `move` to the path of `path` and everything under it (null deletes), stars and
   *  versions included. */
  private async remap(path: string, move: ((p: string) => string) | null, check?: (store: IDBObjectStore) => Promise<void>) {
    const tx = this.db.transaction([ENTRIES, META, VERSIONS, SNAPSHOTS], 'readwrite');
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
    for (const store of [tx.objectStore(VERSIONS), tx.objectStore(SNAPSHOTS)]) {
      for (const range of versionsOf(path)) {
        const records: (VersionRecord | SnapshotRecord)[] = await request(store.getAll(range));
        for (const r of records) {
          store.delete([r.path, r.id]);
          if (move) store.put({ ...r, path: move(r.path) });
        }
      }
    }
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


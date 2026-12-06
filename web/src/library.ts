// The diagram library: folders and diagrams, addressed by paths relative to the library with `/`
// between names. The desktop app keeps it in a folder on disk (desktop/src-tauri/src/library.rs);
// the browser keeps it in IndexedDB (browserLibrary.ts). Both behave the same as seen from here.
import type { DiagramKind } from './model';

export interface LibraryEntry {
  path: string;
  kind: 'folder' | 'diagram';
  /** Milliseconds since the epoch. */
  modified: number;
  created: number;
  /** Diagrams only; null when too large to load with the list. */
  text: string | null;
  /** Diagrams with versions only: how many, and the newest one's tag. */
  versions?: { count: number; latest: string };
  /** Diagrams in the browser only (the desktop app keeps it in its library config): the type
   *  the diagram was last shown as, which a text that decides no type (an empty one) opens as.
   *  Never written into the text. */
  diagram?: DiagramKind;
}

/** A released version of a diagram: a snapshot of its text, which never changes, and details
 *  the user can edit. The desktop app keeps versions in desktop/src-tauri/src/versions.rs, the
 *  browser in IndexedDB (browserLibrary.ts). */
export interface Version extends VersionDetails {
  /** Digits only. */
  id: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
}

export interface VersionDetails {
  tag: string;
  label?: string;
  notes?: string;
}

/** `details` trimmed, without an empty label or notes; throws a message for the user when the tag
 *  is empty or another version (not `except`) has it. Mirrors versions.rs. */
export function checkDetails(details: VersionDetails, versions: Version[], except?: string): VersionDetails {
  const tag = details.tag.trim();
  if (!tag) throw 'Enter a tag.';
  if (versions.some((v) => v.id !== except && v.tag.toLowerCase() === tag.toLowerCase())) throw `A version tagged ${tag} already exists.`;
  const label = details.label?.trim() || undefined, notes = details.notes?.trim() || undefined;
  return { tag, ...(label && { label }), ...(notes && { notes }) };
}

/** The tag to suggest for the next version: one more than the highest number a tag starts with
 *  ("v3" after "v2" or "v2.1"), "v1" for the first. */
export function nextTag(versions: Version[]): string {
  const numbers = versions.map((v) => /^v?(\d+)/i.exec(v.tag.trim())?.[1]).filter((n) => n !== undefined).map(Number);
  return `v${Math.max(0, ...numbers) + 1}`;
}

/** An id for a version released at `time` that none of `versions` has: the time, or the next
 *  free number after it. Mirrors versions.rs. */
export function versionId(versions: Version[], time: number): string {
  let n = time;
  while (versions.some((v) => v.id === String(n))) n++;
  return String(n);
}

export interface Listing {
  /** Where the library lives, for display (a folder on disk), or null in the browser. */
  root: string | null;
  entries: LibraryEntry[];
  starred: string[];
}

/** Every method rejects with a message for the user when it fails. */
export interface Library {
  list(): Promise<Listing>;
  createFolder(path: string): Promise<void>;
  /** Creates a diagram holding `text`, named after `name` (numbered if taken); returns its path.
   *  `diagram`: the type a text that decides none (a blank one) opens as. */
  createDiagram(folder: string, name: string, text: string, diagram?: DiagramKind): Promise<string>;
  /** Renames or moves; never replaces an existing entry. */
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  setStarred(path: string, starred: boolean): Promise<void>;
  /** Removing moves to the system trash (desktop) rather than deleting for good (browser). */
  readonly trash: boolean;
  /** Lets the user pick another library folder; resolves true when it changed. Desktop only. */
  changeLocation?(): Promise<boolean>;
}

export const BLANK = '@startuml\n\n@enduml\n';

/** What a new diagram can start from. */
export interface Template {
  /** The diagram type the template's text makes; the new-diagram dialog groups templates by it. */
  diagram: DiagramKind;
  name: string;
  description: string;
  text: string;
}

export const TEMPLATES: Template[] = [
  { diagram: 'class', name: 'Blank', description: 'An empty diagram', text: BLANK },
  {
    diagram: 'class',
    name: 'Layered service',
    description: 'Controller, service and repository packages',
    text: `@startuml

package "api" {
    class OrderController {
        +place(request: OrderRequest): OrderResponse
        +find(id: Long): OrderResponse
    }
}

package "service" {
    interface OrderService {
        +place(order: Order): Order
        +find(id: Long): Order
    }
    class DefaultOrderService implements OrderService
}

package "repository" {
    interface OrderRepository {
        +save(order: Order): Order
        +findById(id: Long): Order
    }
}

OrderController --> OrderService
DefaultOrderService --> OrderRepository

@enduml
`,
  },
  {
    diagram: 'class',
    name: 'Domain model',
    description: 'Entities, a value object and an enum',
    text: `@startuml

entity Customer {
    id: UUID
    name: String
    email: String
}

entity Order {
    id: UUID
    placedAt: Instant
    status: OrderStatus
}

class OrderLine {
    quantity: int
    unitPrice: Money
}

entity Product {
    sku: String
    name: String
    price: Money
}

enum OrderStatus {
    DRAFT
    PLACED
    SHIPPED
    CANCELLED
}

Customer "1" -- "*" Order : places
Order "1" *-- "1..*" OrderLine : contains
OrderLine "*" --> "1" Product
Order --> OrderStatus

@enduml
`,
  },
  // Written as the canvas writes: declared participants, `++`/`--` for bars, replies as explicit
  // arrows. A blank text decides no type: the library keeps the type it was created as.
  { diagram: 'sequence', name: 'Blank', description: 'An empty diagram', text: BLANK },
  {
    diagram: 'sequence',
    name: 'Request and reply',
    description: 'A user, an API and a database, with activations',
    text: `@startuml

actor User
participant API
database Database

User -> API ++ : GET /orders/42
API -> Database ++ : find order 42
Database --> API -- : order
API --> User -- : 200 OK

@enduml
`,
  },
  {
    diagram: 'sequence',
    name: 'Login with alt',
    description: 'A divider, a loop, a note and alternatives',
    text: `@startuml

actor User
participant "Web app" as App
participant "Auth service" as Auth

== Sign in ==

User -> App : Enter email and password
loop up to 3 attempts
    App -> Auth : verify(email, password)
    note right: Compares the password hash
    alt valid
        Auth --> App : session token
        App --> User : Show the dashboard
    else invalid
        Auth --> App : rejected
        App --> User : Ask again
    end
end

@enduml
`,
  },
];
export const EXTENSIONS = ['puml', 'plantuml', 'pu', 'iuml', 'wsd'];

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const isInside = (path: string, folder: string) => !folder || path.startsWith(`${folder}/`);

/** Whether a file name ends in a PlantUML extension. */
export function isDiagramFile(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && EXTENSIONS.includes(name.slice(dot + 1).toLowerCase());
}

/** File name without its PlantUML extension: what the library shows as a diagram's name. */
export function displayName(path: string): string {
  const name = baseName(path);
  return isDiagramFile(name) ? name.slice(0, name.lastIndexOf('.')) : name;
}

/** The extension (with its dot) a renamed diagram keeps. */
export function extensionOf(path: string): string {
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot) : '';
}

/** Why `name` cannot name a folder or diagram, or null. Mirrors library.rs. */
export function nameError(name: string): string | null {
  if (!name.trim()) return 'Enter a name.';
  if (name.startsWith('.')) return 'A name cannot start with a dot.';
  if (/[/\\:\0]/.test(name)) return 'A name cannot contain / \\ or :';
  return null;
}

/** Why `path` cannot name a folder or diagram (the first bad name in it), or null. */
export const pathError = (path: string) => path.split('/').map(nameError).find(Boolean) ?? null;

export type SortKey = 'modified' | 'name' | 'created';
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'modified', label: 'Last modified' },
  { key: 'name', label: 'Name' },
  { key: 'created', label: 'Date created' },
];

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Names A to Z, dates newest first. */
export function sortEntries<T extends LibraryEntry>(entries: T[], key: SortKey): T[] {
  const byName = (a: T, b: T) => collator.compare(displayName(a.path), displayName(b.path));
  return [...entries].sort((a, b) => (key === 'name' ? byName(a, b) : b[key] - a[key] || byName(a, b)));
}

/** A character of a class, member or package name, as search results and the editor read them. */
export const NAME_CHAR = /[\w$]/;

/** The words of a search, lowercased. */
const queryWords = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Whether a diagram's name or text contains every word of `query`, ignoring case. */
export function matches(entry: LibraryEntry, query: string): boolean {
  const words = queryWords(query);
  const hay = `${displayName(entry.path)}\n${entry.text ?? ''}`.toLowerCase();
  return words.every((w) => hay.includes(w));
}

/** What a search hit inside the diagram's text rather than its name: the symbol around a match of
 *  each word the name lacks, such as a class, member or package name; outside comments if it can. */
export function matchedSymbols(entry: LibraryEntry, query: string): string[] {
  const name = displayName(entry.path).toLowerCase();
  const text = entry.text ?? '';
  const lower = text.toLowerCase();
  const inComment = (at: number) => text.slice(text.lastIndexOf('\n', at) + 1, at).trimStart().startsWith("'");
  const found = new Set<string>();
  for (const w of queryWords(query)) {
    const first = name.includes(w) ? -1 : lower.indexOf(w);
    if (first < 0) continue;
    let at = first;
    while (at >= 0 && inComment(at)) at = lower.indexOf(w, at + 1);
    if (at < 0) at = first;
    let start = at, end = at + w.length;
    while (start > 0 && NAME_CHAR.test(text[start - 1])) start--;
    while (end < text.length && NAME_CHAR.test(text[end])) end++;
    found.add(text.slice(start, end));
  }
  return [...found];
}

/** A path for a copy of `name` in `folder` that no entry uses: "name", "name 2", … */
export function freeName(taken: Iterable<string>, folder: string, name: string, ext = ''): string {
  const used = new Set([...taken].map((p) => p.toLowerCase()));
  for (let n = 1; ; n++) {
    const path = joinPath(folder, `${n === 1 ? name : `${name} ${n}`}${ext}`);
    if (!used.has(path.toLowerCase())) return path;
  }
}

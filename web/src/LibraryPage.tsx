// The library: every saved diagram, by folder, with search, stars and sorting. Opening a diagram
// hands it to the host, which shows it in the editor.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { isTyping } from './actions';
import { ContextMenu, createMenuHandle, MenuTrigger, SharedMenu, type MenuContent, type MenuItem, type MenuState } from './ui/Menu';
import { Tip } from './ui/Tooltip';
import type { Host } from './host';
import type { DiagramKind } from './model';
import { Chevron, DiagramIcon, FolderIcon, GridIcon, ImportIcon, LibraryIcon, ListIcon, LogoMark, MoreIcon, PlusIcon, SearchIcon, SequenceIcon, StarIcon } from './icons';
import {
  EXTENSIONS, SORTS, TEMPLATES, baseName, displayName, extensionOf, isDiagramFile, isInside, joinPath, matchedSymbols, matches, nameError, parentOf, sortEntries,
  type LibraryEntry, type Listing, type SortKey, type Template,
} from './library';
import { useStored } from './stored';
import { ThemeToggle } from './ThemeToggle';
import { Thumbnail, usePreview, type Preview } from './Thumbnail';
import { showToast } from './toast';
import { Dialog, DialogTitle } from './ui/Dialog';
import { Field, FieldControl } from './ui/Field';
import { Radio, RadioGroup } from './ui/RadioGroup';
import { Toggle, ToggleGroup } from './ui/ToggleGroup';
import { TextInput } from './TextInput';

type Scope = { kind: 'all' } | { kind: 'starred' } | { kind: 'folder'; path: string };
type View = 'grid' | 'list';
type Dialog =
  | { kind: 'new-diagram'; folder: string }
  | { kind: 'new-folder'; parent: string }
  | { kind: 'rename'; entry: LibraryEntry }
  | { kind: 'move'; entry: LibraryEntry }
  | { kind: 'delete'; entry: LibraryEntry };

/** The diagram types a new diagram can be, as the new-diagram dialog offers them. */
const DIAGRAM_TYPES: { kind: DiagramKind; label: string; icon: ReactNode }[] = [
  { kind: 'class', label: 'Class diagram', icon: <DiagramIcon /> },
  { kind: 'sequence', label: 'Sequence diagram', icon: <SequenceIcon /> },
];

const DRAG_TYPE = 'application/x-umlaut-path';
const DOTTED = EXTENSIONS.map((e) => `.${e}`);
/** Whether a drag carries files from the file manager. */
export const carriesFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer?.types.includes('Files');

/** Where the library was left, so coming back from a diagram returns there: the scope, the
 *  search, how far the diagrams were scrolled and which diagram was opened (focused again). */
const left: { scope: Scope; query: string; scroll: number; opened: string | null } = { scope: { kind: 'all' }, query: '', scroll: 0, opened: null };

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** "just now", "5 minutes ago", "yesterday", then a date. */
export function when(ms: number, now = Date.now()): string {
  const s = Math.round((ms - now) / 1000);
  if (s > -45) return 'just now';
  if (s > -3600) return relative.format(Math.round(s / 60), 'minute');
  if (s > -86400) return relative.format(Math.round(s / 3600), 'hour');
  if (s > -7 * 86400) return relative.format(Math.round(s / 86400), 'day');
  return dateFormat.format(ms);
}
export const exactly = (ms: number) => `${dateFormat.format(ms)}, ${timeFormat.format(ms)}`;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const movedMessage = (path: string, target: string) =>
  `Moved “${displayName(path)}” to ${target ? `“${baseName(target)}”` : 'the top level'}.`;

export function LibraryPage({ host }: { host: Host }) {
  const lib = host.library;
  const [listing, setListing] = useState<Listing | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scope, setScopeState] = useState<Scope>(left.scope);
  const [query, setQuery] = useState(left.query);
  const [sort, setSort] = useStored<SortKey>('umlaut.library.sort', SORTS.map((s) => s.key), 'modified');
  const [view, setView] = useStored<View>('umlaut.library.view', ['grid', 'list'], 'grid');
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  /** Files from the file manager are dragged over the page. */
  const [fileDrag, setFileDrag] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);

  const setScope = (s: Scope) => {
    left.scope = s;
    setScopeState(s);
    setQuery('');
  };

  /** Shows a diagram in the editor (at the class or member `focus`), remembering where the
   *  library was left. */
  const openDiagram = (path: string, focus?: string) => {
    left.query = query;
    left.scroll = content.current?.scrollTop ?? 0;
    left.opened = path;
    host.openDiagram(path, focus);
  };

  const reload = useCallback(async () => {
    try {
      setListing(await lib.list());
      setLoadError(null);
    } catch (e) {
      setLoadError(String(e));
    }
  }, [lib]);

  useEffect(() => {
    void reload();
    // Other programs may change the folder while the app is in the background.
    const onFocus = () => void reload();
    addEventListener('focus', onFocus);
    return () => removeEventListener('focus', onFocus);
  }, [reload]);

  /** Runs a change to the library, then shows the library as it is now. */
  const change = useCallback(async (task: () => Promise<unknown>, done?: string) => {
    try {
      await task();
      if (done) showToast(done);
    } catch (e) {
      showToast(String(e));
    }
    await reload();
  }, [reload]);

  // Back from a diagram: scrolled as it was, with the diagram's card focused.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!listing || restored.current || !content.current) return;
    restored.current = true;
    content.current.scrollTop = left.scroll;
    if (left.opened) content.current.querySelector<HTMLElement>(`[data-open="${CSS.escape(left.opened)}"]`)?.focus();
  }, [listing]);

  const entries = useMemo(() => listing?.entries ?? [], [listing]);
  const starred = useMemo(() => new Set(listing?.starred ?? []), [listing]);
  const folders = useMemo(() => sortEntries(entries.filter((e) => e.kind === 'folder'), 'name'), [entries]);
  const diagrams = useMemo(() => entries.filter((e) => e.kind === 'diagram'), [entries]);
  /** Subfolders by parent, and how many diagrams each folder holds (with its subfolders). */
  const { children, counts } = useMemo(() => {
    const children = new Map<string, LibraryEntry[]>();
    for (const f of folders) children.set(parentOf(f.path), [...(children.get(parentOf(f.path)) ?? []), f]);
    const counts = new Map<string, number>();
    for (const d of diagrams) {
      for (let p = parentOf(d.path); p; p = parentOf(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
    return { children, counts };
  }, [folders, diagrams]);
  const countIn = (p: string) => counts.get(p) ?? 0;

  // A folder deleted or renamed elsewhere: back to everything.
  const current: Scope = scope.kind === 'folder' && scope.path && listing && !folders.some((f) => f.path === scope.path) ? { kind: 'all' } : scope;
  const folder = current.kind === 'folder' ? current.path : null;
  const searching = query.trim() !== '';

  const shownDiagrams = useMemo(() => {
    const inScope = (e: LibraryEntry) => {
      switch (current.kind) {
        case 'all': return true;
        case 'starred': return starred.has(e.path);
        // A search looks in subfolders too.
        case 'folder': return searching ? isInside(e.path, folder!) : parentOf(e.path) === folder;
      }
    };
    return sortEntries(diagrams.filter((e) => inScope(e) && (!searching || matches(e, query))), sort);
  }, [diagrams, current.kind, folder, starred, searching, query, sort]);
  /** What the search found in each shown diagram's text rather than its name. */
  const matched = useMemo(
    () => new Map(searching ? shownDiagrams.map((d) => [d.path, matchedSymbols(d, query)]) : []),
    [shownDiagrams, searching, query],
  );
  const shownFolders = folder !== null && !searching ? children.get(folder) ?? [] : [];

  const open = (e: LibraryEntry) => (e.kind === 'folder' ? setScope({ kind: 'folder', path: e.path }) : openDiagram(e.path));
  /** Shows the star at once; only a failure re-reads the library. */
  const toggleStar = (e: LibraryEntry) => {
    const on = !starred.has(e.path);
    setListing((l) => l && { ...l, starred: on ? [...l.starred, e.path] : l.starred.filter((s) => s !== e.path) });
    lib.setStarred(e.path, on).catch((err) => { showToast(String(err)); void reload(); });
  };
  const remove = (e: LibraryEntry) =>
    lib.trash
      ? change(() => lib.remove(e.path), `Moved “${displayName(e.path)}” to the Trash.`)
      : setDialog({ kind: 'delete', entry: e });
  const moveTo = (e: LibraryEntry, target: string) => {
    if (parentOf(e.path) !== target) void change(() => lib.rename(e.path, joinPath(target, baseName(e.path))), movedMessage(e.path, target));
  };

  const menuFor = (e: LibraryEntry): MenuItem[] => [
    { label: 'Open', action: () => open(e) },
    ...(e.kind === 'diagram' ? [{ label: starred.has(e.path) ? 'Remove star' : 'Star', action: () => toggleStar(e) }] : []),
    { separator: true },
    { label: 'Rename…', action: () => setDialog({ kind: 'rename', entry: e }) },
    { label: 'Move to…', action: () => setDialog({ kind: 'move', entry: e }), disabled: !folders.length && !parentOf(e.path) },
    { separator: true },
    { label: lib.trash ? 'Move to Trash' : 'Delete…', danger: true, action: () => void remove(e) },
  ];
  /** An entry's menu, the same from a right-click and from its ⋯ button. */
  const menuOf = (e: LibraryEntry): MenuContent => () => ({ title: displayName(e.path), items: menuFor(e) });
  const menuProps = (e: LibraryEntry) => ({
    onContextMenu: (ev: MouseEvent) => { ev.preventDefault(); setMenu({ x: ev.clientX, y: ev.clientY, ...menuOf(e)() }); },
  });

  // "/" or ⌘F focuses the search field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === '/' && !isTyping(e.target)) || (e.key === 'f' && (e.metaKey || e.ctrlKey))) {
        if (dialog || menu) return;
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [dialog, menu]);

  // Drag a diagram or folder onto a folder to move it there.
  const dragProps = (e: LibraryEntry) => ({
    draggable: true,
    onDragStart: (ev: DragEvent) => {
      ev.dataTransfer.setData(DRAG_TYPE, e.path);
      ev.dataTransfer.effectAllowed = 'move';
    },
  });
  const dropProps = (target: string) => ({
    onDragOver: (ev: DragEvent) => {
      if (!ev.dataTransfer.types.includes(DRAG_TYPE)) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      setDropTarget(target);
    },
    onDragLeave: () => setDropTarget((t) => (t === target ? null : t)),
    onDrop: (ev: DragEvent) => {
      ev.preventDefault();
      setDropTarget(null);
      const e = entries.find((x) => x.path === ev.dataTransfer.getData(DRAG_TYPE));
      if (e) moveTo(e, target);
    },
    'data-drop': dropTarget === target ? '' : undefined,
  });

  const title = current.kind === 'all' ? 'All diagrams' : current.kind === 'starred' ? 'Starred' : folder === '' ? 'Library' : null;
  const newIn = folder ?? '';

  /** Copies PlantUML files into the current folder; a single one opens in the editor. */
  const importFiles = async (files: File[]) => {
    const wanted = files.filter((f) => isDiagramFile(f.name));
    const skipped = files.length - wanted.length;
    if (!wanted.length) {
      showToast(`Only PlantUML files (${DOTTED.join(', ')}) can be imported.`);
      return;
    }
    const imported: string[] = [];
    let failure: string | null = null;
    for (const f of wanted) {
      try {
        imported.push(await lib.createDiagram(newIn, displayName(f.name), await f.text()));
      } catch (e) {
        failure ??= `Could not import “${f.name}”: ${e}`;
      }
    }
    if (imported.length === 1 && !skipped && !failure) {
      openDiagram(imported[0]);
      return;
    }
    const notes = [
      imported.length && `Imported ${plural(imported.length, 'diagram')}.`,
      skipped && `Skipped ${plural(skipped, 'file')} that ${skipped === 1 ? 'is' : 'are'} not PlantUML.`,
      failure,
    ];
    showToast(notes.filter(Boolean).join(' '));
    await reload();
  };

  const tree = (parent: string, depth: number): ReactNode =>
    (children.get(parent) ?? []).map((f) => {
      const hasKids = children.has(f.path);
      const isOpen = !collapsed.has(f.path);
      return (
        <li key={f.path} role="treeitem" aria-expanded={hasKids ? isOpen : undefined} aria-selected={folder === f.path}>
          <div className="nav-row" style={{ paddingLeft: 8 + depth * 14 }}>
            {hasKids ? (
              <button
                className="twisty"
                aria-label={isOpen ? `Collapse ${baseName(f.path)}` : `Expand ${baseName(f.path)}`}
                onClick={() => setCollapsed((c) => { const n = new Set(c); if (isOpen) n.add(f.path); else n.delete(f.path); return n; })}
              >
                <Chevron open={isOpen} />
              </button>
            ) : <span className="twisty" />}
            <button
              className={`nav-item${folder === f.path ? ' current' : ''}`}
              onClick={() => setScope({ kind: 'folder', path: f.path })}
              {...menuProps(f)}
              {...dragProps(f)}
              {...dropProps(f.path)}
            >
              <FolderIcon />
              <span className="nav-label">{baseName(f.path)}</span>
              <span className="nav-count">{countIn(f.path) || ''}</span>
            </button>
          </div>
          {hasKids && isOpen && <ul role="group">{tree(f.path, depth + 1)}</ul>}
        </li>
      );
    });

  const empty = !shownDiagrams.length && !shownFolders.length;

  /** Does what a dialog asks; resolves with the error to show in it, or null once it closes. */
  const submitDialog = async (d: Dialog, value: string, template: Template): Promise<string | null> => {
    try {
      switch (d.kind) {
        case 'new-diagram':
          openDiagram(await lib.createDiagram(d.folder, value, template.text, template.diagram));
          return null; // the editor replaces the library
        case 'new-folder':
          await lib.createFolder(joinPath(d.parent, value));
          setCollapsed((c) => { const n = new Set(c); n.delete(d.parent); return n; });
          break;
        case 'rename': {
          const from = d.entry.path;
          const to = joinPath(parentOf(from), d.entry.kind === 'diagram' ? value + extensionOf(from) : value);
          await lib.rename(from, to);
          // Inside the renamed folder: follow it.
          if (folder !== null && (folder === from || isInside(folder, from))) setScope({ kind: 'folder', path: to + folder.slice(from.length) });
          break;
        }
        case 'move':
          await lib.rename(d.entry.path, joinPath(value, baseName(d.entry.path)));
          showToast(movedMessage(d.entry.path, value));
          break;
        case 'delete':
          await lib.remove(d.entry.path);
          showToast(`Deleted “${displayName(d.entry.path)}”.`);
          break;
      }
    } catch (e) {
      return String(e);
    }
    setDialog(null);
    void reload();
    return null;
  };

  return (
    <div
      className="library"
      // Files dragged in from the file manager: an overlay over the whole page takes the drop.
      onDragEnter={(ev) => { if (carriesFiles(ev)) setFileDrag(true); }}
    >
      <nav className="lib-side" aria-label="Library">
        <div className="lib-brand"><LogoMark />umlaut</div>
        <ul className="nav-list">
          <li>
            <button className={`nav-item${current.kind === 'all' ? ' current' : ''}`} onClick={() => setScope({ kind: 'all' })}>
              <GridIcon /><span className="nav-label">All diagrams</span><span className="nav-count">{diagrams.length || ''}</span>
            </button>
          </li>
          <li>
            <button className={`nav-item${current.kind === 'starred' ? ' current' : ''}`} onClick={() => setScope({ kind: 'starred' })}>
              <StarIcon filled={false} /><span className="nav-label">Starred</span><span className="nav-count">{starred.size || ''}</span>
            </button>
          </li>
        </ul>
        <div className="nav-head">
          <span>Folders</span>
          <Tip label="New folder">
            <button className="icon-btn" aria-label="New folder" onClick={() => setDialog({ kind: 'new-folder', parent: newIn })}>
              <PlusIcon />
            </button>
          </Tip>
        </div>
        <ul className="nav-list nav-tree" role="tree" aria-label="Folders">
          <li role="treeitem" aria-selected={folder === ''}>
            <div className="nav-row" style={{ paddingLeft: 8 }}>
              <span className="twisty" />
              <button className={`nav-item${folder === '' ? ' current' : ''}`} onClick={() => setScope({ kind: 'folder', path: '' })} {...dropProps('')}>
                <LibraryIcon /><span className="nav-label">Library</span>
              </button>
            </div>
            <ul role="group">{tree('', 1)}</ul>
          </li>
        </ul>
        <div className="lib-location">
          {listing?.root ? (
            <>
              <span className="loc-path" title={listing.root}>{listing.root}</span>
              {lib.changeLocation && <button className="link-btn" onClick={() => void change(async () => { if (await lib.changeLocation!()) setScope({ kind: 'all' }); })}>Change…</button>}
            </>
          ) : (
            <span className="loc-path">Saved in this browser</span>
          )}
          <ThemeToggle />
        </div>
      </nav>

      <main className="lib-main">
        <header className="lib-head">
          <div className="lib-title">
            {title ? <h1>{title}</h1> : (
              <h1 className="crumbs">
                <button className="crumb" onClick={() => setScope({ kind: 'folder', path: '' })} {...dropProps('')}>Library</button>
                {folder!.split('/').filter(Boolean).map((name, i, all) => {
                  const p = all.slice(0, i + 1).join('/');
                  return (
                    <span key={p} className="crumb-part">
                      <span className="crumb-sep" aria-hidden="true">/</span>
                      {i === all.length - 1 ? <span aria-current="page">{name}</span> : <button className="crumb" onClick={() => setScope({ kind: 'folder', path: p })} {...dropProps(p)}>{name}</button>}
                    </span>
                  );
                })}
              </h1>
            )}
            <p className="lib-sub">
              {listing && (searching
                ? `${plural(shownDiagrams.length, 'result')} for “${query.trim()}”`
                : [shownFolders.length && plural(shownFolders.length, 'folder'), plural(shownDiagrams.length, 'diagram')].filter(Boolean).join(', '))}
            </p>
          </div>
          <div className="lib-actions">
            <Tip label="Import PlantUML files into this folder">
              <button className="btn" onClick={() => fileInput.current?.click()}><ImportIcon />Import…</button>
            </Tip>
            <input
              ref={fileInput}
              type="file"
              accept={DOTTED.join(',')}
              multiple
              hidden
              aria-label="Import files"
              onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void importFiles(files); }}
            />
            {folder !== null && <button className="btn" onClick={() => setDialog({ kind: 'new-folder', parent: folder })}><FolderIcon />New folder</button>}
            <button className="btn primary" onClick={() => setDialog({ kind: 'new-diagram', folder: newIn })}><PlusIcon />New diagram</button>
          </div>
        </header>

        <div className="lib-bar">
          <label className="search">
            <SearchIcon />
            <TextInput
              ref={search}
              type="search"
              placeholder={current.kind === 'folder' && folder ? `Search in ${baseName(folder)}` : current.kind === 'starred' ? 'Search starred' : 'Search diagrams and classes'}
              aria-label="Search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }}
            />
            <kbd>/</kbd>
          </label>
          <span className="spacer" />
          <label className="sort">
            <span>Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </label>
          <ToggleGroup className="view-toggle" aria-label="View" value={view} onChange={setView}>
            <Tip label="Grid"><Toggle value="grid" aria-label="Grid"><GridIcon /></Toggle></Tip>
            <Tip label="List"><Toggle value="list" aria-label="List"><ListIcon /></Toggle></Tip>
          </ToggleGroup>
        </div>

        <div className="lib-content" ref={content}>
          {loadError ? (
            <div className="lib-empty">
              <h2>The library could not be opened</h2>
              <p>{loadError}</p>
              <div className="lib-empty-actions">
                <button className="btn" onClick={() => void reload()}>Try again</button>
                {lib.changeLocation && <button className="btn" onClick={() => void change(() => lib.changeLocation!())}>Choose another folder…</button>}
              </div>
            </div>
          ) : !listing ? null : empty ? (
            <EmptyState
              searching={searching}
              query={query}
              scope={current}
              onNew={() => setDialog({ kind: 'new-diagram', folder: newIn })}
              onClear={() => setQuery('')}
            />
          ) : view === 'grid' ? (
            <>
              {shownFolders.length > 0 && (
                <section aria-label="Folders">
                  <ul className="folder-grid">
                    {shownFolders.map((f) => (
                      <li key={f.path}>
                        <button
                          className="folder-tile"
                          onClick={() => open(f)}
                          {...menuProps(f)}
                          {...dragProps(f)}
                          {...dropProps(f.path)}
                        >
                          <FolderIcon />
                          <span className="folder-name">{baseName(f.path)}</span>
                          <span className="folder-count">{plural(countIn(f.path), 'diagram')}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {shownDiagrams.length > 0 && (
                <section aria-label="Diagrams">
                  <ul className="card-grid">
                    {shownDiagrams.map((d) => (
                      <DiagramCard
                        key={d.path}
                        entry={d}
                        starred={starred.has(d.path)}
                        showFolder={folder === null || searching}
                        matched={matched.get(d.path) ?? []}
                        onOpenAt={(m) => openDiagram(d.path, m)}
                        sort={sort}
                        onOpen={() => open(d)}
                        onStar={() => toggleStar(d)}
                        menu={menuOf(d)}
                        {...menuProps(d)}
                        drag={dragProps(d)}
                      />
                    ))}
                  </ul>
                </section>
              )}
            </>
          ) : (
            <table className="lib-table">
              <thead>
                <tr>
                  <th scope="col" className="col-name">Name</th>
                  <th scope="col">Folder</th>
                  <th scope="col" className="col-num">Classes</th>
                  <th scope="col">{sort === 'created' ? 'Created' : 'Modified'}</th>
                  <th scope="col"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {shownFolders.map((f) => (
                  <tr key={f.path} {...dropProps(f.path)} {...menuProps(f)}>
                    <td className="col-name">
                      <button className="row-open" onClick={() => open(f)} {...dragProps(f)}><FolderIcon /><span>{baseName(f.path)}</span></button>
                    </td>
                    <td className="muted-cell">{parentOf(f.path) || '—'}</td>
                    <td className="col-num muted-cell">{plural(countIn(f.path), 'diagram')}</td>
                    <td className="muted-cell" title={exactly(f.modified)}>{when(f.modified)}</td>
                    <td className="col-actions"><MoreButton name={baseName(f.path)} menu={menuOf(f)} /></td>
                  </tr>
                ))}
                {shownDiagrams.map((d) => (
                  <DiagramRow
                    key={d.path}
                    entry={d}
                    starred={starred.has(d.path)}
                    matched={matched.get(d.path) ?? []}
                    onOpenAt={(m) => openDiagram(d.path, m)}
                    sort={sort}
                    onOpen={() => open(d)}
                    onStar={() => toggleStar(d)}
                    menu={menuOf(d)}
                    {...menuProps(d)}
                    drag={dragProps(d)}
                  />
                ))}
              </tbody>
            </table>
          )}
        </div>
      </main>

      {fileDrag && (
        <div
          className="file-drop"
          onDragOver={(ev) => { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; }}
          onDragLeave={() => setFileDrag(false)}
          onDrop={(ev) => { ev.preventDefault(); setFileDrag(false); void importFiles([...ev.dataTransfer.files]); }}
        >
          <div className="file-drop-card">
            <ImportIcon />
            <span>Drop to import into {newIn ? `“${baseName(newIn)}”` : 'the library'}</span>
          </div>
        </div>
      )}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <SharedMenu handle={moreMenu} align="end" />
      {dialog && (
        <LibraryDialog
          dialog={dialog}
          folders={folders}
          onClose={() => setDialog(null)}
          onSubmit={(value, template) => submitDialog(dialog, value, template)}
        />
      )}
    </div>
  );
}

interface ItemProps {
  entry: LibraryEntry;
  starred: boolean;
  /** What a search found in the diagram's text rather than its name. */
  matched: string[];
  /** Opens the diagram at one of `matched`. */
  onOpenAt(symbol: string): void;
  sort: SortKey;
  onOpen(): void;
  onStar(): void;
  /** The entry's menu, from its ⋯ button or a right-click. */
  menu: MenuContent;
  onContextMenu(e: MouseEvent): void;
  drag: { draggable: boolean; onDragStart(e: DragEvent): void };
}

/** What a card and a row both show: the preview (drawn once on screen), name and time. */
function useItem<T extends HTMLElement>({ entry, sort }: ItemProps) {
  const ref = useRef<T>(null);
  return {
    ref,
    preview: usePreview(entry.path, entry.text, ref),
    time: sort === 'created' ? entry.created : entry.modified,
    name: displayName(entry.path),
  };
}

/** "matches `GrowTray`": why a search found a diagram whose name does not say; each name opens
 *  the diagram there. */
function Matched({ name, symbols, onOpenAt }: { name: string; symbols: string[]; onOpenAt(symbol: string): void }) {
  if (!symbols.length) return null;
  return (
    <span className="item-match">
      matches {symbols.map((m, i) => (
        <span key={m}>
          {i > 0 && ', '}
          <Tip label={`Open at ${m}`}>
            <button className="match-link" aria-label={`Open ${name} at ${m}`} onClick={() => onOpenAt(m)}><code>{m}</code></button>
          </Tip>
        </span>
      ))}
    </span>
  );
}

/** "3 errors", "12 classes" or "4 participants"; null while the preview is not drawn or for an
 *  empty diagram. */
function summary(preview: Preview | null | undefined): string | null {
  if (!preview) return null;
  if (preview.errors) return plural(preview.errors, 'error');
  if (!preview.count) return null;
  return preview.sequence ? plural(preview.count, 'participant') : plural(preview.count, 'class', 'classes');
}

function DiagramCard(props: ItemProps & { showFolder: boolean }) {
  const { entry, starred, matched, showFolder, sort, onOpen, onOpenAt, onStar, menu, onContextMenu, drag } = props;
  const { ref, preview, time, name } = useItem<HTMLLIElement>(props);
  const badge = summary(preview);
  return (
    <li ref={ref} className="card" onContextMenu={onContextMenu} {...drag}>
      <button className="card-open" onClick={onOpen} aria-label={`Open ${name}`} data-open={entry.path}>
        <Thumbnail preview={preview} />
      </button>
      {/* The whole card opens the diagram; the button above is its keyboard and screen-reader way in. */}
      <div className="card-body" onClick={(e) => { if (!(e.target as HTMLElement).closest('button')) onOpen(); }}>
        <div className="card-text">
          <span className="card-name" title={entry.path}>{name}</span>
          <Matched name={name} symbols={matched} onOpenAt={onOpenAt} />
          <span className="card-meta">
            {showFolder && parentOf(entry.path) && <span className="card-folder"><FolderIcon /><span>{baseName(parentOf(entry.path))}</span></span>}
            <span title={exactly(time)}>{sort === 'created' ? `Created ${when(time)}` : `Edited ${when(time)}`}</span>
            {badge && <span className={`card-badge${preview?.errors ? ' error' : ''}`}>{badge}</span>}
            <VersionBadge entry={entry} />
          </span>
        </div>
        <StarButton name={name} starred={starred} onClick={onStar} />
        <MoreButton name={name} menu={menu} />
      </div>
    </li>
  );
}

function DiagramRow(props: ItemProps) {
  const { entry, starred, matched, onOpen, onOpenAt, onStar, menu, onContextMenu, drag } = props;
  const { ref, preview, time, name } = useItem<HTMLTableRowElement>(props);
  return (
    <tr ref={ref} onContextMenu={onContextMenu}>
      <td className="col-name">
        <div className="row-name">
          <button className="row-open" onClick={onOpen} data-open={entry.path} {...drag}><DiagramIcon /><span>{name}</span></button>
          <VersionBadge entry={entry} />
          <Matched name={name} symbols={matched} onOpenAt={onOpenAt} />
        </div>
      </td>
      <td className="muted-cell">{parentOf(entry.path) || '—'}</td>
      <td className="col-num">{preview?.errors ? <span className="error-text">{summary(preview)}</span> : preview ? preview.count : '—'}</td>
      <td className="muted-cell" title={exactly(time)}>{when(time)}</td>
      <td className="col-actions">
        <StarButton name={name} starred={starred} onClick={onStar} />
        <MoreButton name={name} menu={menu} />
      </td>
    </tr>
  );
}

/** The latest version's tag, for a diagram that has versions. */
function VersionBadge({ entry }: { entry: LibraryEntry }) {
  if (!entry.versions) return null;
  const { count, latest } = entry.versions;
  return <span className="card-badge version-badge" title={`${plural(count, 'version')}, the latest ${latest}`}>{latest}</span>;
}

function StarButton({ name, starred, onClick }: { name: string; starred: boolean; onClick(): void }) {
  return (
    <Tip label={starred ? 'Remove star' : 'Star'}>
      <button className={`icon-btn star${starred ? ' on' : ''}`} aria-pressed={starred} aria-label={`Star ${name}`} onClick={onClick}>
        <StarIcon filled={starred} />
      </button>
    </Tip>
  );
}

/** The menu every ⋯ button opens, with the entry's items. */
const moreMenu = createMenuHandle();

function MoreButton({ name, menu }: { name: string; menu: MenuContent }) {
  return (
    <MenuTrigger handle={moreMenu} payload={menu} className="icon-btn more" aria-label={`More actions for ${name}`}>
      <MoreIcon />
    </MenuTrigger>
  );
}

function EmptyState({ searching, query, scope, onNew, onClear }: { searching: boolean; query: string; scope: Scope; onNew(): void; onClear(): void }) {
  if (searching) {
    return (
      <div className="lib-empty">
        <h2>No diagrams match “{query.trim()}”</h2>
        <p>Search looks at diagram names and their text, such as class and package names.</p>
        <div className="lib-empty-actions"><button className="btn" onClick={onClear}>Clear search</button></div>
      </div>
    );
  }
  if (scope.kind === 'starred') {
    return (
      <div className="lib-empty">
        <h2>No starred diagrams</h2>
        <p>Star the diagrams you work on most to find them here.</p>
      </div>
    );
  }
  return (
    <div className="lib-empty">
      <h2>{scope.kind === 'folder' && scope.path ? 'This folder is empty' : 'No diagrams yet'}</h2>
      <p>Create a class or sequence diagram, import a .puml file, or drag one here.</p>
      <div className="lib-empty-actions"><button className="btn primary" onClick={onNew}><PlusIcon />New diagram</button></div>
    </div>
  );
}

function TemplateThumbnail({ template }: { template: Template }) {
  const ref = useRef<HTMLDivElement>(null);
  // Template names cannot clash with library paths, which never hold a colon.
  const preview = usePreview(`template:${template.name}`, template.text, ref);
  return <div ref={ref} className="template-thumb"><Thumbnail preview={preview} /></div>;
}

/** The small dialogs: name a new diagram or folder, rename, move, confirm a deletion. */
function LibraryDialog({ dialog, folders, onClose, onSubmit }: {
  dialog: Dialog;
  folders: LibraryEntry[];
  onClose(): void;
  /** Resolves with an error to show, or null when done. `template` is for a new diagram. */
  onSubmit(value: string, template: Template): Promise<string | null>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const initial =
    dialog.kind === 'new-diagram' ? 'Untitled'
    : dialog.kind === 'rename' ? displayName(dialog.entry.path)
    : dialog.kind === 'move' ? parentOf(dialog.entry.path)
    : '';
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The type chosen last time, so someone who draws sequence diagrams lands on them.
  const [type, setType] = useStored<DiagramKind>('umlaut.library.newDiagram', DIAGRAM_TYPES.map((t) => t.kind), 'class');
  const [picked, setPicked] = useState<Template | null>(null);
  const templates = TEMPLATES.filter((t) => t.diagram === type);
  // Each type starts on its own first template.
  const template = picked?.diagram === type ? picked : templates[0];

  const named = dialog.kind !== 'move' && dialog.kind !== 'delete';
  const problem = named ? nameError(value) : null;
  const unchanged = (dialog.kind === 'rename' || dialog.kind === 'move') && value === initial;
  /** Why the dialog cannot do what it asks: under the name, when it has one. */
  const shown = error ?? (problem && value !== initial ? problem : null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || problem || unchanged) return;
    setBusy(true);
    const err = await onSubmit(value.trim() === value ? value : value.trim(), template);
    setBusy(false);
    if (err) setError(err);
  };

  const entry = 'entry' in dialog ? dialog.entry : null;
  const heading = {
    'new-diagram': 'New diagram',
    'new-folder': 'New folder',
    rename: `Rename ${entry?.kind}`,
    move: `Move “${entry && displayName(entry.path)}”`,
    delete: `Delete “${entry && displayName(entry.path)}”?`,
  }[dialog.kind];
  const confirm = { 'new-diagram': 'Create', 'new-folder': 'Create', rename: 'Rename', move: 'Move', delete: 'Delete' }[dialog.kind];

  // Where an entry may move: the top level or any folder but itself and its own subfolders.
  const targets = dialog.kind === 'move'
    ? ['', ...folders.map((f) => f.path)].filter((p) => dialog.entry.kind !== 'folder' || (p !== dialog.entry.path && !isInside(p, dialog.entry.path)))
    : [];

  return (
    // The name opens selected. Not with `select()`: it focuses the field at once, and Base UI then
    // focuses it again a frame later, taking the focus back from a control chosen in between.
    <Dialog className="lib-dialog" initialFocus={named ? () => { input.current?.setSelectionRange(0, input.current.value.length); return input.current; } : undefined} onClose={onClose}>
      <form onSubmit={submit}>
        <div className="dialog-head"><DialogTitle render={<h1 />}>{heading}</DialogTitle></div>
        {dialog.kind === 'new-diagram' && (
          <RadioGroup className="segmented" aria-label="Diagram type" value={type} onChange={setType}>
            {DIAGRAM_TYPES.map((t) => <Radio key={t.kind} value={t.kind}>{t.icon}{t.label}</Radio>)}
          </RadioGroup>
        )}
        {named && (
          <div className="field">
            <label htmlFor="lib-name">Name</label>
            <Field error={shown} errorClass="dialog-error">
              <FieldControl
                id="lib-name"
                ref={input}
                render={<TextInput />}
                value={value}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => { setValue(e.target.value); setError(null); }}
              />
            </Field>
            {dialog.kind === 'rename' && dialog.entry.kind === 'diagram' && <p className="field-note">The file keeps its {extensionOf(dialog.entry.path)} extension.</p>}
          </div>
        )}
        {dialog.kind === 'new-diagram' && (
          <RadioGroup className="templates" aria-labelledby="lib-templates" value={template} onChange={setPicked}>
            <span className="label" id="lib-templates">Start from</span>
            {templates.map((t) => (
              <Radio key={t.name} value={t} className="template">
                <span className="template-dot" aria-hidden />
                <span className="template-name">{t.name}</span>
                <span className="template-desc">{t.description}</span>
                <TemplateThumbnail template={t} />
              </Radio>
            ))}
          </RadioGroup>
        )}
        {dialog.kind === 'move' && (
          <div className="field">
            <label htmlFor="lib-target">Folder</label>
            <select id="lib-target" value={value} onChange={(e) => { setValue(e.target.value); setError(null); }}>
              {targets.map((p) => <option key={p} value={p}>{p ? p.split('/').join(' / ') : 'Library (top level)'}</option>)}
            </select>
          </div>
        )}
        {dialog.kind === 'delete' && (
          <p className="dialog-text">
            {dialog.entry.kind === 'folder'
              ? 'The folder and every diagram in it will be deleted from this browser. This cannot be undone.'
              : 'The diagram will be deleted from this browser. This cannot be undone.'}
          </p>
        )}
        {!named && <p className="dialog-error" role="alert">{shown ?? ''}</p>}
        <div className="dialog-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className={dialog.kind === 'delete' ? 'danger-solid' : 'primary'} disabled={busy || !!problem || unchanged}>{confirm}</button>
        </div>
      </form>
    </Dialog>
  );
}

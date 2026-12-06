// The open diagram's versions: release one (a snapshot of the text, with a tag and optional label
// and notes), and list them newest first, each with what it changed and what can be done with it.
// The host keeps them (host.ts); the workspace restores and duplicates (App.tsx).
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react';
import { GLYPH_CLASS, describe, summarize } from './changes';
import { diff } from './core';
import type { Versions } from './host';
import { Chevron, CloseIcon } from './icons';
import { checkDetails, nextTag, type Version, type VersionDetails } from './library';
import { exactly, when } from './LibraryPage';
import { errorMessage as message } from './textEdits';
import { TextArea, TextInput } from './TextInput';
import type { Diff } from './model';
import { Thumbnail, usePreview, useSeen } from './Thumbnail';
import { useToast } from './toast';
import { Tip } from './ui/Tooltip';

interface Props {
  versions: Versions;
  /** The text as it is when the panel opens, compared with the newest version. */
  text: string;
  /** Moves the keyboard to the release form (else to the list). */
  release: boolean;
  /** Replaces the text with a version's; the panel closes first. */
  onRestore(version: Version, text: string): void;
  /** Creates a library diagram from a version's text and opens it; rejects with a message. */
  onDuplicate(version: Version, text: string): Promise<void>;
  /** Shows what a version changed on the canvas; the panel closes first. */
  onCompare(version: Version): void;
  onClose(): void;
}

export function VersionsPanel({ versions, text, release, onRestore, onDuplicate, onCompare, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const tagInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  /** Oldest first; null while loading. */
  const [list, setList] = useState<Version[] | null>(null);
  const [toast, showToast] = useToast();
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setList(await versions.list());
    } catch (e) {
      setLoadError(message(e));
      setList([]);
    }
  }, [versions]);
  useEffect(() => { void reload(); }, [reload]);
  const snapshots = useSnapshots(versions);
  const [current] = useState(text);

  useLayoutEffect(() => ref.current?.showModal(), []);
  // Once loaded, the keyboard goes to the tag (Enter releases), or to the newest version.
  const listed = list !== null;
  useEffect(() => {
    if (!listed) return;
    const first = release ? null : listRef.current?.querySelector<HTMLElement>('button');
    (first ?? tagInput.current)?.focus();
  }, [release, listed]);

  const released = async (details: VersionDetails) => {
    const v = await versions.release(details);
    await reload();
    showToast(`Released ${v.tag}.`);
    // The form starts again, with the next tag.
    requestAnimationFrame(() => tagInput.current?.focus());
  };

  const newest = [...(list ?? [])].reverse();
  const latest = newest[0];
  const currentChanges = useChanges(latest && (() => snapshots.read(latest.id).then((t) => diff(t, current))), `${latest?.id}`);
  return (
    <dialog
      ref={ref}
      className="lib-dialog versions-dialog"
      aria-labelledby="versions-title"
      onClose={onClose}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      // Canvas shortcuts must not fire while the panel has the keyboard.
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="versions-head">
        <h1 id="versions-title">Versions</h1>
        <Tip label="Close"><button type="button" className="icon-btn" aria-label="Close versions" onClick={onClose}><CloseIcon /></button></Tip>
      </div>
      {list && (
        <ReleaseForm
          key={list.length} // starts again, with the next tag, after each release
          suggested={nextTag(list)}
          versions={list}
          tagRef={tagInput}
          onRelease={released}
        />
      )}
      {loadError && <p className="dialog-error" role="alert">{loadError}</p>}
      {list && !list.length && !loadError && (
        <p className="versions-empty">A version is a snapshot of this diagram that you release to come back to: restore it or copy it as a new diagram later.</p>
      )}
      {latest && (
        <section className="versions-current" aria-label="Current text">
          <div className="version-title">
            <span className="versions-current-name">Current text</span>
            <span className="version-date">compared with {latest.tag}</span>
          </div>
          <Changes diff={currentChanges} />
        </section>
      )}
      {newest.length > 0 && (
        <ul className="versions-list" ref={listRef} aria-label="Released versions">
          {newest.map((v, k) => (
            <VersionItem
              key={v.id}
              version={v}
              previous={newest[k + 1]}
              all={list!}
              versions={versions}
              snapshots={snapshots}
              onRestore={(text) => onRestore(v, text)}
              onDuplicate={(text) => onDuplicate(v, text)}
              onCompare={() => onCompare(v)}
              onChanged={reload}
              onDeleted={async () => {
                await reload();
                showToast(`Deleted ${v.tag}.`);
                tagInput.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      {toast && <div className="toast" role="status">{toast.message}</div>}
    </dialog>
  );
}

/** Tag, label and notes. Enter in the tag or the label submits the form. */
function DetailsFields({ details, onChange, tagRef }: { details: VersionDetails; onChange(d: VersionDetails): void; tagRef?: Ref<HTMLInputElement> }) {
  const id = useId();
  return (
    <div className="versions-fields">
      <div className="field versions-tag">
        <label htmlFor={`${id}-tag`}>Tag</label>
        <TextInput id={`${id}-tag`} ref={tagRef} value={details.tag} autoComplete="off" spellCheck={false} onChange={(e) => onChange({ ...details, tag: e.target.value })} />
      </div>
      <div className="field versions-label">
        <label htmlFor={`${id}-label`}>Label</label>
        <TextInput id={`${id}-label`} value={details.label ?? ''} placeholder="Optional" autoComplete="off" onChange={(e) => onChange({ ...details, label: e.target.value })} />
      </div>
      <div className="field versions-notes">
        <label htmlFor={`${id}-notes`}>Notes</label>
        <TextArea id={`${id}-notes`} value={details.notes ?? ''} placeholder="Optional" rows={2} onChange={(e) => onChange({ ...details, notes: e.target.value })} />
      </div>
    </div>
  );
}

/** Submits `details` checked against the other versions; shows what was refused. */
function useDetailsForm(initial: VersionDetails, versions: Version[], except: string | undefined, submit: (d: VersionDetails) => Promise<void>) {
  const [details, setDetails] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await submit(checkDetails(details, versions, except));
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const onChange = (d: VersionDetails) => { setDetails(d); setError(null); };
  return { details, onChange, error, busy, onSubmit };
}

function ReleaseForm({ suggested, versions, tagRef, onRelease }: {
  suggested: string;
  versions: Version[];
  tagRef: Ref<HTMLInputElement>;
  onRelease(details: VersionDetails): Promise<void>;
}) {
  const form = useDetailsForm({ tag: suggested }, versions, undefined, onRelease);
  return (
    <form className="versions-release" onSubmit={form.onSubmit} aria-label="Release a version">
      <DetailsFields details={form.details} onChange={form.onChange} tagRef={tagRef} />
      <p className="dialog-error" role="alert">{form.error ?? ''}</p>
      <div className="dialog-foot">
        <span className="versions-hint">Saves a snapshot of the diagram as it is now.</span>
        <button type="submit" className="primary" disabled={form.busy}>Release</button>
      </div>
    </form>
  );
}

/** Snapshot texts, each read once while the panel is open, and the diff between two of them. */
function useSnapshots(versions: Versions) {
  return useMemo(() => {
    const texts = new Map<string, Promise<string>>();
    const diffs = new Map<string, Promise<Diff>>();
    const read = (id: string) => {
      let text = texts.get(id);
      if (!text) {
        text = versions.read(id);
        texts.set(id, text);
        text.catch(() => texts.delete(id)); // read again next time
      }
      return text;
    };
    const between = (before: string, after: string) => {
      const key = `${before}>${after}`;
      let d = diffs.get(key);
      if (!d) {
        d = Promise.all([read(before), read(after)]).then(([b, a]) => diff(b, a));
        diffs.set(key, d);
        d.catch(() => diffs.delete(key));
      }
      return d;
    };
    return { read, between };
  }, [versions]);
}

/** What `load` resolves to (null: nothing to compare with), loaded again when `key` changes;
 *  undefined without `load`, while loading, or when it failed. */
function useChanges(load: (() => Promise<Diff | null>) | undefined, key: string): Diff | null | undefined {
  const [state, setState] = useState<{ key: string; diff: Diff | null } | null>(null);
  const run = useRef(load);
  run.current = load;
  useEffect(() => {
    const go = run.current;
    if (!go) return;
    let live = true;
    go().then((d) => { if (live) setState({ key, diff: d }); }, () => {});
    return () => { live = false; };
  }, [key]);
  return state?.key === key ? state.diff : undefined;
}

/** A diff's summary; a button that shows its list of changes when there are any. With `onPick`,
 *  each change is a button, which picks it (by its index in `describe`). */
export function Changes({ diff: d, onPick }: { diff: Diff | null | undefined; onPick?(line: number): void }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (d === undefined) return <p className="changes-summary" aria-hidden="true">&nbsp;</p>;
  const summary = d ? summarize(d.summary) : 'First version';
  if (!d || summary === 'No changes') return <p className="changes-summary">{summary}</p>;
  return (
    <div className="changes">
      <button type="button" className="changes-toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <Chevron open={open} />
        {summary}
      </button>
      {open && (
        <ul className="changes-list" id={id} aria-label="Changes">
          {describe(d).map((l, k) => (
            <li key={k} className={`change change-${GLYPH_CLASS[l.glyph]}`}>
              <span className="change-glyph" aria-hidden="true">{l.glyph}</span>
              {onPick ? <button type="button" className="change-pick" onClick={() => onPick(k)}>{l.text}</button> : <span>{l.text}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function VersionItem({ version: v, previous, all, versions, snapshots, onRestore, onDuplicate, onCompare, onChanged, onDeleted }: {
  version: Version;
  /** The version released before it; none for the first. */
  previous: Version | undefined;
  all: Version[];
  versions: Versions;
  snapshots: ReturnType<typeof useSnapshots>;
  onRestore(text: string): void;
  onDuplicate(text: string): Promise<void>;
  onCompare(): void;
  onChanged(): Promise<void>;
  onDeleted(): Promise<void>;
}) {
  const ref = useRef<HTMLLIElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const [text, setText] = useState<string | undefined>();
  const [mode, setMode] = useState<'view' | 'edit' | 'delete'>('view');
  const [error, setError] = useState<string | null>(null);
  // Version ids are digits: they cannot clash with library paths or templates in the cache.
  const preview = usePreview(`version:${v.id}`, text ?? null, ref);

  // Nothing is read before the item scrolls near the view.
  const seen = useSeen(ref);
  useEffect(() => {
    if (!seen) return;
    let live = true;
    snapshots.read(v.id).then((t) => { if (live) setText(t); }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [snapshots, v.id, seen]);
  const changes = useChanges(seen ? () => (previous ? snapshots.between(previous.id, v.id) : Promise.resolve(null)) : undefined, `${seen}:${previous?.id}`);

  /** Runs `task` with the snapshot's text, showing a failure on the item. */
  const withText = async (task: (t: string) => unknown) => {
    try {
      await task(text ?? (await snapshots.read(v.id)));
    } catch (e) {
      setError(message(e));
    }
  };
  const back = () => { setMode('view'); setError(null); requestAnimationFrame(() => editButton.current?.focus()); };
  const name = v.label ? `${v.tag}, ${v.label}` : v.tag;

  return (
    <li ref={ref} className="version" aria-label={name}>
      <div className="version-thumb"><Thumbnail preview={text === undefined ? undefined : preview} /></div>
      <div className="version-main">
        {mode === 'edit' ? (
          <EditForm version={v} all={all} versions={versions} onDone={async () => { await onChanged(); back(); }} onCancel={back} />
        ) : (
          <>
            <div className="version-title">
              <span className="version-tag">{v.tag}</span>
              {v.label && <span className="version-label">{v.label}</span>}
              <span className="version-date" title={exactly(v.createdAt)}>{when(v.createdAt)}</span>
            </div>
            {v.notes && <p className="version-notes">{v.notes}</p>}
            <Changes diff={changes} />
            {mode === 'delete' ? (
              <div className="version-confirm" role="group" aria-label={`Delete ${v.tag}?`}>
                <span>Delete {v.tag}? Its snapshot cannot be brought back.</span>
                <button type="button" className="btn" autoFocus onClick={back}>Cancel</button>
                <button type="button" className="btn danger" onClick={() => versions.remove(v.id).then(onDeleted, (e) => setError(message(e)))}>Delete</button>
              </div>
            ) : (
              <div className="version-actions">
                <Tip label="Replace the current text with this version (undoable)">
                  <button type="button" className="btn" aria-label={`Restore ${v.tag}`} onClick={() => void withText(onRestore)}>Restore</button>
                </Tip>
                <Tip label="Show on the canvas what this version changed">
                  <button type="button" className="btn" aria-label={`Compare ${v.tag} on canvas`} onClick={onCompare}>Compare</button>
                </Tip>
                <Tip label="Copy this version into a new diagram">
                  <button type="button" className="btn" aria-label={`Duplicate ${v.tag} as new diagram`} onClick={() => void withText(onDuplicate)}>Duplicate</button>
                </Tip>
                <button type="button" className="btn" ref={editButton} aria-label={`Edit details of ${v.tag}`} onClick={() => setMode('edit')}>Edit</button>
                <button type="button" className="btn" aria-label={`Delete ${v.tag}`} onClick={() => setMode('delete')}>Delete</button>
              </div>
            )}
          </>
        )}
        {error && <p className="dialog-error" role="alert">{error}</p>}
      </div>
    </li>
  );
}

function EditForm({ version: v, all, versions, onDone, onCancel }: {
  version: Version;
  all: Version[];
  versions: Versions;
  onDone(): Promise<void>;
  onCancel(): void;
}) {
  const first = useRef<HTMLInputElement>(null);
  const form = useDetailsForm(v, all, v.id, async (d) => {
    await versions.update(v.id, d);
    await onDone();
  });
  useEffect(() => first.current?.select(), []);
  // Escape leaves the form, not the panel.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    onCancel();
  };
  return (
    <form className="version-edit" onSubmit={form.onSubmit} onKeyDown={onKeyDown} aria-label={`Details of ${v.tag}`}>
      <DetailsFields details={form.details} onChange={form.onChange} tagRef={first} />
      <p className="dialog-error" role="alert">{form.error ?? ''}</p>
      <div className="dialog-foot">
        <button type="button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="primary" disabled={form.busy}>Save</button>
      </div>
    </form>
  );
}

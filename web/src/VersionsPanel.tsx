// The open diagram's versions: release one (a snapshot of the text, with a tag and optional label
// and notes), and list them newest first, each with what can be done with it. The host keeps them
// (host.ts); the workspace restores and duplicates (App.tsx).
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type Ref } from 'react';
import type { Versions } from './host';
import { CloseIcon } from './icons';
import { checkDetails, nextTag, type Version, type VersionDetails } from './library';
import { exactly, when } from './LibraryPage';
import { errorMessage as message } from './textEdits';
import { TextArea, TextInput } from './TextInput';
import { Thumbnail, usePreview } from './Thumbnail';
import { useToast } from './toast';

interface Props {
  versions: Versions;
  /** Moves the keyboard to the release form (else to the list). */
  release: boolean;
  /** Replaces the text with a version's; the panel closes first. */
  onRestore(version: Version, text: string): void;
  /** Creates a library diagram from a version's text and opens it; rejects with a message. */
  onDuplicate(version: Version, text: string): Promise<void>;
  onClose(): void;
}

export function VersionsPanel({ versions, release, onRestore, onDuplicate, onClose }: Props) {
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
        <button type="button" className="icon-btn" aria-label="Close versions" title="Close" onClick={onClose}><CloseIcon /></button>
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
      {newest.length > 0 && (
        <ul className="versions-list" ref={listRef} aria-label="Released versions">
          {newest.map((v) => (
            <VersionItem
              key={v.id}
              version={v}
              all={list!}
              versions={versions}
              onRestore={(text) => onRestore(v, text)}
              onDuplicate={(text) => onDuplicate(v, text)}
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

function VersionItem({ version: v, all, versions, onRestore, onDuplicate, onChanged, onDeleted }: {
  version: Version;
  all: Version[];
  versions: Versions;
  onRestore(text: string): void;
  onDuplicate(text: string): Promise<void>;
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

  useEffect(() => {
    let live = true;
    versions.read(v.id).then((t) => { if (live) setText(t); }, (e) => { if (live) setError(message(e)); });
    return () => { live = false; };
  }, [versions, v.id]);

  /** Runs `task` with the snapshot's text, showing a failure on the item. */
  const withText = async (task: (t: string) => unknown) => {
    try {
      await task(text ?? (await versions.read(v.id)));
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
            {mode === 'delete' ? (
              <div className="version-confirm" role="group" aria-label={`Delete ${v.tag}?`}>
                <span>Delete {v.tag}? Its snapshot cannot be brought back.</span>
                <button type="button" className="btn" autoFocus onClick={back}>Cancel</button>
                <button type="button" className="btn danger" onClick={() => versions.remove(v.id).then(onDeleted, (e) => setError(message(e)))}>Delete</button>
              </div>
            ) : (
              <div className="version-actions">
                <button type="button" className="btn" aria-label={`Restore ${v.tag}`} title="Replace the current text with this version (undoable)" onClick={() => void withText(onRestore)}>Restore</button>
                <button type="button" className="btn" aria-label={`Duplicate ${v.tag} as new diagram`} title="Copy this version into a new diagram" onClick={() => void withText(onDuplicate)}>Duplicate</button>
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

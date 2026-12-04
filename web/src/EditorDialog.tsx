import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Element, ElementKind, Package } from './model';
import type { Lookup } from './core';
import { CloseIcon } from './icons';
import { TextInput } from './TextInput';

export const ELEMENT_KINDS: [ElementKind, string][] = [
  ['class', 'Class'], ['interface', 'Interface'], ['abstract_class', 'Abstract class'], ['enum', 'Enum'],
  ['entity', 'Entity'], ['annotation', 'Annotation'], ['record', 'Record'], ['exception', 'Exception'],
];

export const shortName = (id: string) => id.slice(id.lastIndexOf('.') + 1);
/** How an element is named to the reader: a note by the first line of its text. */
export const elementLabel = (el: Element) => (el.kind === 'note' ? (el.text ?? '').trim().split('\n')[0] || 'Note' : el.name);
export const join = (pkg: string | null, name: string) => (pkg ? `${pkg}.${name}` : name);
/** Last two segments of an id, enough to tell homonyms apart in a list. */
export const tail = (id: string) => id.split('.').slice(-2).join('.');

interface ShellProps {
  title: string;
  note?: ReactNode;
  /** Unsaved changes: closing asks first. */
  dirty: boolean;
  canSave: boolean;
  /** Why the edit would be refused (from a dry run through the core). */
  error: string | null;
  /** PlantUML the save would produce. */
  preview: string;
  saveLabel: string;
  /** Applies the edit; false keeps the dialog open. */
  onSave(): boolean;
  onClose(): void;
  initialFocus?: RefObject<HTMLElement | null>;
  selectInitial?: boolean;
  className?: string;
  children: ReactNode;
}

/** Native modal shell shared by the editors: Esc, discard confirmation, preview, error, ⌘↵. */
export function EditorDialog({
  title, note, dirty, canSave, error, preview, saveLabel, onSave, onClose, initialFocus, selectInitial, className, children,
}: ShellProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    ref.current?.showModal();
    // React does not render `autofocus`, so focus the first field once the dialog is modal.
    const el = initialFocus?.current;
    el?.focus();
    if (selectInitial && el instanceof HTMLInputElement) el.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    if (canSave && onSave()) ref.current?.close();
  };

  return (
    <dialog
      ref={ref}
      className={`editor-dialog ${className ?? ''}`}
      aria-labelledby={titleId}
      onCancel={(e) => {
        if (dirty && !confirmDiscard) {
          e.preventDefault();
          setConfirmDiscard(true);
        }
      }}
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          save();
        }
      }}
    >
      <form
        method="dialog"
        onInput={() => setConfirmDiscard(false)}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <header className="dialog-head">
          <h1 id={titleId}>{title}</h1>
          {note}
        </header>
        {children}
        <details className="preview">
          <summary>PlantUML</summary>
          <pre>{preview || ' '}</pre>
        </details>
        <p className="dialog-error" role="alert">{error ?? ''}</p>
        <footer className="dialog-foot">
          <p className={`discard-msg${confirmDiscard ? ' shown' : ''}`} id={`${titleId}-discard`}>Discard your changes?</p>
          {confirmDiscard && (
            <button type="button" className="danger" aria-describedby={`${titleId}-discard`} onClick={() => ref.current?.close()}>
              Discard
            </button>
          )}
          <button
            type="button"
            onClick={() => (confirmDiscard ? setConfirmDiscard(false) : dirty ? setConfirmDiscard(true) : ref.current?.close())}
          >
            {confirmDiscard ? 'Keep editing' : 'Cancel'}
          </button>
          <button type="submit" className="primary" disabled={!canSave} title={`${saveLabel} (⌘↵)`}>
            {saveLabel}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/** Optional parts of a dialog: hidden until they have a value or the user adds them. */
export function useSections<K extends string>(initial: K[]) {
  const [open, setOpen] = useState(() => new Set<K>(initial));
  const focus = useRef<K | null>(null);
  useLayoutEffect(() => {
    if (!focus.current) return;
    const k = focus.current;
    document.querySelector<HTMLElement>(`:is(input, select)[data-section="${k}"], [data-section="${k}"] :is(input, select)`)?.focus();
    focus.current = null;
  });
  return {
    has: (k: K) => open.has(k),
    show: (k: K) => {
      focus.current = k;
      setOpen((s) => new Set(s).add(k));
    },
    hide: (k: K) =>
      setOpen((s) => {
        const next = new Set(s);
        next.delete(k);
        return next;
      }),
  };
}

/** "+ Label  + Cardinalities" buttons for the optional parts not shown yet. */
export function AddOptions<K extends string>({ options, sections }: {
  options: [K, string][];
  sections: { has(k: K): boolean; show(k: K): void };
}) {
  const hidden = options.filter(([k]) => !sections.has(k));
  if (!hidden.length) return null;
  return (
    <div className="add-options">
      {hidden.map(([k, label]) => (
        <button key={k} type="button" onClick={() => sections.show(k)}>+ {label}</button>
      ))}
    </div>
  );
}

/** One optional field with its label and a remove button that clears and hides it. */
export function Section({ name, label, htmlFor, onRemove, children }: {
  name: string;
  label: string;
  htmlFor?: string;
  onRemove(): void;
  children: ReactNode;
}) {
  return (
    <div className="field section" data-section={name}>
      <div className="section-head">
        <label htmlFor={htmlFor}>{label}</label>
        <button type="button" className="section-remove" aria-label={`Remove ${label.toLowerCase()}`} title="Remove" onClick={onRemove}><CloseIcon size={12} /></button>
      </div>
      {children}
    </div>
  );
}

/** A missing type the user chose to create on save. */
export interface Creation {
  kind: ElementKind;
  pkg: string | null;
}

export interface RefItem {
  name: string;
  result: Lookup;
  /** Kind offered when creating it (an implemented type is most likely an interface). */
  defaultKind: ElementKind;
}

export function PackageOptions({ packages }: { packages: Package[] }) {
  return (
    <>
      <option value="">(diagram root)</option>
      {[...packages].sort((a, b) => a.id.localeCompare(b.id)).map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
    </>
  );
}

/** How each referenced type name resolves; missing ones can be marked for creation. */
export function TypeRefs({ items, creations, onChange, packages, defaultPkg, quiet }: {
  items: RefItem[];
  /** Collapse into one muted line (for mentions that do not block saving). */
  quiet?: boolean;
  creations: Map<string, Creation>;
  onChange(name: string, creation: Creation | null): void;
  packages: Package[];
  defaultPkg: string | null;
}) {
  const problems = items.filter((i) => i.result.status !== 'found');
  if (!problems.length) return null;
  const list = (
    <ul className="refs">
      {items.map(({ name, result, defaultKind }) => {
        if (result.status === 'found') return null; // only problems are worth showing
        if (result.status === 'ambiguous') {
          return (
            <li key={name} className="ref warn">
              <span role="img" aria-label="Warning">⚠</span> <code>{name}</code> matches {result.ids.map(tail).join(' and ')}; write the full name (for example <code>{result.ids[0]}</code>).
            </li>
          );
        }
        const c = creations.get(name);
        return (
          <li key={name} className={`ref missing${c ? ' creating' : ''}`}>
            <label className="ref-toggle">
              <input type="checkbox" checked={!!c} onChange={(e) => onChange(name, e.target.checked ? { kind: defaultKind, pkg: defaultPkg } : null)} />
              {c ? 'Create' : <><code>{name}</code> is not in the diagram. Create it?</>}
            </label>
            {c && (
              <>
                <code>{name}</code> as
                <select aria-label={`Kind of ${name}`} value={c.kind} onChange={(e) => onChange(name, { ...c, kind: e.target.value as ElementKind })}>
                  {ELEMENT_KINDS.map(([k, label]) => <option key={k} value={k}>{label.toLowerCase()}</option>)}
                </select>
                in
                <select aria-label={`Package of ${name}`} value={c.pkg ?? ''} onChange={(e) => onChange(name, { ...c, pkg: e.target.value || null })}>
                  <PackageOptions packages={packages} />
                </select>
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (!quiet) return list;
  const creating = problems.filter((p) => creations.has(p.name)).length;
  return (
    <details className="refs-quiet" open={creating > 0 || undefined}>
      <summary>
        {problems.length} type{problems.length === 1 ? '' : 's'} not in the diagram: {problems.map((p) => p.name).join(', ')}
        {creating > 0 && ` · creating ${creating}`}
      </summary>
      {list}
    </details>
  );
}

/** Names as chips: Enter or comma adds, ⌫ on an empty field removes the last one. */
export function ChipInput({ id, values, onChange, suggestions, placeholder }: {
  id: string;
  values: string[];
  onChange(values: string[]): void;
  suggestions: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setText('');
  };
  return (
    <div className="chips">
      {values.map((v) => (
        <span key={v} className="chip mono">
          {v}
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><CloseIcon size={12} /></button>
        </span>
      ))}
      <TextInput
        id={id}
        className="mono"
        list={`${id}-list`}
        value={text}
        placeholder={values.length ? '' : placeholder}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && text.trim()) {
            e.preventDefault();
            add();
          } else if (e.key === 'Backspace' && !text && values.length) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={add}
      />
      <datalist id={`${id}-list`}>
        {suggestions.filter((s) => !values.includes(s)).map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  );
}

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import * as core from './core';
import type { ElementKind, Model } from './model';
import { sequence, type Step } from './textEdits';

export const ELEMENT_KINDS: [ElementKind, string][] = [
  ['class', 'Class'], ['interface', 'Interface'], ['abstract_class', 'Abstract class'], ['enum', 'Enum'],
  ['entity', 'Entity'], ['annotation', 'Annotation'], ['record', 'Record'], ['exception', 'Exception'],
];

export type DialogRequest =
  | { mode: 'edit'; id: string; anchor: [number, number] }
  | { mode: 'create'; kind: ElementKind; pkg: string | null; anchor: [number, number] };

interface Props {
  request: DialogRequest;
  model: Model;
  getText(): string;
  /** Applies the steps as one undoable edit; false keeps the dialog open. */
  onSave(steps: Step[], selectId: string): boolean;
  onClose(): void;
}

interface Draft {
  kind: ElementKind;
  name: string;
  pkg: string | null;
  generics: string;
  stereotypes: string;
  members: { key: number; text: string }[];
}

/** A missing type the user chose to create on save. */
interface Creation {
  kind: ElementKind;
  pkg: string | null;
}

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const shortName = (id: string) => id.slice(id.lastIndexOf('.') + 1);
const join = (pkg: string | null, name: string) => (pkg ? `${pkg}.${name}` : name);
const tail = (id: string) => id.split('.').slice(-2).join('.');
const VISIBILITY = ['+', '-', '#', '~', ''];
let nextKey = 0;

function initialDraft(request: DialogRequest, model: Model): Draft {
  if (request.mode === 'create') {
    let name = `New${ELEMENT_KINDS.find(([k]) => k === request.kind)![1].replace(/\s/g, '')}`;
    const base = name;
    for (let i = 2; model.elements.some((e) => e.id === join(request.pkg, name)); i++) name = `${base}${i}`;
    return { kind: request.kind, name, pkg: request.pkg, generics: '', stereotypes: '', members: [] };
  }
  const el = model.elements.find((e) => e.id === request.id)!;
  return {
    kind: el.kind,
    name: shortName(el.id),
    pkg: el.package,
    generics: el.generics ?? '',
    stereotypes: el.stereotypes.join(', '),
    members: el.members.map((m) => ({ key: nextKey++, text: m.text })),
  };
}

const sameDraft = (a: Draft, b: Draft) =>
  a.kind === b.kind && a.name === b.name && a.pkg === b.pkg && a.generics === b.generics && a.stereotypes === b.stereotypes &&
  a.members.length === b.members.length && a.members.every((m, i) => m.text === b.members[i].text);

const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** Modal editor for one class: every field is validated by running the edit against the core. */
export function ClassDialog({ request, model, getText, onSave, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const initial = useMemo(() => initialDraft(request, model), [request]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(initial);
  const [creations, setCreations] = useState<Map<string, Creation>>(new Map());
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const memberInputs = useRef(new Map<number, HTMLInputElement>());
  const focusKey = useRef<number | null>(null);
  const editing = request.mode === 'edit' ? model.elements.find((e) => e.id === request.id) : undefined;

  const nameInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    // React does not render `autofocus`, so focus the name field once the dialog is modal.
    nameInput.current?.focus();
    if (request.mode === 'create') nameInput.current?.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    if (focusKey.current === null) return;
    memberInputs.current.get(focusKey.current)?.focus();
    focusKey.current = null;
  });

  const update = (patch: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setConfirmDiscard(false);
  };
  const setMembers = (members: Draft['members'], focus?: number) => {
    if (focus !== undefined) focusKey.current = focus;
    update({ members });
  };

  // Type names mentioned in the type parameters and members, and how they resolve.
  const refs = useMemo(() => {
    const fromGenerics = core.genericRefs(draft.generics);
    const fromMembers = draft.kind === 'enum' ? [] : draft.members.flatMap((m) => core.memberRefs(m.text, draft.generics));
    const names = [...new Set([...fromGenerics, ...fromMembers])].filter((n) => n !== draft.name);
    const results = core.lookup(getText(), draft.pkg, names);
    const all = names.map((name, i) => ({ name, result: results[i], inGenerics: fromGenerics.includes(name) }));
    return { generics: all.filter((r) => r.inGenerics), members: all.filter((r) => !r.inGenerics) };
  }, [draft, getText]);

  const finalId = join(draft.pkg, draft.name);
  const nameValid = NAME.test(draft.name);

  const steps = useMemo((): Step[] => {
    const out: Step[] = [];
    const [ax, ay] = request.anchor;
    // Missing types the user chose to create, laid out under the edited class.
    let i = 0;
    for (const { name, result } of [...refs.generics, ...refs.members]) {
      const c = creations.get(name);
      if (!c || result.status !== 'missing') continue;
      const pos: [number, number] = [ax + 200 * i++, ay + 160];
      out.push((t) => core.addElement(t, c.pkg, c.kind, name, pos));
    }
    let id: string;
    if (request.mode === 'create') {
      out.push((t) => core.addElement(t, draft.pkg, draft.kind, draft.name, [ax, ay]));
      id = finalId;
    } else {
      id = request.id;
      const el = editing!;
      if (!el.declared) out.push((t) => core.addElement(t, el.package, draft.kind, shortName(id), undefined));
      else if (draft.kind !== el.kind) out.push((t) => core.setElementKind(t, id, draft.kind));
    }
    const target = id;
    out.push((t) => core.setGenerics(t, target, draft.generics));
    out.push((t) => core.setStereotypes(t, target, splitList(draft.stereotypes)));
    out.push((t) => core.setMembers(t, target, draft.members.map((m) => m.text)));
    if (request.mode === 'edit') {
      if (draft.name !== shortName(id)) {
        const from = id;
        out.push((t) => core.renameElement(t, from, draft.name));
        id = join(editing!.package, draft.name);
      }
      if (draft.pkg !== editing!.package) {
        const from = id;
        out.push((t) => core.moveElement(t, from, draft.pkg));
      }
    }
    return out;
  }, [draft, creations, refs, request, editing, finalId]);

  // Dry run: the exact source the save would produce, or the reason it would be refused.
  const dryRun = useMemo(() => {
    if (!nameValid) return { error: null, preview: '' };
    try {
      const { text } = sequence(getText(), steps);
      const after = core.parse(text);
      const el = after.elements.find((e) => e.id === finalId);
      return { error: null, preview: el ? text.slice(el.range.start, el.range.end) : '' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '' };
    }
  }, [steps, getText, finalId, nameValid]);

  const dirty = !sameDraft(draft, initial) || creations.size > 0;
  const canSave = nameValid && !dryRun.error && (dirty || request.mode === 'create');

  const save = () => {
    if (!canSave) return;
    if (!dirty && request.mode === 'edit') return ref.current?.close();
    if (onSave(steps, finalId)) ref.current?.close();
  };

  const memberKeys = (e: KeyboardEvent<HTMLInputElement>, index: number) => {
    const ms = draft.members;
    const row = ms[index];
    if (e.key === 'Enter' && !(e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      const added = { key: nextKey++, text: '' };
      setMembers([...ms.slice(0, index + 1), added, ...ms.slice(index + 1)], added.key);
    } else if (e.key === 'Backspace' && row.text === '') {
      e.preventDefault();
      setMembers(ms.filter((_, i) => i !== index), ms[index - 1]?.key ?? ms[index + 1]?.key);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) {
      e.preventDefault();
      const to = index + (e.key === 'ArrowUp' ? -1 : 1);
      if (to < 0 || to >= ms.length) return;
      const next = [...ms];
      [next[index], next[to]] = [next[to], next[index]];
      setMembers(next, row.key);
    } else if (e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      memberInputs.current.get(ms[index - 1].key)?.focus();
    } else if (e.key === 'ArrowDown' && index < ms.length - 1) {
      e.preventDefault();
      memberInputs.current.get(ms[index + 1].key)?.focus();
    }
  };

  // Pasting several lines creates one member per line.
  const memberPaste = (e: ClipboardEvent<HTMLInputElement>, index: number) => {
    const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) return;
    e.preventDefault();
    const rows = lines.map((text) => ({ key: nextKey++, text }));
    const ms = draft.members;
    const keep = ms[index].text === '' ? 1 : 0;
    setMembers([...ms.slice(0, index + 1 - keep), ...rows, ...ms.slice(index + 1)], rows.at(-1)!.key);
  };

  const cycleVisibility = (index: number) => {
    const ms = draft.members;
    const text = ms[index].text;
    const current = VISIBILITY.find((v) => v && text.startsWith(v)) ?? '';
    const next = VISIBILITY[(VISIBILITY.indexOf(current) + 1) % VISIBILITY.length];
    const updated = [...ms];
    updated[index] = { ...ms[index], text: next + text.slice(current.length) };
    setMembers(updated);
  };

  const packages = [...model.packages].sort((a, b) => a.id.localeCompare(b.id));
  const packageOptions = (
    <>
      <option value="">(diagram root)</option>
      {packages.map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
    </>
  );

  // A plain render function (not a component) so its selects keep focus across renders.
  const refList = (items: typeof refs.generics) =>
    items.length ? (
      <ul className="refs">
        {items.map(({ name, result }) => {
          if (result.status === 'found') {
            return <li key={name} className="ref found"><span aria-hidden>✓</span> <code>{name}</code> → {tail(result.id)}</li>;
          }
          if (result.status === 'ambiguous') {
            return (
              <li key={name} className="ref warn">
                <span role="img" aria-label="Warning">⚠</span> <code>{name}</code> matches {result.ids.map(tail).join(' and ')}; qualify it (for example <code>{result.ids[0]}</code>).
              </li>
            );
          }
          const c = creations.get(name);
          const set = (next: Creation | null) => setCreations((m) => {
            const copy = new Map(m);
            if (next) copy.set(name, next);
            else copy.delete(name);
            return copy;
          });
          return (
            <li key={name} className={`ref missing${c ? ' creating' : ''}`}>
              <label className="ref-toggle">
                <input type="checkbox" checked={!!c} onChange={(e) => set(e.target.checked ? { kind: 'class', pkg: draft.pkg } : null)} />
                {c ? 'Create' : <><code>{name}</code> is not in the diagram. Create it?</>}
              </label>
              {c && (
                <>
                  <code>{name}</code> as
                  <select aria-label={`Kind of ${name}`} value={c.kind} onChange={(e) => set({ ...c, kind: e.target.value as ElementKind })}>
                    {ELEMENT_KINDS.map(([k, label]) => <option key={k} value={k}>{label.toLowerCase()}</option>)}
                  </select>
                  in
                  <select aria-label={`Package of ${name}`} value={c.pkg ?? ''} onChange={(e) => set({ ...c, pkg: e.target.value || null })}>
                    {packageOptions}
                  </select>
                </>
              )}
            </li>
          );
        })}
      </ul>
    ) : null;

  const title = request.mode === 'create' ? `New ${ELEMENT_KINDS.find(([k]) => k === draft.kind)![1].toLowerCase()}` : `Edit ${shortName(request.id)}`;

  return (
    <dialog
      ref={ref}
      className="class-dialog"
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
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <header className="dialog-head">
          <h1 id={titleId}>{title}</h1>
          {editing && !editing.declared && <span className="badge-note">only used by relations; saving declares it</span>}
        </header>

        <fieldset className="kind-picker">
          <legend>Kind</legend>
          {ELEMENT_KINDS.map(([k, label]) => (
            <label key={k} className={draft.kind === k ? 'checked' : ''}>
              <input type="radio" name="kind" value={k} checked={draft.kind === k} onChange={() => update({ kind: k })} />
              {label}
            </label>
          ))}
        </fieldset>

        <div className="row">
          <div className="field grow">
            <label htmlFor={`${titleId}-name`}>Name</label>
            <input
              id={`${titleId}-name`}
              ref={nameInput}
              className="mono"
              value={draft.name}
              required
              pattern="[\p{L}_$][\p{L}\p{N}_$]*"
              spellCheck={false}
              aria-describedby={nameValid ? undefined : `${titleId}-name-error`}
              aria-invalid={!nameValid}
              onChange={(e) => update({ name: e.target.value.trim() })}
            />
            <p id={`${titleId}-name-error`} className="field-error">
              Use letters, digits, <code>_</code> or <code>$</code>, not starting with a digit.
            </p>
          </div>
          <div className="field grow">
            <label htmlFor={`${titleId}-pkg`}>Package</label>
            <select id={`${titleId}-pkg`} value={draft.pkg ?? ''} onChange={(e) => update({ pkg: e.target.value || null })}>
              {packageOptions}
            </select>
          </div>
        </div>

        <div className="row">
          <div className="field grow">
            <label htmlFor={`${titleId}-generics`}>Type parameters</label>
            <div className="affix mono">
              <span aria-hidden>&lt;</span>
              <input
                id={`${titleId}-generics`}
                className="mono"
                value={draft.generics}
                placeholder="T, or Book"
                spellCheck={false}
                onChange={(e) => update({ generics: e.target.value })}
              />
              <span aria-hidden>&gt;</span>
            </div>
          </div>
          <div className="field grow">
            <label htmlFor={`${titleId}-stereo`}>Stereotypes</label>
            <input
              id={`${titleId}-stereo`}
              value={draft.stereotypes}
              placeholder="Service, Legacy"
              spellCheck={false}
              onChange={(e) => update({ stereotypes: e.target.value })}
            />
          </div>
        </div>
        {refList(refs.generics)}

        <div className="field">
          <div className="members-head">
            <span className="label">{draft.kind === 'enum' ? 'Values' : 'Members'}</span>
            <span className="hint">Enter adds a line · ⌫ on an empty line removes it · ⌥↑/↓ reorders · paste several lines at once</span>
          </div>
          <ol className="members">
            {draft.members.map((m, i) => {
              const vis = VISIBILITY.find((v) => v && m.text.startsWith(v)) ?? '';
              return (
                <li key={m.key}>
                  {draft.kind !== 'enum' && (
                    <button type="button" className="vis" title="Visibility: + public, - private, # protected, ~ package" onClick={() => cycleVisibility(i)}>
                      {vis || '·'}
                    </button>
                  )}
                  <input
                    ref={(el) => { if (el) memberInputs.current.set(m.key, el); else memberInputs.current.delete(m.key); }}
                    className="mono"
                    aria-label={`Member ${i + 1}`}
                    value={m.text}
                    placeholder={draft.kind === 'enum' ? 'VALUE' : '+name: Type  or  +method(arg: Type): Type'}
                    spellCheck={false}
                    onChange={(e) => {
                      const updated = [...draft.members];
                      updated[i] = { ...m, text: e.target.value };
                      setMembers(updated);
                    }}
                    onKeyDown={(e) => memberKeys(e, i)}
                    onPaste={(e) => memberPaste(e, i)}
                  />
                  <button type="button" className="remove" aria-label={`Remove member ${i + 1}`} onClick={() => setMembers(draft.members.filter((_, j) => j !== i))}>
                    ✕
                  </button>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            className="add-member"
            onClick={() => {
              const added = { key: nextKey++, text: '' };
              setMembers([...draft.members, added], added.key);
            }}
          >
            + Add {draft.kind === 'enum' ? 'value' : 'member'}
          </button>
          {refList(refs.members)}
        </div>

        <details className="preview" open>
          <summary>PlantUML</summary>
          <pre>{dryRun.preview || ' '}</pre>
        </details>

        <p className="dialog-error" role="alert">{dryRun.error ?? ''}</p>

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
          <button type="submit" className="primary" disabled={!canSave} title="Save (⌘↵)">
            {request.mode === 'create' ? 'Create' : 'Save'}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import * as core from './core';
import {
  AddOptions, ChipInput, ELEMENT_KINDS, EditorDialog, PackageOptions, Section, TypeRefs, join, shortName, useSections,
  type Creation, type RefItem,
} from './EditorDialog';
import { Chevron, CloseIcon, KindIcon } from './icons';
import type { Size } from './geometry';
import type { ElementKind, Model } from './model';
import { sequence, type Step } from './textEdits';
import { TextInput } from './TextInput';

export { ELEMENT_KINDS };

export type DialogRequest =
  | { mode: 'edit'; id: string; anchor: [number, number] }
  /** `place`, without an explicit point: the box's top-left for its final size, applied on save. */
  | { mode: 'create'; kind: ElementKind; pkg: string | null; anchor: [number, number]; place?: Place };

/** Top-left of a box of `size` in a free spot. */
export type Place = (size: Size) => [number, number];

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
  extends: string[];
  implements: string[];
  members: { key: number; text: string }[];
}

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;

/** Parts of the class dialog shown only when they have a value or are added. */
type Optional = 'generics' | 'extends' | 'implements' | 'stereotypes' | 'package';
const VISIBILITY = ['+', '-', '#', '~', ''];
let nextKey = 0;

const splitList = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

/** The shortest way to write `id` from inside `pkg`: its short name when that resolves to it. */
function displayNames(text: string, pkg: string | null, ids: string[]): string[] {
  const found = core.lookup(text, pkg, ids.map(shortName));
  return ids.map((id, i) => {
    const r = found[i];
    return r.status === 'found' && r.id === id ? shortName(id) : id;
  });
}

function initialDraft(request: DialogRequest, model: Model, text: string): Draft {
  if (request.mode === 'create') {
    let name = `New${ELEMENT_KINDS.find(([k]) => k === request.kind)![1].replace(/\s/g, '')}`;
    const base = name;
    for (let i = 2; model.elements.some((e) => e.id === join(request.pkg, name)); i++) name = `${base}${i}`;
    return { kind: request.kind, name, pkg: request.pkg, generics: '', stereotypes: '', extends: [], implements: [], members: [] };
  }
  const el = model.elements.find((e) => e.id === request.id)!;
  return {
    kind: el.kind,
    name: shortName(el.id),
    pkg: el.package,
    generics: el.generics ?? '',
    stereotypes: el.stereotypes.join(', '),
    extends: displayNames(text, el.package, el.extends),
    implements: displayNames(text, el.package, el.implements),
    members: el.members.map((m) => ({ key: nextKey++, text: m.text })),
  };
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameDraft = (a: Draft, b: Draft) =>
  a.kind === b.kind && a.name === b.name && a.pkg === b.pkg && a.generics === b.generics && a.stereotypes === b.stereotypes &&
  sameList(a.extends, b.extends) && sameList(a.implements, b.implements) &&
  sameList(a.members.map((m) => m.text), b.members.map((m) => m.text));

/** Modal editor for one class: every field is validated by running the edit against the core. */
export function ClassDialog({ request, model: liveModel, getText, onSave, onClose }: Props) {
  // The diagram as it was when the dialog opened. Saving changes the live model before the
  // dialog has closed; after a rename or move the class's old id no longer exists in it.
  const [model] = useState(liveModel);
  const fieldId = useId();
  const initial = useMemo(() => initialDraft(request, model, getText()), [request]); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(initial);
  const [creations, setCreations] = useState<Map<string, Creation>>(new Map());
  const memberInputs = useRef(new Map<number, HTMLInputElement>());
  const focusKey = useRef<number | null>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const editing = request.mode === 'edit' ? model.elements.find((e) => e.id === request.id) : undefined;
  const sections = useSections<Optional>(
    ([['generics', initial.generics], ['extends', initial.extends.length], ['implements', initial.implements.length], ['stereotypes', initial.stereotypes]] as const)
      .filter(([, v]) => v)
      .map(([k]) => k),
  );

  useLayoutEffect(() => {
    if (focusKey.current === null) return;
    memberInputs.current.get(focusKey.current)?.focus();
    focusKey.current = null;
  });

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const setMembers = (members: Draft['members'], focus?: number) => {
    if (focus !== undefined) focusKey.current = focus;
    update({ members });
  };
  const setCreation = (name: string, c: Creation | null) =>
    setCreations((m) => {
      const copy = new Map(m);
      if (c) copy.set(name, c);
      else copy.delete(name);
      return copy;
    });

  // Every type name the class mentions, grouped by the field it comes from, and how it resolves.
  const refs = useMemo(() => {
    const seen = new Set<string>([draft.name]);
    const group = (names: string[], defaultKind: (n: string) => ElementKind): RefItem[] => {
      const fresh = names.filter((n) => !seen.has(n) && seen.add(n));
      const results = core.lookup(getText(), draft.pkg, fresh);
      return fresh.map((name, i) => ({ name, result: results[i], defaultKind: defaultKind(name) }));
    };
    const generics = group(core.genericRefs(draft.generics), () => 'class');
    const supers = group([...draft.extends, ...draft.implements], (n) =>
      draft.implements.includes(n) || draft.kind === 'interface' ? 'interface' : 'class');
    const members = group(draft.kind === 'enum' ? [] : draft.members.flatMap((m) => core.memberRefs(m.text, draft.generics)), () => 'class');
    return { generics, supers, members };
  }, [draft, getText]);

  // Names offered in the extends / implements fields.
  const suggestions = useMemo(() => {
    const ids = model.elements.filter((e) => e.kind !== 'note' && e.id !== editing?.id).map((e) => e.id);
    return displayNames(getText(), draft.pkg, ids);
  }, [model, draft.pkg, editing, getText]);

  const finalId = join(draft.pkg, draft.name);
  const nameValid = NAME.test(draft.name);

  const steps = useMemo((): Step[] => {
    const out: Step[] = [];
    const [ax, ay] = request.anchor;
    // Missing types the user chose to create, laid out under the edited class.
    let i = 0;
    for (const { name, result } of [...refs.generics, ...refs.supers, ...refs.members]) {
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
    if (!sameList(draft.extends, initial.extends) || !sameList(draft.implements, initial.implements)) {
      out.push((t) => {
        const names = [...draft.extends, ...draft.implements];
        const ids = core.lookup(t, draft.pkg, names).map((r, n) => {
          if (r.status === 'found') return r.id;
          throw new Error(r.status === 'missing'
            ? `${names[n]} is not in the diagram: create it or pick an existing class`
            : `${names[n]} is ambiguous: write its full name`);
        });
        return core.setSupertypes(t, target, ids.slice(0, draft.extends.length), ids.slice(draft.extends.length));
      });
    }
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
  }, [draft, initial, creations, refs, request, editing, finalId]);

  // Dry run: the exact source the save would produce, or the reason it would be refused.
  const dryRun = useMemo(() => {
    if (!nameValid) return { error: null, preview: '' };
    try {
      const { text } = sequence(getText(), steps);
      const el = core.parse(text).elements.find((e) => e.id === finalId);
      return { error: null, preview: el ? text.slice(el.range.start, el.range.end) : '' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '' };
    }
  }, [steps, getText, finalId, nameValid]);

  const dirty = !sameDraft(draft, initial) || creations.size > 0;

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

  const kindLabel = ELEMENT_KINDS.find(([k]) => k === draft.kind)![1].toLowerCase();
  const optional: [Optional, string][] = [
    ['generics', 'Type parameters'], ['extends', 'Extends'], ['implements', 'Implements'], ['stereotypes', 'Stereotypes'],
  ];

  return (
    <EditorDialog
      title={request.mode === 'create' ? `New ${kindLabel}` : `Edit ${shortName(request.id)}`}
      note={editing && !editing.declared && <span className="badge-note">only used by relations; saving declares it</span>}
      dirty={dirty}
      canSave={nameValid && !dryRun.error && (dirty || request.mode === 'create')}
      error={dryRun.error}
      preview={dryRun.preview}
      saveLabel={request.mode === 'create' ? 'Create' : 'Save'}
      onSave={() => onSave(steps, finalId)}
      onClose={onClose}
      initialFocus={nameInput}
      selectInitial={request.mode === 'create'}
    >
      <div className="field">
        <label htmlFor={`${fieldId}-name`}>Name</label>
        <div className="name-row">
          <KindPicker value={draft.kind} onChange={(kind) => update({ kind })} />
          <TextInput
            id={`${fieldId}-name`}
            ref={nameInput}
            className="mono"
            value={draft.name}
            required
            pattern="[\p{L}_$][\p{L}\p{N}_$]*"
            spellCheck={false}
            aria-describedby={nameValid ? undefined : `${fieldId}-name-error`}
            aria-invalid={!nameValid}
            onChange={(e) => update({ name: e.target.value.trim() })}
          />
        </div>
        <p id={`${fieldId}-name-error`} className="field-error">
          Use letters, digits, <code>_</code> or <code>$</code>, not starting with a digit.
        </p>
        <div className="context-line">
          {sections.has('package') ? (
            <select aria-label="Package" data-section="package" value={draft.pkg ?? ''} onChange={(e) => update({ pkg: e.target.value || null })}>
              <PackageOptions packages={model.packages} />
            </select>
          ) : (
            <>
              in <code>{draft.pkg ?? '(diagram root)'}</code>
              <button type="button" className="link" onClick={() => sections.show('package')}>change</button>
            </>
          )}
        </div>
      </div>

      <div className="field members-field">
        <div className="members-head">
          <span className="label">{draft.kind === 'enum' ? 'Values' : 'Members'}</span>
          <span className="hint">Enter adds a line · ⌫ on an empty line removes it · ⌥↑/↓ reorders · paste several lines at once</span>
        </div>
        {draft.members.length > 0 && (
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
                  <TextInput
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
                    <CloseIcon size={14} />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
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
      </div>

      {sections.has('generics') && (
        <Section name="generics" label="Type parameters" htmlFor={`${fieldId}-generics`} onRemove={() => { update({ generics: '' }); sections.hide('generics'); }}>
          <div className="affix mono">
            <span aria-hidden>&lt;</span>
            <TextInput
              id={`${fieldId}-generics`}
              className="mono"
              value={draft.generics}
              placeholder="T, or Crate"
              spellCheck={false}
              onChange={(e) => update({ generics: e.target.value })}
            />
            <span aria-hidden>&gt;</span>
          </div>
        </Section>
      )}
      {sections.has('extends') && (
        <Section name="extends" label="Extends" htmlFor={`${fieldId}-extends`} onRemove={() => { update({ extends: [] }); sections.hide('extends'); }}>
          <ChipInput id={`${fieldId}-extends`} values={draft.extends} onChange={(v) => update({ extends: v })} suggestions={suggestions} placeholder="Base class" />
        </Section>
      )}
      {sections.has('implements') && (
        <Section name="implements" label="Implements" htmlFor={`${fieldId}-implements`} onRemove={() => { update({ implements: [] }); sections.hide('implements'); }}>
          <ChipInput id={`${fieldId}-implements`} values={draft.implements} onChange={(v) => update({ implements: v })} suggestions={suggestions} placeholder="Interfaces" />
        </Section>
      )}
      {sections.has('stereotypes') && (
        <Section name="stereotypes" label="Stereotypes" htmlFor={`${fieldId}-stereo`} onRemove={() => { update({ stereotypes: '' }); sections.hide('stereotypes'); }}>
          <TextInput
            id={`${fieldId}-stereo`}
            value={draft.stereotypes}
            placeholder="Service, Terminal"
            spellCheck={false}
            onChange={(e) => update({ stereotypes: e.target.value })}
          />
        </Section>
      )}
      <AddOptions options={optional} sections={sections} />
      {/* Extends / implements must resolve to save; other mentions are informational. */}
      <TypeRefs items={refs.supers} creations={creations} onChange={setCreation} packages={model.packages} defaultPkg={draft.pkg} />
      <TypeRefs quiet items={[...refs.generics, ...refs.members]} creations={creations} onChange={setCreation} packages={model.packages} defaultPkg={draft.pkg} />
    </EditorDialog>
  );
}

/** The kind of the edited class: a select-only combobox listing each kind with its icon. */
function KindPicker({ value, onChange }: { value: ElementKind; onChange(kind: ElementKind): void }) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const current = Math.max(0, ELEMENT_KINDS.findIndex(([k]) => k === value));

  // The list is a popover, in the top layer above the modal dialog, placed under the button.
  useLayoutEffect(() => {
    const l = list.current, b = button.current;
    if (!l || !b) return;
    if (!open) {
      if (l.matches(':popover-open')) l.hidePopover();
      return;
    }
    l.showPopover();
    const r = b.getBoundingClientRect();
    const below = r.bottom + 4 + l.offsetHeight <= innerHeight;
    l.style.left = `${r.left}px`;
    l.style.top = `${below ? r.bottom + 4 : Math.max(4, r.top - 4 - l.offsetHeight)}px`;
    l.style.minWidth = `${r.width}px`;
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const show = () => {
    setActive(current);
    setOpen(true);
  };
  const pick = (i: number) => {
    onChange(ELEMENT_KINDS[i][0]);
    setOpen(false);
  };
  const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        show();
      }
      return;
    }
    const last = ELEMENT_KINDS.length - 1;
    const moves: Record<string, number> = { ArrowDown: Math.min(active + 1, last), ArrowUp: Math.max(active - 1, 0), Home: 0, End: last };
    if (e.key in moves) {
      e.preventDefault();
      setActive(moves[e.key]);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') {
      e.preventDefault(); // closes the list, not the dialog
      setOpen(false);
    } else if (e.key === 'Tab') pick(active);
  };

  return (
    <>
      <button
        ref={button}
        type="button"
        className="kind-picker"
        role="combobox"
        aria-label="Kind"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? `${id}-${active}` : undefined}
        // Keyboard clicks (detail 0) are handled in onKeyDown.
        onClick={(e) => { if (e.detail) (open ? setOpen(false) : show()); }}
        onKeyDown={keys}
        onBlur={() => setOpen(false)}
      >
        <KindIcon kind={value} size={18} />
        <span>{ELEMENT_KINDS[current][1]}</span>
        <Chevron open />
      </button>
      <ul ref={list} id={`${id}-list`} className="kind-list" role="listbox" aria-label="Kinds" popover="manual">
        {ELEMENT_KINDS.map(([k, label], i) => (
          <li
            key={k}
            id={`${id}-${i}`}
            data-index={i}
            role="option"
            aria-selected={k === value}
            className={i === active ? 'active' : undefined}
            onPointerMove={() => i !== active && setActive(i)}
            onMouseDown={(e) => e.preventDefault()} // keeps focus on the button
            onClick={() => pick(i)}
          >
            <KindIcon kind={k} size={18} />
            {label}
          </li>
        ))}
      </ul>
    </>
  );
}

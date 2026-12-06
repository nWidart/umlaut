import { flushSync } from 'react-dom';
import { useId, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import * as core from './core';
import {
  ActionButtons, AddOptions, ChipInput, CommitInput, CommitWrapInput, KindPicker, PackageOptions, Picker, Section, TypeRefs, useApply, useSections, type FieldsProps, type RefItem,
} from './fields';
import { CloseIcon } from './icons';
import { placed, type Place } from './geometry';
import { Tip } from './ui/Tooltip';
import type { Element, ElementKind } from './model';
import { VISIBILITY, join, shortName, splitList, visibilityOf } from './names';
import type { Step } from './textEdits';

type Supers = { extends: string[]; implements: string[] };
/** A member's visibility: each marker, then none. */
const VISIBILITY_OPTIONS = [...Object.entries(VISIBILITY), ['', 'none'] as const].map(([value, label]) => ({
  value,
  label,
  icon: <span className={`vis-mark vis-${label}`} aria-hidden>{value || '·'}</span>,
}));


/** The shortest way to write `id` from inside `pkg`: its short name when that resolves to it. */
function displayNames(text: string, pkg: string | null, ids: string[]): string[] {
  if (!ids.length) return [];
  const found = core.lookup(text, pkg, ids.map(shortName));
  return ids.map((id, i) => {
    const r = found[i];
    return r.status === 'found' && r.id === id ? shortName(id) : id;
  });
}

/** Lines pasted at once, or null for a single line (pasted as usual). */
function pastedLines(e: ClipboardEvent) {
  const lines = e.clipboardData.getData('text').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.length > 1 ? lines : null;
}

/** The inspector's fields for a class (any kind but a note). */
export function ClassFields({ el, getText, context, placeBeside }: FieldsProps & { el: Element; placeBeside(id: string): Place | undefined }) {
  const { model } = context;
  const id = useId();
  const { app, allowed, apply, message } = useApply();
  const committedSupers = useMemo((): Supers => {
    const names = displayNames(getText(), el.package, [...el.extends, ...el.implements]);
    return { extends: names.slice(0, el.extends.length), implements: names.slice(el.extends.length) };
  }, [model, el]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Supertypes the user listed that cannot be written yet (a name is missing or ambiguous). */
  const [pendingSupers, setPendingSupers] = useState<Supers | null>(null);
  const supers = pendingSupers ?? committedSupers;
  const sections = useSections({
    generics: el.generics, extends: el.extends.length, implements: el.implements.length, stereotypes: el.stereotypes.length, package: false,
  });

  // Members. Row `i` of the list; `texts.length` is the new-member row.
  const texts = el.members.map((m) => m.text);
  const list = useRef<HTMLOListElement>(null);
  const row = (i: number) => list.current?.querySelector<HTMLTextAreaElement>(i < texts.length ? `[data-row="${i}"]` : '[data-inspect="new-member"]');
  /** A row to focus once the list is rendered again (after an edit). */
  const focusRow = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focusRow.current === null) return;
    row(focusRow.current)?.focus();
    focusRow.current = null;
  });
  const setMember = (i: number, text: string): Step => (t) => core.setMember(t, el.id, i, text);
  const write = (steps: Step | Step[], focus?: number) => {
    if (focus !== undefined) focusRow.current = focus;
    apply(Array.isArray(steps) ? steps : [steps]);
  };

  /** Up from the start of row `i` or down from its end goes to the next row (moving within a
   *  wrapped row otherwise). */
  const jump = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    const { selectionStart: start, selectionEnd: end, value } = e.currentTarget;
    const up = e.key === 'ArrowUp';
    if (e.shiftKey || (up ? end !== 0 || i === 0 : start !== value.length)) return;
    e.preventDefault();
    row(i + (up ? -1 : 1))?.focus();
  };
  const memberKeys = (e: KeyboardEvent<HTMLTextAreaElement>, i: number) => {
    if (e.key === 'Backspace' && e.currentTarget.value === '') {
      e.preventDefault();
      write(setMember(i, ''), Math.max(0, i - 1));
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) {
      e.preventDefault();
      const j = i + (e.key === 'ArrowUp' ? -1 : 1);
      if (j >= 0 && j < texts.length) write([setMember(i, texts[j]), setMember(j, texts[i])], j);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      jump(e, i);
    }
  };
  /** Several pasted lines become members after row `after` (-1: at the end), in one edit. */
  const memberPaste = (e: ClipboardEvent<HTMLTextAreaElement>, after: number) => {
    const lines = pastedLines(e);
    if (!lines) return;
    e.preventDefault();
    write(lines.map((line, k): Step => (t) => core.addMember(t, el.id, line, after < 0 ? undefined : after + k)), texts.length + lines.length);
  };
  const setVisibility = (i: number, marker: string) => {
    const text = texts[i];
    write(setMember(i, marker + text.slice(visibilityOf(text).length)));
  };
  /** A member row shows its text without the marker its visibility picker shows. */
  const marker = (i: number) => (el.kind === 'enum' ? '' : visibilityOf(texts[i]));
  /** Row `i` written as `typed`: a marker typed there replaces the picker's, else the picker's stays. */
  const memberText = (i: number, typed: string) => {
    const text = typed.trim();
    return !text || visibilityOf(text) ? text : marker(i) + text;
  };

  // Type names the class mentions, and how they resolve.
  const refs = useMemo(() => {
    const seen = new Set<string>([el.name]);
    const fresh = (names: string[]) => names.filter((n) => !seen.has(n) && seen.add(n));
    const named = fresh([...supers.extends, ...supers.implements]);
    // Written supertypes resolve (they are written as ids): only ones waiting to be written may not.
    const superNames = pendingSupers ? named : [];
    const mentions = fresh([
      ...core.genericRefs(el.generics ?? ''),
      ...(el.kind === 'enum' ? [] : texts.flatMap((m) => core.memberRefs(m, el.generics ?? ''))),
    ]);
    // One lookup for both groups.
    const results = superNames.length + mentions.length ? core.lookup(getText(), el.package, [...superNames, ...mentions]) : [];
    const item = (name: string, i: number, defaultKind: ElementKind): RefItem => ({ name, result: results[i], defaultKind });
    return {
      supers: superNames.map((n, i) => item(n, i, supers.implements.includes(n) || el.kind === 'interface' ? 'interface' : 'class')),
      mentions: mentions.map((n, i) => item(n, superNames.length + i, 'class')),
    };
  }, [model, el, supers]); // eslint-disable-line react-hooks/exhaustive-deps

  // Names offered in the extends / implements fields, while one of them is shown.
  const offering = sections.has('extends') || sections.has('implements');
  const suggestions = useMemo(
    () => (offering ? displayNames(getText(), el.package, model.elements.filter((e) => e.kind !== 'note' && e.id !== el.id).map((e) => e.id)) : []),
    [model, el, offering], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** Writes the supertypes once every name resolves; until then they wait in the field. */
  const supersStep = (next: Supers): Step => (t) => {
    const names = [...next.extends, ...next.implements];
    const ids = core.lookup(t, el.package, names).map((r, n) => {
      if (r.status === 'found') return r.id;
      throw new Error(r.status === 'missing' ? `${names[n]} is not in the diagram: create it or pick an existing class` : `${names[n]} is ambiguous: write its full name`);
    });
    return core.setSupertypes(t, el.id, ids.slice(0, next.extends.length), ids.slice(next.extends.length));
  };
  const resolves = (t: string, next: Supers) => core.lookup(t, el.package, [...next.extends, ...next.implements]).every((r) => r.status === 'found');
  const setSupers = (next: Supers) => {
    if (!resolves(getText(), next)) return setPendingSupers(next);
    if (apply([supersStep(next)])) setPendingSupers(null);
  };
  /** Creates a type the class mentions, beside the class; supertypes waiting for it are written too. */
  const create = (name: string, kind: ElementKind, pkg: string | null) => {
    const steps: Step[] = [(t) => core.addElement(t, pkg, kind, name)];
    steps.push(...placed(join(pkg, name), placeBeside(el.id)));
    const waiting = pendingSupers;
    let written = false;
    if (waiting) steps.push((t) => ((written = resolves(t, waiting)) ? supersStep(waiting)(t) : []));
    if (apply(steps) && written) setPendingSupers(null);
  };

  const packageButton = useRef<HTMLButtonElement>(null);
  const kindName = el.kind === 'enum' ? 'value' : 'member';

  if (!el.declared) {
    return (
      <>
        <p className="badge-note">{el.name} is only used by relations. Declare it to give it members, a kind or a package.</p>
        <div className="inspector-actions">
          <button className="primary" data-inspect="declare" onClick={() => apply([(t) => core.addElement(t, el.package, el.kind, el.name)])}>Declare {el.name}</button>
        </div>
        {message}
        <ActionButtons ids={['class.showInSource', 'class.delete']} context={context} />
      </>
    );
  }

  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <div className="name-row">
          <KindPicker value={el.kind} onChange={(kind) => apply([(t) => core.setElementKind(t, el.id, kind)])} />
          <CommitInput
            id={`${id}-name`}
            data-inspect="name"
            className="mono"
            title={el.name}
            value={el.name}
            spellCheck={false}
            steps={(name) => [(t) => core.renameElement(t, el.id, name.trim())]}
            select={(name) => ({ element: join(el.package, name.trim()) })}
          />
        </div>
        <div className="context-line">
          {sections.has('package') ? (
            <select
              aria-label="Package"
              data-section="package"
              value={el.package ?? ''}
              onBlur={() => sections.hide('package')}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return;
                e.preventDefault();
                flushSync(() => sections.hide('package'));
                packageButton.current?.focus();
              }}
              onChange={(e) => {
                const target = e.target.value || null;
                // The app's move also places the class inside the new package's frame.
                if (allowed([(t) => core.moveElement(t, el.id, target)])) app.moveTo(el.id, target);
              }}
            >
              <PackageOptions packages={model.packages} />
            </select>
          ) : (
            <Tip label="Change package">
              <button ref={packageButton} type="button" className="package-trigger" onClick={() => sections.show('package')}>
                in <code>{el.package ?? '(diagram root)'}</code>
              </button>
            </Tip>
          )}
        </div>
      </div>
      {message}

      <div className="field members-field">
        <span className="label">{el.kind === 'enum' ? 'Values' : 'Members'}</span>
        <ol className="members" ref={list}>
          {texts.map((text, i) => {
            const mark = marker(i);
            return (
              <li key={i}>
                {el.kind !== 'enum' && (
                  <Picker
                    value={mark}
                    options={VISIBILITY_OPTIONS}
                    name={`Visibility of member ${i + 1}`}
                    listName="Visibilities"
                    onChange={(v) => setVisibility(i, v)}
                  />
                )}
                <CommitWrapInput
                  data-row={i}
                  className="mono"
                  aria-label={`${el.kind === 'enum' ? 'Value' : 'Member'} ${i + 1}`}
                  value={text.slice(mark.length)}
                  spellCheck={false}
                  steps={(t) => [setMember(i, memberText(i, t))]}
                  onEnter={() => row(i + 1)?.focus()}
                  onKeyDown={(e) => memberKeys(e, i)}
                  onPaste={(e) => memberPaste(e, i)}
                />
                <button type="button" className="remove" aria-label={`Remove ${kindName} ${i + 1}`} onClick={() => write(setMember(i, ''))}>
                  <CloseIcon size={14} />
                </button>
              </li>
            );
          })}
          <li className="new-member">
            <CommitWrapInput
              data-inspect="new-member"
              className="mono"
              aria-label={`New ${kindName}`}
              value=""
              placeholder={el.kind === 'enum' ? '+ Add value' : '+ Add member'}
              spellCheck={false}
              steps={(t) => (t.trim() ? [(x) => core.addMember(x, el.id, t)] : [])}
              onKeyDown={(e) => { if (e.key === 'ArrowUp') jump(e, texts.length); }}
              onPaste={(e) => memberPaste(e, -1)}
            />
          </li>
        </ol>
        <span className="hint">↵ save · ⌫ on empty removes · ⌥↑↓ reorder · paste many</span>
      </div>

      {sections.has('generics') && (
        <Section name="generics" label="Type parameters" htmlFor={`${id}-generics`} onRemove={() => { if (!el.generics || apply([(t) => core.setGenerics(t, el.id, '')])) sections.hide('generics'); }}>
          <div className="affix mono">
            <span aria-hidden>&lt;</span>
            <CommitInput
              id={`${id}-generics`}
              className="mono"
              value={el.generics ?? ''}
              placeholder="T, or Crate"
              spellCheck={false}
              steps={(g) => [(t) => core.setGenerics(t, el.id, g.trim())]}
            />
            <span aria-hidden>&gt;</span>
          </div>
        </Section>
      )}
      {(['extends', 'implements'] as const).map((field) => sections.has(field) && (
        <Section
          key={field}
          name={field}
          label={field === 'extends' ? 'Extends' : 'Implements'}
          htmlFor={`${id}-${field}`}
          onRemove={() => {
            if (supers[field].length) setSupers({ ...supers, [field]: [] });
            sections.hide(field);
          }}
        >
          <ChipInput
            id={`${id}-${field}`}
            values={supers[field]}
            onChange={(v) => setSupers({ ...supers, [field]: v })}
            suggestions={suggestions}
            placeholder={field === 'extends' ? 'Base class' : 'Interfaces'}
          />
        </Section>
      ))}
      {sections.has('stereotypes') && (
        <Section name="stereotypes" label="Stereotypes" htmlFor={`${id}-stereo`} onRemove={() => { if (!el.stereotypes.length || apply([(t) => core.setStereotypes(t, el.id, [])])) sections.hide('stereotypes'); }}>
          <CommitInput
            id={`${id}-stereo`}
            value={el.stereotypes.join(', ')}
            placeholder="Service, Terminal"
            spellCheck={false}
            steps={(s) => [(t) => core.setStereotypes(t, el.id, splitList(s))]}
          />
        </Section>
      )}
      <AddOptions options={[['generics', 'Type parameters'], ['extends', 'Extends'], ['implements', 'Implements'], ['stereotypes', 'Stereotypes']]} sections={sections} />
      {/* Supertypes must resolve to be written; other mentions are informational. */}
      <TypeRefs items={refs.supers} onCreate={create} packages={model.packages} defaultPkg={el.package} />
      <TypeRefs quiet items={refs.mentions} onCreate={create} packages={model.packages} defaultPkg={el.package} />
      <ActionButtons ids={['class.connect', 'class.addNote', 'class.showInSource', 'class.delete']} context={context} />
    </>
  );
}

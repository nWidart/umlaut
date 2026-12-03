import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { actionsFor, hintOf, isEnabled, labelOf, matchesKey, type ActionContext } from './actions';
import { shortName } from './EditorDialog';
import { fuzzyMatch } from './fuzzy';
import { KindIcon, SearchIcon, type IconKind } from './icons';
import type { Model } from './model';
import { TextInput } from './TextInput';

interface Item {
  key: string;
  group: string;
  label: string;
  /** Secondary text after the label: the package of a "Go to" element. */
  detail?: string;
  hint?: string;
  icon?: IconKind;
  danger?: boolean;
  run(): void;
}

interface Entry extends Item {
  /** Matched characters of the searched text (`${group}: ${label}`, or the label alone in a picker). */
  indices: number[];
}

/** The diagram's elements (but `except`) as entries of `group`; a note is named by the first
 *  line of its text. The package is the detail, so same-named classes are told apart. */
function elementItems(model: Model | null, group: string, run: (id: string) => void, except?: string): Item[] {
  return (model?.elements ?? []).filter((el) => el.id !== except).map((el) => ({
    key: `el:${el.id}`,
    group,
    label: el.kind === 'note' ? (el.text ?? '').trim().split('\n')[0] || 'Note' : el.name,
    detail: el.package ?? undefined,
    icon: el.kind,
    run: () => run(el.id),
  }));
}

/** ⌘K: every action that applies to `context`, filtered by fuzzy search; ↵ runs, Esc closes.
 *  Without a query the actions are listed under their group; with one, by rank, each tagged
 *  with its group, together with the diagram's elements and packages ("Go to").
 *  With `connectFrom`, a picker of the elements to connect that element to. */
export function CommandPalette({ context, connectFrom, onClose }: { context: ActionContext; connectFrom?: string; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => ref.current?.showModal(), []);

  const picker = connectFrom !== undefined;
  const all = useMemo((): Item[] => {
    const { model, app } = context;
    if (connectFrom !== undefined) {
      return elementItems(model, `Connect ${shortName(connectFrom)} to`, (to) => app.connect(connectFrom, to), connectFrom);
    }
    const actions = actionsFor(context)
      .filter((a) => a.id !== 'palette.open' && isEnabled(a, context))
      .map((a): Item => ({
        key: a.id, group: a.group, label: labelOf(a, context), hint: hintOf(a), icon: a.icon, danger: a.danger, run: () => a.run(context),
      }));
    const packages = (model?.packages ?? []).map((p): Item => ({
      key: `pkg:${p.id}`, group: 'Go to', label: p.name, detail: p.parent ?? undefined, icon: 'package', run: () => app.goToPackage(p.id),
    }));
    return [...actions, ...elementItems(model, 'Go to', app.goToElement), ...packages];
  }, [context, connectFrom]);

  const searching = query.trim() !== '';
  const entries = useMemo((): Entry[] => {
    if (!searching) {
      // "Go to" lists the whole diagram: only search results show it.
      const shown = all.filter((e) => picker || e.group !== 'Go to');
      // Grouped, groups in order of first appearance; stable, so each keeps the registry order.
      const order = [...new Set(shown.map((e) => e.group))];
      return [...shown].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group)).map((e) => ({ ...e, indices: [] }));
    }
    return all
      .flatMap((e) => {
        const m = fuzzyMatch(query, picker ? e.label : `${e.group}: ${e.label}`);
        return m ? [{ ...e, indices: m.indices, score: m.score }] : [];
      })
      .sort((a, b) => b.score - a.score); // stable: ties keep the registry order
  }, [all, query, searching, picker]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    ref.current?.close();
    entry.run();
  };

  const move = (by: number) => entries.length && setActive((i) => (i + by + entries.length) % entries.length);

  const option = (e: Entry, i: number) => (
    <li
      key={e.key}
      id={`${id}-${i}`}
      data-index={i}
      role="option"
      aria-selected={i === active}
      className={`palette-item${i === active ? ' active' : ''}${e.danger ? ' danger' : ''}`}
      onPointerMove={() => i !== active && setActive(i)}
      onClick={() => run(e)}
    >
      {e.icon && <KindIcon kind={e.icon} size={18} />}
      <span className="palette-label">{marked(e.label, e.indices, picker ? 0 : e.group.length + 2)}</span>
      {e.detail && <span className="palette-detail">{e.detail}</span>}
      {searching && !picker && <span className="palette-group">{marked(e.group, e.indices, 0)}</span>}
      {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
    </li>
  );

  // Consecutive entries of one group, for the headers shown without a query.
  const groups: { name: string; from: number; entries: Entry[] }[] = [];
  entries.forEach((e, i) => {
    const last = groups[groups.length - 1];
    if (last?.name === e.group) last.entries.push(e);
    else groups.push({ name: e.group, from: i, entries: [e] });
  });

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label={picker ? 'Connect to' : 'Command palette'}
      closedby="any"
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); run(entries[active]); }
        else if (matchesKey(e.nativeEvent, 'Mod+K')) { e.preventDefault(); ref.current?.close(); }
      }}
    >
      <label className="palette-search">
        <SearchIcon />
        <TextInput
          className="palette-input"
          role="combobox"
          aria-label={picker ? 'Search elements' : 'Search actions and elements'}
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={entries.length ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          placeholder={connectFrom !== undefined ? `Connect ${shortName(connectFrom)} to…` : 'Type an action or an element…'}
          spellCheck={false}
          autoComplete="off"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <ul className="palette-list" role="listbox" id={`${id}-list`} aria-label={picker ? 'Elements' : 'Actions'} ref={list}>
        {searching
          ? entries.map(option)
          : groups.map((g, gi) => (
            <li key={g.name} role="group" aria-labelledby={`${id}-g${gi}`}>
              <div className="palette-heading" id={`${id}-g${gi}`} role="presentation">{g.name}</div>
              <ul role="presentation">{g.entries.map((e, j) => option(e, g.from + j))}</ul>
            </li>
          ))}
        {!entries.length && <li className="palette-empty">{picker ? 'No matching element' : 'No matching action or element'}</li>}
      </ul>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> run</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </dialog>
  );
}

/** `text` with the matched characters marked; `offset` is where `text` starts in the matched string. */
function marked(text: string, indices: number[], offset: number) {
  const hit = new Set(indices.map((i) => i - offset).filter((i) => i >= 0 && i < text.length));
  if (!hit.size) return text;
  const out: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hit.has(i);
    let j = i + 1;
    while (j < text.length && hit.has(j) === on) j++;
    const s = text.slice(i, j);
    out.push(on ? <mark key={i}>{s}</mark> : s);
    i = j;
  }
  return out;
}

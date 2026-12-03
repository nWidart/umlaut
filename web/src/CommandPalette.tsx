import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { actionsFor, hintOf, isEnabled, labelOf, matchesKey, type Action, type ActionContext } from './actions';
import { fuzzyMatch } from './fuzzy';
import { KindIcon } from './icons';
import { TextInput } from './TextInput';

interface Entry {
  action: Action;
  text: string;
  /** Length of the "Group: " prefix in `text`. */
  prefix: number;
  hint?: string;
  indices: number[];
}

/** ⌘K: every action that applies to `context`, filtered by fuzzy search; ↵ runs, Esc closes. */
export function CommandPalette({ context, onClose }: { context: ActionContext; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => ref.current?.showModal(), []);

  const all = useMemo(
    () => actionsFor(context)
      .filter((a) => a.id !== 'palette.open' && isEnabled(a, context))
      .map((action) => {
        const prefix = `${action.group}: `;
        return { action, text: prefix + labelOf(action, context), prefix: prefix.length, hint: hintOf(action) };
      }),
    [context],
  );

  const entries = useMemo((): Entry[] => {
    if (!query.trim()) return all.map((e) => ({ ...e, indices: [] }));
    return all
      .flatMap((e) => {
        const m = fuzzyMatch(query, e.text);
        return m ? [{ ...e, indices: m.indices, score: m.score }] : [];
      })
      .sort((a, b) => b.score - a.score); // stable: ties keep the registry order
  }, [all, query]);

  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (entry: Entry | undefined) => {
    if (!entry) return;
    ref.current?.close();
    entry.action.run(context);
  };

  const move = (by: number) => entries.length && setActive((i) => (i + by + entries.length) % entries.length);

  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Command palette"
      closedby="any"
      onClose={onClose}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Enter') { e.preventDefault(); run(entries[active]); }
        else if (matchesKey(e.nativeEvent, 'Mod+K')) { e.preventDefault(); ref.current?.close(); }
      }}
    >
      <TextInput
        className="palette-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={entries.length ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        placeholder="Type an action…"
        spellCheck={false}
        autoComplete="off"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <ul className="palette-list" role="listbox" id={`${id}-list`} aria-label="Actions" ref={list}>
        {entries.map((e, i) => (
          <li
            key={e.action.id}
            id={`${id}-${i}`}
            data-index={i}
            role="option"
            aria-selected={i === active}
            className={`palette-item${i === active ? ' active' : ''}${e.action.danger ? ' danger' : ''}`}
            onPointerMove={() => i !== active && setActive(i)}
            onClick={() => run(e)}
          >
            {e.action.icon && <KindIcon kind={e.action.icon} size={18} />}
            <span className="palette-label">{highlight(e)}</span>
            {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
          </li>
        ))}
        {!entries.length && <li className="palette-empty">No matching action</li>}
      </ul>
    </dialog>
  );
}

/** The entry's text with the group dimmed and matched characters marked. */
function highlight({ text, prefix, indices }: Entry) {
  const hit = new Set(indices);
  const out: ReactNode[] = [];
  for (let i = 0; i < text.length; ) {
    const on = hit.has(i);
    let j = i + 1;
    while (j < text.length && hit.has(j) === on && (j < prefix) === (i < prefix)) j++;
    const s = text.slice(i, j);
    out.push(
      <span key={i} className={i < prefix ? 'palette-group' : undefined}>
        {on ? <mark>{s}</mark> : s}
      </span>,
    );
    i = j;
  }
  return out;
}

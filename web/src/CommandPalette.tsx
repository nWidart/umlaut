import { flushSync } from 'react-dom';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { useMemo, useState, type ReactNode } from 'react';
import { actionsFor, connectTargets, hintOf, isEnabled, labelOf, matchesKey, type ActionContext } from './actions';
import { elementLabel, shortName } from './names';
import { fuzzyMatch } from './fuzzy';
import { KindIcon, SearchIcon, type KindRef } from './icons';
import type { Element } from './model';
import { TextInput } from './TextInput';
import { Dialog } from './ui/Dialog';

interface Item {
  key: string;
  group: string;
  label: string;
  /** Secondary text after the label: the package of a "Go to" element. */
  detail?: string;
  hint?: string;
  icon?: KindRef;
  danger?: boolean;
  run(): void;
}

interface Entry extends Item {
  /** Matched characters of the searched text (`${group}: ${label}`, or the label alone in a picker). */
  indices: number[];
}

/** Elements as entries of `group`; a note is named by the first line of its text. The package
 *  is the detail, so same-named classes are told apart. */
function elementItems(elements: Element[], group: string, run: (id: string) => void): Item[] {
  return elements.map((el) => ({
    key: `el:${el.id}`,
    group,
    label: elementLabel(el),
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
  const [query, setQuery] = useState('');

  const picker = connectFrom !== undefined;
  const all = useMemo((): Item[] => {
    const { model, app } = context;
    if (connectFrom !== undefined) {
      return elementItems(connectTargets(model, connectFrom), `Connect ${shortName(connectFrom)} to`, (to) => app.connect(connectFrom, to));
    }
    const actions = actionsFor(context)
      .filter((a) => a.id !== 'palette.open' && isEnabled(a, context))
      .map((a): Item => ({
        key: a.id, group: a.group, label: labelOf(a, context), hint: hintOf(a), icon: a.icon, danger: a.danger, run: () => a.run(context),
      }));
    const packages = (model?.packages ?? []).map((p): Item => ({
      key: `pkg:${p.id}`, group: 'Go to', label: p.name, detail: p.parent ?? undefined, icon: 'package', run: () => app.goToPackage(p.id),
    }));
    return [...actions, ...elementItems(model?.elements ?? [], 'Go to', app.goToElement), ...packages];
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

  const run = (entry: Entry) => {
    // Closed first, the focus back where it was: then the entry may move it.
    flushSync(onClose);
    entry.run();
  };

  // Consecutive entries of one group, under its header without a query; flattened, the entries.
  const groups = useMemo(() => {
    const out: { name: string; items: Entry[] }[] = [];
    for (const e of entries) {
      const last = out[out.length - 1];
      if (last?.name === e.group) last.items.push(e);
      else out.push({ name: e.group, items: [e] });
    }
    return out;
  }, [entries]);

  const option = (e: Entry) => (
    <Autocomplete.Item key={e.key} value={e} className={`palette-item${e.danger ? ' danger' : ''}`} onClick={() => run(e)}>
      {e.icon && <KindIcon kind={e.icon} size={18} />}
      <span className="palette-label">{marked(e.label, e.indices, picker ? 0 : e.group.length + 2)}</span>
      {e.detail && <span className="palette-detail">{e.detail}</span>}
      {searching && !picker && <span className="palette-group">{marked(e.group, e.indices, 0)}</span>}
      {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
    </Autocomplete.Item>
  );

  return (
    <Dialog
      className="palette"
      aria-label={picker ? 'Connect to' : 'Command palette'}
      dismissible
      onClose={onClose}
      onKeyDown={(e) => {
        if (matchesKey(e.nativeEvent, 'Mod+K')) { e.preventDefault(); onClose(); }
      }}
    >
      {/* Ranked here (fuzzy.ts), not by Base UI: `mode="none"` shows the entries as given. The
          list sits inline in the dialog, always open, its first entry highlighted. */}
      <Autocomplete.Root
        inline
        open
        items={groups}
        mode="none"
        autoHighlight="always"
        keepHighlight
        value={query}
        onValueChange={setQuery}
      >
        <label className="palette-search">
          <SearchIcon />
          <Autocomplete.Input
            render={<TextInput />}
            className="palette-input"
            aria-label={picker ? 'Search elements' : 'Search actions and elements'}
            placeholder={picker ? `Connect ${shortName(connectFrom)} to…` : 'Type an action or an element…'}
            spellCheck={false}
            autoFocus
          />
        </label>
        <Autocomplete.List className="palette-list" aria-label={picker ? 'Elements' : 'Actions'}>
          {searching
            ? entries.map(option)
            : groups.map((g) => (
              <Autocomplete.Group key={g.name} items={g.items}>
                <Autocomplete.GroupLabel className="palette-heading">{g.name}</Autocomplete.GroupLabel>
                {g.items.map(option)}
              </Autocomplete.Group>
            ))}
          <Autocomplete.Empty className="palette-empty">{picker ? 'No matching element' : 'No matching action or element'}</Autocomplete.Empty>
        </Autocomplete.List>
      </Autocomplete.Root>
      <div className="palette-foot" aria-hidden="true">
        <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
        <span><kbd>↵</kbd> run</span>
        <span><kbd>Esc</kbd> close</span>
      </div>
    </Dialog>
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

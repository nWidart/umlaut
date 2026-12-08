// Stable identity for statements. The core addresses a statement by where its text starts, plus
// what checks that the text there is still that statement (`RelationRef`, `StatementRef`). These
// registries give each statement a key that survives edits anywhere, in the canvas, in the source
// pane or from disk: every key holds an anchor (a UTF-16 offset) mapped through each change to
// the text, and each new parse matches statements back to anchors. So a selection, a field being
// typed in and a drawn row stay with their statement while the text around it changes.
// A collaborative text (CRDT) later replaces the mapping with its stable cursors.
import type { ChangeDesc } from '@codemirror/state';
import type { Range, Relation, SeqItem, SeqNote, SequenceModel, StatementRef } from './model';

export interface RelationRef {
  /** UTF-16 offset where the relation's text starts. */
  at: number;
  from: string;
  to: string;
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf('\n', at);
  return end < 0 ? text.length : end;
};

class Anchors {
  private anchors = new Map<string, number>();
  private next = 0;

  constructor(private prefix: string) {}

  /** Follows one change to the text. A deleted anchor sticks to where its text was; text
   *  inserted where a statement starts (a line above it) pushes its anchor down. */
  map(changes: ChangeDesc) {
    const inserted = new Set<number>();
    changes.iterChangedRanges((from, to) => { if (from === to) inserted.add(from); });
    for (const [key, at] of this.anchors) this.anchors.set(key, changes.mapPos(at, inserted.has(at) ? 1 : -1));
  }

  /** The key of each statement of a fresh parse of `text`, given where each one is: the key
   *  whose anchor sits where the statement starts, else one whose anchor is on the statement's
   *  line (it was rewritten), else a new one. Keys left without a statement are dropped. */
  protected keys(ranges: Range[], text: string): string[] {
    const free = new Map(this.anchors);
    const byAnchor = new Map<number, string>();
    for (const [key, at] of free) if (!byAnchor.has(at)) byAnchor.set(at, key);
    const keys = ranges.map((r) => {
      const key = byAnchor.get(r.start);
      return key !== undefined && free.delete(key) ? key : undefined;
    });
    const all = ranges.map((r, i) => {
      if (keys[i] !== undefined) return keys[i];
      const from = lineStart(text, r.start);
      for (const [key, at] of free) {
        if (at < from || at > r.end) continue;
        free.delete(key);
        return key;
      }
      return `${this.prefix}${this.next++}`;
    });
    this.anchors = new Map(ranges.map((r, i) => [all[i], r.start]));
    return all;
  }

  /** Puts the anchor of `key` where its statement starts now. */
  protected place(key: string, at: number) {
    this.anchors.set(key, at);
  }

  /** Where the statement `key` starts in the current text. */
  protected at(key: string) {
    return this.anchors.get(key);
  }

  /** The key of the statement that starts at `at` in the current text. */
  protected keyAt(at: number) {
    for (const [key, a] of this.anchors) if (a === at) return key;
    return undefined;
  }
}

export class RelationIds extends Anchors {
  constructor() {
    super('r');
  }

  /** Gives every relation of a fresh parse of `text` its key. */
  assign(relations: Relation[], text: string) {
    const keys = this.keys(relations.map((r) => r.range), text);
    relations.forEach((r, i) => { r.key = keys[i]; });
  }

  /** How the core addresses `rel` in the current text. */
  ref(rel: Relation): RelationRef {
    return { at: this.at(rel.key) ?? rel.range.start, from: rel.from, to: rel.to };
  }
}

/** Every item in `items` (and every note on a message), in text order: the order `assign` keys
 *  them in. */
export function flatItems(items: SeqItem[], out: (SeqItem | SeqNote)[] = []): (SeqItem | SeqNote)[] {
  for (const it of items) {
    out.push(it);
    if (it.type === 'message') out.push(...it.notes);
    else if (it.type === 'group') for (const s of it.sections) flatItems(s.items, out);
  }
  return out;
}

export class SequenceIds extends Anchors {
  /** Items a move is taking elsewhere: the text the move leaves, and each one's key with where
   *  it starts in that text. A move takes text out and writes it again, which no anchor follows. */
  private carried: { text: string; to: [string, number][] } | null = null;

  constructor() {
    super('s');
  }

  /** The items starting at the first offset of each of `moved` (in the current text) go to its
   *  second, in `text`, the text an edit about to be made leaves: the next parse of that text
   *  gives them their keys there. */
  carry(moved: [number, number][], text: string) {
    const to = moved.flatMap(([a, b]): [string, number][] => {
      const key = this.keyAt(a);
      return key === undefined ? [] : [[key, b]];
    });
    this.carried = { text, to };
  }

  /** Gives every item of a fresh parse of `text` (and every note on a message) its key, in the
   *  items and wherever the model names one: a lifeline's start and end, an activation bar, the
   *  title. */
  assign(model: SequenceModel, text: string) {
    const all = flatItems(model.items);
    const c = this.carried;
    this.carried = null;
    if (c?.text === text) for (const [key, at] of c.to) this.place(key, at);
    // An item of several lines is found again on its first: a frame's lines hold its items.
    const keys = this.keys(all.map((it) => ({ start: it.range.start, end: lineEnd(text, it.range.start) })), text);
    const renamed = new Map(all.map((it, i) => [it.key, keys[i]]));
    all.forEach((it, i) => { it.key = keys[i]; });
    const key = (k: string | null) => (k === null ? null : renamed.get(k) ?? k);
    for (const p of model.participants) {
      p.created = key(p.created);
      p.destroyed = key(p.destroyed);
    }
    for (const a of model.activations) {
      a.from = key(a.from)!;
      a.to = key(a.to);
    }
    if (model.title) model.title.key = key(model.title.key)!;
  }

  /** How the core addresses `item` (or a note on a message) in the current text. */
  ref(item: SeqItem | SeqNote): StatementRef {
    return { at: this.at(item.key) ?? item.range.start, kind: 'type' in item ? item.type : 'note' };
  }
}

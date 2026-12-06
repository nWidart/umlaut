// Stable relation identity. The core addresses a relation by where its text starts plus its
// ends (`RelationRef`); this registry gives each relation a key that survives edits anywhere,
// in the canvas, in the source pane or from disk: every key holds an anchor (a UTF-16 offset)
// mapped through each change to the text, and each new parse matches relations back to anchors.
// A collaborative text (CRDT) later replaces the mapping with its stable cursors.
import type { ChangeDesc } from '@codemirror/state';
import type { Relation } from './model';

export interface RelationRef {
  /** UTF-16 offset where the relation's text starts. */
  at: number;
  from: string;
  to: string;
}

const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;

export class RelationIds {
  private anchors = new Map<string, number>();
  private next = 0;

  /** Follows one change to the text. A deleted anchor sticks to where its text was. */
  map(changes: ChangeDesc) {
    for (const [key, at] of this.anchors) this.anchors.set(key, changes.mapPos(at, -1));
  }

  /** Gives every relation of a fresh parse of `text` its key: the key whose anchor sits where the
   *  relation starts, else one whose anchor is on the relation's line (its statement was
   *  rewritten), else a new one. Keys left without a relation are dropped. */
  assign(relations: Relation[], text: string) {
    const free = new Map(this.anchors);
    const byAnchor = new Map<number, string>();
    for (const [key, at] of free) if (!byAnchor.has(at)) byAnchor.set(at, key);
    const pending: Relation[] = [];
    for (const r of relations) {
      const key = byAnchor.get(r.range.start);
      if (key !== undefined && free.has(key)) {
        r.key = key;
        free.delete(key);
      } else {
        pending.push(r);
      }
    }
    for (const r of pending) {
      const from = lineStart(text, r.range.start);
      const key = [...free].find(([, at]) => at >= from && at <= r.range.end)?.[0];
      if (key !== undefined) free.delete(key);
      r.key = key ?? `r${this.next++}`;
    }
    this.anchors = new Map(relations.map((r) => [r.key, r.range.start]));
  }

  /** How the core addresses `rel` in the current text. */
  ref(rel: Relation): RelationRef {
    return { at: this.anchors.get(rel.key) ?? rel.range.start, from: rel.from, to: rel.to };
  }
}

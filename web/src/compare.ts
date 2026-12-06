// Comparing two stops of a diagram's history (its released versions, then the current text): what
// changed between them and the drawing that shows it. Texts, parses, diffs and drawings are each
// made once per stop or pair, so stepping along the timeline draws at once.
import * as core from './core';
import type { ChangeTarget } from './changes';
import { changesOf as classChanges, classScene, mergeClass, type ClassMarks } from './classCompare';
import { sceneView, type ClassScene } from './exportImage';
import type { Rect } from './geometry';
import type { Versions } from './host';
import type { Version } from './library';
import type { Diff, Model } from './model';
import { changesOf, mergeSequence, type SeqMarks } from './seqCompare';
import { layoutSequence, type SeqLayout } from './seqLayout';

/** A point of the timeline: a version, or the current text (`version` null). */
export interface Stop {
  id: string;
  tag: string;
  version: Version | null;
}

export const CURRENT = 'current';

/** The stops of `versions` (oldest first), then the current text. */
export const stopsOf = (versions: Version[]): Stop[] => [
  ...versions.map((v) => ({ id: v.id, tag: v.tag, version: v })),
  { id: CURRENT, tag: 'Current', version: null },
];

/** Two stops by place in the timeline, older first; `before` null: the first version, alone. */
export interface Pair {
  before: number | null;
  after: number;
}

/** The after side as drawn on the canvas of its diagram type. */
export type Drawing =
  | { diagram: 'sequence'; layout: SeqLayout; marks: SeqMarks | null }
  | { diagram: 'class'; scene: ClassScene; marks: ClassMarks | null; view: Rect };

export interface Comparison {
  /** Null for the first version, which has nothing before it. */
  diff: Diff | null;
  /** The after side, drawn plainly. */
  plain: Drawing;
  /** Both sides in one, the changes marked; null when nothing changed or the canvas of the after
   *  side marks no change. Drawn in the same view as `plain`, so switching between them holds still. */
  marked: Drawing | null;
  /** The changes marked on `marked`, in the order they are drawn. */
  changes: ChangeTarget[];
}

async function drawing(model: Model): Promise<Drawing> {
  if (model.diagram === 'sequence') return { diagram: 'sequence', layout: layoutSequence(model), marks: null };
  const scene = await classScene(model);
  return { diagram: 'class', scene, marks: null, view: sceneView(scene) };
}

/** Memoises `make` by key; a failure is not kept, so the next call tries again. */
function memo<T>(make: (key: string) => Promise<T>) {
  const made = new Map<string, Promise<T>>();
  return (key: string) => {
    let p = made.get(key);
    if (!p) {
      p = make(key);
      made.set(key, p);
      p.catch(() => made.delete(key));
    }
    return p;
  };
}

/** Comparisons of the stops of `versions`, the current text being `current` throughout. */
export function comparer(versions: Versions, current: string) {
  const text = memo((id) => (id === CURRENT ? Promise.resolve(current) : versions.read(id)));
  /** Finished comparisons, for a draw without waiting. */
  const ready = new Map<string, Comparison>();
  const key = (before: Stop | null, after: Stop) => `${before?.id ?? ''}>${after.id}`;
  const make = memo(async (k) => {
    const [b, a] = k.split('>');
    await core.loadCore();
    const after = await text(a);
    if (!b) return { diff: null, plain: await drawing(core.parse(after)), marked: null, changes: [] };
    const before = await text(b);
    const diff = core.diff(before, after);
    // A text that decides no type (an empty one) is read as the other side's, as the diff reads it.
    const kind = diff.diagram === 'kind_changed' ? undefined : diff.diagram;
    const [bm, am] = [core.parse(before, kind), core.parse(after, kind)];
    if (diff.diagram === 'class' && bm.diagram === 'class' && am.diagram === 'class') {
      const { plain, marked, marks } = await mergeClass(bm, am, diff);
      const changes = classChanges(marked, marks);
      // One view for both, around everything either draws.
      const view = sceneView(marked, marks);
      return {
        diff, plain: { diagram: 'class' as const, scene: plain, marks: null, view },
        marked: changes.length ? { diagram: 'class' as const, scene: marked, marks, view } : null, changes,
      };
    }
    const plain = await drawing(am);
    if (diff.diagram !== 'sequence' || bm.diagram !== 'sequence' || am.diagram !== 'sequence') return { diff, plain, marked: null, changes: [] };
    const { model, marks } = mergeSequence(bm, am, diff);
    const layout = layoutSequence(model);
    const changes = changesOf(layout, marks);
    return { diff, plain, marked: changes.length ? { diagram: 'sequence' as const, layout, marks } : null, changes };
  });
  return {
    /** A stop's text. */
    text: (stop: Stop) => text(stop.id),
    /** The comparison of two stops, once made. */
    get: (before: Stop | null, after: Stop) => ready.get(key(before, after)),
    compare(before: Stop | null, after: Stop): Promise<Comparison> {
      const k = key(before, after);
      return make(k).then((c) => {
        ready.set(k, c);
        return c;
      });
    },
  };
}
export type Comparer = ReturnType<typeof comparer>;

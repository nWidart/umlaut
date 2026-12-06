// Comparing two stops of a diagram's history (its released versions, then the current text): what
// changed between them and the drawing that shows it. Texts, parses, diffs and drawings are each
// made once per stop or pair, so stepping along the timeline draws at once.
import * as core from './core';
import type { ChangeTarget } from './changes';
import type { ClassScene } from './exportImage';
import { elementSize, packageFrames, tabRect, type Rect } from './geometry';
import type { Versions } from './host';
import { elkLayout } from './layout';
import type { Version } from './library';
import type { ClassModel, Diff, Model } from './model';
import { computeRoutes } from './routing';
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
  | { diagram: 'class'; scene: ClassScene };

export interface Comparison {
  /** Null for the first version, which has nothing before it. */
  diff: Diff | null;
  /** The after side, drawn plainly. */
  plain: Drawing;
  /** Both sides in one, the changes marked; null when the canvas of the after side marks none. */
  marked: Drawing | null;
  /** The changes marked on `marked`, in the order they are drawn. */
  changes: ChangeTarget[];
}

/** A class diagram's boxes, frames and relations, at their saved places (laid out where none). */
async function classScene(model: ClassModel): Promise<ClassScene> {
  const places = new Map(model.elements.flatMap((e) => (e.position ? [[e.id, e.position] as const] : [])));
  if (places.size < model.elements.length) {
    const laid = await elkLayout(model);
    for (const e of model.elements) if (!places.has(e.id)) places.set(e.id, laid.get(e.id) ?? [0, 0]);
  }
  const rects = new Map<string, Rect>(model.elements.map((e) => {
    const [x, y] = places.get(e.id)!;
    return [e.id, { x, y, ...elementSize(e) }];
  }));
  const frames = packageFrames(model.packages, model.elements, rects);
  const relations = model.relations
    .filter((r) => !r.hidden && rects.has(r.from) && rects.has(r.to))
    .map((r) => ({ ...r, key: String(r.index) }));
  const routes = computeRoutes(rects, relations, { tabs: frames.map(tabRect), frames: frames.map((f) => f.rect) });
  return {
    elements: model.elements.map((el) => ({ el, rect: rects.get(el.id)! })),
    frames: frames.map((f) => ({ ...f, empty: false })),
    relations: relations.map((rel) => ({ rel, route: routes.get(rel.key) ?? [] })),
  };
}

const drawing = async (model: Model): Promise<Drawing> =>
  model.diagram === 'sequence' ? { diagram: 'sequence', layout: layoutSequence(model), marks: null } : { diagram: 'class', scene: await classScene(model) };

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
    const plain = await drawing(am);
    if (diff.diagram !== 'sequence' || bm.diagram !== 'sequence' || am.diagram !== 'sequence') return { diff, plain, marked: null, changes: [] };
    const { model, marks } = mergeSequence(bm, am, diff);
    const layout = layoutSequence(model);
    return { diff, plain, marked: { diagram: 'sequence' as const, layout, marks }, changes: changesOf(layout, marks) };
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

// Class diagrams as drawn on a comparison: the after side alone, or both sides as one scene for
// drawing what changed between them (core.ts `diff`), the after side's elements, packages and
// relations with the before side's removed ones. Boxes stay at their saved places; the rest is laid
// out once for both sides, so neither jumps against the other. Drawn by exportImage.tsx `Diagram`.
import { elementLines, memberLine, packageLine, relationLine, type ChangeLine, type ChangeMark, type ChangeTarget } from './changes';
import type { ClassScene } from './exportImage';
import { EMPTY_PKG, FONTS, GAP, elementSize, emptyPackages, freeSlot, packageFrames, placeholderKey, tabRect, textWidth, type Rect, type Size } from './geometry';
import { elkLayout } from './layout';
import type { ClassDiff, ClassModel, Element, Member, Relation } from './model';
import { computeRoutes } from './routing';

/** A changed element's mark: its members' marks, by member of the merged element, and what it is
 *  drawn beside. */
export interface ElementMark extends ChangeMark {
  /** Its name before a rename: struck through before the new one. */
  oldName?: string;
  members: Map<Member, ChangeMark>;
  /** Where it was: the old place of a box that moved, or of a removed one drawn aside (`nudged`). */
  was?: Rect;
  nudged?: boolean;
}

/** By element id, package id and relation key of the merged scene; unchanged things have none.
 *  `words` holds what each marked shape (its `data-words`) changed in words. */
export interface ClassMarks {
  elements: Map<string, ElementMark>;
  packages: Map<string, ChangeMark>;
  relations: Map<string, ChangeMark>;
  words: Map<string, ChangeLine[]>;
}

/** The ids the drawing gives a changed element, package and relation (`data-change-id`), and a
 *  changed member (`data-words`). */
export const changeId = {
  element: (id: string) => `e:${id}`,
  package: (id: string) => `k:${id}`,
  relation: (key: string) => `l:${key}`,
  member: (id: string, k: number) => `e:${id}#${k}`,
};

type Places = Map<string, [number, number]>;

/** Top-left of each element and empty package's placeholder (`placeholderKey`) of `model`: `saved`
 *  gives the places kept, ELK lays out the rest. */
async function placesOf(model: ClassModel, saved: (id: string) => [number, number] | null | undefined): Promise<Places> {
  const keys = [...model.elements.map((e) => e.id), ...emptyPackages(model.packages, model.elements).map((p) => placeholderKey(p.id))];
  const places: Places = new Map(keys.flatMap((k) => {
    const at = saved(k);
    return at ? [[k, at] as const] : [];
  }));
  if (places.size < keys.length) {
    const laid = await elkLayout(model);
    for (const k of keys) if (!places.has(k) && laid.has(k)) places.set(k, laid.get(k)!);
  }
  return places;
}

/** The saved places of a model's elements and packages, by element id and placeholder key. */
const savedOf = (model: ClassModel) => new Map<string, [number, number]>([
  ...model.elements.flatMap((e) => (e.position ? [[e.id, e.position] as const] : [])),
  ...model.packages.flatMap((p) => (p.position ? [[placeholderKey(p.id), p.position] as const] : [])),
]);

/** The boxes of `model` at `places`, with the placeholders of its empty packages. */
function boxesOf(model: ClassModel, places: Places, size: (el: Element) => Size = (el) => elementSize(el)): Map<string, Rect> {
  const rects = new Map<string, Rect>();
  for (const el of model.elements) {
    const [x, y] = places.get(el.id) ?? [0, 0];
    rects.set(el.id, { x, y, ...size(el) });
  }
  for (const p of emptyPackages(model.packages, model.elements)) {
    const at = places.get(placeholderKey(p.id));
    if (at) rects.set(placeholderKey(p.id), { x: at[0], y: at[1], ...EMPTY_PKG });
  }
  return rects;
}

/** The scene of `model` with its boxes at `rects` (boxesOf); its relations keyed already. */
function sceneOf(model: ClassModel, rects: Map<string, Rect>): ClassScene {
  const boxes = new Map(model.elements.map((el) => [el.id, rects.get(el.id)!]));
  const frames = packageFrames(model.packages, model.elements, rects);
  const relations = model.relations.filter((r) => !r.hidden && boxes.has(r.from) && boxes.has(r.to));
  const routes = computeRoutes(boxes, relations, { tabs: frames.map(tabRect), frames: frames.map((f) => f.rect) });
  return {
    elements: model.elements.map((el) => ({ el, rect: boxes.get(el.id)! })),
    frames: frames.map((f) => ({ ...f, empty: rects.has(placeholderKey(f.pkg.id)) })),
    relations: relations.map((rel) => ({ rel, route: routes.get(rel.key) ?? [] })),
  };
}

const keyed = (relations: Relation[], side: 'a' | 'b'): Relation[] => relations.map((r) => ({ ...r, key: `${side}:${r.index}` }));

/** A class diagram alone, at its saved places (laid out where it has none). */
export async function classScene(model: ClassModel): Promise<ClassScene> {
  const m = { ...model, relations: keyed(model.relations, 'a') };
  const saved = savedOf(m);
  return sceneOf(m, boxesOf(m, await placesOf(m, (k) => saved.get(k))));
}

/** Width kept at the right of a box whose members are marked, for their glyphs. */
export const MEMBER_GLYPH = 18;

/** How much of `a` lies over `b`. */
const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** A removed box lying this much (of its area) over the after side's is drawn aside. */
const CROWDED = 0.25;

/** `before` and `after` as one scene, following `diff` (theirs), with the marks of what changed;
 *  and the after side alone at the same places, drawn plainly. Things of the after side keep their
 *  ids; removed elements keep theirs unless the after side has an element of that id (an attached
 *  note's), then are prefixed `b:`. Relations are keyed by side, `a:` or `b:`, then index. */
export async function mergeClass(before: ClassModel, after: ClassModel, diff: ClassDiff): Promise<{ plain: ClassScene; marked: ClassScene; marks: ClassMarks }> {
  const marks: ClassMarks = { elements: new Map(), packages: new Map(), relations: new Map(), words: new Map() };
  const afterIds = new Set(after.elements.map((e) => e.id));
  const ghostId = (id: string) => (afterIds.has(id) ? `b:${id}` : id);
  /** Before ids to merged ones: a kept element's after id, a removed one's ghost id. */
  const ids = new Map<string, string>();
  const byId = new Map(before.elements.map((e) => [e.id, e]));
  const kept = new Map(diff.elements.filter((d) => d.after !== null).map((d) => [d.after!, d]));
  /** The saved place before of a kept box that moved. */
  const movedFrom = new Map<string, [number, number]>();

  const elements = after.elements.map((el) => {
    const d = kept.get(el.id);
    if (!d) return el;
    const was = d.before === null ? undefined : byId.get(d.before);
    if (d.before !== null) ids.set(d.before, el.id);
    const members = new Map<Member, ChangeMark>();
    const merged = !d.members.length ? el : {
      ...el,
      members: d.members.map((m) => {
        const member = { ...(m.after !== null ? el.members[m.after] : was!.members[m.before!]), text: m.text };
        if (m.status !== 'unchanged') members.set(member, { status: m.status, lines: [memberLine(d.name, m)] });
        return member;
      }),
    };
    const from = was?.position, to = el.position;
    if (from && to && (from[0] !== to[0] || from[1] !== to[1])) movedFrom.set(el.id, from);
    marks.elements.set(el.id, {
      status: d.status, lines: elementLines(d), members,
      oldName: d.changes.find((c) => c.field === 'name')?.before ?? undefined,
    });
    return merged;
  });
  for (const d of diff.elements) {
    if (d.after !== null) continue;
    const el = byId.get(d.before!)!;
    const id = ghostId(el.id);
    ids.set(el.id, id);
    elements.push({ ...el, id });
    marks.elements.set(id, { status: 'removed', lines: elementLines(d), members: new Map() });
  }

  const pkgsBefore = new Map(before.packages.map((p) => [p.id, p]));
  const packages = [...after.packages, ...diff.packages.filter((p) => p.after === null).map((p) => pkgsBefore.get(p.before!)!)];
  for (const p of diff.packages) marks.packages.set((p.after ?? p.before)!, { status: p.status, lines: [packageLine(p)] });

  const end = (id: string) => ids.get(id) ?? id;
  const relations = [
    ...keyed(after.relations, 'a'),
    ...keyed(diff.relations.filter((r) => r.after === null).map((r) => before.relations[r.before!]), 'b')
      .map((r) => ({ ...r, from: end(r.from), to: end(r.to) })),
  ];
  for (const r of diff.relations) {
    marks.relations.set(r.after === null ? `b:${r.before}` : `a:${r.after}`, { status: r.status, lines: [relationLine(r)] });
  }
  // ELK names its edges by index: one per relation of the merged model.
  const model: ClassModel = { ...after, elements, packages, relations: relations.map((r, index) => ({ ...r, index })) };

  // Saved places: the after side's, else the before side's (a removed box is drawn where it was).
  const saved = savedOf(after), savedBefore = savedOf(before);
  const places = await placesOf(model, (k) => saved.get(k) ?? savedBefore.get(k.startsWith('b:') ? k.slice(2) : k));
  // A changed box shows every member, and room for their glyphs and an old name.
  const size = (el: Element): Size => {
    const mark = marks.elements.get(el.id);
    if (mark?.status !== 'changed') return elementSize(el);
    const s = elementSize(el, true);
    const old = mark.oldName ? textWidth(mark.oldName, FONTS.title) + GAP : 0;
    return { width: Math.ceil(s.width + old + (mark.members.size ? MEMBER_GLYPH : 0)), height: s.height };
  };
  const rects = boxesOf(model, places, size);
  for (const [id, [x, y]] of movedFrom) marks.elements.get(id)!.was = { ...rects.get(id)!, x, y };
  const plainRects = new Map([...rects].filter(([id]) => marks.elements.get(id)?.status !== 'removed'));

  // A removed box over the after side's is drawn aside, near where it was.
  const taken = [...plainRects.values()];
  for (const [id, mark] of marks.elements) {
    if (mark.status !== 'removed') continue;
    const r = rects.get(id)!;
    const area = r.width * r.height;
    if (taken.some((o) => overlap(r, o) > CROWDED * area)) {
      const p = freeSlot(r, r, taken, 16);
      rects.set(id, { ...r, ...p });
      mark.was = r;
      mark.nudged = true;
    }
    taken.push(rects.get(id)!);
  }

  const marked = sceneOf(model, rects);
  const byMergedId = new Map(elements.map((el) => [el.id, el]));
  for (const [id, m] of marks.elements) {
    marks.words.set(changeId.element(id), m.lines);
    byMergedId.get(id)!.members.forEach((member, k) => {
      const mm = m.members.get(member);
      if (mm) marks.words.set(changeId.member(id, k), mm.lines);
    });
  }
  for (const [id, m] of marks.packages) marks.words.set(changeId.package(id), m.lines);
  for (const [key, m] of marks.relations) marks.words.set(changeId.relation(key), m.lines);

  const plainModel = { ...after, relations: keyed(after.relations, 'a') };
  return { plain: sceneOf(plainModel, boxesOf(plainModel, places)), marked, marks };
}

/** Places that differ by less than this are on one line, read left to right. */
const ROW = 24;
const readingOrder = (a: Rect, b: Rect) => Math.round(a.y / ROW) - Math.round(b.y / ROW) || a.x - b.x;

/** The marked changes in drawing order: the packages, then the elements top to bottom and left to
 *  right (each with its members), then the relations. */
export function changesOf(scene: ClassScene, marks: ClassMarks): ChangeTarget[] {
  const target = (id: string, m: ChangeMark) => ({ id, lines: m.lines });
  const sorted = <T>(list: T[], rect: (x: T) => Rect) => [...list].sort((a, b) => readingOrder(rect(a), rect(b)));
  return [
    ...sorted(scene.frames.filter((f) => marks.packages.has(f.pkg.id)), (f) => f.rect).map((f) => target(changeId.package(f.pkg.id), marks.packages.get(f.pkg.id)!)),
    ...sorted(scene.elements.filter((e) => marks.elements.has(e.el.id)), (e) => e.rect).map((e) => target(changeId.element(e.el.id), marks.elements.get(e.el.id)!)),
    ...scene.relations.filter((r) => marks.relations.has(r.rel.key)).map((r) => target(changeId.relation(r.rel.key), marks.relations.get(r.rel.key)!)),
  ];
}

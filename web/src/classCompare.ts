// Class diagrams as drawn on a comparison: the after side alone, or both sides as one scene for
// drawing what changed between them (core.ts `diff`), the after side's elements, packages and
// relations with the before side's removed ones. Boxes stay at their saved places; the rest is laid
// out once for both sides, so neither jumps against the other. Drawn by exportImage.tsx `Diagram`.
import { elementLines, memberLine, packageLine, relationLine, type ChangeLine, type ChangeMark, type ChangeTarget } from './changes';
import type { ClassScene } from './exportImage';
import { isNoteLink } from './edges';
import { EMPTY_PKG, FONTS, GAP, PKG_PAD, PKG_TAB, bounds as around, elementSize, emptyPackages, freeSlot, packageFrames, placeholderKey, tabRect, textWidth, type Rect, type Size } from './geometry';
import { elkLayout } from './layout';
import type { ClassDiff, ClassModel, DiffStatus, Element, Member, Relation } from './model';
import { computeRoutes, midpoint } from './routing';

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
  /** The links of added and removed notes, by relation key: drawn as their note, not changes of
   *  their own. */
  links: Map<string, DiffStatus>;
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

/** Top-left of each element and empty package's placeholder (`placeholderKey`) of `model`, its
 *  boxes `size` large: `saved` gives the places kept, ELK lays out the rest. Laid out apart from
 *  the saved boxes, the rest moves as one to the nearest spot clear of them; an attached note
 *  without a place goes beside its box instead. */
async function placesOf(model: ClassModel, saved: (key: string) => [number, number] | undefined, size: (el: Element) => Size): Promise<Places> {
  const sizes = new Map<string, Size>([
    ...model.elements.map((el) => [el.id, size(el)] as const),
    ...emptyPackages(model.packages, model.elements).map((p) => [placeholderKey(p.id), EMPTY_PKG] as const),
  ]);
  const places: Places = new Map();
  for (const k of sizes.keys()) {
    const at = saved(k);
    if (at) places.set(k, at);
  }
  if (places.size === sizes.size) return places;
  const laid = await elkLayout(model, size);
  const rect = (k: string, [x, y]: [number, number]): Rect => ({ x, y, ...sizes.get(k)! });
  const taken = [...places].map(([k, at]) => rect(k, at));
  // A note attached to a box with a place goes beside it.
  const notes = new Set(model.elements.filter((el) => el.kind === 'note').map((el) => el.id));
  for (const r of places.size ? model.relations : []) {
    const [note, on] = notes.has(r.from) ? [r.from, r.to] : [r.to, r.from];
    if (!isNoteLink(r) || !notes.has(note) || places.has(note) || !places.has(on)) continue;
    const t = rect(on, places.get(on)!);
    const p = freeSlot({ x: t.x + t.width + 40, y: t.y }, sizes.get(note)!, taken, 16);
    places.set(note, [p.x, p.y]);
    taken.push(rect(note, [p.x, p.y]));
  }
  const fresh = [...sizes.keys()].filter((k) => !places.has(k) && laid.has(k));
  let [dx, dy] = [0, 0];
  if (taken.length && fresh.length) {
    const group = around(fresh.map((k) => rect(k, laid.get(k)!)));
    const p = freeSlot(group, group, taken);
    [dx, dy] = [p.x - group.x, p.y - group.y];
  }
  for (const k of fresh) places.set(k, [laid.get(k)![0] + dx, laid.get(k)![1] + dy]);
  return places;
}

/** The saved places of a model's elements and packages, by element id and placeholder key. */
const savedOf = (model: ClassModel) => new Map<string, [number, number]>([
  ...model.elements.flatMap((e) => (e.position ? [[e.id, e.position] as const] : [])),
  ...model.packages.flatMap((p) => (p.position ? [[placeholderKey(p.id), p.position] as const] : [])),
]);

const plainSize = (el: Element) => elementSize(el);

/** The boxes of `model` at `places`, with the placeholders of its empty packages. */
function boxesOf(model: ClassModel, places: Places, size: (el: Element) => Size = plainSize): Map<string, Rect> {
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
  return sceneOf(m, boxesOf(m, await placesOf(m, (k) => saved.get(k), plainSize)));
}

/** Width kept at the right of a box whose members are marked, for their glyphs. */
export const MEMBER_GLYPH = 18;

/** What a renamed box shows between its old name and its new one. */
export const RENAME_ARROW = '→';
/** The width a renamed box adds before its name: the old name struck through, then the arrow. */
export const oldNameWidth = (name: string) => textWidth(name, FONTS.title) + GAP + textWidth(RENAME_ARROW, FONTS.title) + GAP;

/** How much of `a` lies over `b`. */
const overlap = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

/** `r` grown by `d` on every side. */
const grow = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });

/** Room kept between a removed box drawn aside and the after side's. */
const ASIDE = 16;

/** `before` and `after` as one scene, following `diff` (theirs), with the marks of what changed;
 *  and the after side alone at the same places, drawn plainly. Things of the after side keep their
 *  ids; removed elements keep theirs unless the after side has an element of that id (an attached
 *  note's), then are prefixed `b:`. Relations are keyed by side, `a:` or `b:`, then index. */
export async function mergeClass(before: ClassModel, after: ClassModel, diff: ClassDiff): Promise<{ plain: ClassScene; marked: ClassScene; marks: ClassMarks }> {
  const marks: ClassMarks = { elements: new Map(), packages: new Map(), relations: new Map(), links: new Map(), words: new Map() };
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
  const byMergedId = new Map(elements.map((el) => [el.id, el]));
  /** Merged ids to before ones. */
  const beforeIds = new Map([...ids].map(([b, m]) => [m, b]));

  const pkgsBefore = new Map(before.packages.map((p) => [p.id, p]));
  const removedPkgs = new Set(diff.packages.filter((p) => p.after === null).map((p) => p.before!));
  const packages = [...after.packages, ...[...removedPkgs].map((id) => pkgsBefore.get(id)!)];
  const parentOf = new Map(packages.map((p) => [p.id, p.parent]));
  /** `pkg` and the packages around it, innermost first. */
  const chainOf = (pkg: string | null) => {
    const out: string[] = [];
    for (let p = pkg; p; p = parentOf.get(p) ?? null) out.push(p);
    return out;
  };
  for (const p of diff.packages) marks.packages.set((p.after ?? p.before)!, { status: p.status, lines: [packageLine(p)] });

  // Note links are not in the diff (they are part of their note): an added or removed note's link
  // is drawn as its note, and a removed one's is drawn with it.
  const noteGone = (r: Relation) => [r.from, r.to].some((x) => byId.get(x)?.kind === 'note' && marks.elements.get(ids.get(x) ?? x)?.status === 'removed');
  const end = (id: string) => ids.get(id) ?? id;
  const relations = [
    ...keyed(after.relations, 'a'),
    ...keyed([...diff.relations.filter((r) => r.after === null).map((r) => before.relations[r.before!]), ...before.relations.filter((r) => isNoteLink(r) && noteGone(r))], 'b')
      .map((r) => ({ ...r, from: end(r.from), to: end(r.to) })),
  ];
  for (const r of diff.relations) {
    marks.relations.set(r.after === null ? `b:${r.before}` : `a:${r.after}`, { status: r.status, lines: [relationLine(r)] });
  }
  for (const r of relations) {
    if (!isNoteLink(r)) continue;
    const status = [r.from, r.to].map((x) => byMergedId.get(x)?.kind === 'note' && marks.elements.get(x)?.status).find((s) => s === 'added' || s === 'removed');
    if (status) marks.links.set(r.key, status);
  }
  // ELK names its edges by index: one per relation of the merged model.
  const model: ClassModel = { ...after, elements, packages, relations: relations.map((r, index) => ({ ...r, index })) };

  // Saved places: the after side's, else the before side's (a removed box is drawn where it was);
  // a removed package whose classes all moved out, where they were.
  const saved = savedOf(after), savedBefore = savedOf(before);
  const removedAt = new Map([...removedPkgs].map((id) => [placeholderKey(id), id]));
  const contentsWere = (pkg: string): [number, number] | undefined => {
    const at = before.elements.flatMap((e) => (e.position && chainOf(e.package).includes(pkg) ? [e.position] : []));
    return at.length ? [Math.min(...at.map((a) => a[0])), Math.min(...at.map((a) => a[1]))] : undefined;
  };
  const placeOf = (k: string) => saved.get(k) ?? savedBefore.get(beforeIds.get(k) ?? k) ?? (removedAt.has(k) ? contentsWere(removedAt.get(k)!) : undefined);
  // A changed box shows every member, and room for their glyphs and an old name.
  const size = (el: Element): Size => {
    const mark = marks.elements.get(el.id);
    if (mark?.status !== 'changed') return elementSize(el);
    const s = elementSize(el, true);
    const old = mark.oldName ? oldNameWidth(mark.oldName) : 0;
    return { width: Math.ceil(s.width + old + (mark.members.size ? MEMBER_GLYPH : 0)), height: s.height };
  };
  const places = await placesOf(model, placeOf, size);
  const rects = boxesOf(model, places, size);
  for (const [id, [x, y]] of movedFrom) marks.elements.get(id)!.was = { ...rects.get(id)!, x, y };
  const removed = (k: string) => marks.elements.get(k)?.status === 'removed' || removedAt.has(k);
  const plainRects = new Map([...rects].filter(([k]) => !removed(k)));

  // A removed box (or a removed package's frame, its classes gone elsewhere) over the after side's
  // boxes and frames is drawn aside, near where it was, with room for the removed frames around it.
  // Removed boxes in one removed package stay together.
  const taken: { rect: Rect; group?: string; pkg?: string }[] = [
    ...[...plainRects.values()].map((rect) => ({ rect })),
    ...packageFrames(after.packages, after.elements, plainRects).map((f) => ({ rect: f.rect, pkg: f.pkg.id })),
  ];
  for (const [k, r] of rects) {
    if (!removed(k)) continue;
    const chain = chainOf(removedAt.get(k) ?? byMergedId.get(k)!.package);
    const gone = chain.filter((p) => removedPkgs.has(p)).length;
    const group = chain.findLast((p) => removedPkgs.has(p)) ?? k;
    const foot = { x: r.x - gone * PKG_PAD, y: r.y - gone * (PKG_PAD + PKG_TAB), width: r.width + 2 * gone * PKG_PAD, height: r.height + gone * (2 * PKG_PAD + PKG_TAB) };
    const others = taken.filter((o) => o.group !== group && !(o.pkg && chain.includes(o.pkg))).map((o) => o.rect);
    if (others.some((o) => overlap(grow(foot, ASIDE / 2), o) > 0)) {
      const p = freeSlot(foot, foot, others, ASIDE);
      rects.set(k, { ...r, x: r.x + p.x - foot.x, y: r.y + p.y - foot.y });
      const mark = marks.elements.get(k);
      if (mark) Object.assign(mark, { was: r, nudged: true });
      Object.assign(foot, p);
    }
    taken.push({ rect: foot, group });
  }

  const marked = sceneOf(model, rects);
  // A removed package that held classes is not drawn as empty.
  const emptyBefore = new Set(emptyPackages(before.packages, before.elements).map((p) => p.id));
  for (const f of marked.frames) if (removedPkgs.has(f.pkg.id) && !emptyBefore.has(f.pkg.id)) f.empty = false;
  // A frame drawn for packages nested one in another (`a.b`) carries the marks of all of them.
  const framed = new Set(marked.frames.map((f) => f.pkg.id));
  for (const f of marked.frames) {
    const chain = chainOf(f.pkg.id);
    const outer = chain.findIndex((p, i) => i > 0 && framed.has(p));
    const ms = chain.slice(0, outer < 0 ? undefined : outer).reverse().flatMap((p) => marks.packages.get(p) ?? []);
    if (ms.length) marks.packages.set(f.pkg.id, { status: ms.every((m) => m.status === ms[0].status) ? ms[0].status : 'changed', lines: ms.flatMap((m) => m.lines) });
  }

  for (const [id, m] of marks.elements) {
    marks.words.set(changeId.element(id), m.lines);
    byMergedId.get(id)!.members.forEach((member, k) => {
      const mm = m.members.get(member);
      if (mm) marks.words.set(changeId.member(id, k), mm.lines);
    });
  }
  for (const [id, m] of marks.packages) marks.words.set(changeId.package(id), m.lines);
  for (const [key, m] of marks.relations) marks.words.set(changeId.relation(key), m.lines);

  // The after side's empty packages, where their frame is drawn on the marked scene (which may hold
  // a removed box in it) unless they have a place of their own.
  for (const p of emptyPackages(after.packages, after.elements)) {
    const key = placeholderKey(p.id), f = marked.frames.find((f) => f.pkg.id === p.id);
    if (!places.has(key) && f) places.set(key, saved.get(key) ?? [f.rect.x + PKG_PAD, f.rect.y + PKG_PAD + PKG_TAB]);
  }
  const plainModel = { ...after, relations: keyed(after.relations, 'a') };
  return { plain: sceneOf(plainModel, boxesOf(plainModel, places)), marked, marks };
}

/** Places that differ by less than this are on one line, read left to right. */
const ROW = 24;
const readingOrder = (a: Rect, b: Rect) => Math.round(a.y / ROW) - Math.round(b.y / ROW) || a.x - b.x;

/** The marked changes in drawing order: the packages, then the elements top to bottom and left to
 *  right (each with its members), then the relations drawn, by their middle. A frame drawn for
 *  nested packages (`a.b`) is stepped to once per package. */
export function changesOf(scene: ClassScene, marks: ClassMarks): ChangeTarget[] {
  const sorted = <T>(list: T[], rect: (x: T) => Rect) => [...list].sort((a, b) => readingOrder(rect(a), rect(b)));
  const frames = scene.frames.filter((f) => marks.packages.has(f.pkg.id));
  const elements = scene.elements.filter((e) => marks.elements.has(e.el.id));
  const relations = scene.relations.filter((r) => r.route.length >= 2 && marks.relations.has(r.rel.key));
  return [
    ...sorted(frames, (f) => f.rect).flatMap((f) => marks.packages.get(f.pkg.id)!.lines.map((l) => ({ id: changeId.package(f.pkg.id), lines: [l] }))),
    ...sorted(elements, (e) => e.rect).map((e) => ({ id: changeId.element(e.el.id), lines: marks.elements.get(e.el.id)!.lines })),
    ...sorted(relations, (r) => ({ ...midpoint(r.route), width: 0, height: 0 })).map((r) => ({ id: changeId.relation(r.rel.key), lines: marks.relations.get(r.rel.key)!.lines })),
  ];
}

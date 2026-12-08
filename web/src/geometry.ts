// Deterministic node sizing (mirrored by styles.css) and package frame computation.
import * as core from './core';
import type { Element, Member, Package } from './model';
import type { Step } from './textEdits';

/** Fonts of the measured texts, as in styles.css (bundled, so every host measures the same). */
export const FONTS = {
  title: '600 13px "Inter Variable"',
  titleItalic: 'italic 600 13px "Inter Variable"',
  stereo: '11px "Inter Variable"',
  generics: '11px "JetBrains Mono Variable"',
  member: '11.5px "JetBrains Mono Variable"',
  note: '12px "Inter Variable"',
  tab: '600 11.5px "Inter Variable"',
  label: '11px "JetBrains Mono Variable"',
};

/** Loads the measured fonts; sizes computed before this resolves use fallback metrics. */
export const loadFonts = () =>
  Promise.all(Object.values(FONTS).map((f) => document.fonts.load(f))).catch(() => undefined);

let ctx: CanvasRenderingContext2D | null | undefined;
/** Rendered width in px of `text` in `font`. Without a canvas, a monospace estimate. */
export function textWidth(text: string, font: string): number {
  if (ctx === undefined) ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * 0.6 * parseFloat(font.match(/([\d.]+)px/)![1]);
  ctx.font = font;
  return ctx.measureText(text).width;
}

export const LINE_H = 18; // one member or note line
export const ACCENT_H = 3; // top accent strip, above the title row
export const TITLE_H = 29;
export const STEREO_H = 14;
export const COMP_PAD = 4; // top + bottom padding of each member compartment
export const BORDER = 1;
export const TITLE_PAD = 12; // each side of the title row
export const ICON = 20;
export const GAP = 6; // between the kind icon, the name and the type parameters
export const MEMBER_PAD = 10; // each side of a member line
const NOTE_LEFT = 10;
export const NOTE_PAD = { left: NOTE_LEFT, x: NOTE_LEFT + 12, y: 8 }; // left, left + right, and top / bottom padding of a note
export const NOTE_BAR = 3; // a note's left accent bar
export const PKG_PAD = 14;
export const PKG_TAB = 26;
export const TAB_H = 20; // mirrored by .uml-package-tab
const TAB_INSET = 6; // the tab pill's offset from the frame's top-left corner
export const TAB_PAD = 8; // each side of the tab's text, inside its 1px border
export const TAB_ICON = 12 + 5; // the package icon and its gap to the text

export type Size = { width: number; height: number };
/** Top-left of a box of `size` in a free spot. */
export type Place = (size: Size) => [number, number];
export type Rect = { x: number; y: number; width: number; height: number };

const SEPARATOR = /^(--|\.\.|==|__)/;
export const isSeparator = (m: Member) => SEPARATOR.test(m.text);

/** Member compartments: source order when the class has explicit separators, otherwise
 *  fields then methods (a member with `(` is a method), as PlantUML draws them. Empty
 *  compartments are left out: a class without members is drawn as its header alone. */
function compartments(el: Element): Member[][] {
  if (el.members.some(isSeparator)) return [el.members];
  return [el.members.filter((m) => !m.text.includes('(')), el.members.filter((m) => m.text.includes('('))].filter((ms) => ms.length);
}

/** Most member lines a class shows unless it is selected; the last one then counts the rest. */
export const MAX_LINES = 12;

/** Drawn compartments, and how many members the closing "more" line stands for (0: none). */
export interface Shown { lists: Member[][]; more: number }

/** The member compartments drawn: all of them when `all`, otherwise at most MAX_LINES lines,
 *  the last of which says how many members are left out. */
export function shownCompartments(el: Element, all = false): Shown {
  const lists = compartments(el);
  const total = lists.reduce((n, ms) => n + ms.length, 0);
  if (all || total <= MAX_LINES) return { lists, more: 0 };
  const shown: Member[][] = [];
  let budget = MAX_LINES - 1;
  for (const ms of lists) {
    if (!budget) break;
    shown.push(ms.slice(0, budget));
    budget -= shown[shown.length - 1].length;
  }
  return { lists: shown, more: total - (MAX_LINES - 1) };
}

/** Lines of each drawn compartment: the "more" line closes the last one. */
export const lineCounts = ({ lists, more }: Shown) => lists.map((ms, i) => ms.length + (more && i === lists.length - 1 ? 1 : 0));

export const moreText = (more: number) => `… ${more} more`;

/** Height of a compartment of `lines` members, with its 1px divider. */
export const compartmentHeight = (lines: number) => 1 + 2 * COMP_PAD + lines * LINE_H;

/** Height of a class's header: accent strip, stereotypes and title. */
export const headerHeight = (el: Element) => ACCENT_H + (el.stereotypes.length ? STEREO_H : 0) + TITLE_H;

export const stereoText = (el: { stereotypes: string[] }) => (el.stereotypes.length ? `«${el.stereotypes.join(', ')}»` : '');

/** Interfaces and abstract classes have italic names. */
export const italicName = (el: Element) => el.kind === 'interface' || el.kind === 'abstract_class';

/** The box of `el`; a class with many members is cut to MAX_LINES lines unless `all`. Its width
 *  fits every member either way, so showing them all only makes it taller. */
export function elementSize(el: Element, all = false): Size {
  if (el.kind === 'note') {
    const lines = (el.text ?? '').split('\n');
    const text = Math.max(...lines.map((l) => textWidth(l, FONTS.note)));
    return {
      width: Math.max(80, Math.ceil(text + NOTE_PAD.x + NOTE_BAR + BORDER + 1)),
      height: lines.length * LINE_H + 2 * NOTE_PAD.y + 2 * BORDER,
    };
  }
  const name = textWidth(el.name, italicName(el) ? FONTS.titleItalic : FONTS.title);
  // The type parameters chip has 3px padding and a 1px border on each side.
  const generics = el.generics ? GAP + textWidth(el.generics, FONTS.generics) + 8 : 0;
  const title = 2 * TITLE_PAD + ICON + GAP + name + generics;
  const stereo = el.stereotypes.length ? 2 * TITLE_PAD + textWidth(stereoText(el), FONTS.stereo) : 0;
  const members = Math.max(0, ...el.members.map((m) => 2 * MEMBER_PAD + textWidth(m.text, FONTS.member)));
  return {
    // +1: subpixel text widths round up in layout, never clip.
    width: Math.max(110, Math.ceil(Math.max(title, stereo, members) + 2 * BORDER + 1)),
    height: 2 * BORDER + headerHeight(el) + lineCounts(shownCompartments(el, all)).reduce((h, n) => h + compartmentHeight(n), 0),
  };
}

/** The tab pill drawn inside a frame's top-left corner. */
export const tabRect = (f: PackageFrame): Rect => ({
  x: f.rect.x + TAB_INSET,
  y: f.rect.y + TAB_INSET,
  width: Math.ceil(textWidth(f.label, FONTS.tab) + TAB_ICON + 2 * TAB_PAD + 2 * BORDER),
  height: TAB_H,
});

export interface PackageFrame {
  pkg: Package;
  /** `org.example.harbor` when outer packages only contain this one. */
  label: string;
  rect: Rect;
  depth: number;
}

/** The smallest rect around all of `rects` (at least one). */
export function bounds(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x)), y = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width)), bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x, y, width: right - x, height: bottom - y };
}

// Each package frame wraps its own elements and its child frames, so nesting pads progressively.
export function packageFrames(packages: Package[], elements: Element[], rects: Map<string, Rect>): PackageFrame[] {
  const children = new Map<string | null, Package[]>();
  for (const p of packages) children.set(p.parent, [...(children.get(p.parent) ?? []), p]);
  const own = new Map<string, Rect[]>();
  for (const el of elements) {
    const r = rects.get(el.id);
    if (r && el.package) own.set(el.package, [...(own.get(el.package) ?? []), r]);
  }
  const frames: PackageFrame[] = [];
  const visit = (p: Package, depth: number, prefix = ''): Rect | null => {
    const label = prefix + p.name;
    const kids = children.get(p.id) ?? [];
    // A package holding nothing but one package is drawn as a single frame, as it is written.
    if (!own.get(p.id)?.length && kids.length === 1) return visit(kids[0], depth, `${label}.`);
    const parts = [...(own.get(p.id) ?? [])];
    for (const c of kids) {
      const r = visit(c, depth + 1);
      if (r) parts.push(r);
    }
    // An empty package is drawn around its placeholder, as PlantUML draws empty packages too.
    const placeholder = rects.get(placeholderKey(p.id));
    if (!parts.length && placeholder && !kids.length) parts.push(placeholder);
    if (!parts.length) return null;
    const b = bounds(parts);
    const rect = { x: b.x - PKG_PAD, y: b.y - PKG_PAD - PKG_TAB, width: b.width + 2 * PKG_PAD, height: b.height + 2 * PKG_PAD + PKG_TAB };
    frames.push({ pkg: p, label, rect, depth });
    return rect;
  };
  const ids = new Set(packages.map((p) => p.id));
  for (const p of packages) if (!p.parent || !ids.has(p.parent)) visit(p, 0);
  return frames;
}

/** Content box of an empty package's frame. */
export const EMPTY_PKG: Size = { width: 120, height: 36 };

/** Key of an empty package's placeholder rect (as passed to packageFrames) and of its ELK node. */
export const placeholderKey = (pkg: string) => `pkg:${pkg}`;

/** Packages holding nothing at all: no element and no subpackage. */
export function emptyPackages(packages: Package[], elements: Element[]): Package[] {
  const used = new Set<string>();
  for (const el of elements) if (el.package) used.add(el.package);
  for (const p of packages) if (p.parent) used.add(p.parent);
  return packages.filter((p) => !used.has(p.id));
}

/** Room kept for a new class or note whose name and text are not known yet. */
export const NEW_ELEMENT: Size = { width: 160, height: 60 };

export type Point = { x: number; y: number };

const GRID = 24; // spacing of the candidate spots, as the canvas background grid
const RINGS = 100;

/** Top-left of the spot nearest `want` (a preferred top-left) where a `size` box keeps `gap`
 *  clear of every rect in `taken`. Spots lie on a grid around `want`, searched ring by ring;
 *  `want` itself is returned when nothing nearby is free. */
export function freeSlot(want: Point, size: Size, taken: Rect[], gap = 32): Point {
  const free = (p: Point) => !taken.some((r) =>
    p.x < r.x + r.width + gap && r.x < p.x + size.width + gap && p.y < r.y + r.height + gap && r.y < p.y + size.height + gap);
  for (let ring = 0; ring <= RINGS; ring++) {
    const spots: Point[] = [];
    for (let i = -ring; i <= ring; i++) {
      for (const j of Math.abs(i) === ring ? range(-ring, ring) : [-ring, ring]) {
        spots.push({ x: want.x + i * GRID, y: want.y + j * GRID });
      }
    }
    const dist = (p: Point) => Math.hypot(p.x - want.x, p.y - want.y);
    const found = spots.filter(free).sort((a, b) => dist(a) - dist(b))[0];
    if (found) return found;
  }
  return want;
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

export type Direction = 'left' | 'right' | 'up' | 'down';

/** Of `boxes`, the one nearest `from` in direction `dir`, comparing centres: the distance that way
 *  plus twice the sideways offset, so a box straight ahead beats a closer one off to the side. */
export function nearestToward(from: Rect, boxes: Iterable<[string, Rect]>, dir: Direction): string | undefined {
  const cx = from.x + from.width / 2, cy = from.y + from.height / 2;
  let best: string | undefined, score = Infinity;
  for (const [id, r] of boxes) {
    const dx = r.x + r.width / 2 - cx, dy = r.y + r.height / 2 - cy;
    const [ahead, aside] = dir === 'left' ? [-dx, dy] : dir === 'right' ? [dx, dy] : dir === 'up' ? [-dy, dx] : [dy, dx];
    if (ahead <= 0) continue;
    const s = ahead + 2 * Math.abs(aside);
    if (s < score) [best, score] = [id, s];
  }
  return best;
}

/** The box a reader meets first: the topmost (the leftmost of a tie). */
export function firstInReadingOrder(boxes: Iterable<[string, Rect]>): string | undefined {
  let best: [string, Rect] | undefined;
  for (const b of boxes) if (!best || b[1].y < best[1].y || (b[1].y === best[1].y && b[1].x < best[1].x)) best = b;
  return best?.[0];
}

/** A step that moves the new box `id` to the spot `place` gives for its final size: none without `place`. */
export const placed = (id: string, place?: Place): Step[] => (place ? [(t) => {
  const read = core.parse(t);
  const el = read.diagram === 'class' ? read.elements.find((e) => e.id === id) : undefined;
  return el ? core.setPositions(t, { [id]: place(elementSize(el)) }) : [];
}] : []);

/** `n` kept within `lo`..`hi`; `hi` where they cross. */
export const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), hi);

/** Margin a floating toolbar keeps from the sides of the canvas it floats in, in screen px. */
export const CANVAS_MARGIN = 8;
/** The start of a span `size` long at `start`, moved the least to stay `CANVAS_MARGIN` inside
 *  `lo`..`hi`; at `lo` where it is too long to fit. */
export const slideInside = (start: number, size: number, lo: number, hi: number) =>
  Math.max(lo + CANVAS_MARGIN, Math.min(start, hi - CANVAS_MARGIN - size));

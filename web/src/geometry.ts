// Deterministic node sizing (mirrored by styles.css) and package frame computation.
import type { Element, Member, Package } from './model';

export const CHAR_W = 7.25; // 12px monospace advance
export const LINE_H = 18;
export const HEADER_H = 30;
export const STEREO_H = 14;
export const COMP_PAD = 4; // top + bottom padding of each member compartment
export const PKG_PAD = 14;
export const PKG_TAB = 26;
export const TAB_H = 20; // mirrored by .uml-package-tab
const TAB_CHAR_W = 6.9; // 11.5px monospace advance

export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };

const SEPARATOR = /^(--|\.\.|==|__)/;
export const isSeparator = (m: Member) => SEPARATOR.test(m.text);

/** Member compartments: source order when the class has explicit separators, otherwise
 *  fields then methods (a member with `(` is a method), as PlantUML draws them. */
export function compartments(el: Element): Member[][] {
  if (el.members.some(isSeparator)) return [el.members];
  return [el.members.filter((m) => !m.text.includes('(')), el.members.filter((m) => m.text.includes('('))];
}

/** Height of compartment `i`; later compartments add their 1px divider. */
export const compartmentHeight = (members: Member[], i: number) => members.length * LINE_H + 2 * COMP_PAD + (i > 0 ? 1 : 0);

export const stereoText = (el: Element) => (el.stereotypes.length ? `«${el.stereotypes.join(', ')}»` : '');

export function elementSize(el: Element): Size {
  if (el.kind === 'note') {
    const lines = (el.text ?? '').split('\n');
    const chars = Math.max(...lines.map((l) => l.length));
    return { width: Math.max(80, Math.ceil(chars * CHAR_W + 34)), height: lines.length * LINE_H + 16 };
  }
  const title = el.name.length + (el.generics ? el.generics.length + 3 : 0) + 4; // + kind badge
  const chars = Math.max(title, stereoText(el).length, ...el.members.map((m) => m.text.length));
  return {
    width: Math.max(110, Math.ceil(chars * CHAR_W + 26)),
    height: HEADER_H + (el.stereotypes.length ? STEREO_H : 0) + compartments(el).reduce((h, ms, i) => h + compartmentHeight(ms, i), 0),
  };
}

/** The tab drawn at a frame's top-left corner. */
export const tabRect = (f: PackageFrame): Rect => ({ x: f.rect.x, y: f.rect.y, width: Math.ceil(f.label.length * TAB_CHAR_W + 18), height: TAB_H });

export interface PackageFrame {
  pkg: Package;
  /** `org.example.library` when outer packages only contain this one. */
  label: string;
  rect: Rect;
  depth: number;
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
    const x = Math.min(...parts.map((r) => r.x)) - PKG_PAD;
    const y = Math.min(...parts.map((r) => r.y)) - PKG_PAD - PKG_TAB;
    const right = Math.max(...parts.map((r) => r.x + r.width)) + PKG_PAD;
    const bottom = Math.max(...parts.map((r) => r.y + r.height)) + PKG_PAD;
    const rect = { x, y, width: right - x, height: bottom - y };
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

// Element and package ids are dotted, fully qualified names ("org.example.Crate").
import type { Element, ElementKind } from './model';

export const ELEMENT_KINDS: [ElementKind, string][] = [
  ['class', 'Class'], ['interface', 'Interface'], ['abstract_class', 'Abstract class'], ['enum', 'Enum'],
  ['entity', 'Entity'], ['annotation', 'Annotation'], ['record', 'Record'], ['exception', 'Exception'],
];

export const shortName = (id: string) => id.slice(id.lastIndexOf('.') + 1);
/** How an element is named to the reader: a note by the first line of its text. */
export const elementLabel = (el: Element) => (el.kind === 'note' ? (el.text ?? '').trim().split('\n')[0] || 'Note' : el.name);
export const join = (pkg: string | null, name: string) => (pkg ? `${pkg}.${name}` : name);
/** Last two segments of an id, enough to tell homonyms apart in a list. */
export const tail = (id: string) => id.split('.').slice(-2).join('.');
export const parentOf = (id: string) => (id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null);
/** `id` is `pkg` itself or inside it. */
export const within = (id: string, pkg: string) => id === pkg || id.startsWith(`${pkg}.`);

/** Deepest package containing every one of `packages` (null = root). */
export function commonPackage(packages: (string | null)[]): string | null {
  if (!packages.length || packages.some((p) => p === null)) return null;
  let common = packages[0]!.split('.');
  for (const p of packages) {
    const segs = p!.split('.');
    let i = 0;
    while (i < common.length && i < segs.length && common[i] === segs[i]) i++;
    common = common.slice(0, i);
  }
  return common.length ? common.join('.') : null;
}

/** "1 class", "2 classes". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The names of a comma-separated list; a comma in brackets is part of a name (`(C,#ADD1B2) Spot`). */
export const splitList = (s: string) => s.split(/,(?![^(]*\))/).map((x) => x.trim()).filter(Boolean);

/** Member visibility markers, by name (as PlantUML writes them, first on the line). */
export const VISIBILITY: Record<string, string> = { '+': 'public', '-': 'private', '#': 'protected', '~': 'package' };
/** The visibility marker a member starts with, or ''. */
export const visibilityOf = (member: string) => (VISIBILITY[member[0]] ? member[0] : '');

/** `base`, else `base2`, `base3`… : the first that `taken` does not refuse. */
export function freshName(base: string, taken: (name: string) => boolean): string {
  let name = base;
  for (let i = 2; taken(name); i++) name = `${base}${i}`;
  return name;
}

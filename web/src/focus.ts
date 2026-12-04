// Focus mode: the selection and what is a few relations away from it stay, the rest fades back.
import type { Element, Relation } from './model';
import { parentOf } from './PackageDialog';

/** How many steps of relations focus mode can keep around the selection. */
export const FOCUS_STEPS = 2;

/** Steps from `selected` to every element within `steps` relations of it (hidden relations
 *  excluded); the selected elements are at 0. */
export function focusDistances(relations: Relation[], selected: string[], steps: number): Map<string, number> {
  const links = new Map<string, string[]>();
  const link = (a: string, b: string) => {
    const list = links.get(a);
    if (list) list.push(b);
    else links.set(a, [b]);
  };
  for (const r of relations) {
    if (r.hidden) continue;
    link(r.from, r.to);
    link(r.to, r.from);
  }
  const distance = new Map(selected.map((id) => [id, 0]));
  let ring = selected;
  for (let step = 1; step <= steps; step++) {
    const next: string[] = [];
    for (const id of ring) {
      for (const n of links.get(id) ?? []) {
        if (distance.has(n)) continue;
        distance.set(n, step);
        next.push(n);
      }
    }
    ring = next;
  }
  return distance;
}

/** Packages (and their parents) that hold any of the elements `has` accepts. */
export function packagesHolding(elements: Element[], has: (id: string) => boolean): Set<string> {
  const pkgs = new Set<string>();
  for (const e of elements) {
    if (!has(e.id)) continue;
    for (let p: string | null = e.package; p; p = parentOf(p)) pkgs.add(p);
  }
  return pkgs;
}

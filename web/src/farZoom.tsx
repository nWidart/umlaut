// Zoomed out (below FAR_ZOOM), cards show only their names, at a fixed size on screen (see
// `.canvas.far` in styles.css). These run inside <ReactFlow> while zoomed out.
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { useStore } from '@xyflow/react';

export const FAR_ZOOM = 0.5;

/** Keeps `--zoom` on `el` at the canvas zoom, for text drawn at a fixed size on screen. */
export function ZoomVar({ el }: { el: RefObject<HTMLElement | null> }) {
  const zoom = useStore((s) => s.transform[2]);
  useLayoutEffect(() => { el.current?.style.setProperty('--zoom', String(zoom)); }, [el, zoom]);
  return null;
}

/** Names spill past small cards, and package tabs keep their size on screen. Where two labels
 *  would overlap, one is hidden (hovering its card shows a name): names go first, by rank, as
 *  cards are drawn over frames; then tabs, an outer package's before an inner one's. Measured
 *  once the zoom and the boxes (`layout`) have been still for a moment; the hidden ones are a
 *  style rule, so nothing else re-renders. */
export function LabelCulling({ rank, layout }: { rank: (id: string) => number; layout: unknown }) {
  const zoom = useStore((s) => s.transform[2]);
  const root = useStore((s) => s.domNode);
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setHidden([...overlappingLabels(root, rank)].sort().join('\n')), 120);
    return () => clearTimeout(t);
  }, [zoom, layout, rank, root]);
  const rules = hidden ? hidden.split('\n').map((id) => {
    const node = `.react-flow__node[data-id="${CSS.escape(id)}"]:not(:hover)`;
    // A hidden tab stays a grip: pointing at it shows it.
    return `${node} .uml-name { visibility: hidden; } ${node} .uml-package-tab { opacity: 0; }`;
  }) : [];
  return <style>{rules.join('\n')}</style>;
}

/** Ids of the nodes under `root` whose label (an element's name or a package's tab) overlaps one
 *  that goes before it. Hidden labels keep their box, so hiding them does not change the result. */
function overlappingLabels(root: HTMLElement | null, rank: (id: string) => number): Set<string> {
  const labels = (selector: string, label: string, order: (n: HTMLElement, id: string) => number) =>
    [...(root?.querySelectorAll<HTMLElement>(selector) ?? [])]
      .flatMap((n) => {
        const el = n.querySelector(label);
        const id = n.dataset.id;
        return el && id ? [{ id, order: order(n, id), r: el.getBoundingClientRect() }] : [];
      })
      .sort((a, b) => b.order - a.order);
  const GAP = 3;
  const shown: DOMRect[] = [];
  const hidden = new Set<string>();
  for (const { id, r } of [
    ...labels('.react-flow__node-element', '.uml-name', (_, id) => rank(id)),
    ...labels('.react-flow__node-package', '.uml-package-tab', (n) => -Number(n.querySelector<HTMLElement>('[data-depth]')?.dataset.depth ?? 0)),
  ]) {
    if (shown.some((s) => r.left < s.right + GAP && s.left < r.right + GAP && r.top < s.bottom + GAP && s.top < r.bottom + GAP)) hidden.add(id);
    else shown.push(r);
  }
  return hidden;
}

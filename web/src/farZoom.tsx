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

/** Names spill past small cards. Where two would overlap on screen, the one ranked lower is
 *  hidden (hovering its card shows it). Measured once the zoom and the boxes (`layout`) have
 *  been still for a moment; the hidden ones are a style rule, so nothing else re-renders. */
export function LabelCulling({ rank, layout }: { rank: (id: string) => number; layout: unknown }) {
  const zoom = useStore((s) => s.transform[2]);
  const root = useStore((s) => s.domNode);
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setHidden([...overlappingLabels(root, rank)].sort().join('\n')), 120);
    return () => clearTimeout(t);
  }, [zoom, layout, rank, root]);
  const rules = hidden ? hidden.split('\n').map((id) => `.react-flow__node[data-id="${CSS.escape(id)}"]:not(:hover) .uml-name { visibility: hidden; }`) : [];
  return <style>{rules.join('\n')}</style>;
}

/** Ids of the elements under `root` whose name label overlaps the label of one ranked higher.
 *  Hidden labels keep their box, so hiding them does not change the result. */
function overlappingLabels(root: HTMLElement | null, rank: (id: string) => number): Set<string> {
  const labels = [...(root?.querySelectorAll<HTMLElement>('.react-flow__node-element') ?? [])]
    .flatMap((n) => {
      const name = n.querySelector('.uml-name');
      const id = n.dataset.id;
      return name && id ? [{ id, rank: rank(id), r: name.getBoundingClientRect() }] : [];
    })
    .sort((a, b) => b.rank - a.rank);
  const GAP = 3;
  const shown: DOMRect[] = [];
  const hidden = new Set<string>();
  for (const { id, r } of labels) {
    if (shown.some((s) => r.left < s.right + GAP && s.left < r.right + GAP && r.top < s.bottom + GAP && s.top < r.bottom + GAP)) hidden.add(id);
    else shown.push(r);
  }
  return hidden;
}

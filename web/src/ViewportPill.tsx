import { useCallback, type ReactNode } from 'react';
import { MiniMap, useReactFlow, useViewport, type Node } from '@xyflow/react';
import { actionById, isEnabled, labelOf, type ActionContext } from './actions';
import { useStored } from './stored';
import { FitIcon, LayoutIcon, MinimapIcon, ZoomInIcon, ZoomOutIcon } from './icons';

/** Whether the minimap is shown, remembered per browser (hidden by default). */
export function useMinimap() {
  const [stored, store] = useStored('umlaut.minimap', ['shown', 'hidden'], 'hidden');
  const toggle = useCallback(() => store(stored === 'shown' ? 'hidden' : 'shown'), [stored, store]);
  return [stored === 'shown', toggle] as const;
}

/** Package frames are outlines on the minimap; elements are filled, selected ones in the accent. */
const minimapClass = (n: Node) => (n.type === 'package' ? 'mm-package' : n.className ?? '');

const MINIMAP_SIZE = { width: 180, height: 120 };

/** The whole diagram in the corner, with the view's rectangle on it: drag or scroll it to move. */
export function Minimap() {
  return <MiniMap className="minimap" ariaLabel="Minimap" nodeClassName={minimapClass} nodeBorderRadius={3} style={MINIMAP_SIZE} pannable zoomable />;
}

/** Zoom controls at the bottom left of the canvas, with the view's other controls after them. */
export function ZoomPill({ zoom, onZoom, children }: { zoom: number; onZoom(to: 'in' | 'out' | 'reset'): void; children?: ReactNode }) {
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <div className="viewport-pill" role="toolbar" aria-label="View" data-canvas-control>
      <button aria-label="Zoom out" title="Zoom out" onClick={() => onZoom('out')}><ZoomOutIcon /></button>
      <button className="zoom-level" aria-label={`Zoom ${percent}, reset to 100%`} title="Reset to 100%" onClick={() => onZoom('reset')}>
        {percent}
      </button>
      <button aria-label="Zoom in" title="Zoom in" onClick={() => onZoom('in')}><ZoomInIcon /></button>
      {children}
    </div>
  );
}

/** Zoom, fit, layout and minimap controls of the class canvas. */
export function ViewportPill({ context }: { context: ActionContext }) {
  const { zoomIn, zoomOut, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  const fit = actionById('view.fit'), layout = actionById('diagram.autoLayout'), minimap = actionById('view.minimap');
  const onZoom = (to: 'in' | 'out' | 'reset') => (to === 'in' ? zoomIn({ duration: 150 }) : to === 'out' ? zoomOut({ duration: 150 }) : zoomTo(1, { duration: 150 }));
  return (
    <ZoomPill zoom={zoom} onZoom={onZoom}>
      <span className="pill-sep" />
      <button aria-label={labelOf(fit, context)} title={labelOf(fit, context)} onClick={() => fit.run(context)}><FitIcon /></button>
      <button
        aria-label={labelOf(layout, context)}
        title={labelOf(layout, context)}
        disabled={!isEnabled(layout, context)}
        onClick={() => layout.run(context)}
      >
        <LayoutIcon />
      </button>
      <button aria-label="Minimap" aria-pressed={minimap.checked!(context)} title={labelOf(minimap, context)} onClick={() => minimap.run(context)}>
        <MinimapIcon />
      </button>
    </ZoomPill>
  );
}

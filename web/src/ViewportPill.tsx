import { Toolbar } from '@base-ui/react/toolbar';
import { useCallback, type ReactNode } from 'react';
import { MiniMap, useReactFlow, useViewport, type Node } from '@xyflow/react';
import { actionById, hintOf, isEnabled, labelOf, type ActionContext } from './actions';
import { useStored } from './stored';
import { FitIcon, LayoutIcon, MinimapIcon, ZoomInIcon, ZoomOutIcon } from './icons';
import { Tip } from './ui/Tooltip';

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

/** Zoom controls at the bottom left of the canvas, with the view's other controls (`Toolbar.Button`s)
 *  after them, past a separator. */
export function ZoomPill({ zoom, onZoom, children }: { zoom: number; onZoom(to: 'in' | 'out' | 'reset'): void; children?: ReactNode }) {
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <Toolbar.Root className="viewport-pill" aria-label="View" data-canvas-control>
      <Tip label="Zoom out" side="top"><Toolbar.Button aria-label="Zoom out" onClick={() => onZoom('out')}><ZoomOutIcon /></Toolbar.Button></Tip>
      <Tip label="Reset to 100%" side="top">
        <Toolbar.Button className="zoom-level" aria-label={`Zoom ${percent}, reset to 100%`} onClick={() => onZoom('reset')}>
          {percent}
        </Toolbar.Button>
      </Tip>
      <Tip label="Zoom in" side="top"><Toolbar.Button aria-label="Zoom in" onClick={() => onZoom('in')}><ZoomInIcon /></Toolbar.Button></Tip>
      {children && <Toolbar.Separator className="pill-sep" />}
      {children}
    </Toolbar.Root>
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
      <Tip label={labelOf(fit, context)} hint={hintOf(fit)} side="top">
        <Toolbar.Button aria-label={labelOf(fit, context)} onClick={() => fit.run(context)}><FitIcon /></Toolbar.Button>
      </Tip>
      <Tip label={labelOf(layout, context)} hint={hintOf(layout)} side="top">
        <Toolbar.Button aria-label={labelOf(layout, context)} disabled={!isEnabled(layout, context)} onClick={() => layout.run(context)}>
          <LayoutIcon />
        </Toolbar.Button>
      </Tip>
      <Tip label={labelOf(minimap, context)} hint={hintOf(minimap)} side="top">
        <Toolbar.Button aria-label="Minimap" aria-pressed={minimap.checked!(context)} onClick={() => minimap.run(context)}>
          <MinimapIcon />
        </Toolbar.Button>
      </Tip>
    </ZoomPill>
  );
}

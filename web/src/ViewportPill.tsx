import { useReactFlow, useViewport } from '@xyflow/react';
import { actionsFor, isEnabled, labelOf, type ActionContext } from './actions';
import { FitIcon, LayoutIcon, ZoomInIcon, ZoomOutIcon } from './icons';

/** Zoom, fit and layout controls at the bottom left of the canvas. */
export function ViewportPill({ context }: { context: ActionContext }) {
  const { zoomIn, zoomOut, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  const byId = new Map(actionsFor(context).map((a) => [a.id, a]));
  const fit = byId.get('view.fit')!, layout = byId.get('diagram.autoLayout')!;
  const percent = `${Math.round(zoom * 100)}%`;
  return (
    <div className="viewport-pill" role="toolbar" aria-label="View" data-canvas-control>
      <button aria-label="Zoom out" title="Zoom out" onClick={() => zoomOut({ duration: 150 })}><ZoomOutIcon /></button>
      <button className="zoom-level" aria-label={`Zoom ${percent}, reset to 100%`} title="Reset to 100%" onClick={() => zoomTo(1, { duration: 150 })}>
        {percent}
      </button>
      <button aria-label="Zoom in" title="Zoom in" onClick={() => zoomIn({ duration: 150 })}><ZoomInIcon /></button>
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
    </div>
  );
}

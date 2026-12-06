// The canvas of a sequence diagram: the layout drawn as SVG in a sheet that scrolls, the
// participants' strip staying in view at its top. It pans and zooms as the class canvas does.
// Read-only: a click selects an item or a participant, which the source pane follows.
import { memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent, type Ref } from 'react';
import { isMac } from './actions';
import { FitIcon } from './icons';
import type { Range } from './model';
import { SeqDrawing } from './SeqDrawing';
import type { SeqLayout } from './seqLayout';
import { cssTokens } from './svgPaint';
import { ZoomPill } from './ViewportPill';

interface Props {
  /** The view's commands, for the app's actions. */
  ref: Ref<{ fit(): void }>;
  layout: SeqLayout;
  /** What is selected: an item of the body (by key) or a participant (by id). */
  pickedItem: string | null;
  pickedParticipant: string | null;
  /** A click: the text of the item or the participant under it (then also its id); null on
   *  empty canvas. */
  onPick(range: Range | null, participant?: string): void;
}

/** Space around the drawing, in its own units. */
const PAD = 16;
/** The class canvas' range. */
const MIN_ZOOM = 0.1, MAX_ZOOM = 2;

/** The zoom, and the point of the drawing (in its units, from the corner of the body) to put at
 *  a point of the window once drawn at that zoom. */
interface View { zoom: number; pin?: { u: number; v: number; x: number; y: number } }

// Memoised: the workspace renders on every cursor move and keystroke; the drawing changes with
// the parsed text and the selection only.
export const SequenceCanvas = memo(function SequenceCanvas({ ref, layout, pickedItem, pickedParticipant, onPick }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const [{ zoom, pin }, setView] = useState<View>({ zoom: 1 });
  const { x0, height, headerHeight } = layout;
  const width = layout.width + 2 * PAD;

  /** Zooms to `to`; what is at (x, y) of the window, the middle of the view by default, stays there. */
  const zoomTo = (to: number, x?: number, y?: number) => {
    to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, to));
    if (to === zoom) return;
    const view = scroller.current!.getBoundingClientRect(), b = body.current!.getBoundingClientRect();
    x ??= view.left + view.width / 2;
    y ??= view.top + view.height / 2;
    setView({ zoom: to, pin: { u: (x - b.left) / zoom, v: (y - b.top) / zoom, x, y } });
  };
  /** Every participant in view where the zoom allows, the strip at the top. */
  const fit = (least = MIN_ZOOM) => {
    const view = scroller.current!.getBoundingClientRect();
    const to = Math.min(1, Math.max(least, Math.floor((view.width / width) * 20) / 20));
    setView({ zoom: to, pin: { u: 0, v: 0, x: view.left + Math.max(0, (view.width - width * to) / 2), y: view.top + headerHeight * to } });
  };
  useLayoutEffect(() => {
    if (!pin) return;
    const b = body.current!.getBoundingClientRect();
    scroller.current!.scrollBy(b.left + pin.u * zoom - pin.x, b.top + pin.v * zoom - pin.y);
  }, [zoom, pin]);
  // The first view: all the participants, unless that takes them below a readable size.
  useLayoutEffect(() => fit(0.5), []);
  useImperativeHandle(ref, () => ({ fit }));

  // The wheel scrolls. With Ctrl or ⌘ it zooms about the pointer, in xyflow's steps, and so does a
  // pinch: a wheel event with Ctrl, or WebKit's gesture events (the desktop app on macOS).
  const pinched = useRef(1);
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const step = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey && isMac ? 10 : 1);
    zoomTo(zoom * 2 ** step, e.clientX, e.clientY);
  });
  const onGesture = useEffectEvent((e: Event) => {
    const { scale, clientX, clientY } = e as Event & { scale: number; clientX: number; clientY: number };
    e.preventDefault();
    if (e.type === 'gesturestart') pinched.current = zoom;
    else zoomTo(pinched.current * scale, clientX, clientY);
  });
  useEffect(() => {
    const el = scroller.current!, off = new AbortController();
    // Not React's onWheel, which is passive: the browser would zoom the page.
    el.addEventListener('wheel', onWheel, { passive: false, signal: off.signal });
    for (const type of ['gesturestart', 'gesturechange']) el.addEventListener(type, onGesture, { signal: off.signal });
    return () => off.abort();
  }, []);

  // A drag pans, from anywhere: nothing else on this canvas is dragged. Touch scrolls by itself.
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  /** Whether the last press became a pan: its release is then not a click. */
  const panned = useRef(false);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const { scrollLeft, scrollTop } = e.currentTarget;
    drag.current = { x: e.clientX, y: e.clientY, left: scrollLeft, top: scrollTop };
    panned.current = false;
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current, el = e.currentTarget;
    if (!d || e.pointerType === 'touch' || e.buttons !== 1) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!panned.current) {
      if (Math.hypot(dx, dy) < 3) return;
      panned.current = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add('panning');
    }
    el.scrollTo(d.left - dx, d.top - dy);
  };
  /** The press is over: a later one that began elsewhere is not a pan. */
  const onRelease = () => { drag.current = null; };

  const onClick = (e: MouseEvent) => {
    if (panned.current) return;
    const data = (e.target as Element).closest<SVGElement>('[data-seq-item], [data-participant]')?.dataset;
    const column = data?.participant !== undefined && layout.columns.find((c) => c.p.id === data.participant);
    if (column) return onPick(column.p.range, column.p.id);
    const row = layout.rows.find((r) => r.key === data?.seqItem);
    // A frame's head line or one of its `else` lines.
    onPick(!row ? null : row.type === 'group' ? row.group.sections[Number(data!.section ?? 0)].headRange : row.range);
  };

  // The selection scrolls into view, below the participants' strip (the source cursor moves it).
  // Measured, so not on a zoom, which keeps what is under the pointer in place.
  useEffect(() => {
    const el = scroller.current!;
    // An item's first band is its whole row.
    const row = pickedItem && el.querySelector(`.seq-row[data-seq-item="${CSS.escape(pickedItem)}"]`)?.getBoundingClientRect();
    if (!row) return;
    const strip = el.querySelector('.seq-header')!.getBoundingClientRect().bottom, bottom = el.getBoundingClientRect().bottom;
    if (row.top < strip) el.scrollTop += row.top - strip - 12;
    else if (row.bottom > bottom) el.scrollTop += row.bottom - bottom + 12;
  }, [pickedItem, layout]);

  // Not drawn again on a zoom, which only resizes it.
  const [header, rows] = useMemo(
    () => (['header', 'body'] as const).map((part) => <SeqDrawing layout={layout} t={cssTokens} part={part} pickedItem={pickedItem} pickedParticipant={pickedParticipant} />),
    [layout, pickedItem, pickedParticipant],
  );
  return (
    <>
    <div
      className="seq-canvas"
      ref={scroller}
      onClick={onClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onRelease}
      onPointerLeave={onRelease}
      onLostPointerCapture={(e) => e.currentTarget.classList.remove('panning')}
    >
      <div className="seq-sheet" style={{ width: width * zoom }}>
        <svg className="seq-header" width={width * zoom} height={headerHeight * zoom} viewBox={`${x0 - PAD} 0 ${width} ${headerHeight}`} aria-label="Participants">
          {header}
        </svg>
        <svg className="seq-body" ref={body} width={width * zoom} height={(height - headerHeight + PAD) * zoom} viewBox={`${x0 - PAD} ${headerHeight} ${width} ${height - headerHeight + PAD}`} aria-label="Sequence diagram">
          {rows}
        </svg>
      </div>
    </div>
    <div className="canvas-chrome">
      <ZoomPill zoom={zoom} onZoom={(to) => zoomTo(to === 'reset' ? 1 : Math.round(zoom * (to === 'in' ? 125 : 80)) / 100)}>
        <span className="pill-sep" />
        <button aria-label="Fit view" title="Fit view" onClick={() => fit()}><FitIcon /></button>
      </ZoomPill>
    </div>
    </>
  );
});

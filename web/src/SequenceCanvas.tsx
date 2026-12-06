// The canvas of a sequence diagram: the layout drawn as SVG in a sheet that scrolls, the
// participants' strip staying in view at its top. It pans and zooms as the class canvas does.
// A click selects an item or a participant, which the source pane follows. Participants are
// edited on their heads: named in a field over the box, dragged along the strip to another
// place, their kind picked from the icon.
import { memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import { isMac } from './actions';
import { FitIcon } from './icons';
import { InlineName, useNaming } from './InlineName';
import type { Range } from './model';
import { SeqDrawing } from './SeqDrawing';
import type { SeqColumn, SeqLayout } from './seqLayout';
import { cssTokens } from './svgPaint';
import { ZoomPill } from './ViewportPill';

/** What the canvas asks the app to do; points are in the viewport. */
export interface SequenceHandlers {
  /** A click: the text of the item (then also its key) or the participant (then also its id)
   *  under it; null on empty canvas. */
  pick(range: Range | null, target?: { item: string } | { participant: string }): void;
  rename(participant: string): void;
  /** A participant dropped at place `to` of the order. */
  move(participant: string, to: number): void;
  /** The `+` at the end of the strip. */
  add(): void;
  kindMenu(participant: string, x: number, y: number): void;
  /** A right-click: on a participant's head, else on the canvas. */
  menu(participant: string | null, x: number, y: number): void;
}

interface Props {
  /** The view's commands, for the app's actions. */
  ref: Ref<{ fit(): void }>;
  layout: SeqLayout;
  /** What is selected: an item of the body (by key) or a participant (by id). */
  pickedItem: string | null;
  pickedParticipant: string | null;
  handlers: SequenceHandlers;
}

/** Space around the drawing, in its own units. */
const PAD = 16;
/** The `+` after the last participant: its radius and how far it is from the box. */
const ADD = { r: 10, gap: 12 };
/** The class canvas' range. */
const MIN_ZOOM = 0.1, MAX_ZOOM = 2;
/** How far (screen px) a press moves before it pans the canvas or drags a participant. */
const DRAG_START = 3;

/** The zoom, and the point of the drawing (in its units, from the corner of the body) to put at
 *  a point of the window once drawn at that zoom. */
interface View { zoom: number; pin?: { u: number; v: number; x: number; y: number } }

/** A drag of a participant's head: where it is in the order, how far it is dragged, and the
 *  place it would drop at. */
interface Drag {
  id: string;
  from: number;
  dx: number;
  to: number;
}

const participantAt = (e: { target: EventTarget }) => (e.target as Element).closest<SVGElement>('[data-participant]')?.dataset.participant;
const onKindIcon = (e: { target: EventTarget }) => (e.target as Element).closest('[data-kind-of]');

// Memoised: the workspace renders on every cursor move and keystroke; the drawing changes with
// the parsed text and the selection only.
export const SequenceCanvas = memo(function SequenceCanvas({ ref, layout, pickedItem, pickedParticipant, handlers }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const [{ zoom, pin }, setView] = useState<View>({ zoom: 1 });
  const { x0, height, headerHeight, columns } = layout;
  const width = layout.width + 2 * PAD + ADD.gap + 2 * ADD.r;
  const naming = useNaming().id;
  const [drag, setDrag] = useState<Drag | null>(null);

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

  /** Whether the last press became a drag (a pan, or a participant's): its release is then not
   *  a click. */
  const dragged = useRef(false);

  // A head in the strip is dragged sideways to another place in the order; a bar shows where it
  // would drop. A participant a message creates has its box in the body, at that message.
  /** Starts the drag of the head under the press, if one can be dragged; whether it did. */
  const dragHead = (e: ReactPointerEvent) => {
    const id = participantAt(e);
    const from = columns.findIndex((c) => c.p.id === id);
    if (e.button !== 0 || from < 0 || columns[from].created || onKindIcon(e)) return false;
    const others = columns.filter((c) => c.p.id !== id);
    let last: Drag | null = null;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - e.clientX) / zoom;
      if (!last && Math.abs(ev.clientX - e.clientX) < DRAG_START) return;
      dragged.current = true;
      const at = columns[from].x + dx;
      last = { id: id!, from, dx, to: others.filter((c) => c.x < at).length };
      setDrag(last);
    };
    const stop = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      setDrag(null);
      if (ev.type === 'pointerup' && last && last.to !== from) handlers.move(id!, last.to);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    return true;
  };

  // Any other drag pans, but one in the name field, which selects its text. Touch scrolls by itself.
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if ((e.target as Element).closest('.seq-name') || dragHead(e)) return;
    const { scrollLeft, scrollTop } = e.currentTarget;
    pan.current = { x: e.clientX, y: e.clientY, left: scrollLeft, top: scrollTop };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = pan.current, el = e.currentTarget;
    if (!d || e.pointerType === 'touch' || e.buttons !== 1) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!dragged.current) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      dragged.current = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add('panning');
    }
    el.scrollTo(d.left - dx, d.top - dy);
  };
  /** The press is over: a later one that began elsewhere is not a pan. */
  const onRelease = () => { pan.current = null; };

  const onClick = (e: MouseEvent) => {
    if (dragged.current) return;
    const target = e.target as Element;
    const column = columns.find((c) => c.p.id === participantAt(e));
    if (column) {
      handlers.pick(column.p.range, { participant: column.p.id });
      const icon = onKindIcon(e)?.getBoundingClientRect();
      if (icon) handlers.kindMenu(column.p.id, icon.left, icon.bottom + 4);
      return;
    }
    const data = target.closest<SVGElement>('[data-seq-item]')?.dataset;
    const row = layout.rows.find((r) => r.key === data?.seqItem);
    // A frame's head line or one of its `else` lines.
    if (row) handlers.pick(row.type === 'group' ? row.group.sections[Number(data!.section ?? 0)].headRange : row.range, { item: row.key });
    else if (!target.closest('.seq-add, .seq-name')) handlers.pick(null);
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    handlers.menu(participantAt(e) ?? null, e.clientX, e.clientY);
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

  // The name field, wherever its head is, comes into view.
  useEffect(() => {
    const el = scroller.current!;
    const field = naming !== null && el.querySelector('.seq-name')?.getBoundingClientRect();
    if (!field) return;
    const view = el.getBoundingClientRect();
    if (field.right > view.right) el.scrollLeft += field.right - view.right + 24;
    else if (field.left < view.left) el.scrollLeft += field.left - view.left - 24;
  }, [naming]);

  const strip = columns.find((c) => !c.created)?.head ?? { y: 12, height: headerHeight - 22 };
  const end = Math.max(x0 + 24 - ADD.gap, ...columns.map((c) => c.head.x + c.head.width));
  const add = { x: end + ADD.gap + ADD.r, y: strip.y + strip.height / 2 };
  const onAddKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation(); // not the selected participant's Enter
    handlers.add();
  };

  /** Where the dragged head would drop: between the heads either side of the place. */
  const bar = (d: Drag) => {
    if (d.to === d.from) return null;
    const others = columns.filter((c) => c.p.id !== d.id);
    const before = others[d.to - 1]?.head, after = others[d.to]?.head;
    const x = before && after ? (before.x + before.width + after.x) / 2 : before ? before.x + before.width + 8 : after.x - 8;
    return <rect className="seq-drop" x={x - 1.5} y={strip.y - 4} width={3} height={strip.height + 8} rx={1.5} />;
  };

  /** The field over the box of the participant being named (in the strip or in the body), which
   *  it covers. */
  const nameField = (c: SeqColumn | undefined, top: number) => {
    if (!c) return null;
    const w = Math.max(c.head.width * zoom, 132);
    const style = { left: (c.x - x0 + PAD) * zoom - w / 2, top: (c.head.y - top) * zoom, width: w, height: c.head.height * zoom };
    return <div className="seq-name" style={style}><InlineName key={c.p.id} name={c.p.label} /></div>;
  };
  const named = columns.find((c) => c.p.id === naming);

  // SeqDrawing is memoised: not drawn again on a zoom, which only resizes it.
  const drawing = { layout, t: cssTokens, pickedItem, pickedParticipant };
  return (
    <>
    <div
      className={drag ? 'seq-canvas dragging' : 'seq-canvas'}
      ref={scroller}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={(e) => {
        const id = participantAt(e);
        if (id !== undefined && !onKindIcon(e)) handlers.rename(id);
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onRelease}
      onPointerLeave={onRelease}
      onLostPointerCapture={(e) => e.currentTarget.classList.remove('panning')}
    >
      <div className="seq-sheet" style={{ width: width * zoom }}>
        <div className="seq-header">
          <svg width={width * zoom} height={headerHeight * zoom} viewBox={`${x0 - PAD} 0 ${width} ${headerHeight}`} aria-label="Participants">
            <SeqDrawing {...drawing} part="header" drag={drag} />
            {drag && bar(drag)}
            <g className="seq-add" role="button" tabIndex={0} aria-label="Add participant" onClick={handlers.add} onKeyDown={onAddKey}>
              <title>Add participant</title>
              <circle cx={add.x} cy={add.y} r={ADD.r} />
              <path d={`M${add.x - 4},${add.y}h8M${add.x},${add.y - 4}v8`} />
            </g>
          </svg>
          {nameField(named && !named.created ? named : undefined, 0)}
        </div>
        <div className="seq-main">
          <svg className="seq-body" ref={body} width={width * zoom} height={(height - headerHeight + PAD) * zoom} viewBox={`${x0 - PAD} ${headerHeight} ${width} ${height - headerHeight + PAD}`} aria-label="Sequence diagram">
            <SeqDrawing {...drawing} part="body" />
          </svg>
          {nameField(named?.created ? named : undefined, headerHeight)}
        </div>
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

// The canvas of a sequence diagram: the layout drawn as SVG in a sheet that scrolls, the
// participants' strip staying in view at its top. It pans and zooms as the class canvas does.
// A click selects an item or a participant, which the source pane follows. Participants are
// edited on their heads: named in a field over the box, dragged along the strip to another
// place, their kind picked from the icon. Messages are drawn from a lifeline: a dot shows the gap
// between two rows the pointer is at, and a drag (or two clicks) from it to a lifeline writes a
// message there. The selected message has a bar of actions over it, a handle at each end to drag
// to another lifeline, and its label is typed in a field over it.
import { memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type Ref } from 'react';
import { isMac, type ActionContext } from './actions';
import { DASH } from './edges';
import { FitIcon } from './icons';
import { InlineName, NamingContext, useNaming } from './InlineName';
import { MessageBar } from './MessageBar';
import type { Range } from './model';
import { SeqDrawing, arrowHead } from './SeqDrawing';
import { SELF, answers, type MessageRow, type SeqColumn, type SeqLayout, type SeqSlot } from './seqLayout';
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
  /** A right-click: on a participant's head, on an item of the body, else on the canvas. */
  menu(target: { participant: string } | { item: string } | null, x: number, y: number): void;
  /** A message drawn from a lifeline at a gap between two rows: to another lifeline, to its own
   *  (`to` is `from`), or past the last one (`to` null), which asks at (x, y) for the participant
   *  to add there. */
  connect(slot: SeqSlot, from: string, to: string | null, x: number, y: number): void;
  /** While a message is drawn: by a drag, or (after a click on the dot) until a click on its
   *  target. */
  connecting(phase: 'drag' | 'click' | null): void;
  /** An end of a message dropped on another lifeline. */
  retarget(message: string, end: 'from' | 'to', participant: string): void;
  /** A double-click on a message. */
  editLabel(message: string): void;
  /** The label field: Enter (`final` false) or leaving it. False when the label is refused,
   *  and the field stays. */
  commitLabel(label: string, final: boolean): boolean;
  /** Escape in the label field. */
  cancelLabel(): void;
  /** The action context now, for the bar over the selected message. */
  context(): ActionContext;
}

interface Props {
  /** The view's commands, for the app's actions. */
  ref: Ref<{ fit(): void }>;
  layout: SeqLayout;
  /** What is selected: an item of the body (by key) or a participant (by id). */
  pickedItem: string | null;
  pickedParticipant: string | null;
  /** The message (by key) whose label is typed in a field over it. */
  labeling: string | null;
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
/** A press on a lifeline's dot released within this (screen px) is a click: the message is then
 *  drawn by a click on its target. */
const CLICK = 4;
/** How near a lifeline (screen px) the pointer shows its dot. */
const REACH = 12;
/** How far right of its own lifeline (screen px) a message is one to self. */
const SELF_AT = 12;
/** The bar over the selected message: the room it takes above the row (screen px). */
const BAR_ROOM = 44;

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

/** A message being drawn from the dot of lifeline `column` at gap `slot`, (x, y) the pointer in
 *  the drawing; or an end of message `row` being dragged over lifeline `to` (by place). */
type Gesture =
  | { kind: 'connect'; column: number; slot: number; x: number; y: number }
  | { kind: 'retarget'; row: MessageRow; end: 'from' | 'to'; to: number };

/** Where a gesture would end: on a lifeline (by place in the order; the origin's own for a
 *  message to self), on a new participant past the last one, or nowhere. */
type Aim = number | 'new' | null;

const itemAt = (e: { target: EventTarget }) => (e.target as Element).closest<SVGElement>('[data-seq-item]')?.dataset;
/** Whether the event is on something laid over the drawing: a field, the bar. */
const onOverlay = (e: { target: EventTarget }) => !!(e.target as Element).closest('.seq-name, .seq-field, .seq-bar');

const participantAt = (e: { target: EventTarget }) => (e.target as Element).closest<SVGElement>('[data-participant]')?.dataset.participant;
const onKindIcon = (e: { target: EventTarget }) => (e.target as Element).closest('[data-kind-of]');

// Memoised: the workspace renders on every cursor move and keystroke; the drawing changes with
// the parsed text and the selection only.
export const SequenceCanvas = memo(function SequenceCanvas({ ref, layout, pickedItem, pickedParticipant, labeling, handlers }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const [{ zoom, pin }, setView] = useState<View>({ zoom: 1 });
  const { x0, height, headerHeight, columns } = layout;
  const width = layout.width + 2 * PAD + ADD.gap + 2 * ADD.r;
  const naming = useNaming().id;
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The lifeline (by place) and the gap whose dot shows under the pointer. */
  const [dot, setDot] = useState<{ column: number; slot: number } | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  /** Ends the gesture under way without writing anything. */
  const cancel = useRef<(() => void) | null>(null);
  // A gesture is about the drawing it started on: a change to the text ends it.
  useEffect(() => () => { cancel.current?.(); setDot(null); }, [layout]);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  /** The point of the drawing at a point of the window. */
  const toDrawing = (x: number, y: number) => {
    const b = body.current!.getBoundingClientRect(), z = zoomNow.current;
    return { x: (x - b.left) / z + x0 - PAD, y: (y - b.top) / z + headerHeight };
  };
  /** The place in the order of the lifeline nearest `x`; -1 without participants. */
  const nearest = (x: number) => columns.reduce((best, c, i) => (best < 0 || Math.abs(c.x - x) < Math.abs(columns[best].x - x) ? i : best), -1);
  /** Where a gesture with the pointer at `x` would end; `origin`: the lifeline a new message
   *  starts from. */
  const aimAt = (x: number, origin: number | null): Aim => {
    // From the `+` at the end of the strip on: a participant to add.
    if (origin !== null && x > add.x - ADD.r) return 'new';
    const to = nearest(x);
    if (to !== origin) return to < 0 ? null : to;
    return x - columns[to].x >= SELF_AT / zoomNow.current ? to : null;
  };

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

  /** Follows the gesture under way on the window until it stops: by `stop()`, a cancelled
   *  pointer or Escape (then `escaped`). `stopped` hears each way it stops. Returns `stop`. */
  const track = (on: {
    move(ev: PointerEvent): void;
    up(ev: PointerEvent): void;
    down?(ev: PointerEvent): void;
    escaped?(): void;
    stopped?(): void;
  }) => {
    const off = new AbortController(), signal = off.signal;
    const stop = () => {
      off.abort();
      cancel.current = null;
      setGesture(null);
      on.stopped?.();
    };
    window.addEventListener('pointermove', on.move, { signal });
    window.addEventListener('pointerup', on.up, { signal });
    if (on.down) window.addEventListener('pointerdown', on.down, { capture: true, signal });
    window.addEventListener('pointercancel', stop, { signal });
    window.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation(); // not the selection's Escape
      stop();
      on.escaped?.();
    }, { capture: true, signal });
    cancel.current = stop;
    return stop;
  };

  // A message is drawn from the dot on a lifeline, at the gap the dot is in, to the lifeline the
  // pointer is released on: its own, further right, for a message to self; past the last one for
  // a new participant. A click on the dot instead draws to the lifeline clicked next; Escape
  // gives up either way.
  const connect = (e: ReactPointerEvent, { column, slot }: { column: number; slot: number }) => {
    let phase: 'press' | 'drag' | 'click' | 'aim' = 'press';
    let at = { x: e.clientX, y: e.clientY };
    /** What the preview last showed: it follows the pointer only while it aims at nothing. */
    let shown: Aim | undefined;
    const show = (ev: { clientX: number; clientY: number }) => {
      at = { x: ev.clientX, y: ev.clientY };
      const p = toDrawing(at.x, at.y), aim = aimAt(p.x, column);
      if (aim !== null && aim === shown) return;
      shown = aim;
      setGesture({ kind: 'connect', column, slot, ...p });
    };
    const stop = track({
      move: (ev) => {
        if (phase === 'press' && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < CLICK) return;
        if (phase === 'press') phase = 'drag';
        show(ev);
      },
      up: (ev) => {
        if (phase === 'press') {
          phase = 'click';
          handlers.connecting('click');
          return;
        }
        const to = aimAt(toDrawing(ev.clientX, ev.clientY).x, column);
        stop();
        if (to !== null) handlers.connect(layout.slots[slot], columns[column].p.id, to === 'new' ? null : columns[to].p.id, ev.clientX, ev.clientY);
      },
      // The click on the target: not a pan, nor a click on what is there.
      down: (ev) => {
        if (!scroller.current!.contains(ev.target as Node)) return stop();
        ev.stopPropagation();
        phase = 'aim';
      },
      escaped: () => setDot(dotAt(at.x, at.y)), // the pointer may still be on a lifeline
      stopped: () => handlers.connecting(null),
    });
    setDot(null);
    show(e);
    handlers.connecting('drag');
  };

  // An end of the selected message is dragged to another lifeline, which the message then
  // starts from or goes to.
  const retarget = (e: ReactPointerEvent, row: MessageRow, end: 'from' | 'to') => {
    /** The lifeline (by place) the end is over, once the press moved. */
    let over: number | null = null;
    const stop = track({
      move: (ev) => {
        if (over === null && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < DRAG_START) return;
        const to = nearest(toDrawing(ev.clientX, ev.clientY).x);
        if (to === over) return;
        over = to;
        setGesture({ kind: 'retarget', row, end, to });
      },
      up: () => {
        const to = over === null ? undefined : columns[over]?.p.id, now = row.m[end];
        stop();
        if (to !== undefined && !('id' in now && now.id === to)) handlers.retarget(row.key, end, to);
      },
    });
  };

  /** The lifeline and the gap to show a dot at for the pointer at a point of the window: the
   *  lifeline it is on, the gap nearest to it there. */
  const dotAt = (x: number, y: number) => {
    const p = toDrawing(x, y);
    const column = nearest(p.x), c = columns[column];
    if (!c || Math.abs(c.x - p.x) > REACH / zoomNow.current) return null;
    // A lifeline starts under its head, which a message may draw in the body, and ends where
    // its participant is destroyed.
    const top = c.head.y + c.head.height;
    if (p.y < top || p.y > c.bottom + 8) return null;
    let slot = -1;
    layout.slots.forEach((s, i) => {
      if (s.y >= top && s.y <= c.bottom && (slot < 0 || Math.abs(s.y - p.y) < Math.abs(layout.slots[slot].y - p.y))) slot = i;
    });
    return slot < 0 ? null : { column, slot };
  };

  // A press on a lifeline's dot draws a message, one on a handle of the selected message moves
  // that end. Any other drag pans, but one in a field, which selects its text. Touch scrolls by
  // itself.
  const pan = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragged.current = false;
    if (onOverlay(e) || dragHead(e)) return;
    const target = e.target as Element;
    const handle = target.closest<SVGElement>('.seq-handle')?.dataset.end as 'from' | 'to' | undefined;
    if (e.button === 0 && (handle ? picked : dot && target.closest('.seq-dot'))) {
      dragged.current = true; // its release is no click on what is under it
      if (handle) retarget(e, picked!, handle);
      else connect(e, dot!);
      return;
    }
    const { scrollLeft, scrollTop } = e.currentTarget;
    pan.current = { x: e.clientX, y: e.clientY, left: scrollLeft, top: scrollTop };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = pan.current, el = e.currentTarget;
    if (!e.buttons && !gesture && e.pointerType !== 'touch') {
      const at = onOverlay(e) || (e.target as Element).closest('.seq-header') ? null : dotAt(e.clientX, e.clientY);
      if (at?.column !== dot?.column || at?.slot !== dot?.slot) setDot(at);
    }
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
    if (dragged.current || onOverlay(e)) return;
    const target = e.target as Element;
    const column = columns.find((c) => c.p.id === participantAt(e));
    if (column) {
      handlers.pick(column.p.range, { participant: column.p.id });
      const icon = onKindIcon(e)?.getBoundingClientRect();
      if (icon) handlers.kindMenu(column.p.id, icon.left, icon.bottom + 4);
      return;
    }
    const data = itemAt(e);
    const row = layout.rows.find((r) => r.key === data?.seqItem);
    // A frame's head line or one of its `else` lines.
    if (row) handlers.pick(row.type === 'group' ? row.group.sections[Number(data!.section ?? 0)].headRange : row.range, { item: row.key });
    else if (!target.closest('.seq-add')) handlers.pick(null);
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const participant = participantAt(e), item = itemAt(e)?.seqItem;
    handlers.menu(participant !== undefined ? { participant } : item !== undefined ? { item } : null, e.clientX, e.clientY);
  };

  const onDoubleClick = (e: MouseEvent) => {
    const id = participantAt(e);
    if (id !== undefined) {
      if (!onKindIcon(e)) handlers.rename(id);
      return;
    }
    const data = itemAt(e);
    if (data?.type === 'message' && !onOverlay(e)) handlers.editLabel(data.seqItem!);
  };

  /** The selected message, when it is one. */
  const picked = layout.rows.find((r): r is MessageRow => r.type === 'message' && r.key === pickedItem);
  const labeled = layout.rows.find((r): r is MessageRow => r.type === 'message' && r.key === labeling);

  // The selection scrolls into view, below the participants' strip (the source cursor moves it).
  // Measured, so not on a zoom, which keeps what is under the pointer in place.
  useEffect(() => {
    const el = scroller.current!;
    // An item's first band is its whole row.
    const row = pickedItem && el.querySelector(`.seq-row[data-seq-item="${CSS.escape(pickedItem)}"]`)?.getBoundingClientRect();
    if (!row) return;
    const strip = el.querySelector('.seq-header')!.getBoundingClientRect().bottom, bottom = el.getBoundingClientRect().bottom;
    // A message has its bar above it.
    const room = el.querySelector('.seq-bar') ? BAR_ROOM : 12;
    if (row.top < strip + room - 12) el.scrollTop += row.top - strip - room;
    else if (row.bottom > bottom) el.scrollTop += row.bottom - bottom + 12;
  }, [pickedItem, layout]);

  // The field typed in, wherever its head or its message is, comes into view.
  useEffect(() => {
    const el = scroller.current!;
    const field = el.querySelector('.seq-name, .seq-field')?.getBoundingClientRect();
    if (!field) return;
    const view = el.getBoundingClientRect();
    if (field.right > view.right) el.scrollLeft += field.right - view.right + 24;
    else if (field.left < view.left) el.scrollLeft += field.left - view.left - 24;
  }, [naming, labeling]);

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
  const dropBar = (d: Drag) => {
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

  /** Where a point of the drawing is in the sheet under the strip, for what is laid over it. */
  const over = (x: number, y: number) => ({ left: (x - x0 + PAD) * zoom, top: (y - headerHeight) * zoom });
  const accent = cssTokens('accent');

  /** The message a gesture would write, drawn ahead of it. */
  const preview = (g: Gesture) => {
    const line = { fill: 'none', stroke: accent, strokeWidth: 1.5, strokeLinecap: 'round' } as const;
    const lifeline = (c: SeqColumn) => <line className="seq-aim" x1={c.x} x2={c.x} y1={c.head.y + c.head.height} y2={c.bottom} />;
    if (g.kind === 'retarget') {
      const { row, end } = g;
      const to = columns[g.to];
      if (!to) return null;
      const fixed = end === 'from' ? row.x2 : row.x1;
      return (
        <g className="seq-preview">
          {lifeline(to)}
          <line x1={fixed} x2={to.x} y1={row.lineY} y2={row.lineY} {...line} strokeDasharray={DASH} />
          <circle className="seq-dot-mark" cx={to.x} cy={row.lineY} r={4.5} />
        </g>
      );
    }
    const from = columns[g.column], slot = layout.slots[g.slot];
    const { y } = slot;
    const aim = aimAt(g.x, g.column);
    const to = typeof aim === 'number' ? columns[aim] : null;
    const dashed = to && answers(slot.prev, from.p.id, to.p.id) ? DASH : undefined;
    let shape;
    if (aim === 'new') {
      // Under the `+` of the strip.
      const tip = add.x - ADD.r - 3;
      shape = (
        <>
          <line x1={from.x} x2={tip - 5} y1={y} y2={y} {...line} />
          {arrowHead('filled', tip, y, 1, accent)}
          <circle className="seq-new" cx={add.x} cy={y} r={ADD.r} />
          <path className="seq-new" d={`M${add.x - 4},${y}h8M${add.x},${y - 4}v8`} />
        </>
      );
    } else if (!to) {
      shape = <line x1={from.x} x2={g.x} y1={y} y2={g.y} {...line} strokeOpacity={0.45} strokeDasharray="2 4" />;
    } else if (to === from) {
      const right = from.x + SELF.width;
      shape = (
        <>
          <path d={`M${from.x},${y}H${right - 5}a5,5 0 0 1 5,5V${y + SELF.height - 5}a5,5 0 0 1 -5,5H${from.x + 5}`} {...line} />
          {arrowHead('filled', from.x, y + SELF.height, -1, accent)}
        </>
      );
    } else {
      const dir = from.x < to.x ? 1 : -1;
      shape = (
        <>
          {lifeline(to)}
          <line x1={from.x} x2={to.x - dir * 5} y1={y} y2={y} {...line} strokeDasharray={dashed} />
          {arrowHead('filled', to.x, y, dir, accent)}
        </>
      );
    }
    return (
      <g className="seq-preview">
        {shape}
        <circle className="seq-dot-mark" cx={from.x} cy={y} r={4.5} />
      </g>
    );
  };

  /** The handles at the ends of the selected message: not on an end at the diagram's edge, nor
   *  on a `return`, which has the ends of the message it answers. */
  const handles = (r: MessageRow) => !r.m.isReturn && (['from', 'to'] as const).map((end) => 'id' in r.m[end] && (
    <circle
      key={end} className="seq-handle" data-end={end} r={5}
      cx={end === 'from' ? r.x1 : r.x2} cy={end === 'to' && r.self ? r.lineY + SELF.height : r.lineY}
    >
      <title>{end === 'from' ? 'Drag to the lifeline it starts from' : 'Drag to the lifeline it goes to'}</title>
    </circle>
  ));

  /** The field over the label of the message it is typed for. */
  const labelField = (r: MessageRow) => {
    const width = r.self ? 180 : Math.max(160, Math.min(360, (Math.abs(r.x2 - r.x1) - 16) * zoom));
    const at = r.self ? over(r.label.x - 4, r.lineY + SELF.height / 2) : over((r.x1 + r.x2) / 2, r.lineY - 4);
    const style = r.self ? { left: at.left, top: at.top - 12, width } : { left: at.left - width / 2, top: at.top - 24, width };
    return (
      <div className="seq-field" style={style}>
        <NamingContext value={{ id: r.key, commit: handlers.commitLabel, cancel: handlers.cancelLabel }}>
          <InlineName key={r.key} name={r.m.label ?? ''} label="Label" placeholder="Label" breaks />
        </NamingContext>
      </div>
    );
  };

  /** The bar over the selected message, or under it where the strip leaves no room above. */
  const bar = (r: MessageRow) => {
    const above = (r.y - headerHeight) * zoom >= BAR_ROOM - 8;
    const at = over((r.x1 + r.x2) / 2 + (r.self ? SELF.width / 2 : 0), above ? r.y : r.y + r.height);
    return (
      <div className={above ? 'seq-over above' : 'seq-over'} style={at}>
        <MessageBar context={handlers.context()} />
      </div>
    );
  };
  const drawn = gesture?.kind === 'connect' ? { x: columns[gesture.column].x, slot: layout.slots[gesture.slot] } : null;

  // SeqDrawing is memoised: not drawn again on a zoom, which only resizes it.
  const drawing = { layout, t: cssTokens, pickedItem, pickedParticipant };
  return (
    <>
    <div
      className={`seq-canvas${drag ? ' dragging' : ''}${gesture ? ' connecting' : ''}`}
      ref={scroller}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onRelease}
      onPointerLeave={() => { onRelease(); setDot(null); }}
      onLostPointerCapture={(e) => e.currentTarget.classList.remove('panning')}
    >
      <div className="seq-sheet" style={{ width: width * zoom }}>
        <div className="seq-header">
          <svg width={width * zoom} height={headerHeight * zoom} viewBox={`${x0 - PAD} 0 ${width} ${headerHeight}`} aria-label="Participants">
            <SeqDrawing {...drawing} part="header" drag={drag} />
            {drag && dropBar(drag)}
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
            <SeqDrawing {...drawing} part="body" labeling={labeling} />
            {gesture && preview(gesture)}
            {dot && !gesture && (
              <g className="seq-dot" transform={`translate(${columns[dot.column].x},${layout.slots[dot.slot].y})`}>
                <title>Drag to a lifeline to add a message here</title>
                <circle className="seq-dot-hit" r={9 / zoom} />
                <circle className="seq-dot-mark" r={4.5} />
              </g>
            )}
            {picked && !gesture && !labeled && handles(picked)}
          </svg>
          {nameField(named?.created ? named : undefined, headerHeight)}
          {labeled && labelField(labeled)}
          {picked && !gesture && !labeled && bar(picked)}
          {drawn && <div className="seq-scope" style={over(drawn.x, drawn.slot.y)}>{drawn.slot.scope ? `Inside ${drawn.slot.scope}` : 'Top level'}</div>}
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


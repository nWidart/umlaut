// The canvas of a sequence diagram: the layout drawn as SVG in a sheet that scrolls, the
// participants' strip staying in view at its top. It pans and zooms as the class canvas does.
// A click selects an item or a participant, which the source pane follows. The heads are one tab
// stop: the keys go from head to head and down into the rows, and the focus follows the
// selection. Participants are edited on their heads: named in a field over the box, dragged along the strip to another
// place, their kind picked from the icon. Messages are drawn from a lifeline: a dot shows the gap
// between two rows the pointer is at, and a drag (or two clicks) from it to a lifeline writes a
// message there. The selected message has a bar of actions over it, a handle at each end to drag
// to another lifeline, and its label is typed in a field over it, as a divider's or a delay's is.
// A `+` in the gutter left of the drawing, at the gap the pointer is at, opens the menu of rows
// to insert there. A note on a message is picked on its own; a note's text is typed in a field of
// several lines over it.
import { Toolbar } from '@base-ui/react/toolbar';
import { createPortal } from 'react-dom';
import { memo, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type CSSProperties, type ReactNode, type Ref, type RefObject } from 'react';
import { isMac, isTyping, type ActionContext } from './actions';
import { DASH } from './edges';
import { flatItems } from './anchors';
import { CANVAS_MARGIN, clamp, slideInside, type Rect } from './geometry';
import { FitIcon } from './icons';
import { InlineName, NamingContext, useNaming, type Naming } from './InlineName';
import { MessageBar } from './MessageBar';
import type { GroupKind, Range } from './model';
import { SeqDrawing, arrowHead } from './SeqDrawing';
import { DRAFT, GROUP, GROUP_KINDS, NEW_PARTICIPANT, SELF, answers, groupLabelX, hasLabel, isBand, pickedRange, takesElse, type BandType, type GroupRow, type MessageRow, type NoteBox, type SeqColumn, type SeqLayout, type SeqRow, type SeqSlot, type SlotAt } from './seqLayout';
import { TextInput } from './TextInput';
import { cssTokens } from './svgPaint';
import { Tip } from './ui/Tooltip';
import { ZoomPill } from './ViewportPill';

/** What is picked on the canvas: an item of the body (by key) or a participant (by id). */
export type SeqTarget = { item: string; section?: number } | { participant: string };

/** What the canvas asks the app to do; points are in the viewport. */
export interface SequenceHandlers {
  /** A click: the text of the item (then also its key) or the participant (then also its id)
   *  under it; null on empty canvas. `extend`: a Shift-click, which selects the rows from the one
   *  selected to the one clicked. */
  pick(range: Range | null, target?: SeqTarget, extend?: boolean): void;
  /** Rows `first` to `last` (side by side in one section, the same row for one) dragged into gap
   *  `slot`. */
  moveRows(first: string, last: string, slot: SlotAt): void;
  /** The field of the message drafted with the keyboard (the layout's row `DRAFT`). */
  draft: DraftHandlers;
  rename(participant: string): void;
  /** A participant dropped at place `to` of the order. */
  move(participant: string, to: number): void;
  /** The `+` at the end of the strip (`before` null), or one in the gap before a participant. */
  add(before: string | null): void;
  kindMenu(participant: string, x: number, y: number): void;
  /** A right-click: on a participant's head, on an item of the body (a section of a group), else
   *  on the canvas. */
  menu(target: SeqTarget | null, x: number, y: number): void;
  /** A message drawn from a lifeline at a gap between two rows: to another lifeline, to its own
   *  (`to` is `from`), or past the last one (`to` null), which asks at (x, y) for the participant
   *  to add there. */
  connect(slot: SeqSlot, from: string, to: string | null, x: number, y: number): void;
  /** While a message is drawn: by a drag, or (after a click on the dot) until a click on its
   *  target. */
  connecting(phase: 'drag' | 'click' | null): void;
  /** An end of a message dropped on another lifeline. */
  retarget(message: string, end: 'from' | 'to', participant: string): void;
  /** A double-click on a row that has a label (a message, a divider, a delay, a group: `section`
   *  0 its head line, then one per `else`) or on a note. */
  editLabel(row: string, section?: number): void;
  /** The label field: Enter (`final` false) or leaving it. False when the label is refused,
   *  and the field stays. */
  commitLabel(label: string, final: boolean): boolean;
  /** Escape in the label field. */
  cancelLabel(): void;
  /** A kind picked over the label field of group `group`, with the label `typed` in it so far. */
  groupKind(group: string, kind: GroupKind, typed: string): void;
  /** The `+ else` on the bottom of the selected group's frame. */
  addElse(group: string): void;
  /** A click on the gutter's `+` at gap `slot`: the menu of rows to insert there, at (x, y). */
  insertMenu(slot: SlotAt, x: number, y: number): void;
  /** The action context now, for the bar over the selected message. */
  context(): ActionContext;
}

/** The keys of the field a message is drafted in. */
export interface DraftHandlers {
  /** Tab and Shift+Tab move its target one lifeline right or left; Alt+→ and Alt+← its source. */
  step(end: 'from' | 'to', by: 1 | -1): void;
  /** Enter writes it with `label`, then drafts the next call from its target (`next`), or with ⌘
   *  the reply to it (`reply`). False when it is refused: the field keeps what is typed. */
  commit(label: string, then: 'next' | 'reply'): boolean;
  /** Escape. */
  cancel(): void;
  /** The name typed on the box of the participant drafted with it, past the last lifeline. */
  naming: Naming;
}

interface Props {
  /** The view's commands, for the app's actions; `cancel` ends a gesture under way (a message
   *  being drawn) without writing anything. */
  ref: Ref<{ fit(): void; cancel(): void }>;
  layout: SeqLayout;
  /** What is selected: an item of the body (by key) or a participant (by id). */
  pickedItem: string | null;
  /** The section of the group picked that is selected (1 on: an `else`), when one is. */
  pickedSection?: number;
  pickedParticipant: string | null;
  /** The participant whose head Tab lands on. */
  tabStop: string | null;
  /** Where the zoom pill goes: among the canvas' other controls, which keep it clear of the dock. */
  pillSlot: HTMLElement | null;
  /** Whether the inspector floats over the canvas' right: the selection is brought into view left
   *  of it. */
  covered: boolean;
  /** The row (by key: a message, a divider, a delay, a group) whose label, or the note whose text,
   *  is typed in a field over it, and (a group's) the section of that label: 0 its head line, then
   *  one per `else`. */
  labeling: string | null;
  labelSection: number;
  /** The rows selected, side by side in one section, in text order: `pickedItem` alone or with
   *  more; empty when no row is. */
  range: string[];
  /** A message drafted with the keyboard is drawn (the row `DRAFT`): its label is typed, or the
   *  name of the participant drafted with it. */
  drafting: 'typing' | 'naming' | null;
  /** The message written last from a draft, which settles into its place. */
  fresh: string | null;
  /** The label typed is of a row just written. A group just written is written again under a
   *  kind picked, and its field, opened again, keeps the caret after what was typed. */
  labelFresh: boolean;
  handlers: SequenceHandlers;
}

/** Space around the drawing, in its own units. */
const PAD = 16;
/** The column left of the drawing that holds the `+` inserting a row, and that `+`'s radius. */
const GUTTER = { width: 28, r: 8 };
/** The `+` after the last participant: its radius and how far it is from the box. */
const ADD = { r: 10, gap: 12 };
/** The `+` in the gap before a participant's head: its radius, and how far from the heads either
 *  side it answers to the pointer (a selected head's ring is drawn past its box). */
const GAP_ADD = { r: 7, inset: 5 };
/** How far left of the first head, or right of the last, a place in the strip is drawn. */
const STRIP_END = 12;

/** The path of a `+` at (x, y), each arm `arm` long. */
const plus = (x: number, y: number, arm: number) => `M${x - arm},${y}h${2 * arm}M${x},${y - arm}v${2 * arm}`;
/** The middle of the gap between two heads of the strip, or beside the one there is. */
const between = (before: Rect | undefined, after: Rect | undefined) =>
  before && after ? (before.x + before.width + after.x) / 2 : before ? before.x + before.width + STRIP_END : after!.x - STRIP_END;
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
/** The first view's least zoom: a wider drawing scrolls sideways under its strip. */
const FIRST_ZOOM = 0.8;
/** How much of the drawing (screen px) a pan keeps in view at least, either way. */
const KEEP = 48;

/** The zoom, and the point of the drawing (in its units, from the corner of the body) to put at
 *  a point of the window once drawn at that zoom; `keep`: then the selection is scrolled into
 *  view (a refit). */
interface View { zoom: number; pin?: { u: number; v: number; x: number; y: number }; keep?: boolean }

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
  | { kind: 'retarget'; row: MessageRow; end: 'from' | 'to'; to: number }
  | Lift;

/** Rows dragged up or down: their keys with all they hold, how far, and the gap (by index in the
 *  layout's) they would go into. */
interface Lift { kind: 'lift'; keys: ReadonlySet<string>; slot: number | null }

/** Where a gesture would end: on a lifeline (by place in the order; the origin's own for a
 *  message to self), on a new participant past the last one, or nowhere. */
type Aim = number | 'new' | null;

const itemAt = (e: { target: EventTarget }) => (e.target as Element).closest<SVGElement>('[data-seq-item]')?.dataset;
/** The section of a group that `data` (see itemAt) is on: an `else` line, the box of an empty
 *  section; undefined on the frame's head line or any other row. */
const sectionOf = (data: DOMStringMap | undefined) => (data?.section === undefined ? undefined : Number(data.section));
/** Whether the event is on something laid over the drawing: a field, the bar. */
const onOverlay = (e: { target: EventTarget }) => !!(e.target as Element).closest('.seq-name, .seq-field, .seq-bar, .seq-gutter, .seq-add-else');

/** Whether a point (in the drawing) is on what row `r` draws: a message's arrow and label, a note,
 *  a frame's head line, a whole divider... A press there and a drag up or down moves the row. */
function onDrawn(r: SeqRow, x: number, y: number): boolean {
  if (y < r.y || y > r.y + r.height) return false;
  const within = (a: number, b: number, by = 0) => x >= a - by && x <= b + by;
  switch (r.type) {
    case 'message': {
      // The arrow (a loop to self reaches its label) and the label as laid out.
      const { x: at, width, anchor } = r.label;
      const from = anchor === 'start' ? at : at - width / 2;
      const left = Math.min(r.x1, r.x2, from), right = Math.max(r.x1, r.x2, from + width);
      return within(left, right, 10) || r.notes.some((n) => within(n.rect.x, n.rect.x + n.rect.width));
    }
    case 'note': return within(r.box.rect.x, r.box.rect.x + r.box.rect.width);
    case 'group': return y <= r.y + GROUP.head && within(r.frame.x, r.frame.x + r.frame.width);
    case 'ref': return within(r.rect.x, r.rect.x + r.rect.width);
    default: return true;
  }
}

const participantAt = (e: { target: EventTarget }) => (e.target as Element).closest<SVGElement>('[data-participant]')?.dataset.participant;
const onKindIcon = (e: { target: EventTarget }) => (e.target as Element).closest('[data-kind-of]');

// Memoised: the workspace renders on every cursor move and keystroke; the drawing changes with
// the parsed text and the selection only.
export const SequenceCanvas = memo(function SequenceCanvas({ ref, layout, pickedItem, pickedSection, pickedParticipant, tabStop, pillSlot, covered, labeling, labelSection, labelFresh, range, drafting, fresh, handlers }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const body = useRef<SVGSVGElement>(null);
  const [{ zoom, pin, keep }, setView] = useState<View>({ zoom: 1 });
  const { x0, height, headerHeight, columns, title } = layout;
  const width = layout.width + 2 * PAD + ADD.gap + 2 * ADD.r + GUTTER.width;
  /** Where the sheet starts, in the drawing's units: the gutter, then the drawing. */
  const left = x0 - PAD - GUTTER.width;
  const { id: naming, session } = useNaming();
  const [drag, setDrag] = useState<Drag | null>(null);
  /** The lifeline (by place) and the gap whose dot shows under the pointer. */
  const [dotOn, setDot] = useState<{ column: number; slot: number } | null>(null);
  /** The gap (by index) whose `+` shows in the gutter, under the pointer. */
  const [gutterOn, setGutter] = useState<number | null>(null);
  const [gestureOn, setGesture] = useState<Gesture | null>(null);
  /** The layout the three above index into: until the effect below drops them, a new one (the text
   *  changed under them) has none. */
  const targetsOf = useRef(layout);
  const [dot, gutter, gesture] = targetsOf.current === layout ? [dotOn, gutterOn, gestureOn] : [null, null, null];
  /** Whether the pointer is on what a row draws, which a drag up or down moves. */
  const [grabbing, setGrabbing] = useState(false);
  /** Ends the gesture under way without writing anything. */
  const cancel = useRef<(() => void) | null>(null);
  // A gesture is about the drawing it started on: a change to the text ends it.
  useEffect(() => {
    targetsOf.current = layout;
    return () => { cancel.current?.(); setDot(null); setGutter(null); };
  }, [layout]);
  const zoomNow = useRef(zoom);
  zoomNow.current = zoom;

  /** Where `x` of the drawing is in the window. */
  const toWindowX = (x: number) => body.current!.getBoundingClientRect().left + (x - left) * zoomNow.current;
  /** The point of the drawing at a point of the window. */
  const toDrawing = (x: number, y: number) => {
    const b = body.current!.getBoundingClientRect(), z = zoomNow.current;
    return { x: (x - b.left) / z + left, y: (y - b.top) / z + headerHeight };
  };
  /** The gap nearest `y` (in the drawing) of those `ok` takes, by index; null when it takes none. */
  const slotNear = (y: number, ok: (s: SeqSlot) => boolean = () => true) => {
    let near: number | null = null;
    layout.slots.forEach((s, i) => {
      if (ok(s) && (near === null || Math.abs(s.y - y) < Math.abs(layout.slots[near].y - y))) near = i;
    });
    return near;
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

  /** The drawing's box in the window: its strip (stuck to the top or not) and its body. */
  const drawn = () => {
    const b = body.current!.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top - headerHeight * zoomNow.current, bottom: b.bottom };
  };
  /** The least zoom a resize of the canvas fits the drawing at again, as the last fit did; null
   *  once the view is zoomed or panned. */
  const refit = useRef<number | null>(null);
  /** Zooms to `to`; what is at (x, y) of the window, the middle of the view by default, stays
   *  there. A point off the drawing is taken to its nearest point on it, which stays in view. */
  const zoomTo = (to: number, x?: number, y?: number) => {
    refit.current = null;
    to = clamp(to, MIN_ZOOM, MAX_ZOOM);
    if (to === zoom) return;
    const view = scroller.current!.getBoundingClientRect(), b = body.current!.getBoundingClientRect(), d = drawn();
    x = clamp(x ?? view.left + view.width / 2, d.left, d.right);
    y = clamp(y ?? view.top + view.height / 2, d.top, d.bottom);
    setView({ zoom: to, pin: { u: (x - b.left) / zoom, v: (y - b.top) / zoom, x, y } });
  };
  /** Every participant in view where the zoom allows, the strip at the top. A refit (`keep`)
   *  keeps the part of the drawing under the strip there, and the selection in view. */
  const fit = (least = MIN_ZOOM, keep = false) => {
    refit.current = least;
    const view = scroller.current!.getBoundingClientRect();
    const under = keep ? Math.max(0, stripBottom(scroller.current!) - body.current!.getBoundingClientRect().top) / zoom : 0;
    const to = Math.min(1, Math.max(least, Math.floor((view.width / width) * 20) / 20));
    setView({ zoom: to, pin: { u: 0, v: under, x: view.left + Math.max(0, (view.width - width * to) / 2), y: view.top + headerHeight * to }, keep });
  };
  useLayoutEffect(() => {
    if (!pin) return;
    const b = body.current!.getBoundingClientRect();
    scrollOwn(scroller.current!, b.left + pin.u * zoom - pin.x, b.top + pin.v * zoom - pin.y);
    if (keep) reveal();
  }, [zoom, pin, keep]);
  // The title is centred over the part of the drawing in view, inside the drawing: on a canvas
  // narrower than the drawing it stays in view as it pans. Set on the drawn text, not drawn again.
  let titleHalf: number | undefined;
  useMeasured(scroller, (el) => {
    const text = title && el.querySelector<SVGTextElement>('.seq-header [data-seq-title] text');
    if (!text) return;
    titleHalf ??= text.getBBox().width / 2;
    const view = el.getBoundingClientRect();
    const lo = Math.max(x0, toDrawing(view.left, 0).x), hi = Math.min(x0 + layout.width, toDrawing(view.left + el.clientWidth, 0).x);
    const x = String(clamp((lo + hi) / 2, x0 + titleHalf, x0 + layout.width - titleHalf));
    if (text.getAttribute('x') !== x) text.setAttribute('x', x);
  }, [layout, zoom]);

  // The first view: all the participants, unless that takes them below a readable size. It is
  // fitted again as the canvas resizes (the source pane or the inspector shown or hidden).
  useLayoutEffect(() => fit(FIRST_ZOOM), []);
  const onResize = useEffectEvent(() => { if (refit.current !== null) fit(refit.current, true); });
  /** Taller or shorter: a selection that was in view, `was` px tall, stays in view. */
  const onHeight = useEffectEvent((was: number) => {
    const el = scroller.current!, band = selectedBand(el)?.getBoundingClientRect(), top = el.getBoundingClientRect().top;
    if (band && band.top >= top && band.bottom <= top + was) reveal();
  });
  useEffect(() => {
    // Wider or narrower, a fit, which is by width and keeps the drawing's top where it is.
    let { clientWidth: wide, clientHeight: tall } = scroller.current!;
    const resized = new ResizeObserver(() => {
      const el = scroller.current!;
      if (el.clientWidth !== wide) onResize();
      else if (el.clientHeight !== tall) onHeight(tall);
      ({ clientWidth: wide, clientHeight: tall } = el);
    });
    resized.observe(scroller.current!);
    return () => resized.disconnect();
  }, []);
  useImperativeHandle(ref, () => ({ fit, cancel: () => cancel.current?.() }));

  // A pan stops while KEEP px of the drawing are still in view, so that it is never lost. A scroll
  // the canvas did not make itself (a touch, a scrollbar, a key) is a pan, as the wheel's is.
  const onScroll = useEffectEvent(() => {
    const el = scroller.current!, view = el.getBoundingClientRect(), d = drawn();
    if (!scrolledOwn(el)) refit.current = null;
    /** How far to scroll back along one axis: the drawing spans `lo..hi`, the view `a..b`. */
    const back = (lo: number, hi: number, a: number, b: number) => Math.min(0, hi - a - KEEP) + Math.max(0, lo - b + KEEP);
    const dx = back(d.left, d.right, view.left, view.left + el.clientWidth), dy = back(d.top, d.bottom, view.top, view.top + el.clientHeight);
    if (dx || dy) scrollOwn(el, dx, dy);
  });

  // The wheel scrolls. With Ctrl or ⌘ it zooms about the pointer, in xyflow's steps, and so does a
  // pinch: a wheel event with Ctrl, or WebKit's gesture events (the desktop app on macOS).
  const pinched = useRef(1);
  const onWheel = useEffectEvent((e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) {
      refit.current = null; // a pan
      return;
    }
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
    el.addEventListener('scroll', onScroll, { passive: true, signal: off.signal });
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

  /** The row whose drawing is at a point of the window, which a drag up or down moves. */
  const grabAt = (x: number, y: number) => {
    const p = toDrawing(x, y);
    // The innermost: a frame's row comes before those of what it holds. A row selected (not an
    // `else` of it) is taken anywhere on its band.
    const drawn = layout.rows.findLast((r) => r.key !== DRAFT && onDrawn(r, p.x, p.y));
    if (drawn || !range.length || pickedSection !== undefined) return drawn ?? null;
    return layout.rows.findLast((r) => range.includes(r.key) && p.y >= r.y && p.y <= r.y + r.height) ?? null;
  };

  // A row is dragged up or down into another gap: with the rows selected with it, all they hold
  // lifted; a line shows the gap it would go into and a badge the frame that gap is in.
  const lift = (start: { clientY: number }, row: SeqRow) => {
    const rows = range.includes(row.key) ? range : [row.key];
    // A row lifted alone is selected: the inspector shows it.
    if (rows !== range) handlers.pick(row.type === 'group' ? pickedRange(row.group) : row.range, { item: row.key });
    const [first, last] = [rows[0], rows.at(-1)!];
    const items = layout.rows.filter((r) => rows.includes(r.key));
    const held = items.flatMap((r) => (r.type === 'group' ? flatItems(r.group.sections.flatMap((s) => s.items)) : []));
    const keys = new Set([...rows, ...held.map((it) => it.key)]);
    // Not into itself: no gap inside what moves (the one above it leaves it where it is).
    const open = (s: SeqSlot) => ('before' in s.at ? s.at.before === first || !keys.has(s.at.before) : !('endOf' in s.at) || !keys.has(s.at.endOf));
    let shown: Lift | null = null;
    const stop = track({
      move: (ev) => {
        const slot = slotNear(toDrawing(ev.clientX, ev.clientY).y, open);
        // How far the rows are lifted follows the pointer in CSS; drawn again only for another gap.
        scroller.current?.style.setProperty('--lift-dy', `${(ev.clientY - start.clientY) / zoomNow.current}px`);
        if (shown?.slot === slot) return;
        shown = { kind: 'lift', keys, slot };
        setGesture(shown);
      },
      up: () => {
        const slot = shown?.slot;
        stop();
        if (slot !== null && slot !== undefined) handlers.moveRows(first, last, layout.slots[slot].at);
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
    const slot = slotNear(p.y, (s) => s.y >= top && s.y <= c.bottom);
    return slot === null ? null : { column, slot };
  };

  /** The gap whose `+` the gutter shows for the pointer at a point of the window: the nearest
   *  one, when the pointer is in the gutter beside the rows. */
  const gutterAt = (x: number, y: number) => {
    const p = toDrawing(x, y), slots = layout.slots;
    const rows = slots.length && p.y >= slots[0].y - 16 && p.y <= slots[slots.length - 1].y + 16;
    return rows && p.x < x0 ? slotNear(p.y) : null;
  };

  // A press on a lifeline's dot draws a message, one on a handle of the selected message moves
  // that end. Any other drag pans, but one in a field, which selects its text. Touch scrolls by
  // itself.
  // What a press does, first match: in a field or the bar, its own; on a participant's head, it
  // drags the head along the strip; on a handle of the selected message, it drags that end; on a
  // lifeline's dot, it draws a message. On what a row draws (an arrow, a note, a frame's head
  // line...) or anywhere on the band of a row selected, a drag up or down moves the row. Any
  // other drag pans, and so does a sideways one from a row. Touch scrolls by itself.
  const pan = useRef<{ x: number; y: number; left: number; top: number; row: SeqRow | null } | null>(null);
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
    const row = e.button === 0 && !drafting && target.closest('.seq-body') ? grabAt(e.clientX, e.clientY) : null;
    pan.current = { x: e.clientX, y: e.clientY, left: scrollLeft, top: scrollTop, row };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = pan.current, el = e.currentTarget;
    if (!e.buttons && !gesture && e.pointerType !== 'touch') {
      const at = onOverlay(e) || (e.target as Element).closest('.seq-header') ? null : dotAt(e.clientX, e.clientY);
      if (at?.column !== dot?.column || at?.slot !== dot?.slot) setDot(at);
      // On its own `+`, the gutter keeps the gap it shows; none while a field is open.
      const gap = drafting || labeling !== null || naming ? null
        : (e.target as Element).closest('.seq-gutter') ? gutter : (e.target as Element).closest('.seq-body') ? gutterAt(e.clientX, e.clientY) : null;
      if (gap !== gutter) setGutter(gap);
      const grab = !at && !drafting && !!(e.target as Element).closest('.seq-body') && !!grabAt(e.clientX, e.clientY);
      if (grab !== grabbing) setGrabbing(grab);
    }
    if (!d || e.pointerType === 'touch' || e.buttons !== 1) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!dragged.current) {
      if (Math.hypot(dx, dy) < DRAG_START) return;
      dragged.current = true;
      if (d.row && Math.abs(dy) >= Math.abs(dx)) {
        pan.current = null;
        setDot(null);
        lift({ clientY: d.y }, d.row);
        return;
      }
      el.setPointerCapture(e.pointerId);
      el.classList.add('panning');
      refit.current = null;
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
    // On a message, a note of its own is no row.
    const note = data?.seqItem === undefined ? undefined : notes.get(data.seqItem)?.note;
    // A frame's head line (the whole frame), or one of its sections: its `else` line, the box of
    // an empty one.
    const section = sectionOf(data);
    if (row) handlers.pick(row.type === 'group' ? pickedRange(row.group, section) : row.range, { item: row.key, section }, e.shiftKey);
    else if (title && data?.type === 'title') handlers.pick(title.range, { item: title.key });
    else if (note) handlers.pick(note.range, { item: note.key });
    else if (!target.closest('.seq-add, .seq-gap')) handlers.pick(null);
  };

  // Tabbing onto a head selects its participant, as a click does.
  const onFocus = (e: FocusEvent) => {
    const c = columns.find((x) => x.p.id === participantAt(e));
    if (c && c.p.id !== pickedParticipant && c.p.id !== NEW_PARTICIPANT) handlers.pick(c.p.range, { participant: c.p.id });
  };

  // On a focused head the menu key (or Shift+F10) opens its menu; the arrow keys go to other heads
  // and the rows (actions.ts), and do not scroll the canvas.
  const onKeyDown = (e: KeyboardEvent) => {
    const id = participantAt(e);
    if (id === undefined || !(e.target as Element).matches('[data-participant]')) return;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = (e.target as Element).getBoundingClientRect();
      handlers.menu({ participant: id }, r.left, r.bottom + 4);
    } else if (e.key.startsWith('Arrow')) e.preventDefault();
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const participant = participantAt(e), data = itemAt(e), item = data?.seqItem;
    handlers.menu(participant !== undefined ? { participant } : item !== undefined ? { item, section: sectionOf(data) } : null, e.clientX, e.clientY);
  };

  const onDoubleClick = (e: MouseEvent) => {
    const id = participantAt(e);
    if (id !== undefined) {
      if (!onKindIcon(e)) handlers.rename(id);
      return;
    }
    const data = itemAt(e);
    if (!data || onOverlay(e)) return;
    if (data.type === 'title') handlers.context().app.editTitle();
    else if (data.type === 'group') handlers.editLabel(data.seqItem!, Number(data.section ?? 0));
    else if (hasLabel({ type: data.type ?? '' }) || data.type === 'note') handlers.editLabel(data.seqItem!);
  };

  /** The selected message, when it is one and alone. */
  /** The selected row, when it is alone; as a message or a group. */
  const alone = range.length > 1 ? undefined : layout.rows.find((r) => r.key === pickedItem);
  const picked = alone?.type === 'message' ? alone : undefined;
  const labeled = labeling === null ? undefined : layout.rows.find((r) => r.key === labeling);
  /** Every note drawn, by key: a row of its own or one on a message. */
  const notes = useMemo(() => new Map(layout.rows.flatMap((r): [string, NoteBox][] => (r.type === 'note' ? [[r.key, r.box]] : r.type === 'message' ? r.notes.map((n) => [n.note.key, n]) : []))), [layout]);
  /** The note whose text is typed over it. */
  const noted = labeling === null ? undefined : notes.get(labeling);
  const pickedGroup = alone?.type === 'group' ? alone : undefined;

  /** The band of the selected row in canvas `el`: an item's first band is its whole row, an
   *  `else`'s is its own, a note on a message is its box. */
  const selectedBand = (el: HTMLElement, key = drafting ? DRAFT : pickedItem) => {
    const section = !drafting && pickedSection ? `[data-section="${pickedSection}"]` : '';
    return key === null ? null : el.querySelector(`:is(.seq-row, .seq-note-hit)[data-seq-item="${CSS.escape(key)}"]${section}`);
  };

  // The selection scrolls into view (the source cursor moves it, a refit keeps it, the floating
  // inspector opens over it): its row (an `else`'s own band) below the participants' strip and
  // above the controls over the canvas' bottom, and sideways what it draws, left of a floating
  // inspector: a message's arrow and label, a note, a frame, a ref, a participant's head, the
  // lifeline a message is drafted to. Measured, so not on a zoom, which keeps what is under the
  // pointer in place.
  const reveal = useEffectEvent(() => {
    const el = scroller.current!, view = el.getBoundingClientRect();
    const key = drafting ? DRAFT : pickedItem;
    let dx = 0, dy = 0;
    const band = selectedBand(el, key)?.getBoundingClientRect();
    if (band) {
      const strip = stripBottom(el);
      // A message has its bar above it. Up only as far as the drawing's own top, never into the
      // blank above it: a row under a strip not stuck to the top is in view.
      const room = el.querySelector('.seq-bar') ? BAR_ROOM : 12;
      const controls = el.closest('.canvas')?.querySelectorAll('.canvas-chrome [data-canvas-control]') ?? [];
      const floor = Math.min(view.bottom, ...[...controls].map((c) => c.getBoundingClientRect().top)) - 12;
      if (band.top < strip + room - 12) dy = Math.min(0, Math.max(band.top - strip - room, drawn().top - view.top));
      else if (band.bottom > floor) dy = band.bottom - floor;
    }
    const row = layout.rows.find((r) => r.key === key);
    const message = row?.type === 'message' ? row : undefined;
    /** A message's label as drawn (not a draft's, typed in a field), in the window. */
    const label = message && !drafting && el.querySelector(`[data-message="${CSS.escape(message.key)}"] > text`)?.getBoundingClientRect();
    /** What it draws, from left to right in the drawing: an arrow, a box. */
    let drawnSpan: number[] | undefined;
    /** A frame's tab and the condition selected (its head line's, or its `else`'s), as drawn. */
    const condition = row?.type === 'group' && el.querySelector(`[data-condition="${CSS.escape(`${row.key}:${pickedSection ?? 0}`)}"]`)?.getBoundingClientRect();
    if (message) drawnSpan = [Math.min(message.x1, message.x2), Math.max(message.x1, message.x2) + (message.self ? SELF.width : 0)];
    else {
      const box = !key ? columns.find((c) => c.p.id === pickedParticipant)?.head
        : notes.get(key)?.rect ?? (row?.type === 'group' ? row.frame : row?.type === 'ref' ? row.rect : undefined);
      if (box) drawnSpan = [box.x, box.x + box.width];
    }
    let span = drawnSpan?.map(toWindowX);
    if (span && label) span = [Math.min(span[0], label.left), Math.max(span[1], label.right)];
    if (span) {
      // Left of a floating inspector, with less margin where it leaves little of the canvas.
      const inspector = covered && el.closest('.split')?.querySelector('.inspector.floating')?.getBoundingClientRect();
      const right = Math.min(view.left + el.clientWidth, inspector ? inspector.left : Infinity), keep = Math.min(KEEP, (right - view.left) / 4);
      const [a, b] = [view.left + keep, right - keep];
      let [lo, hi] = span;
      // Wider than the view: a message's label, or the end it goes to for a draft or one out of
      // view; a frame's tab and condition. Still wider: its start, when none of it is in view.
      if (hi - lo > b - a) {
        if (label) [lo, hi] = [label.left, label.right];
        else if (row?.type === 'group') [lo, hi] = [toWindowX(row.frame.x), condition ? condition.right : toWindowX(groupLabelX(row))];
        else if (message && (drafting || hi < a || lo > b)) [lo, hi] = [toWindowX(message.x2) - KEEP, toWindowX(message.x2) + KEEP];
      }
      if (hi - lo > b - a && (hi < a || lo > b)) hi = lo + b - a;
      if (hi - lo <= b - a) dx = lo < a ? lo - a : hi > b ? hi - b : 0;
    }
    if (dx || dy) scrollOwn(el, dx, dy);
  });
  useEffect(() => reveal(), [pickedItem, pickedSection, pickedParticipant, layout, drafting, covered]);

  // The keyboard follows the selection: onto the head of the participant selected (by a key, a
  // rename, a draft or a menu given up, a delete that selects the one beside), into the body once
  // a row is. Only while the keys are the canvas': the focus is on it, or nowhere.
  useLayoutEffect(() => {
    const el = scroller.current!, now = document.activeElement;
    if (!(now === document.body || (el.contains(now) && !isTyping(now)))) return;
    const head = pickedParticipant !== null && !naming && !drafting ? el.querySelector<SVGElement>(`[data-participant="${CSS.escape(pickedParticipant)}"]`) : null;
    if (head) {
      if (head !== now) {
        head.focus(); // scrolled into view
        scrollOwn(el, 0, 0);
      }
    } else if (pickedItem !== null && now?.closest('[data-participant]')) body.current!.focus({ preventScroll: true });
  }, [pickedParticipant, pickedItem, layout, naming, drafting]);

  const strip = columns.find((c) => !c.created)?.head ?? { y: 12, height: headerHeight - 22 };
  const end = Math.max(x0 + 24 - ADD.gap, ...columns.map((c) => c.head.x + c.head.width));
  const add = { x: end + ADD.gap + ADD.r, y: strip.y + strip.height / 2 };
  const onAddKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation(); // not the selected participant's Enter
    handlers.add(null);
  };

  /** The `+` in the gap before each head of the strip, shown under the pointer: a click inserts
   *  a participant there. The keyboard does it with Alt+Shift+←/→ from a head (actions.ts). */
  const gaps = () => {
    const heads = columns.filter((c) => !c.created);
    return heads.map((c, i) => {
      const prev = heads[i - 1]?.head, x = between(prev, c.head), y = strip.y + strip.height / 2;
      const w = (prev ? c.head.x - prev.x - prev.width : 2 * STRIP_END) - 2 * GAP_ADD.inset;
      const label = `Insert participant before ${c.p.label}`;
      return (
        <g key={c.p.id} className="seq-gap" role="button" aria-label={label} onClick={() => { if (!dragged.current) handlers.add(c.p.id); }}>
          <title>{label}</title>
          <rect className="seq-gap-hit" x={x - w / 2} y={strip.y - 4} width={w} height={strip.height + 8} />
          <rect className="seq-gap-line" x={x - 0.75} y={strip.y} width={1.5} height={strip.height} rx={0.75} />
          <circle cx={x} cy={y} r={GAP_ADD.r} />
          <path d={plus(x, y, 3)} />
        </g>
      );
    });
  };

  /** Where the dragged head would drop: between the heads either side of the place. */
  const dropBar = (d: Drag) => {
    if (d.to === d.from) return null;
    const others = columns.filter((c) => c.p.id !== d.id);
    const x = between(others[d.to - 1]?.head, others[d.to]?.head);
    return <rect className="seq-drop" x={x - 1.5} y={strip.y - 4} width={3} height={strip.height + 8} rx={1.5} />;
  };

  /** The field over the box of the participant being named (in the strip or in the body), which
   *  it covers. */
  const nameField = (c: SeqColumn | undefined, top: number) => {
    if (!c) return null;
    const w = Math.max(c.head.width * zoom, 132);
    const style = { left: (c.x - left) * zoom - w / 2, top: (c.head.y - top) * zoom, width: w, height: c.head.height * zoom };
    return <Field key={`${c.p.id}:${session}`} className="seq-name" style={style}><InlineName name={c.p.label} /></Field>;
  };
  const named = columns.find((c) => c.p.id === naming);

  /** Where a point of the drawing is in the sheet under the strip, for what is laid over it. */
  const over = (x: number, y: number) => ({ left: (x - left) * zoom, top: (y - headerHeight) * zoom });
  const accent = cssTokens('accent');

  /** Where the line across a gap goes: inside the frame the gap is in. */
  const across = (slot: SeqSlot) => {
    const f = layout.rows.find((r): r is GroupRow => r.type === 'group' && r.key === slot.frame);
    return f ? [f.frame.x + 8, f.frame.x + f.frame.width - 8] : [x0 + 8, x0 + layout.width - 8];
  };
  /** The line across the gap rows would be dropped into, or (`hint`) a row inserted at. */
  const insertLine = (slot: SeqSlot, hint = false) => {
    const [a, b] = across(slot);
    return (
      <g className={hint ? 'seq-insert hint' : 'seq-insert'}>
        <rect x={a} y={slot.y - 1} width={b - a} height={2} rx={1} />
        <circle cx={a} cy={slot.y} r={3} />
      </g>
    );
  };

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
    if (g.kind === 'lift') return g.slot === null ? null : insertLine(layout.slots[g.slot]);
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
          <path className="seq-new" d={plus(add.x, y, 4)} />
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

  /** Where a field over the label of message `r` goes: centred over its arrow, inside its row (not
   *  over the head of a frame right above it), or beside a message to itself from `selfX`. */
  const fieldAt = (r: MessageRow, selfX: number) => {
    const width = r.self ? 180 : Math.max(160, Math.min(360, (Math.abs(r.x2 - r.x1) - 16) * zoom));
    const at = r.self ? over(selfX, r.lineY + SELF.height / 2) : over((r.x1 + r.x2) / 2, r.lineY - 4);
    return r.self ? { left: at.left, top: at.top - 12, width } : { left: at.left - width / 2, top: Math.max(at.top - 24, over(0, r.y).top), width };
  };

  /** The field over the label of the message it is typed for. */
  const labelField = (r: MessageRow) => (
    <Field key={r.key} className="seq-field" style={fieldAt(r, r.label.x - 4)}>
      <NamingContext value={{ id: r.key, commit: handlers.commitLabel, cancel: handlers.cancelLabel }}>
        <InlineName name={r.m.label ?? ''} label="Label" placeholder="Label" breaks />
      </NamingContext>
    </Field>
  );

  /** The field over the label of a divider or a delay, which it covers: a pill like a divider's
   *  label, plain italics like a delay's. */
  const bandField = (r: SeqRow & { type: BandType }) => {
    const width = Math.min(360, Math.max(180, layout.width * zoom * 0.4));
    const at = over(x0 + layout.width / 2, r.y + r.height / 2);
    return (
      <Field key={r.key} className={`seq-field seq-band ${r.type}`} style={{ left: at.left - width / 2, top: at.top - 12, width }}>
        <NamingContext value={{ id: r.key, commit: handlers.commitLabel, cancel: handlers.cancelLabel }}>
          <InlineName name={r.label ?? ''} label={r.type === 'divider' ? 'Divider label' : 'Delay label'} placeholder={r.type === 'divider' ? 'Section title' : 'Time passes'} />
        </NamingContext>
      </Field>
    );
  };

  /** The field over a note, its text typed in, which it covers. */
  const noteField = (b: NoteBox) => {
    const at = over(b.rect.x, b.rect.y);
    const width = Math.max(b.rect.width * zoom, 180);
    return (
      <Field key={b.note.key} className="seq-field seq-note-field" style={{ left: at.left, top: at.top, width, minHeight: b.rect.height * zoom }}>
        <NamingContext value={{ id: b.note.key, commit: handlers.commitLabel, cancel: handlers.cancelLabel }}>
          <InlineName name={b.note.text} label="Note text" lines />
        </NamingContext>
      </Field>
    );
  };

  /** The field over a label of group `r`: beside its tab, under the kinds to pick from (its head
   *  line, `section` 0), or over an `else` line. */
  const groupField = (r: GroupRow, section: number) => {
    const f = r.frame, head = section === 0;
    const width = Math.max(200, Math.min(320, (f.width - 24) * zoom));
    const at = head ? over(r.group.kind === 'group' ? f.x + 4 : groupLabelX(r) - 4, f.y + GROUP.head / 2) : over(f.x + 8, r.sections[section - 1].y + GROUP.section / 2);
    const current = r.group.sections[section]?.label ?? '';
    /** A kind picked: the label typed so far goes with it. */
    const pick = (e: MouseEvent, kind: GroupKind) => {
      const typed = (e.currentTarget as Element).closest('.seq-group-field')?.querySelector('input')?.value ?? current;
      handlers.groupKind(r.key, kind, typed);
    };
    /** ↑/↓ in the head's field pick the kind before or after, the label typed so far going with it. */
    const onArrow = (e: KeyboardEvent) => {
      const by = head && ({ ArrowUp: -1, ArrowDown: 1 } as Record<string, number>)[e.key];
      if (!by || !(e.target instanceof HTMLInputElement)) return;
      e.preventDefault();
      const n = GROUP_KINDS.length;
      handlers.groupKind(r.key, GROUP_KINDS[(GROUP_KINDS.indexOf(r.group.kind) + by + n) % n], e.target.value);
    };
    return (
      <Field key={`${r.key}:${section}`} className={`seq-field seq-group-field${head ? ' head' : ''}`} style={{ left: at.left, top: at.top - 12, width }} onKeyDownCapture={onArrow}>
        {head && (
          <div className="seq-kinds" role="group" aria-label="Kind">
            {GROUP_KINDS.map((k) => (
              <button
                key={k} type="button" aria-pressed={r.group.kind === k}
                // The field keeps the keyboard: a click must not end the label being typed.
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => pick(e, k)}
              >{k}</button>
            ))}
          </div>
        )}
        <NamingContext value={{ id: r.key, commit: handlers.commitLabel, cancel: handlers.cancelLabel }}>
          <InlineName name={current} label={head ? 'Group label' : 'Else label'} placeholder={head ? 'Condition' : 'Otherwise'} selectAll={!labelFresh} />
        </NamingContext>
      </Field>
    );
  };

  /** What an empty section of a frame shows: where rows go. */
  const dropZones = (r: GroupRow) => r.empty.map(({ section, y }) => {
    const f = r.frame, x = f.x + 8, w = f.width - 16, h = GROUP.empty - 8;
    const text = w >= 170 ? 'Drop rows here or press M' : 'Drop rows here';
    return (
      <g key={`${r.key}:${section}`} className="seq-drop-zone" aria-hidden="true" data-seq-item={r.key} data-type="group" data-section={section}>
        <rect x={x} y={y + 4} width={w} height={h} rx={6} />
        <text x={x + w / 2} y={y + 4 + h / 2} textAnchor="middle" dominantBaseline="central">{text}</text>
      </g>
    );
  });

  // Drawn again with the layout only, not on every move of the pointer.
  const zones = useMemo(() => layout.rows.map((r) => r.type === 'group' && dropZones(r)), [layout.rows]);

  /** The `+ else` on the bottom edge of the frame of group `r`. */
  const plusElse = (r: GroupRow) => (
    <button
      type="button" className="seq-add-else" style={over(r.frame.x + 14, r.frame.y + r.frame.height)}
      title="Add an else section at the end" onClick={() => handlers.addElse(r.key)}
    >+ else</button>
  );

  /** The gutter's `+` at gap `i`: a click opens the menu of rows to insert there. */
  const gutterPlus = (i: number) => {
    const slot = layout.slots[i], x = left + GUTTER.width / 2 + PAD / 2, y = slot.y;
    const label = slot.scope ? `Insert here, inside ${slot.scope}` : 'Insert here';
    const open = (e: MouseEvent) => {
      const r = (e.currentTarget as Element).querySelector('circle')!.getBoundingClientRect();
      handlers.insertMenu(slot.at, r.right + 6, r.top - 6);
    };
    return (
      <g className="seq-gutter" role="button" aria-label={label} onClick={open}>
        <title>{label}</title>
        <rect className="seq-gutter-hit" x={left} y={y - 10} width={x0 - left} height={20} />
        <circle cx={x} cy={y} r={GUTTER.r} />
        <path d={plus(x, y, 3.5)} />
      </g>
    );
  };

  /** The field over the message drafted with the keyboard, for its label. */
  const draftField = (r: MessageRow) => (
    <Field className="seq-field seq-draft" style={fieldAt(r, r.x1 + SELF.width + 8)}>
      <DraftField handlers={handlers.draft} naming={drafting === 'naming'} />
    </Field>
  );

  /** The bar over the selected message, kept in the visible canvas (see InView). */
  const bar = (r: MessageRow) => {
    const at = over((r.x1 + r.x2) / 2 + (r.self ? SELF.width / 2 : 0), r.y);
    return (
      <InView {...at} height={r.height * zoom}>
        <MessageBar context={handlers.context()} />
      </InView>
    );
  };
  /** The gap whose `+` the gutter shows: not while a gesture, a draft or a field is under way. */
  const inserting = gutter !== null && !gesture && !drag && !drafting && !labeled && !noted && !naming && layout.slots[gutter] ? gutter : null;
  /** Where the badge naming the frame of a gap goes: under the dot a message is drawn from, below
   *  where a message to self would come back to it, or at the middle of the line rows would be
   *  dropped on, on its side away from the head of a frame right under it (`above`). */
  const scoped = (() => {
    if (gesture?.kind === 'connect') {
      const slot = layout.slots[gesture.slot];
      return { x: columns[gesture.column].x, y: slot.y + SELF.height + 4, slot, above: false };
    }
    const at = gesture?.kind === 'lift' ? gesture.slot : inserting;
    if (at === null || at === undefined) return null;
    const slot = layout.slots[at], [a, b] = across(slot), next = 'before' in slot.at ? slot.at.before : null;
    return { x: (a + b) / 2, y: slot.y, slot, above: layout.rows.some((r) => r.key === next && r.type === 'group') };
  })();
  const drafted = layout.rows.find((r): r is MessageRow => r.type === 'message' && r.key === DRAFT);
  const newColumn = drafting === 'naming' ? columns.find((c) => c.p.id === NEW_PARTICIPANT) : undefined;

  // SeqDrawing is memoised: not drawn again on a zoom, which only resizes it.
  const drawing = { layout, t: cssTokens, pickedItem: drafted ? DRAFT : pickedItem, pickedSection, pickedParticipant, tabStop };
  const lifted = gesture?.kind === 'lift' ? gesture.keys : null;
  const rangeSet = useMemo(() => new Set(range), [range]);
  return (
    <>
    <div
      className={`seq-canvas${drag ? ' dragging' : ''}${gesture && !lifted ? ' connecting' : ''}${lifted ? ' lifting' : grabbing ? ' can-grab' : ''}`}
      ref={scroller}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={onDoubleClick}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onRelease}
      onPointerLeave={() => { onRelease(); setDot(null); setGutter(null); }}
      onLostPointerCapture={(e) => e.currentTarget.classList.remove('panning')}
    >
      <div className="seq-sheet" style={{ width: width * zoom }}>
        <div className="seq-header">
          <svg width={width * zoom} height={headerHeight * zoom} viewBox={`${left} 0 ${width} ${headerHeight}`} aria-label="Participants">
            <SeqDrawing {...drawing} part="header" drag={drag} />
            {drag ? dropBar(drag) : !gesture && gaps()}
            <g className="seq-add" role="button" tabIndex={0} aria-label="Add participant" onClick={() => handlers.add(null)} onKeyDown={onAddKey}>
              <title>Add participant</title>
              <circle cx={add.x} cy={add.y} r={ADD.r} />
              <path d={plus(add.x, add.y, 4)} />
            </g>
          </svg>
          {nameField(named && !named.created ? named : undefined, 0)}
          {newColumn && <NamingContext value={handlers.draft.naming}>{nameField(newColumn, 0)}</NamingContext>}
        </div>
        <div className="seq-main">
          <svg className="seq-body" ref={body} tabIndex={-1} width={width * zoom} height={(height - headerHeight + PAD) * zoom} viewBox={`${left} ${headerHeight} ${width} ${height - headerHeight + PAD}`} aria-label="Sequence diagram">
            <SeqDrawing {...drawing} part="body" labeling={labeling} labelSection={labelSection} range={rangeSet} lifted={lifted} fresh={fresh} />
            {!gesture && zones}
            {gesture && preview(gesture)}
            {dot && !gesture && (
              <g className="seq-dot" transform={`translate(${columns[dot.column].x},${layout.slots[dot.slot].y})`}>
                <title>Drag to a lifeline to add a message here</title>
                <circle className="seq-dot-hit" r={9 / zoom} />
                <circle className="seq-dot-mark" r={4.5} />
              </g>
            )}
            {picked && !gesture && !labeled && handles(picked)}
            {inserting !== null && insertLine(layout.slots[inserting], true)}
            {inserting !== null && gutterPlus(inserting)}
          </svg>
          {nameField(named?.created ? named : undefined, headerHeight)}
          {labeled?.type === 'message' && labelField(labeled)}
          {isBand(labeled) && bandField(labeled)}
          {noted && noteField(noted)}
          {labeled?.type === 'group' && groupField(labeled, labelSection)}
          {pickedGroup && !gesture && !labeled && takesElse(pickedGroup.group) && plusElse(pickedGroup)}
          {drafted && draftField(drafted)}
          {/* Before the bar, which it may meet, and so under it. */}
          {scoped && <div className={scoped.above ? 'seq-scope above' : 'seq-scope'} style={over(scoped.x, scoped.y)}>{scoped.slot.scope ? `Inside ${scoped.slot.scope}` : 'Top level'}</div>}
          {picked && !gesture && !labeled && !drafted && bar(picked)}
        </div>
      </div>
    </div>
    {pillSlot && createPortal(
      <ZoomPill zoom={zoom} onZoom={(to) => zoomTo(to === 'reset' ? 1 : Math.round(zoom * (to === 'in' ? 125 : 80)) / 100)}>
        <Tip label="Fit view" side="top"><Toolbar.Button aria-label="Fit view" onClick={() => fit()}><FitIcon /></Toolbar.Button></Tip>
      </ZoomPill>,
      pillSlot,
    )}
    </>
  );
});


/** Where each canvas was left by its own last scroll (a fit, a zoom, the selection or a field
 *  brought into view, a pan held back), to tell the scrolls it did not make itself. */
const ownScroll = new WeakMap<HTMLElement, string>();
const scrolledAt = (el: HTMLElement) => `${el.scrollLeft},${el.scrollTop}`;
/** Scrolls canvas `el` by (dx, dy) itself (by nothing: takes where it is now as its own). */
function scrollOwn(el: HTMLElement, dx: number, dy: number) {
  if (dx || dy) el.scrollBy(dx, dy);
  ownScroll.set(el, scrolledAt(el));
}
/** Whether canvas `el` is where its own last scroll left it. */
const scrolledOwn = (el: HTMLElement) => ownScroll.get(el) === scrolledAt(el);

/** Gap between the bar and the row it acts on, in px. */
const BAR_GAP = 6;
/** Gap between a field and what floats from it (styles.css), in px. */
const FLOAT_GAP = 6;

/**
 * A floating bar centred over a row at `left`, `top` (px in the sheet under the strip) and
 * `height` px tall: above the row, under it where the strip or the top of the canvas leaves no
 * room, and shifted sideways to stay inside the visible canvas. Measured, so it follows a pan, a
 * zoom or a resize without drawing the canvas again.
 */
function InView({ left, top, height, children }: { left: number; top: number; height: number; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ dx: 0, above: true });
  useMeasured(inner, (el) => {
    const b = inner.current!;
    const view = el.getBoundingClientRect(), at = anchor.current!.getBoundingClientRect();
    const w = b.offsetWidth, natural = at.left - w / 2;
    const dx = slideInside(natural, w, view.left, view.left + el.clientWidth) - natural;
    const above = at.top - BAR_GAP - b.offsetHeight >= highest(el);
    setPlace((p) => (p.dx === dx && p.above === above ? p : { dx, above }));
  }, [left, top]);
  const y = place.above ? `calc(-100% - ${BAR_GAP}px)` : `${height + BAR_GAP}px`;
  return (
    <div ref={anchor} className="seq-over" style={{ left, top }}>
      <div ref={inner} className="seq-over-bar" style={{ transform: `translate(${place.dx}px, ${y})` }}>{children}</div>
    </div>
  );
}

/** The highest (px in the window) what is laid over the drawing of `canvas` goes: under the
 *  participants' strip, measured, as it is stuck to the top of the canvas only once the drawing's
 *  top is above it; inside the canvas. */
const highest = (canvas: HTMLElement) => Math.max(stripBottom(canvas), canvas.getBoundingClientRect().top) + CANVAS_MARGIN;

/** The bottom (px in the window) of the participants' strip of `canvas`. */
const stripBottom = (canvas: HTMLElement) => canvas.querySelector('.seq-header')!.getBoundingClientRect().bottom;

/** The canvas that scrolls what is laid over its drawing, `el`. Found from it: on the canvas'
 *  first render, its own ref is set only after the layout effects of what it holds. */
const canvasOf = (el: Element) => el.closest<HTMLElement>('.seq-canvas')!;

/** Runs `measure` with the canvas of `el` now, and again whenever that canvas scrolls or resizes
 *  or `el` resizes, until `deps` change. */
function useMeasured(el: RefObject<HTMLElement | null>, measure: (canvas: HTMLElement) => void, deps: unknown[]) {
  useLayoutEffect(() => {
    const view = canvasOf(el.current!), run = () => measure(view);
    run();
    const off = new AbortController(), resized = new ResizeObserver(run);
    view.addEventListener('scroll', run, { passive: true, signal: off.signal });
    resized.observe(view);
    resized.observe(el.current!);
    return () => { off.abort(); resized.disconnect(); };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * A field typed in over the drawing (a name over its head, a label, a note...), at `style` (px in
 * its sheet), with what floats from it (a group's kinds: beside it, clear of the rows above and
 * below, where the canvas has room for both; else above it, or under it where the participants'
 * strip leaves no room). Opened, the canvas scrolls it into view; then it slides sideways the least
 * to stay inside the visible canvas as the canvas pans, zooms or resizes.
 */
function Field({ className, style, onKeyDownCapture, children }: { className: string; style: CSSProperties; onKeyDownCapture?: (e: KeyboardEvent) => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  /** How far it is slid. */
  const dx = useRef(0);
  /** Its span in the window, what floats from it included, where it is unslid. */
  const span = () => {
    const boxes = [ref.current!, ...ref.current!.children].map((c) => c.getBoundingClientRect());
    return [Math.min(...boxes.map((b) => b.left)) - dx.current, Math.max(...boxes.map((b) => b.right)) - dx.current];
  };
  // Placed first: where what floats from it goes decides its span.
  useMeasured(ref, (el) => {
    const field = ref.current!, float = field.querySelector<HTMLElement>('.seq-kinds');
    if (float) {
      const beside = field.offsetWidth + FLOAT_GAP + float.offsetWidth <= el.clientWidth - 2 * CANVAS_MARGIN;
      float.toggleAttribute('data-beside', beside);
      float.toggleAttribute('data-below', !beside && field.getBoundingClientRect().top - FLOAT_GAP - float.offsetHeight < highest(el));
    }
    const view = el.getBoundingClientRect(), [lo, hi] = span();
    dx.current = slideInside(lo, hi - lo, view.left, view.left + el.clientWidth) - lo;
    field.style.translate = dx.current ? `${dx.current}px` : '';
  }, [style.left, style.top, style.width]);
  useLayoutEffect(() => {
    const el = canvasOf(ref.current!), view = el.getBoundingClientRect(), [lo, hi] = span();
    if (hi > view.right) scrollOwn(el, hi - view.right + 24, 0);
    else if (lo < view.left) scrollOwn(el, lo - view.left - 24, 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div ref={ref} className={className} style={style} onKeyDownCapture={onKeyDownCapture}>{children}</div>;
}

/** The label field of a message drafted with the keyboard. Its keys draft it (see DraftHandlers);
 *  Shift+Enter writes a line break as `\n`. It takes the keyboard back once the participant drafted
 *  with it is named. */
function DraftField({ handlers, naming }: { handlers: DraftHandlers; naming: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!naming) input.current?.focus(); }, [naming]);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Keys belong to the field: no shortcuts.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget, mod = e.metaKey || e.ctrlKey;
    const step = (end: 'from' | 'to', by: 1 | -1) => {
      e.preventDefault();
      handlers.step(end, by);
    };
    if (e.key === 'Enter' && e.shiftKey && !mod) {
      e.preventDefault();
      el.setRangeText('\\n', el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (handlers.commit(el.value, mod ? 'reply' : 'next')) el.value = '';
    } else if (e.key === 'Escape') {
      e.preventDefault();
      handlers.cancel();
    } else if (e.key === 'Tab') step('to', e.shiftKey ? -1 : 1);
    else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) step('from', e.key === 'ArrowLeft' ? -1 : 1);
  };
  return (
    <TextInput
      ref={input} className="uml-name-input" aria-label="New message label" placeholder="Label" spellCheck={false}
      onKeyDown={onKeyDown} onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

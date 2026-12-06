// Compare mode: a timeline of the diagram's versions at the bottom of the canvas, in place of the
// dock, and the comparison it pins drawn over the canvas. It opens pinned on the latest change; a
// click (or the arrow keys) pins a stop, compared with the one before it, and Shift extends that
// to a range. Hovering a stop previews what it changed. The line at the top of the canvas says
// what is compared and lists the changes. The document is never changed here, but by Restore,
// which leaves compare mode. Previous and Next (or N and Shift+N) step through the changes marked;
// holding Space peeks at the drawing without its marks.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { describe, GLYPH_CLASS, summarize, type ChangeLine, type ChangeTarget } from './changes';
import { CURRENT, comparer, stopsOf, type Comparison, type Drawing, type Pair, type Stop } from './compare';
import { Diagram } from './exportImage';
import type { Versions } from './host';
import type { Version } from './library';
import { exactly, when } from './LibraryPage';
import { GUTTER, SeqDrawing } from './SeqDrawing';
import { GROUP } from './seqLayout';
import { cssTokens, type Tokens } from './svgPaint';
import { errorMessage } from './textEdits';
import { useTheme } from './theme';
import { Tip } from './ui/Tooltip';
import { Changes } from './VersionsPanel';

interface Props {
  versions: Versions;
  /** The text as it is while comparing: it does not change meanwhile. */
  current: string;
  /** A version (by id) to pin, compared with the one before it, at each new `request`. */
  pin?: string;
  request: number;
  /** Whether the versions panel is open over it: the stops are read again when it closes. */
  panelOpen: boolean;
  /** Shown above the timeline (the workspace's toast). */
  toast: ReactNode;
  onRestore(version: Version, text: string): void;
  /** Opens the versions panel at its release form. */
  onRelease(): void;
  onClose(): void;
}

/** What is pinned, by stop id: one stop (`anchor` = `end`), compared with the stop before it, or
 *  the range between two. */
interface Pin {
  anchor: string;
  end: string;
}

const single = (id: string): Pin => ({ anchor: id, end: id });
const samePair = (a: Pair | null, b: Pair | null) => a?.before === b?.before && a?.after === b?.after;
/** A pair by the ids of its stops, which hold while versions are released or deleted. */
const pairKey = (stops: Stop[], p: Pair | null) => (p ? `${p.before === null ? '' : stops[p.before].id}>${stops[p.after].id}` : '');

/** `v2 → v3`, or `v1` for the first version alone. */
const pairName = (stops: Stop[], p: Pair) => (p.before === null ? stops[p.after].tag : `${stops[p.before].tag} → ${stops[p.after].tag}`);
const summaryOf = (c: Comparison | undefined) => (!c ? '' : c.diff ? summarize(c.diff.summary) : 'First version');

/** Whether a key pressed in `el` is typing (its keys are not compare mode's). */
const typing = (el: EventTarget | null) => el instanceof Element && !!el.closest('input, textarea, select, [contenteditable="true"]');

/** The kinds of change a comparison holds, for the dots under a stop: none when it is not made or
 *  has nothing before it; `none` alone when nothing changed. A move counts as a change. */
function kindsOf(c: Comparison | undefined): string[] {
  const s = c?.diff?.summary;
  if (!s) return [];
  const kinds = [s.added && 'added', s.removed && 'removed', (s.changed || s.moved) && 'changed'].filter((k): k is string => !!k);
  return kinds.length ? kinds : ['none'];
}

/** Which change of `changes` the `k`th line of `describe(diff)` is: the one with the same words,
 *  in the same order among those (a change may hold the same words twice). */
function targetOf(diff: Comparison['diff'] | undefined, changes: ChangeTarget[], k: number): number {
  if (!diff) return -1;
  const lines = describe(diff);
  const same = (l: ChangeLine) => (m: ChangeLine) => m.glyph === l.glyph && m.text === l.text;
  const nth = lines.slice(0, k).filter(same(lines[k])).length;
  return changes.flatMap((c, i) => c.lines.filter(same(lines[k])).map(() => i))[nth] ?? -1;
}

export function Timeline({ versions, current, pin, request, panelOpen, toast, onRestore, onRelease, onClose }: Props) {
  const [list, setList] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stops = useMemo(() => stopsOf(list ?? []), [list]);
  const cmp = useMemo(() => comparer(versions, current), [versions, current]);
  /** Bumped when a comparison is made, to draw it. */
  const [, setMade] = useState(0);
  const [pinned, setPinned] = useState<Pin | null>(null);
  /** The stop under the pointer: what it changed is previewed. */
  const [preview, setPreview] = useState<number | null>(null);
  const [clean, setClean] = useState(false);
  /** Space held: the drawing shows without its marks meanwhile. */
  const [peek, setPeek] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  // The stops, read again when the versions panel closes (a version released, edited or deleted).
  useEffect(() => {
    if (panelOpen) return;
    let live = true;
    versions.list().then((vs) => { if (live) setList(vs); }, (e) => { if (live) { setError(errorMessage(e)); setList((l) => l ?? []); } });
    return () => { live = false; };
  }, [versions, panelOpen]);

  // What is pinned: the version asked for, at each request; else what was pinned, while its stops
  // remain; else the latest change: the current text when it differs from the newest version,
  // else the newest version.
  const pinnedRef = useRef(pinned);
  pinnedRef.current = pinned;
  const applied = useRef<number | null>(null);
  useEffect(() => {
    if (!list) return;
    const ids = new Set(stops.map((s) => s.id));
    const asked = applied.current !== request;
    applied.current = request;
    if (asked && pin && ids.has(pin)) return setPinned(single(pin));
    const p = pinnedRef.current;
    if (!asked && p && ids.has(p.anchor) && ids.has(p.end)) return;
    const newest = stops.at(-2);
    if (!newest) return setPinned(null);
    let live = true;
    cmp.text(newest).then(
      (t) => { if (live) setPinned(single(t === current ? newest.id : CURRENT)); },
      () => { if (live) setPinned(single(CURRENT)); },
    );
    return () => { live = false; };
  }, [list, stops, request, pin, cmp, current]);

  const index = (id: string) => stops.findIndex((s) => s.id === id);
  /** Stop `a` compared with the one before it, or the range from `a` to `e`. */
  const pairOf = (a: number, e = a): Pair | null =>
    a < 0 || e < 0 ? null : a === e ? { before: a > 0 ? a - 1 : null, after: a } : { before: Math.min(a, e), after: Math.max(a, e) };
  const pinnedPair = pinned && pairOf(index(pinned.anchor), index(pinned.end));
  const previewPair = preview === null ? null : pairOf(preview);
  /** A preview that shows another pair than the pinned one. */
  const previewing = !!previewPair && !samePair(previewPair, pinnedPair);
  const shown = previewing ? previewPair : pinnedPair;
  const stopsOfPair = (p: Pair) => [p.before === null ? null : stops[p.before], stops[p.after]] as const;
  const comparison = shown ? cmp.get(...stopsOfPair(shown)) : undefined;

  // The comparison shown, made if it is not yet; a failure shows until the pair changes or Retry.
  const shownKey = pairKey(stops, shown);
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    setError(null);
    if (!shown || cmp.get(...stopsOfPair(shown))) return;
    let live = true;
    cmp.compare(...stopsOfPair(shown)).then(() => { if (live) setMade((n) => n + 1); }, (e) => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, [cmp, shownKey, stops, retries]); // eslint-disable-line react-hooks/exhaustive-deps

  // Every stop's change since the one before it, made ahead: hovering one then draws at once, and
  // the stops are named with their summary.
  useEffect(() => {
    if (!list) return;
    let live = true;
    void (async () => {
      for (let k = 0; k < stops.length && live; k++) {
        await cmp.compare(k ? stops[k - 1] : null, stops[k]).catch(() => undefined);
        if (live) setMade((n) => n + 1);
      }
    })();
    return () => { live = false; };
  }, [cmp, list, stops]);
  const stepSummary = (k: number) => summaryOf(cmp.get(k ? stops[k - 1] : null, stops[k]));

  const pinnedComparison = pinnedPair ? cmp.get(...stopsOfPair(pinnedPair)) : undefined;
  // Clean holds only while its toggle shows (the pinned comparison has marks): a preview of
  // another stop is never left without its marks and the toggle that hides them.
  const marking = !!comparison?.marked && !(clean && !!pinnedComparison?.marked);
  const drawing = comparison && (marking && !peek ? comparison.marked! : comparison.plain);

  // The change stepped to, in the comparison shown; `tick` highlights it again.
  const changes = comparison?.changes ?? [];
  const [step, setStep] = useState<{ key: string; at: number; tick: number } | null>(null);
  const at = step?.key === shownKey && changes.length ? Math.min(step.at, changes.length - 1) : null;
  const goTo = (to: number) => {
    if (!changes.length || to < 0) return;
    setClean(false);
    setStep((s) => ({ key: shownKey, at: to, tick: (s?.tick ?? 0) + 1 }));
  };
  const goBy = (by: 1 | -1) => goTo(at === null ? (by > 0 ? 0 : changes.length - 1) : (at + by + changes.length) % changes.length);

  // Escape leaves compare mode, wherever the keyboard is (not in a dialog or menu over it, which
  // keeps its keys). N and Shift+N step through the changes, but not while typing; Space, held
  // outside a text field and a button, peeks at the drawing without its marks.
  const keys = useRef({ onClose, goBy, marking });
  keys.current = { onClose, goBy, marking };
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        keys.current.onClose();
      } else if (e.key.toLowerCase() === 'n' && !typing(e.target)) {
        e.preventDefault();
        keys.current.goBy(e.shiftKey ? -1 : 1);
      } else if (e.key === ' ' && keys.current.marking && !typing(e.target) && !(e.target instanceof Element && e.target.closest('button'))) {
        e.preventDefault();
        setPeek(true);
      }
    };
    const onUp = (e: globalThis.KeyboardEvent) => { if (e.key === ' ') setPeek(false); };
    const onBlur = () => setPeek(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  /** The stop with the keyboard (the bar is one tab stop): the pinned end, else the current text. */
  const focus = pinned ? Math.max(0, index(pinned.end)) : stops.length - 1;
  const stopButton = (k: number) => bar.current?.querySelectorAll<HTMLElement>('.timeline-stop')[k];
  // The keyboard starts on the bar, once something is pinned; it follows what the keys pin.
  const started = useRef(false);
  useEffect(() => {
    if (!list || (list.length && !pinned)) return;
    const inBar = bar.current?.contains(document.activeElement);
    if (started.current && !inBar) return;
    started.current = true;
    stopButton(focus)?.focus();
  }, [list, pinned, focus]); // eslint-disable-line react-hooks/exhaustive-deps

  const pinAt = (k: number, extend: boolean) => {
    const id = stops[k].id;
    setPinned((p) => (extend && p ? { anchor: p.anchor, end: id } : single(id)));
  };
  const onBarKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: focus - 1, ArrowRight: focus + 1, Home: 0, End: stops.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    pinAt(Math.max(0, Math.min(stops.length - 1, to)), e.shiftKey);
  };

  const after = pinnedPair ? stops[pinnedPair.after] : null;
  const diff = comparison?.diff;
  const announce = pinnedPair && pinnedComparison ? `Comparing ${pairName(stops, pinnedPair)} · ${summaryOf(pinnedComparison)}` : '';
  const line = (
    <div className="compare-line" role="group" aria-label="Comparison" data-canvas-control>
      {error ? (
        <>
          <span className="compare-error">{error}</span>
          <button type="button" onClick={() => setRetries((n) => n + 1)}>Retry</button>
        </>
      ) : !list ? <span className="compare-what">Loading versions…</span>
        : list.length === 0 ? (
          <>
            <span className="compare-what">No versions yet: release one to compare with it later.</span>
            <button type="button" onClick={onRelease}>Release…</button>
          </>
        ) : shown && (
          <>
            {previewing && <span className="compare-preview">Preview</span>}
            <span className="compare-what">{pairName(stops, shown)}</span>
            <Changes diff={diff} onPick={comparison?.marked ? (k) => goTo(targetOf(diff, changes, k)) : undefined} />
            {diff?.diagram === 'kind_changed' && <span className="compare-note">{stops[shown.after].tag} is drawn as it is</span>}
          </>
        )}
      <span className="compare-actions">
        {comparison?.marked && !error && (
          <span className="compare-steps" role="group" aria-label="Changes on the canvas">
            <Tip label="Previous change" hint="Shift+N">
              <button type="button" aria-label="Previous change" disabled={!changes.length} onClick={() => goBy(-1)}>↑</button>
            </Tip>
            <span className="compare-count">{at === null ? '–' : at + 1} / {changes.length}</span>
            <Tip label="Next change" hint="N">
              <button type="button" aria-label="Next change" disabled={!changes.length} onClick={() => goBy(1)}>↓</button>
            </Tip>
          </span>
        )}
        {pinnedComparison?.marked && (
          <span className="compare-toggle" role="radiogroup" aria-label="Show" title="Hold Space to peek at Clean">
            <button type="button" role="radio" aria-checked={!clean} onClick={() => setClean(false)}>Changes</button>
            <button type="button" role="radio" aria-checked={clean} onClick={() => setClean(true)}>Clean</button>
          </span>
        )}
        {after?.version && (
          <Tip label={`Replace the current text with ${after.tag} (undoable)`}>
            <button type="button" onClick={() => void cmp.text(after).then((t) => onRestore(after.version!, t), (e) => setError(errorMessage(e)))}>
              Restore {after.tag}
            </button>
          </Tip>
        )}
        <Tip label="Leave compare mode" hint="Esc">
          <button type="button" className="primary" onClick={onClose}>Done</button>
        </Tip>
      </span>
    </div>
  );

  const fromTo = (k: number) => (!pinnedPair ? '' : pinnedPair.after === k ? ' to' : pinnedPair.before === k ? ' from' : '');
  const inPin = (k: number) => !!pinnedPair && k >= (pinnedPair.before ?? pinnedPair.after) && k <= pinnedPair.after;
  /** The track between two stops is coloured within the pinned pair. */
  const joins = (k: number) => {
    if (!pinnedPair || pinnedPair.before === null) return '';
    const { before, after: to } = pinnedPair;
    return `${before < k && k <= to ? ' join-left' : ''}${before <= k && k < to ? ' join-right' : ''}`;
  };
  const stopName = (s: Stop, k: number) => [s.version?.label ? `${s.tag}, ${s.version.label}` : s.tag, stepSummary(k)].filter(Boolean).join(': ');

  return (
    <>
      {drawing && <CompareCanvas drawing={drawing} focus={at !== null && marking && !peek ? { id: changes[at].id, tick: step!.tick } : null} />}
      <div className="compare-top">{line}</div>
      <div className="canvas-chrome">
        <div className="canvas-center">
          <div className="canvas-above">{toast}</div>
          <div className="timeline" ref={bar} data-canvas-control onPointerLeave={() => setPreview(null)}>
            <div className="timeline-track" role="toolbar" aria-label="Timeline" onKeyDown={onBarKey} onScroll={() => setPreview(null)}>
              {stops.map((s, k) => (
                <button
                  key={s.id} type="button" tabIndex={k === focus ? 0 : -1} aria-label={stopName(s, k)} aria-pressed={inPin(k)}
                  className={`timeline-stop${s.id === CURRENT ? ' current' : ''}${fromTo(k)}${joins(k)}`}
                  onPointerEnter={() => setPreview(k)} onClick={(e: MouseEvent) => pinAt(k, e.shiftKey)}
                >
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="timeline-tag">{s.tag}</span>
                  <span className="timeline-kinds" aria-hidden="true">
                    {k > 0 && kindsOf(cmp.get(stops[k - 1], s)).map((kind) => <span key={kind} className={kind} />)}
                  </span>
                </button>
              ))}
            </div>
            {pinnedPair && stops.length > 2 && <span className="timeline-hint">Shift-click for a range</span>}
            {/* What the hovered stop changed is in the compare line, which previews it. */}
            {preview !== null && stops[preview] && <StopTip stop={stops[preview]} anchor={stopButton(preview)} />}
          </div>
        </div>
      </div>
      <p className="visually-hidden" aria-live="polite">{announce}</p>
    </>
  );
}

/** A stop's tag, label and date, right above its button, inside the canvas. */
function StopTip({ stop, anchor }: { stop: Stop; anchor: HTMLElement | undefined }) {
  const el = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; bottom: number } | null>(null);
  useLayoutEffect(() => {
    const tip = el.current, timeline = tip?.offsetParent, canvas = tip?.closest('.canvas');
    if (!tip || !anchor || !timeline || !canvas) return;
    const box = timeline.getBoundingClientRect(), a = anchor.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    const width = tip.offsetWidth, centre = a.left + a.width / 2;
    const left = Math.min(Math.max(centre - width / 2, c.left + 8), c.right - 8 - width);
    setAt({ left: left - box.left, bottom: box.bottom - a.top + 6 });
  }, [anchor, stop]);
  const v = stop.version;
  return (
    <div className="timeline-tip" role="tooltip" ref={el} style={at ?? { visibility: 'hidden' }}>
      <div className="timeline-tip-title">
        <strong>{v ? stop.tag : 'Current text'}</strong>
        {v?.label && <span>{v.label}</span>}
      </div>
      <div className="timeline-tip-date">{v ? <span title={exactly(v.createdAt)}>{when(v.createdAt)}</span> : 'Not released'}</div>
    </div>
  );
}

/** Room around a comparison's drawing (the glyphs of changed rows are left of it). */
const PAD = 24;
/** The least zoom a comparison is fitted at: below it, it is panned. */
const MIN_FIT = 0.45;
/** How far (screen px) a press moves before it pans. */
const DRAG_START = 3;

/** The part of `canvas` not under the compare line nor the timeline, in client coordinates. */
function openArea(canvas: HTMLElement) {
  const b = canvas.getBoundingClientRect();
  const line = canvas.parentElement?.querySelector('.compare-line')?.getBoundingClientRect();
  const timeline = canvas.parentElement?.querySelector('.timeline')?.getBoundingClientRect();
  return { left: b.left, right: b.left + canvas.clientWidth, top: Math.max(b.top, line?.bottom ?? -Infinity), bottom: Math.min(b.top + canvas.clientHeight, timeline?.top ?? Infinity) };
}

/** The outline on the change stepped to: around its box (`rect`), or along its relation (`d`). */
interface Outline {
  tick: number;
  rect?: DOMRect;
  d?: string;
}

/** A comparison's drawing over the canvas: read only, at the zoom that fits its width (down to
 *  MIN_FIT, then panned), fitted again when the canvas resizes; dragged or scrolled to pan.
 *  Hovering a change says what it is. */
function CompareCanvas({ drawing, focus }: { drawing: Drawing; focus: { id: string; tick: number } | null }) {
  const el = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const tip = useRef<HTMLUListElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  /** The change under the pointer: its words, its shape's id, and where the pointer is (client). */
  const [hover, setHover] = useState<{ lines: ChangeLine[]; id?: string; x: number; y: number } | null>(null);
  const pan = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  const { theme } = useTheme();
  // Class drawings read the tint of their kinds as a number; everything else follows the theme
  // through CSS variables.
  const t = useMemo<Tokens>(() => {
    const tint = getComputedStyle(document.documentElement).getPropertyValue('--kind-tint').trim();
    return (name) => (name === 'kind-tint' ? tint : cssTokens(name));
  }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayoutEffect(() => {
    const box = el.current!;
    const measure = () => setRoom(box.clientWidth - 2 * 16);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  // What the pointer was over is gone once another drawing shows.
  useEffect(() => setHover(null), [drawing]);

  // The change stepped to, once per step: outlined for a moment, and scrolled into the part of the
  // canvas left open, unless it is there. Peeking at Clean and back neither scrolls nor replays it.
  const [outline, setOutline] = useState<Outline | null>(null);
  const handled = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = el.current!;
    if (!focus || handled.current === focus.tick) return;
    const shape = box.querySelector<SVGGraphicsElement>(`[data-change-id="${CSS.escape(focus.id)}"]`);
    if (!shape) return;
    handled.current = focus.tick;
    // A box or a package by its outline (not its badge), a relation along its path.
    const path = shape.querySelector<SVGPathElement>(':scope > path[data-relation]');
    const target = shape.querySelector<SVGGraphicsElement>('[data-outline]') ?? path ?? shape;
    setOutline(path ? { tick: focus.tick, d: path.getAttribute('d')! } : { tick: focus.tick, rect: target.getBBox() });
    const s = target.getBoundingClientRect(), b = openArea(box);
    if (s.top >= b.top && s.bottom <= b.bottom && s.left >= b.left && s.right <= b.right) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.scrollBy({
      left: s.left < b.left || s.right > b.right ? s.left + s.width / 2 - (b.left + b.right) / 2 : 0,
      top: s.top < b.top || s.bottom > b.bottom ? s.top + s.height / 2 - (b.top + b.bottom) / 2 : 0,
      behavior: smooth ? 'smooth' : 'instant',
    });
  }, [focus?.tick, drawing, room]); // eslint-disable-line react-hooks/exhaustive-deps

  // The words for a change: above the pointer (below it near the compare line), inside the part of
  // the canvas left open.
  useLayoutEffect(() => {
    const box = el.current, list = tip.current;
    if (!box || !list || !hover) return;
    const area = openArea(box), b = box.getBoundingClientRect();
    const w = list.offsetWidth, h = list.offsetHeight;
    const above = hover.y - 12 - h;
    const y = Math.max(area.top + 8, Math.min(above >= area.top + 8 ? above : hover.y + 18, area.bottom - 8 - h));
    const x = Math.max(area.left + 8, Math.min(hover.x - w / 2, area.right - 8 - w));
    list.style.left = `${x - b.left + box.scrollLeft}px`;
    list.style.top = `${y - b.top + box.scrollTop}px`;
  }, [hover]);

  const view = drawing.diagram === 'sequence'
    ? { x: drawing.layout.x0 - PAD - GUTTER, y: -PAD / 2, width: drawing.layout.width + 2 * PAD + GUTTER, height: drawing.layout.height + PAD }
    : drawing.view;
  const fit = room === null ? 1 : Math.min(1, Math.max(MIN_FIT, room / view.width));

  /** The words for the change under the pointer. On a sequence diagram: a participant's head,
   *  else the innermost changed row or `else` line there. On a class diagram: the innermost
   *  marked shape (a member, else its box; a relation, a package). */
  const changeAt = (e: PointerEvent): ChangeLine[] | undefined => {
    if (drawing.diagram === 'class') {
      const words = e.target instanceof Element && e.target.closest<SVGElement>('[data-words]')?.dataset.words;
      return words ? drawing.marks?.words.get(words) : undefined;
    }
    const m = svg.current?.getScreenCTM();
    if (!drawing.marks || !m) return;
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const { layout, marks } = drawing;
    const head = layout.columns.find((c) => x >= c.head.x && x <= c.head.x + c.head.width && y >= c.head.y && y <= c.head.y + c.head.height);
    if (head) return marks.participants.get(head.p.id)?.lines;
    const bands = layout.rows.flatMap((r) => {
      const mark = marks.rows.get(r.key);
      const own = { y: r.y, h: r.height, lines: mark?.lines };
      return r.type !== 'group' ? [own] : [own, ...r.sections.map((s, i) => ({ y: s.y, h: GROUP.section, lines: mark?.sections?.[i + 1]?.lines }))];
    });
    return bands.findLast((b) => y >= b.y && y < b.y + b.h && b.lines?.length)?.lines;
  };

  // Kept while hidden (Clean, Space held), so that it does not play again when shown again.
  const ring = outline && { className: 'change-focus', 'data-focus': focus?.id, visibility: focus?.tick === outline.tick ? undefined : 'hidden' };
  const focusRing = ring && (outline.d
    ? <path key={outline.tick} {...ring} d={outline.d} />
    : <rect key={outline.tick} {...ring} rx={6} x={outline.rect!.x - 4} y={outline.rect!.y - 4} width={outline.rect!.width + 8} height={outline.rect!.height + 8} />);
  const shown = [focus?.id, hover?.id];
  // Drawn again only when what it shows changes, not as the pointer moves over it. On the canvas's
  // colour, which its hollow arrowheads are filled with.
  const classDrawing = useMemo(
    () => drawing.diagram === 'class' && (
      <Diagram scene={drawing.scene} marks={drawing.marks} shown={shown} view={drawing.view} zoom={fit} background="light" t={t}>{focusRing}</Diagram>
    ),
    [drawing, t, fit, focus?.id, focus?.tick, hover?.id, outline], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    pan.current = { x: e.clientX, y: e.clientY, left: e.currentTarget.scrollLeft, top: e.currentTarget.scrollTop, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget, p = pan.current;
    if (p && e.buttons === 1 && e.pointerType !== 'touch') {
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      if (!p.moved && Math.hypot(dx, dy) < DRAG_START) return;
      if (!p.moved) {
        p.moved = true;
        box.setPointerCapture(e.pointerId);
        box.classList.add('panning');
        setHover(null);
      }
      box.scrollTo(p.left - dx, p.top - dy);
      return;
    }
    const lines = changeAt(e);
    const id = e.target instanceof Element ? e.target.closest<SVGElement>('[data-change-id]')?.dataset.changeId : undefined;
    setHover(lines?.length ? { lines, id, x: e.clientX, y: e.clientY } : null);
  };
  const onRelease = () => { pan.current = null; };

  return (
    <div
      className="compare-canvas" ref={el}
      onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onRelease}
      onPointerLeave={() => { onRelease(); setHover(null); }}
      onLostPointerCapture={(e) => e.currentTarget.classList.remove('panning')}
    >
      {room !== null && (drawing.diagram === 'sequence' ? (
        <svg ref={svg} width={view.width * fit} height={view.height * fit} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} aria-label="Comparison">
          <SeqDrawing layout={drawing.layout} t={t} part="all" marks={drawing.marks} />
          {focusRing}
        </svg>
      ) : drawing.diagram === 'class' && (
        <div className="compare-class" aria-label="Comparison">{classDrawing}</div>
      ))}
      {hover && (
        <ul className="compare-tip changes-list" ref={tip} aria-label="What changed">
          {hover.lines.map((l, k) => (
            <li key={k} className={`change change-${GLYPH_CLASS[l.glyph]}`}>
              <span className="change-glyph" aria-hidden="true">{l.glyph}</span>
              <span>{l.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

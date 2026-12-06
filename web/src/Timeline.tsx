// Compare mode: a timeline of the diagram's versions at the bottom of the canvas, in place of the
// dock, and the comparison it points at drawn over the canvas. Hovering a stop (or stepping to it
// with the arrow keys) previews what it changed since the stop before it; a click pins that, a
// Shift-click compares the range between two stops. The line above the timeline says what is
// compared. The document is never changed here, but by Restore, which leaves compare mode.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { GLYPH_CLASS, summarize, type ChangeLine } from './changes';
import { CURRENT, comparer, stopsOf, type Comparison, type Drawing, type Pair, type Stop } from './compare';
import { Diagram } from './exportImage';
import type { Versions } from './host';
import type { Version } from './library';
import { exactly, when } from './LibraryPage';
import { GUTTER, SeqDrawing } from './SeqDrawing';
import { cssTokens, type Tokens } from './svgPaint';
import { errorMessage } from './textEdits';
import { useTheme } from './theme';

interface Props {
  versions: Versions;
  /** The text as it is while comparing: it does not change meanwhile. */
  current: string;
  /** A version (by id) to pin, compared with the one before it. */
  pin?: string;
  /** Shown above the compare line (the workspace's toast). */
  toast: ReactNode;
  onRestore(version: Version, text: string): void;
  /** Opens the versions panel, at its release form or its list. */
  onShowVersions(release: boolean): void;
  onClose(): void;
}

/** What is pinned: one stop (`anchor` = `end`), compared with the stop before it, or the range
 *  between two. */
interface Pin {
  anchor: number;
  end: number;
}

const pairOf = ({ anchor, end }: Pin): Pair =>
  anchor === end ? { before: anchor > 0 ? anchor - 1 : null, after: anchor } : { before: Math.min(anchor, end), after: Math.max(anchor, end) };
const single = (k: number): Pin => ({ anchor: k, end: k });
const samePair = (a: Pair | null, b: Pair | null) => a?.before === b?.before && a?.after === b?.after;

/** `v2 → v3`, or `v1` for the first version alone. */
const pairName = (stops: Stop[], p: Pair) => (p.before === null ? stops[p.after].tag : `${stops[p.before].tag} → ${stops[p.after].tag}`);
const summaryOf = (c: Comparison | undefined) => (!c ? '' : c.diff ? summarize(c.diff.summary) : 'First version');

export function Timeline({ versions, current, pin, toast, onRestore, onShowVersions, onClose }: Props) {
  const [list, setList] = useState<Version[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stops = useMemo(() => stopsOf(list ?? []), [list]);
  const cmp = useMemo(() => comparer(versions, current), [versions, current]);
  /** Bumped when a comparison is made, to draw it. */
  const [, setMade] = useState(0);
  const [pinned, setPinned] = useState<Pin | null>(null);
  /** The stop under the pointer or reached with the arrow keys: what it changed is previewed. */
  const [preview, setPreview] = useState<number | null>(null);
  /** The stop with the keyboard (the bar is one tab stop). */
  const [focus, setFocus] = useState(0);
  const [clean, setClean] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    versions.list().then((vs) => {
      if (!live) return;
      setList(vs);
      const k = pin ? vs.findIndex((v) => v.id === pin) : -1;
      if (k >= 0) setPinned(single(k));
      setFocus(k >= 0 ? k : vs.length);
    }, (e) => { if (live) { setError(errorMessage(e)); setList([]); } });
    return () => { live = false; };
  }, [versions, pin]);

  const compare = (p: Pair) => {
    const before = p.before === null ? null : stops[p.before];
    const made = cmp.get(before, stops[p.after]);
    if (!made) cmp.compare(before, stops[p.after]).then(() => setMade((n) => n + 1), (e) => setError(errorMessage(e)));
    return made;
  };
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

  const pinnedPair = pinned && pairOf(pinned);
  const shown = preview !== null ? pairOf(single(preview)) : pinnedPair;
  const comparison = shown && list ? compare(shown) : undefined;
  const drawing = comparison && (clean ? comparison.plain : comparison.marked ?? comparison.plain);

  // Escape leaves compare mode, wherever the keyboard is (not in a dialog over it, which keeps its keys).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The keyboard starts on the bar, at the pinned stop or the current text.
  const placed = list !== null;
  useEffect(() => {
    if (placed) bar.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  }, [placed]);

  const stopButton = (k: number) => bar.current?.querySelectorAll<HTMLElement>('.timeline-stop')[k];
  const goTo = (k: number, extend: boolean) => {
    k = Math.max(0, Math.min(stops.length - 1, k));
    setFocus(k);
    stopButton(k)?.focus();
    if (extend) {
      setPinned((p) => ({ anchor: p?.anchor ?? focus, end: k }));
      setPreview(null);
    } else {
      setPreview(k);
    }
  };
  const onBarKey = (e: KeyboardEvent) => {
    const to = { ArrowLeft: focus - 1, ArrowRight: focus + 1, Home: 0, End: stops.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    goTo(to, e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'));
  };
  const onStopClick = (k: number, e: MouseEvent) => {
    setFocus(k);
    setPinned((p) => (e.shiftKey && p ? { anchor: p.anchor, end: k } : single(k)));
    if (e.shiftKey) setPreview(null);
  };

  const after = shown ? stops[shown.after] : null;
  const diff = comparison?.diff;
  const say = shown && comparison
    ? `${pairName(stops, shown)} · ${diff?.diagram === 'kind_changed' ? `the diagram type changed from ${diff.before} to ${diff.after}` : summaryOf(comparison)}`
    : null;
  const line = (
    <div className="compare-line" role="group" aria-label="Comparison" data-canvas-control>
      {error ? <span className="compare-error">{error}</span>
        : !list ? <span className="compare-what">Loading versions…</span>
        : list.length === 0 ? (
          <>
            <span className="compare-what">No versions yet: release one to compare with it later.</span>
            <button type="button" onClick={() => onShowVersions(true)}>Release…</button>
          </>
        ) : !shown ? <span className="compare-what">Hover a version to see what it changed · click to pin · Shift-click for a range</span>
        : (
          <>
            <span className="compare-what">{say ?? `${pairName(stops, shown)} · …`}</span>
            {comparison?.marked && (
              <span className="compare-toggle" role="radiogroup" aria-label="Show">
                <button type="button" role="radio" aria-checked={!clean} onClick={() => setClean(false)}>Changes</button>
                <button type="button" role="radio" aria-checked={clean} onClick={() => setClean(true)}>Clean</button>
              </span>
            )}
            {comparison && !comparison.marked && diff?.diagram === 'class' && (
              <button type="button" className="compare-link" onClick={() => onShowVersions(false)}>Changes are listed in Versions</button>
            )}
            {comparison && diff?.diagram === 'kind_changed' && <span className="compare-note">{after!.tag} is drawn as it is</span>}
            {after?.version && (
              <button
                type="button" title={`Replace the current text with ${after.tag} (undoable)`}
                onClick={() => void cmp.text(after).then((t) => onRestore(after.version!, t), (e) => setError(errorMessage(e)))}
              >
                Restore {after.tag}
              </button>
            )}
          </>
        )}
      <button type="button" className="primary" title="Leave compare mode (Esc)" onClick={onClose}>Done</button>
    </div>
  );

  /** Where the tooltip of a stop goes: above its button, clear of the compare line. */
  const [tip, setTip] = useState<{ k: number; left: number; bottom: number } | null>(null);
  const above = useRef<HTMLDivElement>(null);
  const showTip = (k: number | null) => {
    const b = k === null ? null : stopButton(k), box = bar.current?.getBoundingClientRect();
    const top = above.current?.getBoundingClientRect().top ?? box?.top ?? 0;
    setTip(b && box ? { k: k!, left: b.getBoundingClientRect().left + b.offsetWidth / 2 - box.left, bottom: box.bottom - top + 8 } : null);
  };
  useEffect(() => showTip(preview), [preview]); // eslint-disable-line react-hooks/exhaustive-deps

  const inPin = (k: number) => !!pinnedPair && k >= (pinnedPair.before ?? pinnedPair.after) && k <= pinnedPair.after;
  /** The track between two stops is coloured within the pinned pair. */
  const joins = (k: number) => {
    if (!pinnedPair || pinnedPair.before === null) return '';
    const { before, after } = pinnedPair;
    return `${before < k && k <= after ? ' join-left' : ''}${before <= k && k < after ? ' join-right' : ''}`;
  };
  const stopName = (s: Stop, k: number) => [s.version?.label ? `${s.tag}, ${s.version.label}` : s.tag, stepSummary(k)].filter(Boolean).join(': ');

  return (
    <>
      {drawing && <CompareCanvas key={`${shown!.before}>${shown!.after}:${clean}`} drawing={drawing} />}
      <div className="canvas-chrome">
        <div className="canvas-center">
          <div className="canvas-above" ref={above}>
            {toast}
            {line}
          </div>
          <div className="timeline" ref={bar} data-canvas-control onPointerLeave={() => setPreview(null)}>
            <div
              className="timeline-track" role="toolbar" aria-label="Timeline" onKeyDown={onBarKey}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPreview(null); }}
              onScroll={() => setTip(null)}
            >
              {stops.map((s, k) => (
                <button
                  key={s.id} type="button" tabIndex={k === focus ? 0 : -1} aria-label={stopName(s, k)} aria-pressed={inPin(k)}
                  className={`timeline-stop${s.id === CURRENT ? ' current' : ''}${pinnedPair?.after === k ? ' to' : ''}${pinnedPair?.before === k ? ' from' : ''}${joins(k)}`}
                  onPointerEnter={() => setPreview(k)} onClick={(e) => onStopClick(k, e)}
                >
                  <span className="timeline-dot" aria-hidden="true" />
                  <span className="timeline-tag">{s.tag}</span>
                </button>
              ))}
            </div>
            {tip && stops[tip.k] && <StopTip stop={stops[tip.k]} summary={stepSummary(tip.k)} at={tip} />}
          </div>
        </div>
      </div>
      <p className="visually-hidden" aria-live="polite">{pinnedPair && samePair(shown, pinnedPair) && say ? `Comparing ${say}` : ''}</p>
    </>
  );
}

function StopTip({ stop, summary, at }: { stop: Stop; summary: string; at: { left: number; bottom: number } }) {
  const v = stop.version;
  return (
    <div className="timeline-tip" role="tooltip" style={{ left: at.left, bottom: at.bottom }}>
      <div className="timeline-tip-title">
        <strong>{v ? stop.tag : 'Current text'}</strong>
        {v?.label && <span>{v.label}</span>}
      </div>
      {v && <div className="timeline-tip-date" title={exactly(v.createdAt)}>{when(v.createdAt)}</div>}
      {summary && <div className="timeline-tip-summary">{v ? summary : `Since the newest version: ${summary}`}</div>}
    </div>
  );
}

/** Room around a comparison's drawing (the glyphs of changed rows are left of it). */
const PAD = 24;

/** A comparison's drawing over the canvas: read only, scrolled, at the zoom that fits its width
 *  (not below three quarters). Hovering a change says what it is. */
function CompareCanvas({ drawing }: { drawing: Drawing }) {
  const el = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [fit, setFit] = useState<number | null>(null);
  const [hover, setHover] = useState<{ lines: ChangeLine[]; x: number; y: number } | null>(null);
  const { theme } = useTheme();
  // Class drawings read the tint of their kinds as a number; everything else follows the theme
  // through CSS variables.
  const t = useMemo<Tokens>(() => {
    const tint = getComputedStyle(document.documentElement).getPropertyValue('--kind-tint').trim();
    return (name) => (name === 'kind-tint' ? tint : cssTokens(name));
  }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps

  const view = drawing.diagram === 'sequence'
    ? { x: drawing.layout.x0 - PAD - GUTTER, y: -PAD / 2, width: drawing.layout.width + 2 * PAD + GUTTER, height: drawing.layout.height + PAD }
    : null;
  useEffect(() => {
    const width = el.current!.clientWidth;
    setFit(view ? Math.min(1, Math.max(0.75, width / view.width)) : 1);
  }, [view?.width]); // eslint-disable-line react-hooks/exhaustive-deps

  const onMove = (e: PointerEvent) => {
    if (drawing.diagram !== 'sequence' || !drawing.marks) return;
    const m = svg.current?.getScreenCTM();
    if (!m) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const { layout, marks } = drawing;
    const head = layout.columns.find((c) => p.x >= c.head.x && p.x <= c.head.x + c.head.width && p.y >= c.head.y && p.y <= c.head.y + c.head.height);
    // Frames come before what they hold: the last row under the pointer is the innermost.
    const row = layout.rows.findLast((r) => p.y >= r.y && p.y < r.y + r.height && marks.rows.get(r.key)?.lines.length);
    const lines = head ? marks.participants.get(head.p.id)?.lines : row && marks.rows.get(row.key)?.lines;
    const box = el.current!.getBoundingClientRect();
    setHover(lines?.length ? { lines, x: e.clientX - box.left + el.current!.scrollLeft, y: e.clientY - box.top + el.current!.scrollTop } : null);
  };

  return (
    <div className="compare-canvas" ref={el} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      {fit !== null && (view && drawing.diagram === 'sequence' ? (
        <svg ref={svg} width={view.width * fit} height={view.height * fit} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} aria-label="Comparison">
          <SeqDrawing layout={drawing.layout} t={t} part="all" marks={drawing.marks} />
        </svg>
      ) : drawing.diagram === 'class' && (
        <div className="compare-class" aria-label="Comparison">
          <Diagram scene={drawing.scene} background="transparent" t={t} />
        </div>
      ))}
      {hover && (
        <ul className="compare-tip changes-list" style={{ left: hover.x + 12, top: hover.y + 14 }} aria-label="What changed">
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

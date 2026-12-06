// A miniature of a diagram for the library: its classes, notes, package frames and relations, laid
// out as the canvas lays them out (saved positions, ELK for the rest), drawn as one small SVG. A
// sequence diagram is drawn as on its canvas, from the top.
import { memo, useEffect, useState, type CSSProperties, type RefObject } from 'react';
import * as core from './core';
import { COMP_PAD, FONTS, LINE_H, compartmentHeight, elementSize, headerHeight, moreText, packageFrames, shownCompartments, tabRect, textWidth, type Rect } from './geometry';
import { kindColor } from './icons';
import { elkLayout } from './layout';
import type { ElementKind, Element as UmlElement } from './model';
import { SeqDrawing } from './SeqDrawing';
import { layoutSequence, type SeqLayout } from './seqLayout';
import { cssTokens } from './svgPaint';

interface Box extends Rect {
  name: string;
  kind: ElementKind;
  /** Height of the header (0 for notes). */
  head: number;
  /** Lengths in px of the member lines, per compartment. */
  members: number[][];
}

export interface Preview {
  boxes: Box[];
  frames: { rect: Rect; tab: Rect }[];
  lines: { x1: number; y1: number; x2: number; y2: number; dashed: boolean }[];
  view: Rect;
  /** A sequence diagram's drawing, instead of boxes, frames and lines. */
  sequence?: SeqLayout;
  /** Classes, interfaces, enums…: everything but notes. A sequence diagram's participants. */
  count: number;
  errors: number;
}

/** Where the segment from the centre of `r` towards `p` leaves `r`. */
function exit(r: Rect, px: number, py: number): [number, number] {
  const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
  const dx = px - cx, dy = py - cy;
  if (!dx && !dy) return [cx, cy];
  const t = Math.min(dx ? r.width / 2 / Math.abs(dx) : Infinity, dy ? r.height / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * t, cy + dy * t];
}

/** Text widths of the member lines drawn in each compartment, the "more" line included. */
function shownMemberWidths(el: UmlElement): number[][] {
  const { lists, more } = shownCompartments(el);
  const widths = lists.map((ms) => ms.map((m) => textWidth(m.text, FONTS.member)));
  if (more) widths[widths.length - 1].push(textWidth(moreText(more), FONTS.member));
  return widths;
}

async function build(text: string): Promise<Preview> {
  await core.loadCore();
  const model = core.parse(text);
  const errors = model.diagnostics.filter((d) => d.severity === 'error').length;
  if (model.diagram === 'sequence') {
    const all = layoutSequence(model);
    // The top of a long diagram, at a size its participants stay readable at; what starts below
    // the view is not drawn (nor kept).
    const view = { x: all.x0 - 12, y: -12, width: all.width + 24, height: Math.min(all.height + 24, (all.width + 24) * 0.75) };
    const shown = <T extends { y: number } | { y1: number }>(r: T) => ('y' in r ? r.y : r.y1) < view.y + view.height;
    const sequence = { ...all, rows: all.rows.filter(shown), bars: all.bars.filter(shown) };
    return { boxes: [], frames: [], lines: [], view, sequence, count: model.participants.length, errors };
  }
  const count = model.elements.filter((e) => e.kind !== 'note').length;
  const positions = new Map(model.elements.flatMap((e) => (e.position ? [[e.id, e.position] as const] : [])));
  if (positions.size < model.elements.length) {
    const laid = await elkLayout(model);
    for (const e of model.elements) if (!positions.has(e.id)) positions.set(e.id, laid.get(e.id) ?? [0, 0]);
  }
  const rects = new Map<string, Rect>();
  const boxes: Box[] = model.elements.map((e) => {
    const [x, y] = positions.get(e.id)!;
    const rect = { x, y, ...elementSize(e) };
    rects.set(e.id, rect);
    const note = e.kind === 'note';
    const members = note
      ? [(e.text ?? '').split('\n').map((l) => textWidth(l, FONTS.note))]
      : shownMemberWidths(e);
    return { ...rect, name: e.name, kind: e.kind, head: note ? 0 : headerHeight(e), members };
  });
  const frames = packageFrames(model.packages, model.elements, rects).map((f) => ({ rect: f.rect, tab: tabRect(f) }));
  const lines = model.relations.flatMap((r) => {
    const a = rects.get(r.from), b = rects.get(r.to);
    if (r.hidden || !a || !b || a === b) return [];
    const [x1, y1] = exit(a, b.x + b.width / 2, b.y + b.height / 2);
    const [x2, y2] = exit(b, a.x + a.width / 2, a.y + a.height / 2);
    return [{ x1, y1, x2, y2, dashed: r.dashed }];
  });
  const all = [...rects.values(), ...frames.map((f) => f.rect)];
  const pad = 24;
  const x = Math.min(...all.map((r) => r.x)) - pad;
  const y = Math.min(...all.map((r) => r.y)) - pad;
  const view = all.length
    ? { x, y, width: Math.max(...all.map((r) => r.x + r.width)) + pad - x, height: Math.max(...all.map((r) => r.y + r.height)) + pad - y }
    : { x: 0, y: 0, width: 1, height: 1 };
  return { boxes, frames, lines, view, count, errors };
}

// One layout at a time. The latest preview of each diagram is kept, so coming back to the library
// draws nothing again unless the diagram changed.
interface Drawing {
  text: string;
  preview: Promise<Preview | null>;
  /** Set once the preview is drawn. */
  done?: Preview | null;
}
const cache = new Map<string, Drawing>();
let queue: Promise<unknown> = Promise.resolve();
function previewOf(path: string, text: string): Promise<Preview | null> {
  const hit = cache.get(path);
  if (hit?.text === text) return hit.preview;
  const drawing: Drawing = { text, preview: queue.then(() => build(text)).catch(() => null).then((p) => { drawing.done = p; return p; }) };
  queue = drawing.preview;
  cache.set(path, drawing);
  return drawing.preview;
}
/** The preview of `text` if it is already drawn, so a card shows it from its first render (and
 *  keeps its height, which the library's scroll restoration relies on). */
function drawn(path: string, text: string | null): { text: string; p: Preview | null } | null {
  const hit = cache.get(path);
  return hit?.text === text && hit.done !== undefined ? { text, p: hit.done } : null;
}

/** Whether `ref`'s element has come near the viewport (once true, stays true). */
export function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) setSeen(true); }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/** The preview of a diagram, drawn once `ref`'s element scrolls near the viewport: undefined
 *  until then, null when there is none (text too large to load, or not a diagram). */
export function usePreview(path: string, text: string | null, ref: RefObject<Element | null>): Preview | null | undefined {
  const seen = useSeen(ref);
  const [preview, setPreview] = useState<{ text: string; p: Preview | null } | null>(() => drawn(path, text));
  useEffect(() => {
    if (text === null || !seen) return;
    let live = true;
    previewOf(path, text).then((p) => { if (live) setPreview({ text, p }); });
    return () => { live = false; };
  }, [path, text, seen]);
  if (text === null) return null;
  return preview?.text === text ? preview.p : undefined;
}

export const Thumbnail = memo(function Thumbnail({ preview }: { preview: Preview | null | undefined }) {
  if (preview === undefined) return <div className="thumb" aria-hidden="true" />;
  if (preview?.sequence?.columns.length) {
    const { view, sequence } = preview;
    return (
      <div className="thumb" aria-hidden="true">
        <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} preserveAspectRatio="xMidYMin meet">
          <SeqDrawing layout={sequence} t={cssTokens} part="all" />
        </svg>
      </div>
    );
  }
  if (!preview || !preview.boxes.length) {
    const why = !preview ? 'No preview' : preview.errors ? 'Fix the errors to see a preview' : 'Empty diagram';
    return <div className="thumb thumb-empty" aria-hidden="true">{why}</div>;
  }
  const { view } = preview;
  return (
    <div className="thumb" aria-hidden="true">
      <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} preserveAspectRatio="xMidYMid meet">
        {preview.frames.map((f, i) => (
          <g key={`f${i}`} className="thumb-frame">
            <rect x={f.rect.x} y={f.rect.y} width={f.rect.width} height={f.rect.height} rx="10" vectorEffect="non-scaling-stroke" />
            <rect x={f.tab.x} y={f.tab.y} width={Math.min(f.rect.width - 12, f.tab.width)} height={f.tab.height} rx="6" vectorEffect="non-scaling-stroke" />
          </g>
        ))}
        {preview.lines.map((l, i) => (
          <line key={`l${i}`} className="thumb-line" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} strokeDasharray={l.dashed ? '6 5' : undefined} vectorEffect="non-scaling-stroke" />
        ))}
        {preview.boxes.map((b, i) => {
          const note = b.kind === 'note';
          // Notes pad their text by 8px; compartments start with their divider and padding.
          let y = b.y + (note ? 8 - 1 - COMP_PAD : b.head + 1);
          return (
            <g key={`b${i}`} className={note ? 'thumb-note' : 'thumb-box'} style={{ '--kind': kindColor(b.kind) } as CSSProperties}>
              <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="6" vectorEffect="non-scaling-stroke" />
              {!note && <path className="thumb-head" d={`M${b.x},${b.y + b.head}V${b.y + 6}a6,6 0 0 1 6,-6H${b.x + b.width - 6}a6,6 0 0 1 6,6V${b.y + b.head}z`} />}
              {!note && <text x={b.x + b.width / 2} y={b.y + b.head / 2 + 6}>{b.name}</text>}
              {b.members.map((ms, c) => {
                const bars = ms.map((w, j) => (
                  <rect key={j} className="thumb-member" x={b.x + 10} y={y + 1 + COMP_PAD + j * LINE_H + 6} width={Math.min(w, b.width - 20)} height="5" rx="2.5" />
                ));
                y += note ? 0 : compartmentHeight(ms.length);
                return <g key={c}>{bars}</g>;
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
});

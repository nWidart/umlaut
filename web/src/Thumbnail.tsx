// A miniature of a diagram for the library: its classes, notes, package frames and relations, laid
// out as the canvas lays them out (saved positions, ELK for the rest), drawn as one small SVG.
import { memo, useEffect, useState, type RefObject } from 'react';
import * as core from './core';
import { CHAR_W, HEADER_H, LINE_H, compartments, elementSize, packageFrames, tabRect, type Rect } from './geometry';
import { elkLayout } from './layout';
import type { ElementKind } from './model';

interface Box extends Rect {
  name: string;
  kind: ElementKind;
  /** Lengths in px of the member lines, per compartment. */
  members: number[][];
}

export interface Preview {
  boxes: Box[];
  frames: { rect: Rect; tab: Rect }[];
  lines: { x1: number; y1: number; x2: number; y2: number; dashed: boolean }[];
  view: Rect;
  /** Classes, interfaces, enums…: everything but notes. */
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

async function build(text: string): Promise<Preview> {
  await core.loadCore();
  const model = core.parse(text);
  const count = model.elements.filter((e) => e.kind !== 'note').length;
  const errors = model.diagnostics.filter((d) => d.severity === 'error').length;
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
    const members = e.kind === 'note'
      ? [(e.text ?? '').split('\n').map((l) => l.length * CHAR_W)]
      : compartments(e).map((ms) => ms.map((m) => m.text.length * CHAR_W));
    return { ...rect, name: e.name, kind: e.kind, members };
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
const cache = new Map<string, { text: string; preview: Promise<Preview | null> }>();
let queue: Promise<unknown> = Promise.resolve();
function previewOf(path: string, text: string): Promise<Preview | null> {
  const hit = cache.get(path);
  if (hit?.text === text) return hit.preview;
  const preview = queue.then(() => build(text)).catch(() => null);
  queue = preview;
  cache.set(path, { text, preview });
  return preview;
}

/** Whether `ref`'s element has come near the viewport (once true, stays true). */
function useSeen(ref: RefObject<Element | null>): boolean {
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
  const [preview, setPreview] = useState<{ text: string; p: Preview | null } | null>(null);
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
            <rect x={f.rect.x} y={f.rect.y + f.tab.height} width={f.rect.width} height={f.rect.height - f.tab.height} rx="3" />
            <rect x={f.tab.x} y={f.tab.y} width={Math.min(f.rect.width, f.tab.width)} height={f.tab.height} rx="3" />
          </g>
        ))}
        {preview.lines.map((l, i) => (
          <line key={`l${i}`} className="thumb-line" x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} strokeDasharray={l.dashed ? '6 5' : undefined} />
        ))}
        {preview.boxes.map((b, i) => {
          const note = b.kind === 'note';
          let y = b.y + (note ? 8 : HEADER_H);
          return (
            <g key={`b${i}`} className={note ? 'thumb-note' : 'thumb-box'}>
              <rect x={b.x} y={b.y} width={b.width} height={b.height} rx="2" />
              {!note && <rect className="thumb-head" x={b.x} y={b.y} width={b.width} height={HEADER_H} rx="2" />}
              {!note && <text x={b.x + b.width / 2} y={b.y + HEADER_H / 2 + 5}>{b.name}</text>}
              {b.members.map((ms, c) => {
                const bars = ms.map((w, j) => (
                  <rect key={j} className="thumb-member" x={b.x + 10} y={y + 4 + j * LINE_H + 6} width={Math.min(w, b.width - 20)} height="5" rx="2.5" />
                ));
                y += ms.length * LINE_H + 8;
                return <g key={c}>{bars}</g>;
              })}
            </g>
          );
        })}
      </svg>
    </div>
  );
});

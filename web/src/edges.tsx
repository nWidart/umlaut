import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useStore, type ConnectionLineComponent, type Edge, type EdgeProps, type Node } from '@xyflow/react';
import * as core from './core';
import { CANVAS_MARGIN, slideInside } from './geometry';
import { CloseIcon, MoreIcon, SwapIcon } from './icons';
import { useInteraction } from './interaction';
import { EDITABLE_KINDS, type Head, type Relation, type RelationKind } from './model';
import { midpoint, roundedPath, type Pt } from './routing';
import { Toggle, ToggleGroup } from './ui/ToggleGroup';
import { Tip } from './ui/Tooltip';

export type RelationEdge = Edge<{
  rel: Relation;
  route: Pt[];
  /** Touches the hovered node (else, in focus mode, a selected one). */
  highlight: boolean;
  /** Another node is hovered (or, in focus mode, selected): the edge fades back. */
  dimmed: boolean;
  /** The relation in plain English (relationSentence). */
  sentence: Sentence;
}, 'relation'>;

/** PlantUML arrow for each kind, as written left to right. */
export const KIND_ARROWS: Record<RelationKind, string> = {
  extension: '--|>', implementation: '..|>', composition: '*--', aggregation: 'o--', dependency: '..>',
  association: '--', directed_association: '-->', link: '..', other: '?',
};

/** UML name of each kind, shared by the toolbar, menus, palette and relation editor (PlantUML's
 *  kind names, such as "extension", mean little to UML readers). Lowercase it inside a sentence. */
export const RELATION_NAMES: Record<RelationKind, string> = {
  extension: 'Inheritance', implementation: 'Implementation', composition: 'Composition', aggregation: 'Aggregation',
  dependency: 'Dependency', association: 'Association', directed_association: 'Directed association', link: 'Link', other: 'Other',
};

/** Verb of each kind for a sentence about a relation (see relationSentence for which end comes first). */
const KIND_SENTENCES: Record<RelationKind, string> = {
  extension: 'inherits from', implementation: 'implements', composition: 'is composed of', aggregation: 'aggregates',
  dependency: 'depends on', association: 'is associated with', directed_association: 'navigates to', link: 'is linked to', other: 'relates to',
};

/** A relation in plain English: "Customer aggregates Order", or with a label, "Customer places
 *  Order", followed by the kind the label does not name. */
export interface Sentence {
  subject: string;
  verb: string;
  object: string;
  /** The kind, lowercase, when a label gives the verb. */
  kind: string | null;
}

/** Starts from the whole (diamond), else the end without the head (triangle or arrow), else the
 *  left; a label reads left to right unless it points left. Shared by the edge toolbar, the edge's
 *  accessible name and the relation editor. */
export function relationSentence(rel: Relation, nameOf: (id: string) => string): Sentence {
  const label = rel.label?.trim();
  if (label) {
    const back = label.startsWith('<') || label.endsWith('<');
    const verb = label.replace(/^[<>]\s*|\s*[<>]$/g, '');
    const [a, b] = back ? [rel.to, rel.from] : [rel.from, rel.to];
    if (verb) return { subject: nameOf(a), verb, object: nameOf(b), kind: RELATION_NAMES[rel.kind].toLowerCase() };
  }
  const whole = (h: Head) => h === 'diamond_filled' || h === 'diamond_hollow';
  const pointed = (h: Head) => h === 'triangle' || h === 'arrow';
  const rightFirst = whole(rel.rightHead) || (!whole(rel.leftHead) && pointed(rel.leftHead) && !pointed(rel.rightHead));
  const [a, b] = rightFirst ? [rel.to, rel.from] : [rel.from, rel.to];
  return { subject: nameOf(a), verb: KIND_SENTENCES[rel.kind], object: nameOf(b), kind: null };
}

/** The sentence as plain text, for screen readers. */
export const sentenceText = ({ subject, verb, object, kind }: Sentence) => `${subject} ${verb} ${object}${kind ? ` (${kind})` : ''}`;

/** Declared by an `extends` / `implements` clause on the class, which the class editor owns. */
export const isClause = (r: Pick<Relation, 'arrow'>) => r.arrow === 'extends' || r.arrow === 'implements';
/** An attached note (`note … of X`) or a note link (`N .. X`): the note's editor owns it. */
export const isNoteLink = (r: Pick<Relation, 'arrow' | 'editable'>) => !r.editable && !isClause(r);

/** Decoration and line style of each kind, as the core parses its arrow. */
const KIND_STYLE: Record<RelationKind, { head: Head; dashed: boolean }> = {
  extension: { head: 'triangle', dashed: false }, implementation: { head: 'triangle', dashed: true },
  composition: { head: 'diamond_filled', dashed: false }, aggregation: { head: 'diamond_hollow', dashed: false },
  dependency: { head: 'arrow', dashed: true }, association: { head: 'none', dashed: false },
  directed_association: { head: 'arrow', dashed: false }, link: { head: 'none', dashed: true }, other: { head: 'none', dashed: false },
};

/** Canvas dash pattern; round caps lengthen each dash by the stroke width. */
export const DASH = '5 5';

/**
 * 28×14 picture of a relation: a short edge drawn at 0.7× canvas scale with the canvas dash pattern
 * and marker shape, on the side `arrow` writes it. Uses `currentColor` to follow the button.
 */
export function RelationPreview({ kind, arrow }: { kind: RelationKind; arrow: string }) {
  const { head, dashed } = KIND_STYLE[kind];
  const shape = head === 'none' ? null : HEADS[head];
  const end = 38; // tip, in a 40×20 box
  const lineEnd = shape ? end - shape.ref[0] + shape.lineTo : end;
  return (
    <svg className="relation-preview" width={28} height={14} viewBox="0 0 40 20" aria-hidden>
      {/* Mirrored when the decoration is written on the left (`<|--`, `*--`). */}
      <g transform={/^[-.]/.test(arrow) ? undefined : 'matrix(-1 0 0 1 40 0)'} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <line x1={2} y1={10} x2={lineEnd} y2={10} strokeDasharray={dashed ? DASH : undefined} />
        {shape && <g transform={`translate(${end - shape.ref[0]} ${10 - shape.ref[1]})`}>{shape.draw('currentColor', 'none')}</g>}
      </g>
    </svg>
  );
}

/** Gap between the toolbar and the edge, in screen px. */
const GAP = 10;

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const overlapArea = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Where the toolbar goes, in screen px within the canvas: above the middle of the edge, else below
 * it, beside it, above or below the edge's classes, or just above or below a canvas control (the
 * nearest first), whichever first stays inside the canvas without covering those classes or the
 * canvas `controls` (which would take its clicks); else wherever inside it covers the least of the
 * controls. Slid sideways to stay inside the canvas.
 */
function placeToolbar(at: Pt, size: { w: number; h: number }, canvas: { w: number; h: number }, ends: Rect[], controls: Rect[]): { x: number; y: number } {
  const { w, h } = size;
  const rect = (x: number, y: number): Rect => ({ x: slideInside(x, w, 0, canvas.w), y, w, h });
  const centred = at.x - w / 2;
  const top = Math.min(...ends.map((e) => e.y), at.y), bottom = Math.max(...ends.map((e) => e.y + e.h), at.y);
  const candidates = [
    rect(centred, at.y - GAP - h),
    rect(centred, at.y + GAP),
    rect(at.x + GAP, at.y - h / 2),
    rect(at.x - GAP - w, at.y - h / 2),
    rect(centred, top - GAP - h),
    rect(centred, bottom + GAP),
    // Nearest the edge first: past the control in the way, not past one across the canvas.
    ...controls.flatMap((c) => [rect(centred, c.y - GAP - h), rect(centred, c.y + c.h + GAP)])
      .sort((a, b) => Math.abs(a.y + h / 2 - at.y) - Math.abs(b.y + h / 2 - at.y)),
  ];
  const inside = (r: Rect) => r.y >= CANVAS_MARGIN && r.y + r.h <= canvas.h - CANVAS_MARGIN;
  // Lower is better; leaving the canvas is worse than any cover.
  const cost = (r: Rect) => (inside(r) ? 0 : 1e9) + controls.reduce((sum, c) => sum + overlapArea(r, c), 0);
  const pick = candidates.find((r) => !cost(r) && !ends.some((e) => overlaps(r, e)))
    ?? candidates.reduce((a, b) => (cost(b) < cost(a) ? b : a));
  return { x: pick.x, y: slideInside(pick.y, h, 0, canvas.h) };
}

/** The sentence with class names in bold, shared by the toolbar and the hover tooltip. */
function SentenceText({ sentence }: { sentence: Sentence }) {
  return (
    <p className="edge-sentence">
      <strong>{sentence.subject}</strong> {sentence.verb} <strong>{sentence.object}</strong>
      {sentence.kind && <span className="edge-sentence-kind"> ({sentence.kind})</span>}
    </p>
  );
}

/** The sentence above the middle of a hovered edge; counter-scaled so it stays readable at any zoom. */
function EdgeTooltip({ sentence, at }: { sentence: Sentence; at: Pt }) {
  const zoom = useStore((s) => s.transform[2]);
  return (
    <div className="edge-tooltip" role="tooltip" style={{ transform: `translate(${at.x}px, ${at.y}px) scale(${1 / zoom}) translate(-50%, calc(-100% - ${GAP}px))` }}>
      <SentenceText sentence={sentence} />
    </div>
  );
}

/** Kind switcher shown on the selected edge; counter-scaled so it stays readable at any zoom. */
function EdgeToolbar({ rel, sentence, at, ends }: { rel: Relation; sentence: Sentence; at: Pt; ends: [string, string] }) {
  const { setRelationKind, deleteRelation, openRelationEditor, swapRelation } = useInteraction();
  const [tx, ty, zoom] = useStore((s) => s.transform);
  const canvas = { w: useStore((s) => s.width), h: useStore((s) => s.height) };
  // The two classes on screen, so the toolbar can avoid covering them.
  const endRects = useStore((s) => ends.map((id): Rect | null => {
    const n = s.nodeLookup.get(id);
    if (!n) return null;
    const { x, y } = n.internals.positionAbsolute;
    return { x, y, w: n.measured.width ?? 0, h: n.measured.height ?? 0 };
  }), shallowRects);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // The canvas's own controls (`data-canvas-control`: viewport pill, dock, hint pill, toast), in
  // screen px within the canvas.
  const [controls, setControls] = useState<Rect[]>([]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.offsetWidth !== size.w || el.offsetHeight !== size.h) setSize({ w: el.offsetWidth, h: el.offsetHeight });
    const flowEl = el.closest('.react-flow')!;
    const flow = flowEl.getBoundingClientRect();
    const next = [...flowEl.closest('.canvas')!.querySelectorAll('[data-canvas-control]')].map((c): Rect => {
      const r = c.getBoundingClientRect();
      return { x: r.left - flow.left, y: r.top - flow.top, w: r.width, h: r.height };
    });
    if (!shallowRects(controls, next)) setControls(next);
  });
  const screen = (r: Rect): Rect => ({ x: r.x * zoom + tx, y: r.y * zoom + ty, w: r.w * zoom, h: r.h * zoom });
  const p = placeToolbar(
    { x: at.x * zoom + tx, y: at.y * zoom + ty },
    size,
    canvas,
    endRects.flatMap((r) => (r ? [screen(r)] : [])),
    controls,
  );
  const note = isNoteLink(rel);
  return (
    <div
      ref={ref}
      className="edge-toolbar nodrag nopan"
      // Placed in screen px, then mapped back into the zoomed edge-label layer.
      style={{ transform: `translate(${(p.x - tx) / zoom}px, ${(p.y - ty) / zoom}px) scale(${1 / zoom})` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {!note && <SentenceText sentence={sentence} />}
      <div className="edge-toolbar-row">
        {rel.editable ? (
          <ToggleGroup className="edge-toolbar-kinds" aria-label="Relation type" value={rel.kind} onChange={(k: RelationKind) => setRelationKind(rel.key, k)}>
            {EDITABLE_KINDS.map((k, i) => {
              const arrow = core.rewriteArrow(rel.arrow, k);
              return (
                <Tip key={k} label={`${RELATION_NAMES[k]} (${arrow})`} hint={`${i + 1}`}>
                  <Toggle value={k} aria-label={`${RELATION_NAMES[k]} (${arrow}) · ${i + 1}`}>
                    <RelationPreview kind={k} arrow={arrow} />
                    <kbd className="keycap" aria-hidden>{i + 1}</kbd>
                  </Toggle>
                </Tip>
              );
            })}
          </ToggleGroup>
        ) : (
          <span className="edge-toolbar-note">
            {rel.arrow === 'of' ? 'attached note' : note ? 'note link' : <>declared by <code>{rel.arrow}</code> on the class</>}
          </span>
        )}
        {rel.editable && (
          <Tip label="Swap ends"><button aria-label="Swap ends" onClick={() => swapRelation(rel.key)}><SwapIcon /></button></Tip>
        )}
        <Tip label={note ? 'Edit note…' : 'Edit…'} hint="↵">
          <button aria-label={note ? 'Edit note' : 'Edit relation'} onClick={() => openRelationEditor(rel.key)}>
            <MoreIcon />
          </button>
        </Tip>
        {rel.arrow !== 'of' && (
          <Tip label="Delete" hint="⌫"><button className="danger" aria-label="Delete relation" onClick={() => deleteRelation(rel.key)}><CloseIcon /></button></Tip>
        )}
      </div>
    </div>
  );
}

const shallowRects = (a: (Rect | null)[], b: (Rect | null)[]) =>
  a.length === b.length && a.every((r, i) => (r && b[i] ? r.x === b[i].x && r.y === b[i].y && r.w === b[i].w && r.h === b[i].h : r === b[i]));

const marker = (h: Head, active: boolean) => (h === 'none' ? undefined : `url(#uml-${h}${active ? '-accent' : ''})`);

/** Label position `inset` px along the segment starting at `p` toward `q`, nudged to the side. */
export function nearEnd(p: Pt, q: Pt): Pt {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
  return { x: p.x + ux * 20 - uy * 12, y: p.y + uy * 20 + ux * 12 };
}

export function RelationEdgeView({ id, source, target, data, selected }: EdgeProps<RelationEdge>) {
  if (!data || data.route.length < 2) return null;
  const { rel, route, sentence } = data;
  const [hovered, setHovered] = useState(false);
  const highlight = data.highlight || hovered;
  const dimmed = data.dimmed && !selected && !hovered;
  const tooltip = hovered && !selected && !isNoteLink(rel);
  const n = route.length;
  const label = (text: string, p: Pt, cls: string) => (
    <div className={`uml-edge-label ${cls}${dimmed ? ' dimmed' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}>
      {text}
    </div>
  );
  const active = selected || highlight;
  return (
    <>
      {/* Hovering the edge (or its wider hit area) highlights it and, unless selected, names it. */}
      <g onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <BaseEdge
        id={id}
        path={roundedPath(route)}
        markerStart={marker(rel.leftHead, active)}
        markerEnd={marker(rel.rightHead, active)}
        interactionWidth={14}
        className={dimmed ? 'dimmed' : undefined}
        style={{
          strokeDasharray: rel.dashed ? DASH : undefined,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          stroke: active ? 'var(--accent)' : 'var(--edge)',
          strokeWidth: selected ? 2 : highlight ? 1.75 : 1.25,
        }}
      />
      </g>
      {(rel.label || rel.fromCard || rel.toCard || selected || tooltip) && (
        <EdgeLabelRenderer>
          {selected && <EdgeToolbar rel={rel} sentence={sentence} at={midpoint(route)} ends={[source, target]} />}
          {tooltip && <EdgeTooltip sentence={sentence} at={midpoint(route)} />}
          {rel.label && label(rel.label, midpoint(route), 'main')}
          {rel.fromCard && label(rel.fromCard, nearEnd(route[0], route[1]), 'cardinality')}
          {rel.toCard && label(rel.toCard, nearEnd(route[n - 1], route[n - 2]), 'cardinality')}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { relation: RelationEdgeView };

/** Line drawn while dragging a new connection: the orthogonal path, dash and marker of the
 *  relation `kind` it will add, so the drop gives no surprise. */
export function connectionLine<N extends Node>(kind: RelationKind): ConnectionLineComponent<N> {
  const { head, dashed } = KIND_STYLE[kind];
  const url = head === 'none' ? undefined : `url(#uml-${head}-accent)`;
  return function ConnectionLine({ fromX, fromY, fromPosition, toX, toY, toPosition }) {
    // The decoration sits on the side a new arrow writes it (`--|>` at the target, `*--` at the
    // source). Asked here, not above: the core has loaded once a drag is under way.
    const atTarget = /^[-.]/.test(core.rewriteArrow('--', kind));
    const [path] = getSmoothStepPath({
      sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition, targetX: toX, targetY: toY, targetPosition: toPosition, borderRadius: 6,
    });
    return (
      <path
        className="uml-connection-line"
        d={path}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashed ? DASH : undefined}
        markerStart={atTarget ? undefined : url}
        markerEnd={atTarget ? url : undefined}
      />
    );
  };
}

interface HeadShape {
  /** Marker box, from -1 -1 so strokes at the edges are not clipped. */
  box: [number, number];
  /** The tip, where the edge ends. */
  ref: [number, number];
  /** Where a preview line stops: the back of a shape the canvas fills to hide the line, else the tip. */
  lineTo: number;
  draw: (color: string, bg: string) => ReactNode;
}

// Shapes point toward +x with the tip at `ref`; stroke attributes come from the caller.
const HEADS: Record<Exclude<Head, 'none'>, HeadShape> = {
  arrow: { box: [14, 14], ref: [12, 6], lineTo: 12, draw: () => <path d="M0,0 L12,6 L0,12" fill="none" /> },
  triangle: { box: [18, 18], ref: [15, 8], lineTo: 0, draw: (_, bg) => <path d="M0,0 L15,8 L0,16 Z" fill={bg} /> },
  diamond_filled: { box: [20, 14], ref: [18, 6], lineTo: 0, draw: (color) => <path d="M0,6 L9,0 L18,6 L9,12 Z" fill={color} /> },
  diamond_hollow: { box: [20, 14], ref: [18, 6], lineTo: 0, draw: (_, bg) => <path d="M0,6 L9,0 L18,6 L9,12 Z" fill={bg} /> },
  square: { box: [12, 12], ref: [10, 5], lineTo: 0, draw: (_, bg) => <rect x={0} y={0} width={10} height={10} fill={bg} /> },
  cross: { box: [22, 12], ref: [20, 5], lineTo: 20, draw: () => <path d="M2,0 L12,10 M2,10 L12,0" fill="none" /> },
  crowfoot: { box: [14, 14], ref: [12, 6], lineTo: 12, draw: () => <path d="M0,6 L12,0 M0,6 L12,6 M0,6 L12,12" fill="none" /> },
  plus: {
    box: [16, 16], ref: [14, 7], lineTo: 0,
    draw: (_, bg) => <><circle cx={7} cy={7} r={7} fill={bg} /><path d="M7,2 L7,12 M2,7 L12,7" /></>,
  },
  caret: { box: [14, 14], ref: [12, 6], lineTo: 0, draw: (_, bg) => <path d="M0,0 L12,6 L0,12 Z" fill={bg} /> },
};

/** Markers for every head shape in one stroke `color`; hollow shapes are filled
 *  with `bg`, what is behind them, so the edge does not show through. Each is `id(head)`. Shapes
 *  point toward +x with the tip at refX; `auto-start-reverse` flips them at the start. */
export function Markers({ id, color, bg }: { id: (head: string) => string; color: string; bg: string }) {
  return (
    <>
      {Object.entries(HEADS).map(([head, { box: [w, h], ref: [x, y], draw }]) => (
        <marker
          key={head} id={id(head)} markerUnits="userSpaceOnUse" orient="auto-start-reverse"
          viewBox={`-1 -1 ${w} ${h}`} refX={x} refY={y} markerWidth={w} markerHeight={h}
        >
          <g stroke={color} strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">{draw(color, bg)}</g>
        </marker>
      ))}
    </>
  );
}

export function MarkerDefs() {
  return (
    <svg className="uml-marker-defs" aria-hidden>
      <defs>
        <Markers id={(h) => `uml-${h}`} color="var(--edge)" bg="var(--bg-canvas)" />
        <Markers id={(h) => `uml-${h}-accent`} color="var(--accent)" bg="var(--bg-canvas)" />
      </defs>
    </svg>
  );
}

import type { ReactNode } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useStore, type ConnectionLineComponent, type Edge, type EdgeProps, type Node } from '@xyflow/react';
import * as core from './core';
import { CloseIcon, MoreIcon, SwapIcon } from './icons';
import { useInteraction } from './interaction';
import { EDITABLE_KINDS, type Head, type Relation, type RelationKind } from './model';
import { midpoint, roundedPath, type Pt } from './routing';

export type RelationEdge = Edge<{
  rel: Relation;
  route: Pt[];
  /** Touches the hovered node. */
  highlight: boolean;
  /** Another node is hovered: the edge fades back. */
  dimmed: boolean;
}, 'relation'>;

/** PlantUML arrow for each kind, as written left to right. */
export const KIND_ARROWS: Record<RelationKind, string> = {
  extension: '--|>', implementation: '..|>', composition: '*--', aggregation: 'o--', dependency: '..>',
  association: '--', directed_association: '-->', link: '..', other: '?',
};

export const kindLabel = (k: RelationKind) => k.replace('_', ' ');

/** UML names for the toolbar, where PlantUML's kind names mean little. */
const RELATION_NAMES: Record<RelationKind, string> = {
  extension: 'Inheritance', implementation: 'Implementation', composition: 'Composition', aggregation: 'Aggregation',
  dependency: 'Dependency', association: 'Association', directed_association: 'Directed association', link: 'Link', other: 'Other',
};

/** Decoration and line style of each kind, as the core parses its arrow. */
const KIND_STYLE: Record<RelationKind, { head: Head; dashed: boolean }> = {
  extension: { head: 'triangle', dashed: false }, implementation: { head: 'triangle', dashed: true },
  composition: { head: 'diamond_filled', dashed: false }, aggregation: { head: 'diamond_hollow', dashed: false },
  dependency: { head: 'arrow', dashed: true }, association: { head: 'none', dashed: false },
  directed_association: { head: 'arrow', dashed: false }, link: { head: 'none', dashed: true }, other: { head: 'none', dashed: false },
};

/** Canvas dash pattern; round caps lengthen each dash by the stroke width. */
const DASH = '5 5';

/**
 * 28×14 picture of a relation: a short edge drawn at 0.7× canvas scale with the canvas dash pattern
 * and marker shape, on the side `arrow` writes it. Uses `currentColor` to follow the button.
 */
function RelationPreview({ kind, arrow }: { kind: RelationKind; arrow: string }) {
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

/** Kind switcher shown on the selected edge; counter-scaled so it stays readable at any zoom. */
function EdgeToolbar({ rel, at }: { rel: Relation; at: Pt }) {
  const { setRelationKind, deleteRelation, openRelationEditor, swapRelation } = useInteraction();
  const zoom = useStore((s) => s.transform[2]);
  return (
    <div
      className="edge-toolbar nodrag nopan"
      style={{ transform: `translate(-50%, -100%) translate(${at.x}px, ${at.y - 10 / zoom}px) scale(${1 / zoom})` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {rel.editable ? (
        EDITABLE_KINDS.map((k, i) => {
          const arrow = core.rewriteArrow(rel.arrow, k);
          const name = `${RELATION_NAMES[k]} (${arrow}) · ${i + 1}`;
          return (
            <button
              key={k}
              className={k === rel.kind ? 'active' : ''}
              title={name}
              aria-label={name}
              aria-pressed={k === rel.kind}
              onClick={() => setRelationKind(rel.key, k)}
            >
              <RelationPreview kind={k} arrow={arrow} />
            </button>
          );
        })
      ) : (
        <span className="edge-toolbar-note">
          {rel.arrow === 'of' ? 'attached note' : <>declared by <code>{rel.arrow}</code> on the class</>}
        </span>
      )}
      {rel.editable && (
        <button title="Swap ends" aria-label="Swap ends" onClick={() => swapRelation(rel.key)}><SwapIcon /></button>
      )}
      <button
        title={rel.arrow === 'of' ? 'Edit note… (↵)' : 'Edit… (↵)'}
        aria-label={rel.arrow === 'of' ? 'Edit note' : 'Edit relation'}
        onClick={() => openRelationEditor(rel.key)}
      >
        <MoreIcon />
      </button>
      {rel.arrow !== 'of' && (
        <button className="danger" title="Delete (⌫)" aria-label="Delete relation" onClick={() => deleteRelation(rel.key)}><CloseIcon /></button>
      )}
    </div>
  );
}

const marker = (h: Head, active: boolean) => (h === 'none' ? undefined : `url(#uml-${h}${active ? '-accent' : ''})`);

/** Label position `inset` px along the segment starting at `p` toward `q`, nudged to the side. */
function nearEnd(p: Pt, q: Pt): Pt {
  const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
  const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
  return { x: p.x + ux * 20 - uy * 12, y: p.y + uy * 20 + ux * 12 };
}

export function RelationEdgeView({ id, data, selected }: EdgeProps<RelationEdge>) {
  if (!data || data.route.length < 2) return null;
  const { rel, route, highlight } = data;
  const dimmed = data.dimmed && !selected;
  const n = route.length;
  const label = (text: string, p: Pt, cls: string) => (
    <div className={`uml-edge-label ${cls}${dimmed ? ' dimmed' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}>
      {text}
    </div>
  );
  const active = selected || highlight;
  return (
    <>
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
      {(rel.label || rel.fromCard || rel.toCard || selected) && (
        <EdgeLabelRenderer>
          {selected && <EdgeToolbar rel={rel} at={midpoint(route)} />}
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

/** Marker set for one stroke color (`suffix` distinguishes the highlighted set). */
function Markers({ suffix, color }: { suffix: string; color: string }) {
  return (
    <>
      {Object.entries(HEADS).map(([head, { box: [w, h], ref: [x, y], draw }]) => (
        <marker
          key={head} id={`uml-${head}${suffix}`} markerUnits="userSpaceOnUse" orient="auto-start-reverse"
          viewBox={`-1 -1 ${w} ${h}`} refX={x} refY={y} markerWidth={w} markerHeight={h}
        >
          <g stroke={color} strokeWidth={1.25} strokeLinecap="round" strokeLinejoin="round">{draw(color, 'var(--bg-canvas)')}</g>
        </marker>
      ))}
    </>
  );
}

// Marker shapes point toward +x with the tip at refX; `auto-start-reverse` flips them at the start.
export function MarkerDefs() {
  return (
    <svg className="uml-marker-defs" aria-hidden>
      <defs>
        <Markers suffix="" color="var(--edge)" />
        <Markers suffix="-accent" color="var(--accent)" />
      </defs>
    </svg>
  );
}

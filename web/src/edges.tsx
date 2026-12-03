import { BaseEdge, EdgeLabelRenderer, useStore, type Edge, type EdgeProps } from '@xyflow/react';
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
        EDITABLE_KINDS.map((k, i) => (
          <button
            key={k}
            className={k === rel.kind ? 'active' : ''}
            title={`${kindLabel(k)} (${i + 1})`}
            onClick={() => setRelationKind(rel.key, k)}
          >
            {core.rewriteArrow(rel.arrow, k)}
          </button>
        ))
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
          strokeDasharray: rel.dashed ? '5 5' : undefined, // round caps lengthen each dash by the stroke width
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

/** Marker set for one stroke color (`suffix` distinguishes the highlighted set). */
function Markers({ suffix, color }: { suffix: string; color: string }) {
  const common = { markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' } as const;
  const stroke = { stroke: color, strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <>
        <marker id={`uml-arrow${suffix}`} {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,0 L12,6 L0,12" fill="none" {...stroke} />
        </marker>
        <marker id={`uml-triangle${suffix}`} {...common} viewBox="-1 -1 18 18" refX={15} refY={8} markerWidth={18} markerHeight={18}>
          <path d="M0,0 L15,8 L0,16 Z" fill="var(--bg-canvas)" {...stroke} />
        </marker>
        <marker id={`uml-diamond_filled${suffix}`} {...common} viewBox="-1 -1 20 14" refX={18} refY={6} markerWidth={20} markerHeight={14}>
          <path d="M0,6 L9,0 L18,6 L9,12 Z" fill={color} {...stroke} />
        </marker>
        <marker id={`uml-diamond_hollow${suffix}`} {...common} viewBox="-1 -1 20 14" refX={18} refY={6} markerWidth={20} markerHeight={14}>
          <path d="M0,6 L9,0 L18,6 L9,12 Z" fill="var(--bg-canvas)" {...stroke} />
        </marker>
        <marker id={`uml-square${suffix}`} {...common} viewBox="-1 -1 12 12" refX={10} refY={5} markerWidth={12} markerHeight={12}>
          <rect x={0} y={0} width={10} height={10} fill="var(--bg-canvas)" {...stroke} />
        </marker>
        <marker id={`uml-cross${suffix}`} {...common} viewBox="-1 -1 22 12" refX={20} refY={5} markerWidth={22} markerHeight={12}>
          <path d="M2,0 L12,10 M2,10 L12,0" fill="none" {...stroke} />
        </marker>
        <marker id={`uml-crowfoot${suffix}`} {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,6 L12,0 M0,6 L12,6 M0,6 L12,12" fill="none" {...stroke} />
        </marker>
        <marker id={`uml-plus${suffix}`} {...common} viewBox="-1 -1 16 16" refX={14} refY={7} markerWidth={16} markerHeight={16}>
          <circle cx={7} cy={7} r={7} fill="var(--bg-canvas)" {...stroke} />
          <path d="M7,2 L7,12 M2,7 L12,7" {...stroke} />
        </marker>
        <marker id={`uml-caret${suffix}`} {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,0 L12,6 L0,12 Z" fill="var(--bg-canvas)" {...stroke} />
        </marker>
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

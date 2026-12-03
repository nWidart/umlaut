import { BaseEdge, EdgeLabelRenderer, useInternalNode, type Edge, type EdgeProps, type InternalNode } from '@xyflow/react';
import type { Head, Relation } from './model';

export type RelationEdge = Edge<{ rel: Relation }, 'relation'>;

type Pt = { x: number; y: number };

function rectOf(n: InternalNode) {
  const { x, y } = n.internals.positionAbsolute;
  return { x, y, w: n.measured.width ?? n.width ?? 0, h: n.measured.height ?? n.height ?? 0 };
}

// Point where the segment from the rect's center toward `to` crosses the rect border.
function borderPoint(r: { x: number; y: number; w: number; h: number }, to: Pt): Pt {
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  const dx = to.x - cx, dy = to.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const s = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
  return { x: cx + dx * s, y: cy + dy * s };
}

const marker = (h: Head) => (h === 'none' ? undefined : `url(#uml-${h})`);

export function RelationEdgeView({ id, source, target, data, selected }: EdgeProps<RelationEdge>) {
  const s = useInternalNode(source);
  const t = useInternalNode(target);
  if (!s || !t || !data) return null;
  const { rel } = data;
  const a = rectOf(s), b = rectOf(t);
  let path: string, p1: Pt, p2: Pt;
  if (source === target) {
    p1 = { x: a.x + a.w, y: a.y + a.h * 0.3 };
    p2 = { x: a.x + a.w * 0.7, y: a.y };
    path = `M${p1.x},${p1.y} C${p1.x + 50},${p1.y} ${p2.x},${p2.y - 50} ${p2.x},${p2.y}`;
  } else {
    p1 = borderPoint(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    p2 = borderPoint(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 });
    path = `M${p1.x},${p1.y} L${p2.x},${p2.y}`;
  }
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1;
  const ux = (p2.x - p1.x) / len, uy = (p2.y - p1.y) / len;
  // Cardinalities sit 22px in from each end, nudged off the line.
  const card = (p: Pt, dir: number): Pt => ({ x: p.x + dir * ux * 22 - uy * 12, y: p.y + dir * uy * 22 + ux * 12 });
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  const label = (text: string, p: Pt, cls: string) => (
    <div className={`uml-edge-label ${cls}`} style={{ transform: `translate(-50%, -50%) translate(${p.x}px, ${p.y}px)` }}>
      {text}
    </div>
  );
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerStart={marker(rel.leftHead)}
        markerEnd={marker(rel.rightHead)}
        interactionWidth={14}
        style={{ strokeDasharray: rel.dashed ? '6 4' : undefined, stroke: selected ? 'var(--accent)' : 'var(--edge)', strokeWidth: selected ? 2 : 1.25 }}
      />
      {(rel.label || rel.fromCard || rel.toCard) && (
        <EdgeLabelRenderer>
          {rel.label && label(rel.label, mid, 'main')}
          {rel.fromCard && label(rel.fromCard, card(p1, 1), 'card')}
          {rel.toCard && label(rel.toCard, card(p2, -1), 'card')}
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { relation: RelationEdgeView };

// Marker shapes point toward +x with the tip at refX; `auto-start-reverse` flips them at the start.
export function MarkerDefs() {
  const common = { markerUnits: 'userSpaceOnUse', orient: 'auto-start-reverse' } as const;
  const stroke = { stroke: 'var(--edge)', strokeWidth: 1.25 };
  return (
    <svg className="uml-marker-defs" aria-hidden>
      <defs>
        <marker id="uml-arrow" {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,0 L12,6 L0,12" fill="none" {...stroke} />
        </marker>
        <marker id="uml-triangle" {...common} viewBox="-1 -1 18 18" refX={15} refY={8} markerWidth={18} markerHeight={18}>
          <path d="M0,0 L15,8 L0,16 Z" fill="var(--node-bg)" {...stroke} />
        </marker>
        <marker id="uml-diamond_filled" {...common} viewBox="-1 -1 20 14" refX={18} refY={6} markerWidth={20} markerHeight={14}>
          <path d="M0,6 L9,0 L18,6 L9,12 Z" fill="var(--edge)" {...stroke} />
        </marker>
        <marker id="uml-diamond_hollow" {...common} viewBox="-1 -1 20 14" refX={18} refY={6} markerWidth={20} markerHeight={14}>
          <path d="M0,6 L9,0 L18,6 L9,12 Z" fill="var(--node-bg)" {...stroke} />
        </marker>
        <marker id="uml-square" {...common} viewBox="-1 -1 12 12" refX={10} refY={5} markerWidth={12} markerHeight={12}>
          <rect x={0} y={0} width={10} height={10} fill="var(--node-bg)" {...stroke} />
        </marker>
        <marker id="uml-cross" {...common} viewBox="-1 -1 22 12" refX={20} refY={5} markerWidth={22} markerHeight={12}>
          <path d="M2,0 L12,10 M2,10 L12,0" fill="none" {...stroke} />
        </marker>
        <marker id="uml-crowfoot" {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,6 L12,0 M0,6 L12,6 M0,6 L12,12" fill="none" {...stroke} />
        </marker>
        <marker id="uml-plus" {...common} viewBox="-1 -1 16 16" refX={14} refY={7} markerWidth={16} markerHeight={16}>
          <circle cx={7} cy={7} r={7} fill="var(--node-bg)" {...stroke} />
          <path d="M7,2 L7,12 M2,7 L12,7" {...stroke} />
        </marker>
        <marker id="uml-caret" {...common} viewBox="-1 -1 14 14" refX={12} refY={6} markerWidth={14} markerHeight={14}>
          <path d="M0,0 L12,6 L0,12 Z" fill="var(--node-bg)" {...stroke} />
        </marker>
      </defs>
    </svg>
  );
}

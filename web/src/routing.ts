// Orthogonal edge routing. Heuristic, global over all edges so ports can be spread:
//  1. pick a side pair per edge (best candidate route using side-center ports);
//  2. spread ports along each (node, side) by the position of the far end;
//  3. route again with the fixed ports, penalizing overlap with edges already routed.
// Candidates are straight, L and Z shapes (U when both ends leave on the same side); the score
// counts box crossings, bends, length and overlap.

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
type Side = 'top' | 'bottom' | 'left' | 'right';

export interface EdgeEnds {
  key: string;
  from: string;
  to: string;
}

const STUB = 14;
const PORT_MARGIN = 10;
const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];
const DIR: Record<Side, Pt> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };
const isVertical = (s: Side) => s === 'top' || s === 'bottom';
const center = (r: Rect): Pt => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

function port(r: Rect, s: Side, t = 0.5): Pt {
  switch (s) {
    case 'top': return { x: r.x + r.width * t, y: r.y };
    case 'bottom': return { x: r.x + r.width * t, y: r.y + r.height };
    case 'left': return { x: r.x, y: r.y + r.height * t };
    case 'right': return { x: r.x + r.width, y: r.y + r.height * t };
  }
}

/** Range of a mid-line coordinate m with (m - a) * da >= STUB and (m - b) * db >= STUB. */
function midRange(a: number, da: number, b: number, db: number): [number, number] {
  let lo = -Infinity, hi = Infinity;
  for (const [p, d] of [[a, da], [b, db]] as const) {
    if (d > 0) lo = Math.max(lo, p + STUB);
    else hi = Math.min(hi, p - STUB);
  }
  return [lo, hi];
}

function mids(lo: number, hi: number): number[] {
  if (lo > hi) return [];
  if (hi === Infinity) return [lo, lo + 16, lo + 32];
  if (lo === -Infinity) return [hi, hi - 16, hi - 32];
  return [0.5, 0.35, 0.65, 0.2, 0.8].map((t) => lo + (hi - lo) * t);
}

function candidates(pA: Pt, sA: Side, pB: Pt, sB: Side): Pt[][] {
  const a = DIR[sA], b = DIR[sB];
  const out: Pt[][] = [];
  if (isVertical(sA) && isVertical(sB)) {
    for (const m of mids(...midRange(pA.y, a.y, pB.y, b.y))) out.push([pA, { x: pA.x, y: m }, { x: pB.x, y: m }, pB]);
  } else if (!isVertical(sA) && !isVertical(sB)) {
    for (const m of mids(...midRange(pA.x, a.x, pB.x, b.x))) out.push([pA, { x: m, y: pA.y }, { x: m, y: pB.y }, pB]);
  } else if (isVertical(sA)) {
    if ((pB.y - pA.y) * a.y >= STUB && (pA.x - pB.x) * b.x >= STUB) out.push([pA, { x: pA.x, y: pB.y }, pB]);
  } else if ((pB.x - pA.x) * a.x >= STUB && (pA.y - pB.y) * b.y >= STUB) {
    out.push([pA, { x: pB.x, y: pA.y }, pB]);
  }
  return out.map(simplify);
}

/** Drops repeated and collinear interior points. */
function simplify(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.x - p.x) < 0.5 && Math.abs(last.y - p.y) < 0.5) continue;
    const prev = out[out.length - 2];
    if (prev && last && ((Math.abs(prev.x - last.x) < 0.5 && Math.abs(last.x - p.x) < 0.5) || (Math.abs(prev.y - last.y) < 0.5 && Math.abs(last.y - p.y) < 0.5))) {
      out[out.length - 1] = p;
      continue;
    }
    out.push(p);
  }
  return out;
}

/** Straight segment between facing sides whose spans overlap, avoiding a tiny Z jog. */
function aligned(a: Rect, sA: Side, pA: Pt, b: Rect, sB: Side, pB: Pt): Pt[] | null {
  const da = DIR[sA], db = DIR[sB];
  if (da.x !== -db.x || da.y !== -db.y) return null;
  if (isVertical(sA)) {
    if ((pB.y - pA.y) * da.y <= 0) return null;
    const lo = Math.max(a.x, b.x) + PORT_MARGIN, hi = Math.min(a.x + a.width, b.x + b.width) - PORT_MARGIN;
    if (lo > hi) return null;
    const x = Math.min(hi, Math.max(lo, (pA.x + pB.x) / 2));
    return [{ x, y: pA.y }, { x, y: pB.y }];
  }
  if ((pB.x - pA.x) * da.x <= 0) return null;
  const lo = Math.max(a.y, b.y) + PORT_MARGIN, hi = Math.min(a.y + a.height, b.y + b.height) - PORT_MARGIN;
  if (lo > hi) return null;
  const y = Math.min(hi, Math.max(lo, (pA.y + pB.y) / 2));
  return [{ x: pA.x, y }, { x: pB.x, y }];
}

function crosses(p: Pt, q: Pt, r: Rect): boolean {
  const x0 = r.x + 1, x1 = r.x + r.width - 1, y0 = r.y + 1, y1 = r.y + r.height - 1;
  if (Math.abs(p.y - q.y) < 0.5) return p.y > y0 && p.y < y1 && Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1;
  return p.x > x0 && p.x < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1;
}

type Segment = [Pt, Pt];

function overlap([p, q]: Segment, [r, s]: Segment): number {
  const horizontal = Math.abs(p.y - q.y) < 0.5;
  if (horizontal !== Math.abs(r.y - s.y) < 0.5) return 0;
  if (horizontal) {
    if (Math.abs(p.y - r.y) > 4) return 0;
    return Math.max(0, Math.min(Math.max(p.x, q.x), Math.max(r.x, s.x)) - Math.max(Math.min(p.x, q.x), Math.min(r.x, s.x)));
  }
  if (Math.abs(p.x - r.x) > 4) return 0;
  return Math.max(0, Math.min(Math.max(p.y, q.y), Math.max(r.y, s.y)) - Math.max(Math.min(p.y, q.y), Math.min(r.y, s.y)));
}

function score(pts: Pt[], rects: Map<string, Rect>, from: string, to: string, routed: Segment[]): number {
  let hits = 0, length = 0, shared = 0;
  const last = pts.length - 2;
  for (let i = 0; i <= last; i++) {
    const seg: Segment = [pts[i], pts[i + 1]];
    length += Math.abs(seg[0].x - seg[1].x) + Math.abs(seg[0].y - seg[1].y);
    for (const [id, r] of rects) {
      if ((id === from && i === 0) || (id === to && i === last)) continue;
      if (crosses(seg[0], seg[1], r)) hits++;
    }
    for (const other of routed) shared += overlap(seg, other);
  }
  return hits * 1000 + (pts.length - 2) * 25 + length + shared * 4;
}

function selfLoop(r: Rect): Pt[] {
  const y = r.y + r.height * 0.3, x = r.x + r.width * 0.75;
  return [{ x: r.x + r.width, y }, { x: r.x + r.width + 22, y }, { x: r.x + r.width + 22, y: r.y - 22 }, { x, y: r.y - 22 }, { x, y: r.y }];
}

export function computeRoutes(rects: Map<string, Rect>, edges: EdgeEnds[]): Map<string, Pt[]> {
  const routes = new Map<string, Pt[]>();
  type Plan = { e: EdgeEnds; sA: Side; sB: Side; fallback: Pt[] };
  const plans: Plan[] = [];

  // 1. side pair per edge
  for (const e of edges) {
    const a = rects.get(e.from), b = rects.get(e.to);
    if (!a || !b) continue;
    if (e.from === e.to) {
      routes.set(e.key, selfLoop(a));
      continue;
    }
    let best: { s: number; sA: Side; sB: Side; pts: Pt[] } | null = null;
    for (const sA of SIDES) {
      for (const sB of SIDES) {
        for (const pts of candidates(port(a, sA), sA, port(b, sB), sB)) {
          const s = score(pts, rects, e.from, e.to, []);
          if (!best || s < best.s) best = { s, sA, sB, pts };
        }
      }
    }
    if (best) plans.push({ e, sA: best.sA, sB: best.sB, fallback: best.pts });
    else routes.set(e.key, [center(a), center(b)]);
  }

  // 2. spread ports along each (node, side), ordered by the far end
  const slots = new Map<string, { plan: Plan; end: 'a' | 'b'; along: number }[]>();
  for (const plan of plans) {
    for (const end of ['a', 'b'] as const) {
      const [node, side, other] = end === 'a' ? [plan.e.from, plan.sA, plan.e.to] : [plan.e.to, plan.sB, plan.e.from];
      const c = center(rects.get(other)!);
      const key = `${node}|${side}`;
      slots.set(key, [...(slots.get(key) ?? []), { plan, end, along: isVertical(side) ? c.x : c.y }]);
    }
  }
  const ports = new Map<string, Pt>();
  for (const [key, list] of slots) {
    const [node, side] = key.split('|') as [string, Side];
    const r = rects.get(node)!;
    const span = isVertical(side) ? r.width : r.height;
    const margin = Math.min(PORT_MARGIN, span / 4);
    list.sort((p, q) => p.along - q.along);
    list.forEach(({ plan, end }, i) => {
      const t = (margin + ((span - 2 * margin) * (i + 1)) / (list.length + 1)) / span;
      ports.set(`${plan.e.key}|${end}`, port(r, side, t));
    });
  }

  // 3. final routes with fixed ports, avoiding overlap with earlier routes
  const routed: Segment[] = [];
  for (const plan of plans) {
    const { e, sA, sB } = plan;
    let best: { s: number; pts: Pt[] } | null = null;
    const pA = ports.get(`${e.key}|a`)!, pB = ports.get(`${e.key}|b`)!;
    const straight = aligned(rects.get(e.from)!, sA, pA, rects.get(e.to)!, sB, pB);
    for (const pts of [...(straight ? [straight] : []), ...candidates(pA, sA, pB, sB)]) {
      const s = score(pts, rects, e.from, e.to, routed);
      if (!best || s < best.s) best = { s, pts };
    }
    const pts = best?.pts ?? plan.fallback;
    routes.set(e.key, pts);
    for (let i = 0; i < pts.length - 1; i++) routed.push([pts[i], pts[i + 1]]);
  }
  return routes;
}

/** SVG path through orthogonal points with rounded corners. */
export function roundedPath(pts: Pt[], radius = 6): string {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const lin = Math.hypot(c.x - p.x, c.y - p.y), lout = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(radius, lin / 2, lout / 2);
    const s = { x: c.x - ((c.x - p.x) / lin) * r, y: c.y - ((c.y - p.y) / lin) * r };
    const e = { x: c.x + ((n.x - c.x) / lout) * r, y: c.y + ((n.y - c.y) / lout) * r };
    d += ` L${s.x},${s.y} Q${c.x},${c.y} ${e.x},${e.y}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last.x},${last.y}`;
}

/** Point halfway along the polyline. */
export function midpoint(pts: Pt[]): Pt {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let rest = lens.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < lens.length; i++) {
    if (rest <= lens[i] && lens[i] > 0) {
      const t = rest / lens[i];
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * t, y: pts[i].y + (pts[i + 1].y - pts[i].y) * t };
    }
    rest -= lens[i];
  }
  return pts[0];
}

// Obstacle-avoiding orthogonal edge routing, global over all edges so ports can be shared out.
//  1. Grid: a sparse orthogonal visibility grid over interesting coordinates (box centers, port
//     stub ends, channel midlines between borders, lines around package frames). Segments
//     through a class box or package tab are blocked (softly, so a route still exists while
//     boxes overlap); running close alongside a box or a frame border costs extra.
//  2. Drafts: A* (length + bend penalty) from anywhere along any side of the source to anywhere
//     along any side of the target fixes each end's side and preferred position. A side takes
//     no more ends than fit PORT_GAP (an arrowhead's width) apart.
//  3. Ports: the ends on a side are ordered by where their routes turn, so they don't cross,
//     and placed as close to their preferred positions as the spacing allows; facing ends line
//     up for a straight edge when both sides have room.
//  4. Routes: A* between the fixed ports (shortest edges first). If the routes would order a
//     side's ends differently than the drafts did, ports are placed again and those edges rerouted.
//  5. Cleanup: small jogs are straightened, and segments of different edges sharing a line are
//     fanned out NUDGE apart.

export type Pt = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };
type Side = 'top' | 'bottom' | 'left' | 'right';

export interface EdgeEnds {
  key: string;
  from: string;
  to: string;
}

/** Package geometry: tabs are obstacles, frame borders are lines edges should not follow. */
export interface Frames {
  tabs: Rect[];
  frames: Rect[];
}

const STUB = 20; // straight run out of a port, longer than any arrowhead (shorter in tight gaps)
const MIN_STUB = 10;
const PORT_GAP = 20; // minimum distance between ports on a side, wider than any arrowhead
const PORT_SPACING = 28; // distance between ports on a side when it has room
const PORT_MARGIN = 12; // ports keep this far from a box corner
const NUDGE = 8; // distance between parallel segments fanned out
const MERGE = 6; // optional grid lines closer than this to another are left out
const JOG = 12; // shorter offsets between parallel runs are straightened out
const CLEARANCE = 5; // routes keep at least this far from boxes
const TAB_CLEARANCE = 3;
const BOX_NEAR = 12; // running alongside a box closer than this costs extra
const FRAME_NEAR = 6; // a segment closer than this to a frame border "follows" it
const FRAME_CLEAR = 9; // grid lines just outside each frame

const BEND = 40;
const HEURISTIC_WEIGHT = 1.2;
const BLOCKED = 200; // per segment through a box or tab
const BLOCKED_PER_PX = 10;
const FRAME_PER_PX = 2;
const BOX_NEAR_PER_PX = 3;
const OVERLAP_PER_PX = 0.2; // sharing a line is fine (nudging separates), when it saves a detour
const SIDE_FULL = 2000;
const SIDE_SHARED = 6;
const CENTER_PER_PX = 0.3; // ports drift from a side's center only when that saves something

const SIDES: Side[] = ['top', 'bottom', 'left', 'right'];
// Directions: 0 +x, 1 -x, 2 +y, 3 -y; `d ^ 1` reverses.
const OUT: Record<Side, number> = { right: 0, left: 1, bottom: 2, top: 3 };
const isVertical = (s: Side) => s === 'top' || s === 'bottom';
const inflate = (r: Rect, d: number): Rect => ({ x: r.x - d, y: r.y - d, width: r.width + 2 * d, height: r.height + 2 * d });
const center = (r: Rect): Pt => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

type Stubs = Map<Rect, Record<Side, number>>;

/** Stub length per box side: STUB, or half the gap to the nearest box (or package tab) in front,
 *  so facing stubs meet instead of crossing. */
function stubLengths(boxes: Rect[], tabs: Rect[]): Stubs {
  const out: Stubs = new Map();
  for (const r of boxes) {
    const gap: Record<Side, number> = { top: Infinity, bottom: Infinity, left: Infinity, right: Infinity };
    for (const o of [...boxes, ...tabs]) {
      if (o === r) continue;
      if (o.x < r.x + r.width && o.x + o.width > r.x) {
        if (o.y >= r.y + r.height) gap.bottom = Math.min(gap.bottom, o.y - r.y - r.height);
        if (o.y + o.height <= r.y) gap.top = Math.min(gap.top, r.y - o.y - o.height);
      }
      if (o.y < r.y + r.height && o.y + o.height > r.y) {
        if (o.x >= r.x + r.width) gap.right = Math.min(gap.right, o.x - r.x - r.width);
        if (o.x + o.width <= r.x) gap.left = Math.min(gap.left, r.x - o.x - o.width);
      }
    }
    const len = (g: number) => Math.round(Math.max(MIN_STUB, Math.min(STUB, g / 2)));
    out.set(r, { top: len(gap.top), bottom: len(gap.bottom), left: len(gap.left), right: len(gap.right) });
  }
  return out;
}

/** Point on side `s` at `along` (x for top/bottom, y for left/right) and its stub end. */
function portAt(r: Rect, s: Side, along: number, stub: number): [Pt, Pt] {
  switch (s) {
    case 'top': return [{ x: along, y: r.y }, { x: along, y: r.y - stub }];
    case 'bottom': return [{ x: along, y: r.y + r.height }, { x: along, y: r.y + r.height + stub }];
    case 'left': return [{ x: r.x, y: along }, { x: r.x - stub, y: along }];
    case 'right': return [{ x: r.x + r.width, y: along }, { x: r.x + r.width + stub, y: along }];
  }
}

const sideRange = (r: Rect, s: Side): [number, number] => (isVertical(s) ? [r.x, r.x + r.width] : [r.y, r.y + r.height]);
const sideCenter = (r: Rect, s: Side) => Math.round(isVertical(s) ? r.x + r.width / 2 : r.y + r.height / 2);

/** How many ports fit on a side at PORT_GAP. */
function capacity(r: Rect, s: Side): number {
  const [lo, hi] = sideRange(r, s);
  return Math.max(1, Math.floor((hi - lo - 2 * PORT_MARGIN) / PORT_GAP) + 1);
}

/** First index with arr[k] > v (strict) or >= v. */
function bound(arr: number[], v: number, strict: boolean): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (strict ? arr[mid] <= v : arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const sortedUnique = (values: number[]) => [...new Set(values.map(Math.round))].sort((a, b) => a - b);

/** Binary min-heap of (priority, value) pairs on typed arrays, reused across searches. */
class Heap {
  private keys = new Float64Array(1024);
  private vals = new Int32Array(1024);
  size = 0;
  clear() { this.size = 0; }
  push(k: number, v: number) {
    if (this.size === this.keys.length) {
      const keys = new Float64Array(this.size * 2), vals = new Int32Array(this.size * 2);
      keys.set(this.keys); vals.set(this.vals);
      this.keys = keys; this.vals = vals;
    }
    const { keys, vals } = this;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= k) break;
      keys[i] = keys[p]; vals[i] = vals[p];
      i = p;
    }
    keys[i] = k; vals[i] = v;
  }
  topKey() { return this.keys[0]; }
  pop(): number {
    const { keys, vals } = this;
    const top = vals[0];
    const n = --this.size;
    const k = keys[n], v = vals[n];
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= n) break;
      if (c + 1 < n && keys[c + 1] < keys[c]) c++;
      if (keys[c] >= k) break;
      keys[i] = keys[c]; vals[i] = vals[c];
      i = c;
    }
    keys[i] = k; vals[i] = v;
    return top;
  }
}

const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];

/** Fewest bends from heading `d` to reach a point `(dx, dy)` away, arriving heading `a`. */
function minBends(dx: number, dy: number, d: number, a: number): number {
  const ahead = dx * DX[d] + dy * DY[d];
  if (d === a) {
    const side = dx * DY[d] - dy * DX[d];
    return side === 0 && ahead >= 0 ? 0 : ahead > 0 ? 2 : 4;
  }
  if (d === (a ^ 1)) return 2;
  return ahead >= 0 && dx * DX[a] + dy * DY[a] >= 0 ? 1 : 3;
}

/** Search state per (grid point, direction), shared by the grids of one routing: cost so far,
 *  back pointer and a mark, 2k for open or 2k + 1 for closed in search k. Marks are never
 *  cleared, so a search costs only the states it reaches. */
class Scratch {
  g = new Float64Array(0);
  prev = new Int32Array(0);
  mark = new Uint32Array(0);
  readonly heap = new Heap();
  private stamp = 0;

  /** Starts a search over a grid of `points` points; returns its number. */
  begin(points: number): number {
    if (this.mark.length < points * 4) {
      this.g = new Float64Array(points * 4);
      this.prev = new Int32Array(points * 4);
      this.mark = new Uint32Array(points * 4);
      this.stamp = 0;
    }
    this.heap.clear();
    return ++this.stamp;
  }
}

/** Where a route may start or end: any grid point on a stretch of a stub line (a single
 *  point once ports are fixed). Points away from `center` cost CENTER_PER_PX more. */
interface Terminal {
  from: Pt;
  to: Pt;
  /** Direction of travel: leaving the start, or arriving at the goal. */
  dir: number;
  cost: number;
  center: number;
  tag: number;
}

/** Orthogonal visibility grid: points at every (x, y) coordinate pair; segment i joins point i
 *  to its +x neighbor (h) or +y neighbor (v). */
class Grid {
  readonly nx: number;
  readonly ny: number;
  private readonly hCost: Float32Array; // extra cost per px
  private readonly vCost: Float32Array;
  private readonly hBlock: Uint8Array;
  private readonly vBlock: Uint8Array;
  private readonly hUse: Uint16Array;
  private readonly vUse: Uint16Array;

  readonly xs: number[];
  readonly ys: number[];
  private readonly scratch: Scratch;

  constructor(xs: number[], ys: number[], obstacles: Rect[], boxes: Rect[], frames: Rect[], scratch: Scratch) {
    this.xs = xs;
    this.ys = ys;
    this.scratch = scratch;
    const nx = (this.nx = xs.length), ny = (this.ny = ys.length), n = nx * ny;
    this.hCost = new Float32Array(n);
    this.vCost = new Float32Array(n);
    this.hBlock = new Uint8Array(n);
    this.vBlock = new Uint8Array(n);
    this.hUse = new Uint16Array(n);
    this.vUse = new Uint16Array(n);
    for (const o of obstacles) this.mark(o, this.hBlock, this.vBlock, 1);
    for (const b of boxes) this.mark(inflate(b, BOX_NEAR), this.hCost, this.vCost, BOX_NEAR_PER_PX);
    for (const f of frames) {
      for (const y of [f.y, f.y + f.height]) this.mark({ x: f.x, y: y - FRAME_NEAR, width: f.width, height: 2 * FRAME_NEAR }, this.hCost, null, FRAME_PER_PX);
      for (const x of [f.x, f.x + f.width]) this.mark({ x: x - FRAME_NEAR, y: f.y, width: 2 * FRAME_NEAR, height: f.height }, null, this.vCost, FRAME_PER_PX);
    }
  }

  /** Adds `value` to the segments running through the open interior of `o`: horizontal ones
   *  into `h`, vertical ones into `v`. */
  private mark(o: Rect, h: Uint8Array | Float32Array | null, v: Uint8Array | Float32Array | null, value: number) {
    const { xs, ys, nx, ny } = this;
    if (h) {
      const i0 = Math.max(0, bound(xs, o.x, true) - 1), i1 = Math.min(nx - 2, bound(xs, o.x + o.width, false) - 1);
      for (let j = bound(ys, o.y, true), j1 = bound(ys, o.y + o.height, false); j < j1; j++) {
        for (let i = i0; i <= i1; i++) h[j * nx + i] += value;
      }
    }
    if (v) {
      const j0 = Math.max(0, bound(ys, o.y, true) - 1), j1 = Math.min(ny - 2, bound(ys, o.y + o.height, false) - 1);
      for (let i = bound(xs, o.x, true), i1 = bound(xs, o.x + o.width, false); i < i1; i++) {
        for (let j = j0; j <= j1; j++) v[j * nx + i] += value;
      }
    }
  }

  index(p: Pt): number {
    const i = bound(this.xs, Math.round(p.x), false), j = bound(this.ys, Math.round(p.y), false);
    return Math.min(j, this.ny - 1) * this.nx + Math.min(i, this.nx - 1);
  }

  point(idx: number): Pt {
    return { x: this.xs[idx % this.nx], y: this.ys[Math.floor(idx / this.nx)] };
  }

  /** Grid points of a terminal and their along-line coordinate. */
  private terminalPoints(t: Terminal): { idx: number; along: number }[] {
    const across = t.dir >= 2; // leaves vertically, so the stretch is horizontal
    const [coords, lo, hi] = across ? [this.xs, Math.min(t.from.x, t.to.x), Math.max(t.from.x, t.to.x)] : [this.ys, Math.min(t.from.y, t.to.y), Math.max(t.from.y, t.to.y)];
    const fixed = this.index(t.from);
    const out: { idx: number; along: number }[] = [];
    for (let k = bound(coords, Math.round(lo), false); k < coords.length && coords[k] <= Math.round(hi); k++) {
      out.push({ idx: across ? fixed - (fixed % this.nx) + k : k * this.nx + (fixed % this.nx), along: coords[k] });
    }
    return out;
  }

  /** Cheapest path from any start to any goal: its grid points and the terminals' tags. */
  search(starts: Terminal[], goals: Terminal[], overlap: boolean): { pts: Pt[]; start: number; goal: number } | null {
    const { nx, ny, xs, ys, hCost, vCost, hBlock, vBlock, hUse, vUse } = this;
    const open = 2 * this.scratch.begin(nx * ny), closed = open + 1;
    const { g, prev, mark, heap } = this.scratch;
    const goalAt = new Map<number, { k: number; along: number }[]>();
    goals.forEach((t, k) => {
      for (const { idx, along } of this.terminalPoints(t)) goalAt.set(idx, [...(goalAt.get(idx) ?? []), { k, along }]);
    });
    const gLoX = goals.map((t) => Math.min(t.from.x, t.to.x)), gLoY = goals.map((t) => Math.min(t.from.y, t.to.y));
    const gHiX = goals.map((t) => Math.max(t.from.x, t.to.x)), gHiY = goals.map((t) => Math.max(t.from.y, t.to.y));
    // Distance to the nearest goal point plus the bends any route must still make (fewest at
    // that point too). It never overestimates; weighting it trades a little optimality for a
    // search that doesn't flood every state cheaper than the penalties along the best route.
    // A weighted estimate can find a state again by a cheaper path after expanding it. It is
    // expanded again only when that saves at least a bend: reopening re-expands everything beyond
    // it, and on large diagrams small savings cascade into most of the search.
    const h = (idx: number, d: number) => {
      const i = idx % nx, x = xs[i], y = ys[(idx - i) / nx];
      let best = Infinity;
      for (let k = 0; k < goals.length; k++) {
        const dx = Math.min(gHiX[k], Math.max(gLoX[k], x)) - x, dy = Math.min(gHiY[k], Math.max(gLoY[k], y)) - y;
        best = Math.min(best, Math.abs(dx) + Math.abs(dy) + BEND * minBends(dx, dy, d, goals[k].dir));
      }
      return best;
    };
    const key = (g: number, hv: number) => g + hv * HEURISTIC_WEIGHT;
    const startOf = new Map<number, number>();
    for (const t of starts) {
      for (const { idx, along } of this.terminalPoints(t)) {
        const s = idx * 4 + t.dir, cost = t.cost + CENTER_PER_PX * Math.abs(along - t.center);
        if (mark[s] === open && g[s] <= cost) continue;
        mark[s] = open; g[s] = cost; prev[s] = -1;
        startOf.set(s, t.tag);
        heap.push(key(cost, h(idx, t.dir)), s);
      }
    }
    let best = Infinity, bestState = -1, bestGoal = -1;
    while (heap.size && heap.topKey() < best) {
      const s = heap.pop();
      if (mark[s] === closed) continue; // an older entry, superseded by a cheaper one already expanded
      mark[s] = closed;
      const idx = s >> 2, d = s & 3, gs = g[s];
      const here = goalAt.get(idx);
      if (here) {
        for (const { k, along } of here) {
          const t = goals[k];
          if (d === (t.dir ^ 1)) continue;
          const total = gs + t.cost + CENTER_PER_PX * Math.abs(along - t.center) + (d === t.dir ? 0 : BEND);
          if (total < best) { best = total; bestState = s; bestGoal = t.tag; }
        }
      }
      const i = idx % nx, j = (idx - i) / nx;
      for (let d2 = 0; d2 < 4; d2++) {
        if (d2 === (d ^ 1)) continue;
        let next: number, seg: number, len: number, horizontal: boolean;
        if (d2 === 0) { if (i + 1 >= nx) continue; next = idx + 1; seg = idx; len = xs[i + 1] - xs[i]; horizontal = true; }
        else if (d2 === 1) { if (i === 0) continue; next = idx - 1; seg = next; len = xs[i] - xs[i - 1]; horizontal = true; }
        else if (d2 === 2) { if (j + 1 >= ny) continue; next = idx + nx; seg = idx; len = ys[j + 1] - ys[j]; horizontal = false; }
        else { if (j === 0) continue; next = idx - nx; seg = next; len = ys[j] - ys[j - 1]; horizontal = false; }
        const ns = next * 4 + d2;
        let perPx = 1 + (horizontal ? hCost[seg] : vCost[seg]);
        if (overlap) perPx += OVERLAP_PER_PX * (horizontal ? hUse[seg] : vUse[seg]);
        let cost = gs + len * perPx + (d2 === d ? 0 : BEND);
        if (horizontal ? hBlock[seg] : vBlock[seg]) cost += BLOCKED + len * BLOCKED_PER_PX;
        if (mark[ns] === open ? g[ns] <= cost : mark[ns] === closed && g[ns] <= cost + BEND) continue;
        mark[ns] = open; g[ns] = cost; prev[ns] = s;
        heap.push(key(cost, h(next, d2)), ns);
      }
    }
    if (bestState < 0) return null;
    const idxs: number[] = [];
    let s = bestState;
    for (; prev[s] >= 0; s = prev[s]) idxs.push(s >> 2);
    idxs.push(s >> 2);
    idxs.reverse();
    return { pts: idxs.map((i) => this.point(i)), start: startOf.get(s)!, goal: bestGoal };
  }

  /** Records a route's grid segments so later routes avoid sharing them. */
  use(pts: Pt[]) {
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = this.index(pts[k]), b = this.index(pts[k + 1]);
      if (a === b) continue;
      const [lo, hi] = a < b ? [a, b] : [b, a];
      if (Math.floor(lo / this.nx) === Math.floor(hi / this.nx)) {
        for (let s = lo; s < hi; s++) this.hUse[s]++;
      } else {
        for (let s = lo; s < hi; s += this.nx) this.vUse[s]++;
      }
    }
  }
}

/** Grid coordinates on one axis (x when `horizontal`). */
function axisCoords(boxes: Rect[], stubs: Stubs, tabs: Rect[], frames: Rect[], extra: number[], horizontal: boolean): number[] {
  const lo = (r: Rect) => (horizontal ? r.x : r.y);
  const size = (r: Rect) => (horizontal ? r.width : r.height);
  const needed = [...extra];
  const borders: number[] = [];
  for (const r of boxes) {
    const st = stubs.get(r)!;
    needed.push(lo(r) - (horizontal ? st.left : st.top), lo(r) + size(r) + (horizontal ? st.right : st.bottom), lo(r) + size(r) / 2);
    borders.push(lo(r), lo(r) + size(r));
  }
  // Optional lines, skipped when another line runs close by: just outside frames and below tabs,
  // and channel midlines so routes run centered between neighbors.
  const optional: number[] = [];
  for (const r of tabs) {
    optional.push(lo(r) + size(r) + FRAME_CLEAR);
    borders.push(lo(r), lo(r) + size(r));
  }
  for (const r of frames) {
    optional.push(lo(r) - FRAME_CLEAR, lo(r) + size(r) + FRAME_CLEAR);
    borders.push(lo(r), lo(r) + size(r));
  }
  const b = sortedUnique(borders);
  for (let k = 0; k + 1 < b.length; k++) if (b[k + 1] - b[k] > 4) optional.push((b[k] + b[k + 1]) / 2);
  // A way around everything.
  if (b.length) optional.push(b[0] - 2 * STUB, b[b.length - 1] + 2 * STUB);
  const out = sortedUnique(needed);
  for (const v of sortedUnique(optional)) {
    const k = bound(out, v, false);
    if ((k === out.length || out[k] - v >= MERGE) && (k === 0 || v - out[k - 1] >= MERGE)) out.splice(k, 0, v);
  }
  return out;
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

function selfLoop(r: Rect): Pt[] {
  const y = r.y + r.height * 0.3, x = r.x + r.width * 0.75;
  return [{ x: r.x + r.width, y }, { x: r.x + r.width + 22, y }, { x: r.x + r.width + 22, y: r.y - 22 }, { x, y: r.y - 22 }, { x, y: r.y }];
}

interface Plan {
  e: EdgeEnds;
  a: Rect;
  b: Rect;
  sA: Side;
  sB: Side;
  /** Draft route from source to target, used to order ports. */
  draft: Pt[];
  /** Port positions along their sides: preferred by the draft, then final. */
  alongA: number;
  alongB: number;
}

/** Positions closest (least squares) to `prefs`, in order, at least `gap` apart, within
 *  [lo, hi]: isotonic regression (pool adjacent violators) on prefs[i] - i * gap. */
function spread(prefs: number[], gap: number, lo: number, hi: number): number[] {
  const blocks: { sum: number; n: number }[] = [];
  prefs.forEach((p, i) => {
    blocks.push({ sum: p - i * gap, n: 1 });
    while (blocks.length > 1) {
      const [u, v] = blocks.slice(-2);
      if (u.sum / u.n <= v.sum / v.n) break;
      blocks.splice(-2, 2, { sum: u.sum + v.sum, n: u.n + v.n });
    }
  });
  const top = Math.max(lo, hi - (prefs.length - 1) * gap);
  return blocks.flatMap((b) => Array<number>(b.n).fill(Math.min(top, Math.max(lo, b.sum / b.n)))).map((z, i) => z + i * gap);
}

/** Sort keys of an end on its side: ends whose route turns toward lower coordinates go first,
 *  the sooner they turn the further out; straight ones in between, by where they go. Ends
 *  that tie (parallel edges) are ordered by `rank` so the two ends of a bundle agree: the same
 *  order at both ends of a Z, mirrored at the ends of a U. */
function portKey(route: Pt[], side: Side, rank: number): [number, number] {
  const along = (p: Pt) => (isVertical(side) ? p.x : p.y);
  const out = (p: Pt) => (isVertical(side) ? p.y : p.x);
  if (route.length < 3) return [along(route[route.length - 1]), 0];
  const turn = Math.sign(along(route[2]) - along(route[1]));
  const reach = Math.abs(out(route[1]) - out(route[0]));
  const outward = side === 'bottom' || side === 'right' ? 1 : -1;
  return [turn * (1e6 - reach), turn * outward * rank];
}

export type Routes = Map<string, Pt[]>;

/** Everything routing depends on: box geometry, the edges between boxes, package geometry. */
export interface RouteInput {
  rects: Map<string, Rect>;
  edges: EdgeEnds[];
  pkgs: Frames;
}

/** A routing request; `seq` orders requests, so a late result never replaces a newer one. */
export interface RouteJob extends RouteInput {
  seq: number;
}

export interface RouteResult {
  seq: number;
  routes: Routes;
  /** How long routing took. */
  ms: number;
}

export function routeJob(job: RouteJob): RouteResult {
  const start = performance.now();
  return { seq: job.seq, routes: computeRoutes(job.rects, job.edges, job.pkgs), ms: performance.now() - start };
}

export function computeRoutes(rects: Map<string, Rect>, edges: EdgeEnds[], pkgs: Frames = { tabs: [], frames: [] }): Routes {
  const routes: Routes = new Map();
  const boxes = [...rects.values()];
  const obstacles = [...boxes.map((r) => inflate(r, CLEARANCE)), ...pkgs.tabs.map((r) => inflate(r, TAB_CLEARANCE))];
  const todo: EdgeEnds[] = [];
  for (const e of edges) {
    const a = rects.get(e.from), b = rects.get(e.to);
    if (!a || !b) continue;
    if (e.from === e.to) routes.set(e.key, selfLoop(a));
    else todo.push(e);
  }
  if (!todo.length) return routes;

  // 2. draft routes: from anywhere along any side of the source to anywhere along any side of
  // the target; they fix each end's side and preferred position.
  const centersX = boxes.map((r) => sideCenter(r, 'top'));
  const centersY = boxes.map((r) => sideCenter(r, 'left'));
  const stubs = stubLengths(boxes, pkgs.tabs);
  const port = (r: Rect, s: Side, along: number) => portAt(r, s, along, stubs.get(r)![s]);
  const coords = (extra: number[], horizontal: boolean) => axisCoords(boxes, stubs, pkgs.tabs, pkgs.frames, extra, horizontal);
  const scratch = new Scratch();
  const draftGrid = new Grid(coords(centersX, true), coords(centersY, false), obstacles, boxes, pkgs.frames, scratch);
  const load = new Map<string, number>();
  const sideCost = (node: string, r: Rect, s: Side) => {
    const n = load.get(`${node}|${s}`) ?? 0;
    return n >= capacity(r, s) ? SIDE_FULL : n * SIDE_SHARED;
  };
  const along = (p: Pt, s: Side) => (isVertical(s) ? p.x : p.y);
  const plans: Plan[] = [];
  for (const e of todo) {
    const a = rects.get(e.from)!, b = rects.get(e.to)!;
    const terminals = (node: string, r: Rect, start: boolean): Terminal[] => SIDES.map((s, tag) => {
      const [lo, hi] = sideRange(r, s), c = sideCenter(r, s);
      const [l, h] = hi - lo > 2 * PORT_MARGIN ? [lo + PORT_MARGIN, hi - PORT_MARGIN] : [c, c];
      return { from: port(r, s, l)[1], to: port(r, s, h)[1], dir: start ? OUT[s] : OUT[s] ^ 1, cost: sideCost(node, r, s), center: c, tag };
    });
    const found = draftGrid.search(terminals(e.from, a, true), terminals(e.to, b, false), false);
    if (!found) {
      routes.set(e.key, [center(a), center(b)]);
      continue;
    }
    const sA = SIDES[found.start], sB = SIDES[found.goal];
    for (const [node, s] of [[e.from, sA], [e.to, sB]] as const) load.set(`${node}|${s}`, (load.get(`${node}|${s}`) ?? 0) + 1);
    const prefA = along(found.pts[0], sA), prefB = along(found.pts[found.pts.length - 1], sB);
    const draft = simplify([port(a, sA, prefA)[0], ...found.pts, port(b, sB, prefB)[0]]);
    plans.push({ e, a, b, sA, sB, draft, alongA: prefA, alongB: prefB });
  }

  // 3. ports: the ends on one side are ordered so their routes don't cross, and get as close to
  // their drafts' positions as the spacing allows. An end whose edge could run straight (facing
  // sides) aims at its partner's position instead, so the two line up when both sides have room;
  // two sweeps let both ends settle.
  type End = { plan: Plan; end: 'a' | 'b' };
  const slots = new Map<string, End[]>();
  for (const plan of plans) {
    for (const end of ['a', 'b'] as const) {
      const key = end === 'a' ? `${plan.e.from}|${plan.sA}` : `${plan.e.to}|${plan.sB}`;
      slots.set(key, [...(slots.get(key) ?? []), { plan, end }]);
    }
  }
  const draftPos = new Map(plans.map((p) => [p, { a: p.alongA, b: p.alongB }]));
  const field = (end: 'a' | 'b') => (end === 'a' ? 'alongA' : 'alongB') as 'alongA' | 'alongB';
  const straightable = (p: Plan) => {
    if (OUT[p.sA] !== (OUT[p.sB] ^ 1)) return false;
    const { a, b } = p;
    return { bottom: b.y >= a.y + a.height, top: a.y >= b.y + b.height, right: b.x >= a.x + a.width, left: a.x >= b.x + b.width }[p.sA];
  };
  /** Places every port, ordering each side's ends by `routeOf`; returns the orders chosen. */
  const placePorts = (routeOf: (p: Plan) => Pt[]): string => {
    const keys = new Map<End, [number, number]>();
    for (const list of slots.values()) {
      for (const x of list) {
        const route = routeOf(x.plan);
        keys.set(x, portKey(x.end === 'a' ? route : [...route].reverse(), x.end === 'a' ? x.plan.sA : x.plan.sB, plans.indexOf(x.plan)));
      }
    }
    let orders = '';
    for (let sweep = 0; sweep < 2; sweep++) {
      for (const list of slots.values()) {
        const { plan, end } = list[0];
        const [r, side] = end === 'a' ? [plan.a, plan.sA] : [plan.b, plan.sB];
        const [lo, hi] = sideRange(r, side), c = sideCenter(r, side);
        const [l, h] = hi - lo > 2 * PORT_MARGIN ? [lo + PORT_MARGIN, hi - PORT_MARGIN] : [c, c];
        const prefs = new Map(list.map((x) => [x, straightable(x.plan) ? x.plan[field(x.end === 'a' ? 'b' : 'a')] : draftPos.get(x.plan)![x.end]]));
        list.sort((p, q) => keys.get(p)![0] - keys.get(q)![0] || keys.get(p)![1] - keys.get(q)![1] || prefs.get(p)! - prefs.get(q)!);
        const gap = list.length > 1 ? Math.min(PORT_SPACING, (h - l) / (list.length - 1)) : 0;
        const placed = spread(list.map((x) => prefs.get(x)!), gap, l, h);
        list.forEach((x, i) => (x.plan[field(x.end)] = Math.round(placed[i])));
        if (sweep === 1) orders += list.map((x) => `${plans.indexOf(x.plan)}${x.end}`).join(',') + ';';
      }
    }
    return orders;
  };

  // 4. final routes between fixed ports, shortest first, avoiding segments already taken
  const routeAll = (keep = new Map<Plan, Pt[]>()): Map<Plan, Pt[]> => {
    const ports = new Map(plans.map((p) => [p, [port(p.a, p.sA, p.alongA), port(p.b, p.sB, p.alongB)] as const]));
    // Grid lines through the stub ends (not the ports, which lie on box borders).
    const stubEnds = [...ports.values()].flatMap(([[, sa], [, sb]]) => [sa, sb]);
    const grid = new Grid(
      coords([...centersX, ...stubEnds.map((p) => p.x)], true),
      coords([...centersY, ...stubEnds.map((p) => p.y)], false),
      obstacles,
      boxes,
      pkgs.frames,
      scratch,
    );
    const dist = (p: Plan) => {
      const [[a], [b]] = ports.get(p)!;
      return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    };
    const out = new Map(keep);
    for (const pts of keep.values()) grid.use(pts);
    for (const plan of plans.filter((p) => !keep.has(p)).sort((p, q) => dist(p) - dist(q))) {
      const [[pA, stubA], [pB, stubB]] = ports.get(plan)!;
      const at = (pt: Pt, dir: number): Terminal => ({ from: pt, to: pt, dir, cost: 0, center: dir >= 2 ? pt.x : pt.y, tag: 0 });
      const found = grid.search([at(stubA, OUT[plan.sA])], [at(stubB, OUT[plan.sB] ^ 1)], true);
      if (found) grid.use(found.pts);
      out.set(plan, found ? straighten(simplify([pA, ...found.pts, pB]), obstacles) : plan.draft);
    }
    return out;
  };

  // Drafts only approximate the final routes: when the final routes would order a side's ends
  // differently, place the ports again by them and route the edges whose ports moved.
  const orders = placePorts((p) => p.draft);
  let final = routeAll();
  const placed = new Map(plans.map((p) => [p, `${p.alongA},${p.alongB}`]));
  if (placePorts((p) => final.get(p)!) !== orders) {
    final = routeAll(new Map([...final].filter(([p]) => placed.get(p) === `${p.alongA},${p.alongB}`)));
  }
  for (const [plan, pts] of final) routes.set(plan.e.key, pts);

  // 5. fan out interior segments that still share a line
  nudge([...final.values()], obstacles);
  return routes;
}

type Seg = { route: Pt[]; i: number };

/** Removes small Z jogs (a short segment between two runs in the same direction) by sliding
 *  one of the runs onto the other's line, when the route stays clear. Ports never move. */
function straighten(route: Pt[], obstacles: Rect[]): Pt[] {
  for (let k = 1; k + 2 < route.length; k++) {
    const [p, q] = [route[k], route[k + 1]];
    const horizontal = Math.abs(p.y - q.y) < 0.5;
    const delta = horizontal ? q.x - p.x : q.y - p.y;
    if (Math.abs(delta) >= JOG) continue;
    const before = horizontal ? p.y - route[k - 1].y : p.x - route[k - 1].x;
    const after = horizontal ? route[k + 2].y - q.y : route[k + 2].x - q.x;
    if (Math.sign(before) !== Math.sign(after)) continue; // a U turn, not a jog
    const move = (from: number, to: number, d: number) =>
      simplify(route.map((pt, n) => (n < from || n > to ? pt : horizontal ? { x: pt.x + d, y: pt.y } : { x: pt.x, y: pt.y + d })));
    for (const candidate of [k + 2 < route.length - 1 ? move(k + 1, k + 2, -delta) : null, k > 1 ? move(k - 1, k, delta) : null]) {
      if (candidate && usable(candidate, route, obstacles)) return straighten(candidate, obstacles);
    }
  }
  return route;
}

/** Whether `candidate` (a reworked `route`) leaves its ports the same way, with stubs of a usable
 *  length, without entering an obstacle. */
function usable(candidate: Pt[], route: Pt[], obstacles: Rect[]): boolean {
  const n = candidate.length, m = route.length;
  for (const [c0, c1, r0, r1] of [[candidate[0], candidate[1], route[0], route[1]], [candidate[n - 1], candidate[n - 2], route[m - 1], route[m - 2]]]) {
    const len = Math.abs(c1.x - c0.x) + Math.abs(c1.y - c0.y);
    if (Math.sign(c1.x - c0.x) !== Math.sign(r1.x - r0.x) || Math.sign(c1.y - c0.y) !== Math.sign(r1.y - r0.y) || len < MIN_STUB) return false;
  }
  for (let k = 0; k + 1 < n; k++) {
    let [p, q] = [candidate[k], candidate[k + 1]];
    if (k === 0) p = toward(p, q, CLEARANCE + 1);
    if (k === n - 2) q = toward(q, p, CLEARANCE + 1);
    if (hits(p, q, obstacles)) return false;
  }
  return true;
}

const hits = (p: Pt, q: Pt, obstacles: Rect[]) => {
  const x0 = Math.min(p.x, q.x), x1 = Math.max(p.x, q.x), y0 = Math.min(p.y, q.y), y1 = Math.max(p.y, q.y);
  return obstacles.some((r) => x1 > r.x && x0 < r.x + r.width && y1 > r.y && y0 < r.y + r.height);
};

/** Moves interior segments of different routes sharing a line NUDGE apart, ordered so the
 *  segments they connect to cross as little as possible. Routes are changed in place. */
function nudge(routes: Pt[][], obstacles: Rect[]) {
  for (const horizontal of [true, false]) {
    const at = (p: Pt) => (horizontal ? p.y : p.x); // the line's fixed coordinate
    const along = (p: Pt) => (horizontal ? p.x : p.y);
    const lines = new Map<number, Seg[]>();
    for (const route of routes) {
      for (let i = 1; i + 2 < route.length; i++) {
        const [p, q] = [route[i], route[i + 1]];
        if ((horizontal ? Math.abs(p.y - q.y) : Math.abs(p.x - q.x)) > 0.5) continue;
        const key = Math.round(at(p));
        lines.set(key, [...(lines.get(key) ?? []), { route, i }]);
      }
    }
    const span = ({ route, i }: Seg): [number, number] => {
      const u = along(route[i]), v = along(route[i + 1]);
      return u < v ? [u, v] : [v, u];
    };
    for (const segs of lines.values()) {
      if (segs.length < 2) continue;
      segs.sort((s, t) => span(s)[0] - span(t)[0]);
      // clusters of overlapping spans
      let cluster: Seg[] = [], end = -Infinity;
      const flush = () => {
        if (new Set(cluster.map((s) => s.route)).size > 1) fan(cluster, horizontal, obstacles);
        cluster = [];
      };
      for (const s of segs) {
        const [lo, hi] = span(s);
        if (cluster.length && lo >= end - 1) flush();
        end = cluster.length ? Math.max(end, hi) : hi;
        cluster.push(s);
      }
      flush();
    }
  }
}

function fan(cluster: Seg[], horizontal: boolean, obstacles: Rect[]) {
  const at = (p: Pt) => (horizontal ? p.y : p.x);
  const along = (p: Pt) => (horizontal ? p.x : p.y);
  const keyed = cluster.map((s) => {
    const { route, i } = s;
    const [p, q] = [route[i], route[i + 1]];
    const [lowEnd, lowNb, highNb] = along(p) < along(q) ? [p, route[i - 1], route[i + 2]] : [q, route[i + 2], route[i - 1]];
    const dLow = Math.sign(at(lowNb) - at(lowEnd)), dHigh = Math.sign(at(highNb) - at(lowEnd));
    const width = Math.abs(along(p) - along(q));
    // Both ends turn toward lower coordinates: innermost goes furthest; toward higher: outermost
    // first; mixed: by where the lower end is.
    const k1 = dLow + dHigh;
    const k2 = k1 < 0 ? width : k1 > 0 ? -width : dLow < 0 ? -along(lowEnd) : along(lowEnd);
    return { s, k1, k2 };
  });
  keyed.sort((u, v) => u.k1 - v.k1 || u.k2 - v.k2);
  keyed.forEach(({ s }, n) => {
    const offset = (n - (keyed.length - 1) / 2) * NUDGE;
    for (const o of [offset, offset / 2]) if (o && shift(s, o, horizontal, obstacles)) return;
  });
}

/** Shifts segment `i` across its line by `o` if the route stays clear of obstacles and the
 *  neighboring segments keep their direction (and the stubs at the ports a usable length). */
function shift({ route, i }: Seg, o: number, horizontal: boolean, obstacles: Rect[]): boolean {
  const moved = route.slice(i - 1, i + 3).map((p) => ({ ...p }));
  for (const k of [1, 2]) moved[k] = horizontal ? { x: moved[k].x, y: moved[k].y + o } : { x: moved[k].x + o, y: moved[k].y };
  for (const [k, isStub] of [[0, i - 1 === 0], [2, i + 2 === route.length - 1]] as const) {
    const [p, q] = [moved[k], moved[k + 1]];
    const [p0, q0] = [route[i - 1 + k], route[i + k]];
    const before = horizontal ? q0.y - p0.y : q0.x - p0.x, after = horizontal ? q.y - p.y : q.x - p.x;
    if (Math.sign(before) !== Math.sign(after) || Math.abs(after) < (isStub ? MIN_STUB : 2)) return false;
  }
  for (let k = 0; k < 3; k++) {
    let [p, q] = [moved[k], moved[k + 1]];
    // A stub starts on its own box: check it from just outside the clearance.
    if (k === 0 && i - 1 === 0) p = toward(p, q, CLEARANCE + 1);
    if (k === 2 && i + 2 === route.length - 1) q = toward(q, p, CLEARANCE + 1);
    if (hits(p, q, obstacles)) return false;
  }
  route[i] = moved[1];
  route[i + 1] = moved[2];
  return true;
}

/** `p` moved `d` toward `q`. */
function toward(p: Pt, q: Pt, d: number): Pt {
  const len = Math.hypot(q.x - p.x, q.y - p.y);
  return len <= d ? q : { x: p.x + ((q.x - p.x) / len) * d, y: p.y + ((q.y - p.y) / len) * d };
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

import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk.bundled.js';
import type { Head, Model } from './model';
import { EMPTY_PKG, elementSize, PKG_PAD, PKG_TAB } from './geometry';

// ELK is ~1.5 MB; load it on first layout.
let elk: Promise<{ layout(graph: ElkNode): Promise<ElkNode> }> | null = null;
const getElk = () => (elk ??= import('elkjs/lib/elk.bundled.js').then(({ default: ELK }) => new ELK()));

const PARENT_HEADS: Head[] = ['triangle', 'diamond_filled', 'diamond_hollow'];

// Layer order: the parent (triangle) or whole (diamond) end goes above; a plain arrow points
// down, so the dependent sits above its dependency. Otherwise keep text order.
function upperFirst(from: string, left: Head, to: string, right: Head): [string, string] {
  if (PARENT_HEADS.includes(left)) return [from, to];
  if (PARENT_HEADS.includes(right)) return [to, from];
  if (left !== 'none' && right === 'none') return [to, from];
  return [from, to];
}

// Full ELK layout of the model; returns absolute top-left positions of elements, and of the
// placeholders of empty packages (keyed `pkg:<id>`).
export async function elkLayout(model: Model): Promise<Map<string, [number, number]>> {
  const root: ElkNode = {
    id: '__root',
    children: [],
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': '28',
      'elk.layered.spacing.nodeNodeBetweenLayers': '48',
      'elk.layered.spacing.edgeNodeBetweenLayers': '20',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
    },
  };
  const pkgPadding = `[top=${PKG_PAD + PKG_TAB + 6},left=${PKG_PAD + 6},bottom=${PKG_PAD + 6},right=${PKG_PAD + 6}]`;
  const pkgs = new Map<string, ElkNode>();
  for (const p of model.packages) pkgs.set(p.id, { id: `pkg:${p.id}`, children: [], layoutOptions: { 'elk.padding': pkgPadding } });
  for (const p of model.packages) ((p.parent && pkgs.get(p.parent)) || root).children!.push(pkgs.get(p.id)!);
  const ids = new Set<string>();
  for (const el of model.elements) {
    ids.add(el.id);
    const node: ElkNode = { id: el.id, ...elementSize(el) };
    ((el.package && pkgs.get(el.package)) || root).children!.push(node);
  }
  const edges: ElkExtendedEdge[] = [];
  for (const r of model.relations) {
    if (!ids.has(r.from) || !ids.has(r.to) || r.from === r.to) continue;
    const [upper, lower] = upperFirst(r.from, r.leftHead, r.to, r.rightHead);
    edges.push({ id: `e${r.index}`, sources: [upper], targets: [lower] });
  }
  root.edges = edges;
  // ELK rejects empty compound nodes without a size; give them their frame's.
  const frame = { width: EMPTY_PKG.width + 2 * PKG_PAD, height: EMPTY_PKG.height + 2 * PKG_PAD + PKG_TAB };
  for (const n of pkgs.values()) if (!n.children!.length) Object.assign(n, frame);

  const out = await (await getElk()).layout(root);
  const result = new Map<string, [number, number]>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      if (ids.has(c.id)) result.set(c.id, [Math.round(x), Math.round(y)]);
      // An empty package: its placeholder, keyed by placeholderKey().
      else if (pkgs.has(c.id.slice(4)) && !c.children?.length) result.set(c.id, [Math.round(x + PKG_PAD), Math.round(y + PKG_PAD + PKG_TAB)]);
      walk(c, x, y);
    }
  };
  walk(out, 0, 0);
  return result;
}

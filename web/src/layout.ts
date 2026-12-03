import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk.bundled.js';
import type { Model } from './model';
import { elementSize, PKG_PAD, PKG_TAB } from './geometry';

// ELK is ~1.5 MB; load it on first layout.
let elk: Promise<{ layout(graph: ElkNode): Promise<ElkNode> }> | null = null;
const getElk = () => (elk ??= import('elkjs/lib/elk.bundled.js').then(({ default: ELK }) => new ELK()));

// Full ELK layout of the model; returns absolute top-left positions of elements.
export async function elkLayout(model: Model): Promise<Map<string, [number, number]>> {
  const root: ElkNode = {
    id: '__root',
    children: [],
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'DOWN',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': '40',
      'elk.layered.spacing.nodeNodeBetweenLayers': '60',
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
    // Put the "parent"/"whole" side above: reverse when the decoration sits only on the right end.
    const reverse = r.leftHead === 'none' && ['triangle', 'diamond_filled', 'diamond_hollow'].includes(r.rightHead);
    edges.push({ id: `e${r.index}`, sources: [reverse ? r.to : r.from], targets: [reverse ? r.from : r.to] });
  }
  root.edges = edges;
  // ELK rejects empty compound nodes without a size.
  for (const n of pkgs.values()) if (!n.children!.length) Object.assign(n, { width: 60, height: 40 });

  const out = await (await getElk()).layout(root);
  const result = new Map<string, [number, number]>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      if (ids.has(c.id)) result.set(c.id, [Math.round(x), Math.round(y)]);
      walk(c, x, y);
    }
  };
  walk(out, 0, 0);
  return result;
}

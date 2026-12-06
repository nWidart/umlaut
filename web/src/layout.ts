import type { ElkNode, ElkExtendedEdge } from 'elkjs/lib/elk.bundled.js';
import type { Head, ClassModel, Element, Relation } from './model';
import { EMPTY_PKG, elementSize, PKG_PAD, PKG_TAB, placeholderKey, type Size } from './geometry';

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

/** Width to height ratio aimed for: ELK packs unconnected boxes into rows of this shape, and of
 *  the two directions tried, the one closer to it wins. */
const ASPECT = 1.6;

const OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.padding': '[top=0,left=0,bottom=0,right=0]',
  'elk.aspectRatio': String(ASPECT),
  'elk.spacing.nodeNode': '28',
  'elk.spacing.componentComponent': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '48',
  'elk.layered.spacing.edgeNodeBetweenLayers': '20',
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
};

// A frame's content is inset as packageFrames draws it, plus a little slack.
const SLACK = 6;
const INSET: [number, number] = [PKG_PAD + SLACK, PKG_PAD + PKG_TAB + SLACK];
const FRAME: Size = { width: 2 * (PKG_PAD + SLACK), height: 2 * (PKG_PAD + SLACK) + PKG_TAB };

/** Width of the smallest ASPECT-shaped rect around a `width` by `height` box: lower fits a view better. */
const spread = ({ width = 0, height = 0 }: { width?: number; height?: number }) => Math.max(width, height * ASPECT);

/** A laid-out box: an element, or a package frame with its contents. `at` holds the top-left of
 *  each element and empty-package placeholder inside it, relative to its own top-left. */
interface Block extends Size {
  id: string;
  at: Map<string, [number, number]>;
}

/** Places `blocks` side by side, as one level of the diagram, and returns their bounds as a block.
 *  Relations between different blocks order them; each pair of blocks counts once, whichever way
 *  and however often they are related. */
async function arrange(id: string, blocks: Block[], relations: Relation[]): Promise<Block> {
  if (blocks.length === 1) return { ...blocks[0], id };
  const owner = new Map<string, string>();
  for (const b of blocks) for (const key of b.at.keys()) owner.set(key, b.id);
  const edges: ElkExtendedEdge[] = [];
  const pairs = new Set<string>();
  for (const r of relations) {
    const from = owner.get(r.from), to = owner.get(r.to);
    if (!from || !to || from === to) continue;
    const [upper, lower] = upperFirst(from, r.leftHead, to, r.rightHead);
    if (pairs.has(`${upper} ${lower}`) || pairs.has(`${lower} ${upper}`)) continue;
    pairs.add(`${upper} ${lower}`);
    edges.push({ id: `e${edges.length}`, sources: [upper], targets: [lower] });
  }
  // Tall boxes chained top to bottom make a column; side by side may fit the ratio better.
  // ELK writes into the graph it is given, so each run gets its own.
  const runs = await Promise.all((edges.length ? ['DOWN', 'RIGHT'] : ['DOWN']).map(async (direction) => (await getElk()).layout({
    id,
    children: blocks.map(({ id, width, height }) => ({ id, width, height })),
    edges: edges.map((e) => ({ ...e })),
    layoutOptions: { ...OPTIONS, 'elk.direction': direction },
  })));
  const best = runs.reduce((a, b) => (spread(b) < spread(a) ? b : a));
  const at = new Map<string, [number, number]>();
  const byId = new Map(blocks.map((b) => [b.id, b]));
  for (const c of best.children ?? []) {
    for (const [key, [x, y]] of byId.get(c.id)!.at) at.set(key, [(c.x ?? 0) + x, (c.y ?? 0) + y]);
  }
  return { id, width: best.width ?? 0, height: best.height ?? 0, at };
}

// One package at a time from the innermost out: each package's contents are laid out alone, then
// its frame is placed among its siblings. Suits large diagrams, whose packages stay compact.
async function byPackage(model: ClassModel, size: (el: Element) => Size): Promise<Block> {
  const known = new Set(model.packages.map((p) => p.id));
  const subpackages = new Map<string | null, string[]>();
  for (const p of model.packages) {
    const parent = p.parent && known.has(p.parent) ? p.parent : null;
    subpackages.set(parent, [...(subpackages.get(parent) ?? []), p.id]);
  }
  const elements = new Map<string | null, Block[]>();
  for (const el of model.elements) {
    const pkg = el.package && known.has(el.package) ? el.package : null;
    const block = { id: el.id, ...size(el), at: new Map([[el.id, [0, 0] as [number, number]]]) };
    elements.set(pkg, [...(elements.get(pkg) ?? []), block]);
  }

  const contents = async (pkg: string | null, id: string): Promise<Block> => {
    const kids = subpackages.get(pkg) ?? [];
    const own = elements.get(pkg) ?? [];
    const blocks = [...(await Promise.all(kids.map(frame))), ...own];
    return arrange(id, blocks, model.relations);
  };
  const frame = async (pkg: string): Promise<Block> => {
    const kids = subpackages.get(pkg) ?? [];
    const own = elements.get(pkg) ?? [];
    // A package holding nothing but one package is drawn as a single frame (see packageFrames).
    if (!own.length && kids.length === 1) return frame(kids[0]);
    const id = placeholderKey(pkg);
    const inner: Block = own.length || kids.length
      ? await contents(pkg, id)
      : { id, ...EMPTY_PKG, at: new Map([[id, [0, 0]]]) };
    const at = new Map<string, [number, number]>();
    for (const [key, [x, y]] of inner.at) at.set(key, [x + INSET[0], y + INSET[1]]);
    return { id, width: inner.width + FRAME.width, height: inner.height + FRAME.height, at };
  };

  return contents(null, '__root');
}

// The whole diagram in one layered pass, packages included. Suits small, well-connected diagrams:
// a package's classes can share rows with their neighbours in other packages.
async function whole(model: ClassModel, size: (el: Element) => Size): Promise<Block> {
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
  const pkgPadding = `[top=${INSET[1]},left=${INSET[0]},bottom=${PKG_PAD + SLACK},right=${PKG_PAD + SLACK}]`;
  const pkgs = new Map<string, ElkNode>();
  for (const p of model.packages) pkgs.set(p.id, { id: placeholderKey(p.id), children: [], layoutOptions: { 'elk.padding': pkgPadding } });
  for (const p of model.packages) ((p.parent && pkgs.get(p.parent)) || root).children!.push(pkgs.get(p.id)!);
  const ids = new Set<string>();
  for (const el of model.elements) {
    ids.add(el.id);
    const node: ElkNode = { id: el.id, ...size(el) };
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
  const empty = { width: EMPTY_PKG.width + 2 * PKG_PAD, height: EMPTY_PKG.height + 2 * PKG_PAD + PKG_TAB };
  for (const n of pkgs.values()) if (!n.children!.length) Object.assign(n, empty);

  const out = await (await getElk()).layout(root);
  const at = new Map<string, [number, number]>();
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0);
      const y = oy + (c.y ?? 0);
      if (ids.has(c.id)) at.set(c.id, [x, y]);
      // An empty package: its placeholder.
      else if (!c.children?.length) at.set(c.id, [x + INSET[0], y + INSET[1]]);
      walk(c, x, y);
    }
  };
  walk(out, 0, 0);
  return { id: '__root', width: out.width ?? 0, height: out.height ?? 0, at };
}

// Layout of the model: the whole diagram at once or package by package, whichever fits a view
// better. Returns absolute top-left positions of elements, and of the placeholders of empty
// packages (keyed `pkg:<id>`). Boxes are `size` large (by default as the canvas draws them).
export async function elkLayout(model: ClassModel, size: (el: Element) => Size = (el) => elementSize(el)): Promise<Map<string, [number, number]>> {
  const [a, b] = await Promise.all([whole(model, size), byPackage(model, size)]);
  const { at } = spread(b) < spread(a) ? b : a;
  return new Map([...at].map(([key, [x, y]]) => [key, [Math.round(x), Math.round(y)]]));
}

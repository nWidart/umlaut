import { drag, header, expect, node, open, test, HARBOR } from './helpers';
import type { Page } from '@playwright/test';

type Pt = { x: number; y: number };
type Box = { left: number; top: number; right: number; bottom: number };

/** Every drawn edge sampled every 2px, class boxes and package tabs, in screen pixels. */
function geometry(page: Page) {
  return page.evaluate(() => {
    const box = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const paths = [...document.querySelectorAll<SVGPathElement>('.react-flow__edge path.react-flow__edge-path')].map((path) => {
      const m = path.getScreenCTM()!;
      const pts: Pt[] = [];
      for (let d = 0, len = path.getTotalLength(); d <= len; d += 2) {
        const p = path.getPointAtLength(d);
        pts.push({ x: p.x * m.a + m.e, y: p.y * m.d + m.f });
      }
      return { id: path.closest('.react-flow__edge')!.getAttribute('data-id')!, pts };
    });
    const zoom = document.querySelector<SVGPathElement>('.react-flow__edge path')!.getScreenCTM()!.a;
    return {
      zoom,
      paths,
      boxes: [...document.querySelectorAll('.react-flow__node-element .uml-class, .react-flow__node-element .uml-note')].map(box),
      tabs: [...document.querySelectorAll('.uml-package-tab')].map(box),
    };
  });
}

const inside = (p: Pt, b: Box, inset: number) => p.x > b.left + inset && p.x < b.right - inset && p.y > b.top + inset && p.y < b.bottom - inset;

/** Points of the edges that run through a box or tab (none should). */
async function intrusions(page: Page) {
  const g = await geometry(page);
  return g.paths.flatMap(({ id, pts }) => {
    const hit = pts.find((p) => [...g.boxes, ...g.tabs].some((b) => inside(p, b, 1.5)));
    return hit ? [`${id} at ${Math.round(hit.x)},${Math.round(hit.y)}`] : [];
  });
}

test('edges go around class boxes and package tabs', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  expect(await intrusions(page)).toEqual([]);
});

test('edges keep going around boxes while a class is dragged across others', async ({ page }) => {
  await open(page, HARBOR, { inspector: false }); // a canvas wide enough for close-up cards
  const from = await header(page, 'org.example.harbor.shipping.service.VesselService');
  const past = await header(page, 'org.example.harbor.shipping.service.PalletService');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 5, from.y + 5, { steps: 2 });
  await page.mouse.move(past.x + 60, past.y + 120, { steps: 12 }); // below the service row, clear of other boxes
  expect(await intrusions(page)).toEqual([]);
  await page.mouse.up();
});

test('ports on one side of a class are at least an arrowhead apart', async ({ page }) => {
  const subs = ['Circle', 'Square', 'Triangle', 'Hexagon', 'Ellipse', 'Rhombus', 'Pentagon'];
  await open(page, `@startuml\ninterface Shape\n${subs.map((s) => `class ${s} implements Shape\n`).join('')}@enduml\n`);
  const g = await geometry(page);
  const shape = (await node(page, 'Shape').locator('.uml-class').boundingBox())!;
  const b = { left: shape.x, top: shape.y, right: shape.x + shape.width, bottom: shape.y + shape.height };
  // The ends touching Shape, grouped by the side they touch.
  const ends = g.paths.map(({ pts }) => pts[pts.length - 1]);
  const sides = new Map<string, number[]>();
  for (const p of ends) {
    const side = Math.abs(p.y - b.bottom) < 2 ? 'bottom' : Math.abs(p.y - b.top) < 2 ? 'top' : Math.abs(p.x - b.left) < 2 ? 'left' : Math.abs(p.x - b.right) < 2 ? 'right' : 'none';
    const along = side === 'top' || side === 'bottom' ? p.x : p.y;
    sides.set(side, [...(sides.get(side) ?? []), along]);
  }
  expect(sides.has('none'), 'every edge ends on a side of Shape').toBe(false);
  expect([...sides.values()].flat()).toHaveLength(subs.length);
  for (const [side, along] of sides) {
    along.sort((p, q) => p - q);
    for (let i = 1; i < along.length; i++) {
      expect(along[i] - along[i - 1], `ports on the ${side} side`).toBeGreaterThanOrEqual(18 * g.zoom); // triangle is 16 wide
    }
  }
});

test('parallel edges between the same classes are kept apart and do not cross', async ({ page }) => {
  // W sits close above the direct line, so the bundle has to share the space below.
  await open(page, [
    '@startuml', 'class A', 'class B', 'class W', 'A --> B', 'A ..> B', 'A *-- B', 'A o-- B',
    "' @pos A 0 0", "' @pos W 220 -40", "' @pos B 480 0", '@enduml', '',
  ].join('\n'));
  expect(await intrusions(page)).toEqual([]);
  const g = await geometry(page);
  expect(g.paths).toHaveLength(4);
  for (let i = 0; i < g.paths.length; i++) {
    for (let j = i + 1; j < g.paths.length; j++) {
      let closest = Infinity;
      for (const p of g.paths[i].pts) for (const q of g.paths[j].pts) closest = Math.min(closest, Math.hypot(p.x - q.x, p.y - q.y));
      expect(closest, `${g.paths[i].id} and ${g.paths[j].id}`).toBeGreaterThanOrEqual(6 * g.zoom);
    }
  }
});

test('routing 25 classes and 30 relations is fast enough to run on every drag frame', async ({ page }) => {
  await open(page);
  const ms = await page.evaluate(async () => {
    const { computeRoutes } = await import('/src/routing.ts' as string);
    // A grid of classes with relations between near and far neighbors, deterministic.
    const rects = new Map<string, { x: number; y: number; width: number; height: number }>();
    for (let i = 0; i < 25; i++) rects.set(`c${i}`, { x: (i % 5) * 260 + ((i * 37) % 50), y: Math.floor(i / 5) * 170 + ((i * 53) % 40), width: 130 + ((i * 71) % 90), height: 50 + ((i * 29) % 60) });
    const edges = Array.from({ length: 30 }, (_, k) => ({ key: `e${k}`, from: `c${(k * 7) % 25}`, to: `c${(k * 11 + 3) % 25}` }));
    computeRoutes(rects, edges); // warm up
    const t0 = performance.now();
    for (let n = 0; n < 10; n++) computeRoutes(rects, edges);
    return (performance.now() - t0) / 10;
  });
  expect(ms).toBeLessThan(30);
});

test('a diagram too big to route every frame routes in a worker, and edges follow a dragged class', async ({ page }) => {
  // Four long rows of classes with relations between far ones.
  const n = 200, cols = 50;
  const rels = Array.from({ length: 120 }, (_, k) => [`C${k % n}`, `C${(k * 37 + 11) % n}`]).filter(([a, b]) => a !== b);
  await page.setViewportSize({ width: 3600, height: 1400 }); // classes big enough to grab
  await open(page, [
    '@startuml',
    ...Array.from({ length: n }, (_, i) => `class C${i}`),
    ...rels.map(([a, b]) => `${a} --> ${b}`),
    ...Array.from({ length: n }, (_, i) => `' @pos C${i} ${(i % cols) * 180} ${Math.floor(i / cols) * 120}`),
    '@enduml', '',
  ].join('\n'));
  const edgePaths = page.locator('.react-flow__edge path.react-flow__edge-path');
  await expect(edgePaths).toHaveCount(rels.length);

  const moved = 'C0';
  const degree = rels.filter((r) => r.includes(moved)).length;
  /** Edge ends on the border of the moved class. */
  const endsOnMoved = async () => {
    const b = (await node(page, moved).locator('.uml-class').boundingBox())!;
    const near = (v: number, lo: number, hi: number) => v > lo - 2 && v < hi + 2;
    const onBorder = (p: Pt) =>
      ((Math.abs(p.x - b.x) < 2 || Math.abs(p.x - b.x - b.width) < 2) && near(p.y, b.y, b.y + b.height)) ||
      ((Math.abs(p.y - b.y) < 2 || Math.abs(p.y - b.y - b.height) < 2) && near(p.x, b.x, b.x + b.width));
    const ends = await page.evaluate(() => [...document.querySelectorAll<SVGPathElement>('.react-flow__edge path.react-flow__edge-path')].flatMap((path) => {
      const m = path.getScreenCTM()!;
      return [0, path.getTotalLength()].map((d) => path.getPointAtLength(d)).map((p) => ({ x: p.x * m.a + m.e, y: p.y * m.d + m.f }));
    }));
    return ends.filter(onBorder).length;
  };
  expect(await endsOnMoved()).toBe(degree);

  const from = await header(page, moved);
  await drag(page, from, { x: from.x + 40, y: from.y + 200 }); // below the rows
  await expect.poll(endsOnMoved).toBe(degree);
  expect(page.workers()).toHaveLength(1);
});

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, ConnectionMode, Controls, ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow,
  type NodeChange, type OnConnectEnd, type OnNodeDrag,
} from '@xyflow/react';
import fixture from '../../fixtures/library.puml?raw';
import * as core from './core';
import { Editor, type EditorHandle } from './Editor';
import { MarkerDefs, edgeTypes, type RelationEdge } from './edges';
import { elementSize, packageFrames, type Rect } from './geometry';
import { elkLayout } from './layout';
import { EDITABLE_KINDS, type Model, type Range, type RelationKind, type TextEdit } from './model';
import { nodeTypes, type ElementNode, type PackageNode } from './nodes';
import { computeRoutes } from './routing';

const KIND_ARROWS: Record<RelationKind, string> = {
  extension: '--|>', implementation: '..|>', composition: '*--', aggregation: 'o--', dependency: '..>',
  association: '--', directed_association: '-->', link: '..', other: '?',
};

type Positions = Map<string, [number, number]>;
type Popover = { index: number; x: number; y: number };

export function App() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  );
}

function Workspace() {
  const editor = useRef<EditorHandle>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [model, setModel] = useState<Model | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [fallback, setFallback] = useState<Positions>(new Map());
  const [elementNodes, setElementNodes] = useState<ElementNode[]>([]);
  const [popover, setPopover] = useState<Popover | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;
  const nodesRef = useRef(elementNodes);
  nodesRef.current = elementNodes;
  // Set below once commitPositions exists; package tabs call it through a stable wrapper.
  const grabPackage = useRef<(pkg: string, e: ReactPointerEvent) => void>(() => {});
  const onGrab = useCallback((pkg: string, e: ReactPointerEvent) => grabPackage.current(pkg, e), []);
  const pending = useRef<number | undefined>(undefined);
  const { fitView, screenToFlowPosition } = useReactFlow();

  const reparse = useCallback((text: string) => {
    if (!ready) return;
    try {
      setModel(core.parse(text));
      setParseError(null);
    } catch (e) {
      setParseError(e instanceof Error ? e.message : String(e)); // keep the last good model on screen
    }
  }, [ready]);

  useEffect(() => {
    core.loadCore().then(() => setReady(true), (e) => setStatus(`Failed to load core: ${e}`));
  }, []);
  useEffect(() => { if (ready && editor.current) reparse(editor.current.getText()); }, [ready, reparse]);

  const onTextChange = useCallback((text: string) => {
    clearTimeout(pending.current);
    pending.current = window.setTimeout(() => { pending.current = undefined; reparse(text); }, 150);
  }, [reparse]);

  // Run a core edit against the live text and apply the resulting minimal edits to the editor.
  const runEdit = useCallback((edit: (text: string) => TextEdit[]) => {
    if (!ready || !editor.current) return;
    const text = editor.current.getText();
    if (pending.current !== undefined) { clearTimeout(pending.current); pending.current = undefined; reparse(text); }
    try {
      editor.current.applyEdits(edit(text));
      setStatus(null);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : String(e));
    }
  }, [ready, reparse]);

  // ELK places elements that have no "' @pos" line yet.
  useEffect(() => {
    if (!model || model.elements.every((el) => el.position || fallback.has(el.id))) return;
    let cancelled = false;
    elkLayout(model).then((pos) => {
      if (cancelled) return;
      setFallback((prev) => {
        const next = new Map(prev);
        for (const el of model.elements) if (!el.position && !next.has(el.id) && pos.has(el.id)) next.set(el.id, pos.get(el.id)!);
        return next;
      });
    }).catch((e) => setStatus(`Layout failed: ${e}`));
    return () => { cancelled = true; };
  }, [model, fallback]);

  useEffect(() => {
    if (!model) return;
    setElementNodes((prev) => {
      const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
      return model.elements.flatMap((el): ElementNode[] => {
        const pos = el.position ?? fallback.get(el.id);
        if (!pos) return [];
        return [{
          id: el.id, type: 'element', position: { x: pos[0], y: pos[1] }, ...elementSize(el),
          data: { el }, selected: selected.has(el.id), zIndex: 100,
        }];
      });
    });
  }, [model, fallback]);

  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !elementNodes.length) return;
    fitted.current = true;
    requestAnimationFrame(() => fitView({ padding: 0.08 }));
  }, [elementNodes, fitView]);

  const packageNodes = useMemo((): PackageNode[] => {
    if (!model) return [];
    const rects = new Map<string, Rect>(elementNodes.map((n) => [n.id, { ...n.position, width: n.width!, height: n.height! }]));
    return packageFrames(model.packages, model.elements, rects).map(({ pkg, rect, depth }) => ({
      id: `pkg:${pkg.id}`, type: 'package', position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height,
      data: { pkg, onGrab }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: depth,
    }));
  }, [model, elementNodes, onGrab]);

  const nodes = useMemo(() => [...packageNodes, ...elementNodes], [packageNodes, elementNodes]);

  const visibleRelations = useMemo(() => {
    const shown = new Set(elementNodes.map((n) => n.id));
    return (model?.relations ?? []).filter((r) => r.hidden !== true && shown.has(r.from) && shown.has(r.to));
  }, [model, elementNodes]);

  // Routed globally (ports are shared per box side); recomputed live while dragging.
  const routes = useMemo(() => {
    const rects = new Map<string, Rect>(elementNodes.map((n) => [n.id, { ...n.position, width: n.width!, height: n.height! }]));
    return computeRoutes(rects, visibleRelations.map((r) => ({ key: `r${r.index}`, from: r.from, to: r.to })));
  }, [elementNodes, visibleRelations]);

  const edges = useMemo((): RelationEdge[] => visibleRelations.map((rel) => {
    const id = `r${rel.index}`;
    const highlight = hovered !== null && (rel.from === hovered || rel.to === hovered);
    return {
      id, type: 'relation', source: rel.from, target: rel.to, selected: id === selectedEdge, zIndex: highlight ? 1 : 0,
      data: { rel, route: routes.get(id) ?? [], highlight },
    };
  }), [visibleRelations, routes, hovered, selectedEdge]);

  // Editor cursor -> canvas selection: innermost element containing the cursor, else a relation.
  const onCursor = useCallback((offset: number) => {
    const m = modelRef.current;
    if (!m) return;
    const inside = (r: Range) => r.start <= offset && offset <= r.end;
    const el = m.elements
      .filter((e) => inside(e.range))
      .sort((a, b) => a.range.end - a.range.start - (b.range.end - b.range.start))[0];
    const rel = el ? undefined : m.relations.find((r) => inside(r.range));
    setElementNodes((nds) => nds.map((n) => (n.selected === (n.id === el?.id) ? n : { ...n, selected: n.id === el?.id })));
    setSelectedEdge(rel ? `r${rel.index}` : null);
    setPopover(null);
  }, []);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const own = changes.filter((c) => c.type !== 'add' && !c.id.startsWith('pkg:')) as NodeChange<ElementNode>[];
    setElementNodes((nds) => applyNodeChanges(own, nds));
  }, []);

  const commitPositions = useCallback((positions: Record<string, [number, number]>) => {
    runEdit((text) => core.setPositions(text, positions));
  }, [runEdit]);

  // Dragging a package tab moves every element in the package (and its subpackages) by the same
  // delta, live, then commits all positions in one edit.
  grabPackage.current = (pkg, e) => {
    const m = modelRef.current;
    if (!m || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const inPkg = new Set(m.elements.filter((el) => el.package === pkg || el.package?.startsWith(`${pkg}.`)).map((el) => el.id));
    const start = new Map(nodesRef.current.filter((n) => inPkg.has(n.id)).map((n) => [n.id, n.position]));
    const origin = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    let delta = { x: 0, y: 0 };
    const move = (ev: PointerEvent) => {
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      delta = { x: p.x - origin.x, y: p.y - origin.y };
      setElementNodes((nds) => nds.map((n) => {
        const s0 = start.get(n.id);
        return s0 ? { ...n, position: { x: s0.x + delta.x, y: s0.y + delta.y } } : n;
      }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!delta.x && !delta.y) return;
      commitPositions(Object.fromEntries([...start].map(([id, p]) => [id, [Math.round(p.x + delta.x), Math.round(p.y + delta.y)]])));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onNodeDragStop: OnNodeDrag<ElementNode | PackageNode> = useCallback((_event, _node, dragged) => {
    const moved = dragged.filter((n) => n.type === 'element');
    if (moved.length) commitPositions(Object.fromEntries(moved.map((n) => [n.id, [Math.round(n.position.x), Math.round(n.position.y)]])));
  }, [commitPositions]);

  const autoLayout = useCallback(async () => {
    if (!model) return;
    try {
      const pos = await elkLayout(model);
      setFallback(new Map());
      commitPositions(Object.fromEntries(pos));
    } catch (e) {
      setStatus(`Layout failed: ${e}`);
    }
  }, [model, commitPositions]);

  const select = useCallback((r: Range) => editor.current?.select(r), []);

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    const from = state.fromNode?.id;
    let to = state.toNode?.id;
    if (!to) {
      const p = 'changedTouches' in event ? event.changedTouches[0] : event;
      to = document.elementFromPoint(p.clientX, p.clientY)?.closest('.react-flow__node')?.getAttribute('data-id') ?? undefined;
    }
    if (!from || !to || from === to || to.startsWith('pkg:')) return;
    runEdit((text) => core.addRelation(text, from, to, 'directed_association'));
  }, [runEdit]);

  const relation = popover && model?.relations[popover.index];
  const diagnostics = model?.diagnostics ?? [];

  return (
    <div className="app">
      <header className="toolbar">
        <strong>umlaut</strong>
        <button onClick={autoLayout} disabled={!model}>Auto layout</button>
        <button onClick={() => fitView({ padding: 0.08, duration: 200 })}>Fit</button>
        <span className="muted">{diagnostics.length} diagnostic{diagnostics.length === 1 ? '' : 's'}</span>
        {status && <span className="status error">{status}</span>}
      </header>
      <div className="split">
        <aside className="source-pane">
          <Editor ref={editor} initial={fixture} onChange={onTextChange} onCursor={onCursor} />
          <div className="diagnostics">
            {parseError && <div className="diag error">Parse failed: {parseError}</div>}
            {diagnostics.map((d, i) => (
              <button key={i} className={`diag ${d.severity}`} onClick={() => select(d.range)}>
                {d.severity}: {d.message}
              </button>
            ))}
            {!parseError && !diagnostics.length && <div className="muted">No diagnostics</div>}
          </div>
        </aside>
        <main className="canvas" ref={canvas}>
          <MarkerDefs />
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={onNodeDragStop}
            onNodeClick={(_, n) => {
              setSelectedEdge(null);
              if (n.type === 'element') select((n as ElementNode).data.el.range);
            }}
            onNodeMouseEnter={(_, n) => { if (n.type === 'element') setHovered(n.id); }}
            onNodeMouseLeave={() => setHovered(null)}
            onEdgeClick={(e, edge) => {
              const rel = (edge as RelationEdge).data!.rel;
              select(rel.range);
              setSelectedEdge(edge.id);
              setElementNodes((nds) => nds.map((n) => (n.selected ? { ...n, selected: false } : n)));
              const box = canvas.current!.getBoundingClientRect();
              setPopover({ index: rel.index, x: e.clientX - box.left, y: e.clientY - box.top });
            }}
            onPaneClick={() => { setPopover(null); setSelectedEdge(null); }}
            onConnectEnd={onConnectEnd}
            connectionMode={ConnectionMode.Loose}
            deleteKeyCode={null}
            minZoom={0.1}
            proOptions={{ hideAttribution: false }}
          >
            <Background gap={24} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {relation && (
            <div className="popover" style={{ left: popover!.x, top: popover!.y }} onKeyDown={(e) => e.key === 'Escape' && setPopover(null)}>
              {relation.editable ? (
                <>
                  <div className="popover-title">Relation type</div>
                  {EDITABLE_KINDS.map((k) => (
                    <button
                      key={k}
                      className={k === relation.kind ? 'active' : ''}
                      onClick={() => { runEdit((text) => core.setRelationKind(text, relation.index, k)); setPopover(null); }}
                    >
                      <code>{KIND_ARROWS[k]}</code> {k.replace('_', ' ')}
                    </button>
                  ))}
                </>
              ) : (
                <div className="popover-title">Defined by an implements/extends clause; edit it in the text.</div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

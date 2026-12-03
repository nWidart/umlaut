import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, ConnectionMode, Controls, ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow,
  type NodeChange, type OnConnectEnd, type OnNodeDrag, type XYPosition,
} from '@xyflow/react';
import { ClassDialog, ELEMENT_KINDS, type DialogRequest } from './ClassDialog';
import { ContextMenu, type MenuItem, type MenuState } from './ContextMenu';
import { ErrorBoundary } from './ErrorBoundary';
import { RelationDialog } from './RelationDialog';
import * as core from './core';
import { Editor, type EditorHandle } from './Editor';
import type { Host } from './host';
import { KIND_ARROWS, MarkerDefs, edgeTypes, kindLabel, type RelationEdge } from './edges';
import { PKG_PAD, elementSize, packageFrames, tabRect, type PackageFrame, type Rect } from './geometry';
import { InteractionContext, type Interaction } from './interaction';
import { elkLayout } from './layout';
import { EDITABLE_KINDS, type ElementKind, type Model, type Range, type RelationKind } from './model';
import { nodeTypes, type ElementNode, type PackageNode } from './nodes';
import { computeRoutes } from './routing';
import { Splitter, useSourcePane } from './Splitter';
import { diffEdit, sequence, type Step } from './textEdits';

type Positions = Map<string, [number, number]>;

const shortName = (id: string) => id.slice(id.lastIndexOf('.') + 1);
const join = (pkg: string | null, name: string) => (pkg ? `${pkg}.${name}` : name);
const rectOf = (n: ElementNode): Rect => ({ ...n.position, width: n.width!, height: n.height! });
const isMac = navigator.platform.startsWith('Mac');
const MOD = isMac ? '⌘' : 'Ctrl+';

/** Deepest package frame containing `p`. */
function frameAt(frames: PackageFrame[], p: XYPosition): PackageFrame | undefined {
  return frames
    .filter(({ rect: r }) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height)
    .sort((a, b) => b.depth - a.depth)[0];
}

const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA');

export function App({ host }: { host: Host }) {
  // Loading another file starts a fresh workspace (editor history, layout, selection).
  const doc = useSyncExternalStore(host.subscribe, host.document);
  return (
    <ReactFlowProvider key={doc.id}>
      <Workspace host={host} initial={doc.text} />
    </ReactFlowProvider>
  );
}

function Workspace({ host, initial }: { host: Host; initial: string }) {
  const editor = useRef<EditorHandle>(null);
  const [ready, setReady] = useState(false);
  const [model, setModel] = useState<Model | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [fallback, setFallback] = useState<Positions>(new Map());
  const [elementNodes, setElementNodes] = useState<ElementNode[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogRequest | null>(null);
  const [relationDialog, setRelationDialog] = useState<number | null>(null);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [lastKind, setLastKind] = useState<RelationKind>('directed_association');
  const { pane, setPane, toggle: togglePane, show: showPane } = useSourcePane();

  const modelRef = useRef(model);
  modelRef.current = model;
  const nodesRef = useRef(elementNodes);
  nodesRef.current = elementNodes;
  const dropTargetRef = useRef(dropTarget);
  dropTargetRef.current = dropTarget;
  /** Element to select as soon as its node exists (after it was created or renamed). */
  const pendingSelect = useRef<string | null>(null);
  const pending = useRef<number | undefined>(undefined);
  const toastTimer = useRef<number | undefined>(undefined);
  const { fitView, screenToFlowPosition } = useReactFlow();

  const showToast = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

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
    core.loadCore().then(() => setReady(true), (e) => showToast(`Failed to load core: ${e}`));
  }, [showToast]);
  useEffect(() => { if (ready && editor.current) reparse(editor.current.getText()); }, [ready, reparse]);

  const onTextChange = useCallback((text: string) => {
    host.textChanged(text);
    clearTimeout(pending.current);
    pending.current = window.setTimeout(() => { pending.current = undefined; reparse(text); }, 150);
  }, [host, reparse]);

  /** Runs core commands on the live text as one undoable edit and re-parses immediately.
   *  Returns the new model, or null when a command refused (the reason is shown as a toast). */
  const runEdit = useCallback((steps: Step | Step[]): Model | null => {
    if (!ready || !editor.current) return null;
    try {
      const { batches, text } = sequence(editor.current.getText(), Array.isArray(steps) ? steps : [steps]);
      editor.current.applyEdits(batches);
      clearTimeout(pending.current);
      pending.current = undefined;
      const m = core.parse(text);
      setModel(m);
      setParseError(null);
      return m;
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e));
      return null;
    }
  }, [ready, showToast]);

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
    }).catch((e) => showToast(`Layout failed: ${e}`));
    return () => { cancelled = true; };
  }, [model, fallback, showToast]);

  useEffect(() => {
    if (!model) return;
    setElementNodes((prev) => {
      const selected = new Set(prev.filter((n) => n.selected).map((n) => n.id));
      const select = pendingSelect.current;
      if (select && model.elements.some((el) => el.id === select)) {
        selected.clear();
        selected.add(select);
        pendingSelect.current = null;
      }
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

  // Package tabs call this through a stable wrapper (set below once commitPositions exists).
  const grabPackage = useRef<(pkg: string, e: ReactPointerEvent) => void>(() => {});
  const onGrab = useCallback((pkg: string, e: ReactPointerEvent) => grabPackage.current(pkg, e), []);

  const frames = useMemo(() => {
    if (!model) return [];
    return packageFrames(model.packages, model.elements, new Map(elementNodes.map((n) => [n.id, rectOf(n)])));
  }, [model, elementNodes]);

  const packageNodes = useMemo((): PackageNode[] => frames.map(({ pkg, label, rect, depth }) => ({
    id: `pkg:${pkg.id}`, type: 'package', position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height,
    data: { pkg, label, onGrab, dropTarget: pkg.id === dropTarget }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: depth,
  })), [frames, onGrab, dropTarget]);

  const nodes = useMemo(() => [...packageNodes, ...elementNodes], [packageNodes, elementNodes]);

  const visibleRelations = useMemo(() => {
    const shown = new Set(elementNodes.map((n) => n.id));
    return (model?.relations ?? []).filter((r) => r.hidden !== true && shown.has(r.from) && shown.has(r.to));
  }, [model, elementNodes]);

  // Routed globally (ports are shared per box side); recomputed live while dragging.
  const routes = useMemo(() => {
    const rects = new Map<string, Rect>(elementNodes.map((n) => [n.id, rectOf(n)]));
    const pkgs = { tabs: frames.map(tabRect), frames: frames.map((f) => f.rect) };
    return computeRoutes(rects, visibleRelations.map((r) => ({ key: `r${r.index}`, from: r.from, to: r.to })), pkgs);
  }, [elementNodes, visibleRelations, frames]);

  const edges = useMemo((): RelationEdge[] => visibleRelations.map((rel) => {
    const id = `r${rel.index}`;
    const highlight = hovered !== null && (rel.from === hovered || rel.to === hovered);
    return {
      id, type: 'relation', source: rel.from, target: rel.to, selected: id === selectedEdge, zIndex: highlight || id === selectedEdge ? 1 : 0,
      data: { rel, route: routes.get(id) ?? [], highlight },
    };
  }), [visibleRelations, routes, hovered, selectedEdge]);

  const selectNode = useCallback((id: string | null) => {
    setElementNodes((nds) => nds.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
  }, []);

  const selectEdge = useCallback((id: string | null) => {
    setSelectedEdge(id);
    if (id) selectNode(null);
  }, [selectNode]);

  // Editor cursor -> canvas selection: innermost element containing the cursor, else a relation.
  const onCursor = useCallback((offset: number) => {
    const m = modelRef.current;
    if (!m) return;
    const inside = (r: Range) => r.start <= offset && offset <= r.end;
    const el = m.elements
      .filter((e) => inside(e.range))
      .sort((a, b) => a.range.end - a.range.start - (b.range.end - b.range.start))[0];
    const rel = el ? undefined : m.relations.find((r) => inside(r.range));
    selectNode(el?.id ?? null);
    setSelectedEdge(rel ? `r${rel.index}` : null);
  }, [selectNode]);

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

  // While one element is dragged, the package frame under the pointer (ignoring the element
  // itself) becomes the drop target; dropping there moves the declaration into that package.
  const onNodeDrag: OnNodeDrag<ElementNode | PackageNode> = useCallback((event, _node, dragged) => {
    const m = modelRef.current;
    if (!m || dragged.length !== 1 || dragged[0].type !== 'element') return;
    const id = dragged[0].id;
    const el = m.elements.find((e) => e.id === id);
    if (!el?.declared) return;
    const p = 'clientX' in event ? event : event.touches[0];
    const others = new Map(nodesRef.current.filter((n) => n.id !== id).map((n) => [n.id, rectOf(n)]));
    const frame = frameAt(packageFrames(m.packages, m.elements, others), screenToFlowPosition({ x: p.clientX, y: p.clientY }));
    // Packages that already contain the class are not targets: frames grow to keep it, so
    // dragging past the edge of its own package must not silently move it to a parent.
    const pkg = frame?.pkg.id;
    const contains = pkg !== undefined && (el.package === pkg || (el.package ?? '').startsWith(`${pkg}.`));
    const target = pkg !== undefined && !contains ? pkg : null;
    if (target !== dropTargetRef.current) setDropTarget(target);
  }, [screenToFlowPosition]);

  const onNodeDragStop: OnNodeDrag<ElementNode | PackageNode> = useCallback((_event, _node, dragged) => {
    const moved = dragged.filter((n) => n.type === 'element');
    const target = dropTargetRef.current;
    setDropTarget(null);
    const pos = (n: ElementNode | PackageNode): [number, number] => [Math.round(n.position.x), Math.round(n.position.y)];
    if (target && moved.length === 1) {
      const [n] = moved;
      const newId = join(target, shortName(n.id));
      const m = runEdit([
        (t) => core.moveElement(t, n.id, target),
        (t) => core.setPositions(t, { [newId]: pos(n) }),
      ]);
      if (m) {
        pendingSelect.current = newId;
        return;
      }
    }
    if (moved.length) commitPositions(Object.fromEntries(moved.map((n) => [n.id, pos(n)])));
  }, [commitPositions, runEdit]);

  const autoLayout = useCallback(async () => {
    if (!model) return;
    try {
      const pos = await elkLayout(model);
      setFallback(new Map());
      commitPositions(Object.fromEntries(pos));
    } catch (e) {
      showToast(`Layout failed: ${e}`);
    }
  }, [model, commitPositions, showToast]);

  const fit = useCallback(() => fitView({ padding: 0.08, duration: 200 }), [fitView]);
  const select = useCallback((r: Range) => editor.current?.select(r), []);
  const showInSource = useCallback((r: Range) => { showPane(); select(r); }, [showPane, select]);

  const createElement = useCallback((kind: ElementKind, pkg: string | null, at: XYPosition) => {
    setMenu(null);
    setDialog({ mode: 'create', kind, pkg, anchor: [Math.round(at.x - 60), Math.round(at.y - 15)] });
  }, []);

  const canvasEl = useRef<HTMLElement>(null);
  const addClassAtCenter = useCallback(() => {
    const r = canvasEl.current?.getBoundingClientRect();
    if (!r) return;
    const at = screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    createElement('class', frameAt(frames, at)?.pkg.id ?? null, at);
  }, [screenToFlowPosition, createElement, frames]);

  const openEditor = useCallback((id: string) => {
    const n = nodesRef.current.find((x) => x.id === id);
    const el = modelRef.current?.elements.find((e) => e.id === id);
    if (!el || el.kind === 'note') return;
    setMenu(null);
    setDialog({ mode: 'edit', id, anchor: [Math.round(n?.position.x ?? 0), Math.round(n?.position.y ?? 0)] });
  }, []);

  const getText = useCallback(() => editor.current?.getText() ?? '', []);

  useEffect(() => host.connect({
    getText,
    replaceText: (text) => editor.current?.applyEdits([[diffEdit(getText(), text)]]),
  }), [host, getText]);

  // Browser-test hook, dev server only: read or replace the whole source.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __umlaut?: object };
    w.__umlaut = {
      getText,
      setText: (text: string) => editor.current?.applyEdits([[{ start: 0, end: getText().length, insert: text }]]),
      ready: () => ready && modelRef.current !== null,
      model: () => modelRef.current,
    };
  }, [getText, ready]);

  // Relation statements open the relation editor; extends/implements clauses are edited on the class.
  const openRelationEditor = useCallback((index: number) => {
    const rel = modelRef.current?.relations[index];
    if (!rel) return;
    setMenu(null);
    if (rel.editable) setRelationDialog(index);
    else if (rel.arrow === 'extends' || rel.arrow === 'implements') openEditor(rel.from);
    else showToast('This link belongs to the note; edit it in the source');
  }, [openEditor, showToast]);

  const saveDialog = useCallback((steps: Step[], selectId: string) => {
    if (!runEdit(steps)) return false;
    pendingSelect.current = selectId;
    setSelectedEdge(null);
    return true;
  }, [runEdit]);

  const deleteElements = useCallback((ids: string[]) => {
    runEdit(ids.map((id) => (t: string) => core.deleteElement(t, id)));
  }, [runEdit]);

  const moveTo = useCallback((id: string, target: string | null) => {
    const frame = frames.find((f) => f.pkg.id === target);
    const newId = join(target, shortName(id));
    const steps: Step[] = [(t) => core.moveElement(t, id, target)];
    // Drop it just inside the bottom of the target frame so it lands visibly in the package.
    if (frame) steps.push((t) => core.setPositions(t, { [newId]: [Math.round(frame.rect.x + PKG_PAD), Math.round(frame.rect.y + frame.rect.height)] }));
    if (runEdit(steps)) pendingSelect.current = newId;
  }, [frames, runEdit]);

  const kindItems = useCallback((id: string): MenuItem[] => {
    const el = modelRef.current?.elements.find((e) => e.id === id);
    return ELEMENT_KINDS.map(([k, label]) => ({
      label,
      checked: el?.kind === k,
      disabled: !el?.declared,
      action: () => runEdit((t) => core.setElementKind(t, id, k)),
    }));
  }, [runEdit]);

  const interaction = useMemo((): Interaction => ({
    openEditor,
    openRelationEditor,
    openKindMenu: (id, x, y) => setMenu({ x, y, title: 'Kind', items: kindItems(id) }),
    setRelationKind: (index, kind) => {
      if (runEdit((t) => core.setRelationKind(t, index, kind))) setLastKind(kind);
    },
    swapRelation: (index) => {
      const r = modelRef.current?.relations[index];
      if (!r) return;
      runEdit((t) => core.updateRelation(t, index, {
        from: r.to, to: r.from, kind: r.kind, label: r.label, fromCard: r.toCard, toCard: r.fromCard, direction: r.direction,
      }));
    },
    deleteRelation: (index) => {
      if (runEdit((t) => core.deleteRelation(t, index))) setSelectedEdge(null);
    },
  }), [openEditor, openRelationEditor, runEdit, kindItems]);

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    const from = state.fromNode?.id;
    let to = state.toNode?.id;
    if (!to) {
      const p = 'changedTouches' in event ? event.changedTouches[0] : event;
      to = document.elementFromPoint(p.clientX, p.clientY)?.closest('.react-flow__node')?.getAttribute('data-id') ?? undefined;
    }
    if (!from || !to || from === to || to.startsWith('pkg:')) return;
    const m = runEdit((text) => core.addRelation(text, from, to, lastKind));
    // Select the new relation so its type is one click (or key) away.
    const rel = m?.relations.filter((r) => r.from === from && r.to === to).at(-1);
    if (rel) selectEdge(`r${rel.index}`);
  }, [runEdit, lastKind, selectEdge]);

  const paneMenu = (x: number, y: number): MenuItem[] => {
    const at = screenToFlowPosition({ x, y });
    const pkg = frameAt(frames, at)?.pkg.id ?? null;
    const where = pkg ? ` in ${shortName(pkg)}` : '';
    return [
      ...ELEMENT_KINDS.slice(0, 5).map(([k, label]): MenuItem => ({
        label: `New ${label.toLowerCase()}${where}`,
        hint: k === 'class' ? 'double-click' : undefined,
        action: () => createElement(k, pkg, at),
      })),
      { separator: true },
      { label: 'Auto layout', action: autoLayout },
      { label: 'Fit view', action: fit },
      { separator: true },
      { label: pane.collapsed ? 'Show source' : 'Hide source', hint: `${MOD}\\`, action: togglePane },
    ];
  };

  const nodeMenu = (id: string): MenuItem[] => {
    const m = modelRef.current!;
    const el = m.elements.find((e) => e.id === id)!;
    const packages = [...m.packages].sort((a, b) => a.id.localeCompare(b.id));
    return [
      { label: 'Edit…', hint: '↵', disabled: el.kind === 'note', action: () => openEditor(id) },
      { label: 'Kind', disabled: el.kind === 'note', items: kindItems(id) },
      {
        label: 'Move to',
        disabled: !el.declared,
        items: [
          { label: 'Diagram root', checked: !el.package, disabled: !el.package, action: () => moveTo(id, null) },
          { separator: true },
          ...packages.map((p): MenuItem => ({ label: p.id, checked: el.package === p.id, disabled: el.package === p.id, action: () => moveTo(id, p.id) })),
        ],
      },
      { separator: true },
      { label: 'Show in source', action: () => showInSource(el.range) },
      { separator: true },
      { label: 'Delete', hint: '⌫', danger: true, action: () => deleteElements([id]) },
    ];
  };

  const edgeMenu = (index: number): MenuItem[] => {
    const rel = modelRef.current!.relations[index];
    return [
      { label: 'Edit…', hint: '↵', action: () => openRelationEditor(index) },
      { separator: true },
      ...EDITABLE_KINDS.map((k, i): MenuItem => ({
        label: `${KIND_ARROWS[k].padEnd(5, ' ')} ${kindLabel(k)}`,
        hint: String(i + 1),
        checked: rel.kind === k,
        disabled: !rel.editable,
        action: () => interaction.setRelationKind(index, k),
      })),
      { separator: true },
      { label: 'Show in source', action: () => showInSource(rel.range) },
      { label: 'Delete', hint: '⌫', danger: true, disabled: rel.arrow === 'of', action: () => interaction.deleteRelation(index) },
    ];
  };

  const selectedIds = elementNodes.filter((n) => n.selected).map((n) => n.id);

  // Global shortcuts. Typing in the editor or an inline field is left alone (except ⌘\).
  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === '\\') {
      e.preventDefault();
      togglePane();
      return;
    }
    if (isTyping(e.target) || menu || dialog || relationDialog !== null) return;
    const edgeIndex = selectedEdge ? Number(selectedEdge.slice(1)) : null;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) editor.current?.redo();
      else editor.current?.undo();
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      editor.current?.redo();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (edgeIndex !== null) interaction.deleteRelation(edgeIndex);
      else if (selectedIds.length) deleteElements(selectedIds);
    } else if ((e.key === 'Enter' || e.key === 'F2') && edgeIndex !== null) {
      e.preventDefault();
      openRelationEditor(edgeIndex);
    } else if ((e.key === 'Enter' || e.key === 'F2') && selectedIds.length === 1) {
      e.preventDefault();
      openEditor(selectedIds[0]);
    } else if (edgeIndex !== null && /^[1-8]$/.test(e.key) && !mod) {
      interaction.setRelationKind(edgeIndex, EDITABLE_KINDS[Number(e.key) - 1]);
    } else if (e.key === 'Escape') {
      selectEdge(null);
      selectNode(null);
    }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const onDoubleClick = (e: ReactMouseEvent) => {
    const target = e.target as HTMLElement;
    // Only empty canvas: nodes, edges and their labels sit inside the pane too.
    if (!target.closest('.react-flow__pane') || target.closest('.react-flow__node, .react-flow__edge, .react-flow__edgelabel-renderer')) return;
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    createElement('class', frameAt(frames, at)?.pkg.id ?? null, at);
  };

  const diagnostics = model?.diagnostics ?? [];
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const selectedRel = selectedEdge ? model?.relations[Number(selectedEdge.slice(1))] : undefined;
  const hint = dropTarget
      ? `Drop to move into ${dropTarget}`
      : selectedRel
        ? selectedRel.editable
          ? 'Enter or double-click to edit · 1–8 change type · ⌫ delete'
          : selectedRel.arrow === 'of'
            ? 'Note link: edit it in the source'
            : `Declared on the class: Enter or double-click edits ${selectedRel.from.slice(selectedRel.from.lastIndexOf('.') + 1)} · ⌫ removes it`
        : selectedIds.length
          ? 'Enter or double-click to edit · ⌫ delete · drag onto a package to move · right-click for more'
          : 'Double-click to add a class · drag from a dot to connect · right-click for more';

  return (
    <div className="app">
      <header className="toolbar">
        <strong className="brand">umlaut</strong>
        <button className={pane.collapsed ? '' : 'on'} onClick={togglePane} title={`Show or hide the source (${MOD}\\)`}>
          Source
        </button>
        <span className="toolbar-sep" />
        <button onClick={() => editor.current?.undo()} disabled={!history.undo} aria-label="Undo" title={`Undo (${MOD}Z)`}>↶</button>
        <button onClick={() => editor.current?.redo()} disabled={!history.redo} aria-label="Redo" title={`Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`}>↷</button>
        <span className="toolbar-sep" />
        <button onClick={addClassAtCenter} disabled={!model} title="New class (or double-click empty canvas)">+ Class</button>
        <button onClick={autoLayout} disabled={!model}>Auto layout</button>
        <button onClick={fit}>Fit</button>
        <span className="spacer" />
        {diagnostics.length ? (
          <button className={`diag-count${errors ? ' has-errors' : ''}`} onClick={showPane} title="Show diagnostics">
            {errors ? `${errors} error${errors === 1 ? '' : 's'}` : `${diagnostics.length} warning${diagnostics.length === 1 ? '' : 's'}`}
          </button>
        ) : (
          <span className="muted">No problems</span>
        )}
      </header>
      <div className="split">
        <aside className="source-pane" style={{ width: pane.collapsed ? 0 : pane.width }} inert={pane.collapsed}>
          <Editor ref={editor} initial={initial} onChange={onTextChange} onCursor={onCursor} onHistory={(undo, redo) => setHistory({ undo, redo })} />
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
        <Splitter pane={pane} setPane={setPane} toggle={togglePane} />
        <main className="canvas" ref={canvasEl}>
          <MarkerDefs />
          <InteractionContext value={interaction}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onNodeDrag={onNodeDrag}
              onNodeDragStop={onNodeDragStop}
              onNodeClick={(_, n) => {
                setSelectedEdge(null);
                if (n.type === 'element') select((n as ElementNode).data.el.range);
              }}
              onNodeMouseEnter={(_, n) => { if (n.type === 'element') setHovered(n.id); }}
              onNodeMouseLeave={() => setHovered(null)}
              onEdgeClick={(_, edge) => {
                selectEdge(edge.id);
                select((edge as RelationEdge).data!.rel.range);
              }}
              onPaneClick={() => selectEdge(null)}
              onPaneContextMenu={(e) => {
                e.preventDefault();
                setMenu({ x: e.clientX, y: e.clientY, items: paneMenu(e.clientX, e.clientY) });
              }}
              onNodeContextMenu={(e, n) => {
                e.preventDefault();
                if (n.type !== 'element') return;
                selectNode(n.id);
                setSelectedEdge(null);
                setMenu({ x: e.clientX, y: e.clientY, title: shortName(n.id), items: nodeMenu(n.id) });
              }}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault();
                const rel = (edge as RelationEdge).data!.rel;
                selectEdge(edge.id);
                setMenu({ x: e.clientX, y: e.clientY, title: 'Relation', items: edgeMenu(rel.index) });
              }}
              onEdgeDoubleClick={(_, edge) => openRelationEditor((edge as RelationEdge).data!.rel.index)}
              onConnectEnd={onConnectEnd}
              onDoubleClick={onDoubleClick}
              connectionMode={ConnectionMode.Loose}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              minZoom={0.1}
              proOptions={{ hideAttribution: false }}
            >
              <Background gap={24} />
              <Controls showInteractive={false} showFitView={false} />
            </ReactFlow>
          </InteractionContext>
          <div className="hint-bar">{hint}</div>
          {toast && <div className="toast" role="status">{toast}</div>}
        </main>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      <ErrorBoundary
        key={`${dialog ? 'c' : ''}${relationDialog ?? ''}`}
        onError={(e) => {
          setDialog(null);
          setRelationDialog(null);
          showToast(`The editor failed and was closed: ${e.message}. Your diagram is unchanged.`);
        }}
      >
        {relationDialog !== null && model && (
          <RelationDialog
            index={relationDialog}
            model={model}
            getText={getText}
            onSave={(steps) => runEdit(steps) !== null}
            onClose={() => setRelationDialog(null)}
          />
        )}
        {dialog && model && (
          <ClassDialog request={dialog} model={model} getText={getText} onSave={saveDialog} onClose={() => setDialog(null)} />
        )}
      </ErrorBoundary>
    </div>
  );
}

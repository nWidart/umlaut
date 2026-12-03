import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, ConnectionMode, Controls, ReactFlow, ReactFlowProvider, applyNodeChanges, useReactFlow,
  type NodeChange, type OnConnectEnd, type OnNodeDrag, type XYPosition,
} from '@xyflow/react';
import fixture from '../../fixtures/library.puml?raw';
import { ContextMenu, type MenuItem, type MenuState } from './ContextMenu';
import * as core from './core';
import { Editor, type EditorHandle } from './Editor';
import { KIND_ARROWS, MarkerDefs, edgeTypes, kindLabel, type RelationEdge } from './edges';
import { LINE_H, PKG_PAD, elementSize, packageFrames, type PackageFrame, type Rect } from './geometry';
import { InteractionContext, type EditTarget, type Interaction } from './interaction';
import { elkLayout } from './layout';
import { EDITABLE_KINDS, type ElementKind, type Model, type Range, type RelationKind } from './model';
import { nodeTypes, type ElementNode, type PackageNode } from './nodes';
import { computeRoutes } from './routing';
import { Splitter, useSourcePane } from './Splitter';
import { sequence, type Step } from './textEdits';

type Positions = Map<string, [number, number]>;

const ELEMENT_KINDS: [ElementKind, string][] = [
  ['class', 'Class'], ['interface', 'Interface'], ['abstract_class', 'Abstract class'], ['enum', 'Enum'],
  ['entity', 'Entity'], ['annotation', 'Annotation'], ['record', 'Record'], ['exception', 'Exception'],
];
const kindName = (k: ElementKind) => ELEMENT_KINDS.find(([kind]) => kind === k)?.[1] ?? k;
const defaultName = (k: ElementKind) => `New${kindName(k).replace(/\s/g, '')}`;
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

export function App() {
  return (
    <ReactFlowProvider>
      <Workspace />
    </ReactFlowProvider>
  );
}

function Workspace() {
  const editor = useRef<EditorHandle>(null);
  const [ready, setReady] = useState(false);
  const [model, setModel] = useState<Model | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [fallback, setFallback] = useState<Positions>(new Map());
  const [elementNodes, setElementNodes] = useState<ElementNode[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [lastKind, setLastKind] = useState<RelationKind>('directed_association');
  const { pane, setPane, toggle: togglePane, show: showPane } = useSourcePane();

  const modelRef = useRef(model);
  modelRef.current = model;
  const nodesRef = useRef(elementNodes);
  nodesRef.current = elementNodes;
  const editingRef = useRef(editing);
  editingRef.current = editing;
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
    clearTimeout(pending.current);
    pending.current = window.setTimeout(() => { pending.current = undefined; reparse(text); }, 150);
  }, [reparse]);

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

  const packageNodes = useMemo((): PackageNode[] => frames.map(({ pkg, rect, depth }) => ({
    id: `pkg:${pkg.id}`, type: 'package', position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height,
    data: { pkg, onGrab, dropTarget: pkg.id === dropTarget }, draggable: false, selectable: false, connectable: false, focusable: false, zIndex: depth,
  })), [frames, onGrab, dropTarget]);

  // A node being given a new member grows by one line while the field is open.
  const shownNodes = useMemo(() => elementNodes.map((n) =>
    editing?.kind === 'new-member' && editing.id === n.id ? { ...n, height: n.height! + LINE_H } : n,
  ), [elementNodes, editing]);

  const nodes = useMemo(() => [...packageNodes, ...shownNodes], [packageNodes, shownNodes]);

  const visibleRelations = useMemo(() => {
    const shown = new Set(elementNodes.map((n) => n.id));
    return (model?.relations ?? []).filter((r) => r.hidden !== true && shown.has(r.from) && shown.has(r.to));
  }, [model, elementNodes]);

  // Routed globally (ports are shared per box side); recomputed live while dragging.
  const routes = useMemo(() => {
    const rects = new Map<string, Rect>(shownNodes.map((n) => [n.id, rectOf(n)]));
    return computeRoutes(rects, visibleRelations.map((r) => ({ key: `r${r.index}`, from: r.from, to: r.to })));
  }, [shownNodes, visibleRelations]);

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
    const target = frame && frame.pkg.id !== el.package ? frame.pkg.id : null;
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
    const m = modelRef.current;
    if (!m) return;
    const base = defaultName(kind);
    let name = base;
    for (let i = 2; m.elements.some((e) => e.id === join(pkg, name)); i++) name = `${base}${i}`;
    const created = runEdit((t) => core.addElement(t, pkg, kind, name, [Math.round(at.x - 60), Math.round(at.y - 15)]));
    if (!created) return;
    const id = join(pkg, name);
    pendingSelect.current = id;
    setSelectedEdge(null);
    setEditing({ kind: 'name', id, created: true });
  }, [runEdit]);

  const deleteElements = useCallback((ids: string[]) => {
    if (runEdit(ids.map((id) => (t: string) => core.deleteElement(t, id)))) setEditing(null);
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
    editing,
    startEdit: (target) => { setMenu(null); setEditing(target); },
    cancelEdit: () => {
      const t = editingRef.current;
      setEditing(null);
      if (t?.kind === 'name' && t.created) editor.current?.undo(); // Esc on a fresh element removes it
    },
    commitEdit: (raw, next) => {
      const t = editingRef.current;
      const m = modelRef.current;
      setEditing(null);
      const el = t && m?.elements.find((e) => e.id === t.id);
      if (!t || !el) return;
      const value = raw.trim();
      if (t.kind === 'name') {
        let id = el.id;
        if (value && value !== el.name) {
          if (!runEdit((x) => core.renameElement(x, el.id, value))) return;
          id = join(el.package, value);
          pendingSelect.current = id;
        }
        if (next && t.created) setEditing({ kind: 'new-member', id, after: null }); // keep typing: members next
      } else if (t.kind === 'member') {
        const changed = value !== el.members[t.index]?.text;
        if (changed && !runEdit((x) => core.setMember(x, el.id, t.index, value))) return;
        if (next && value) setEditing({ kind: 'new-member', id: el.id, after: t.index });
      } else if (value) {
        const after = runEdit((x) => core.addMember(x, el.id, value, t.after ?? undefined));
        const added = after?.elements.find((e) => e.id === el.id);
        if (added && next) setEditing({ kind: 'new-member', id: el.id, after: t.after === null ? added.members.length - 1 : t.after + 1 });
      }
    },
    openKindMenu: (id, x, y) => setMenu({ x, y, title: 'Kind', items: kindItems(id) }),
    setRelationKind: (index, kind) => {
      if (runEdit((t) => core.setRelationKind(t, index, kind))) setLastKind(kind);
    },
    deleteRelation: (index) => {
      if (runEdit((t) => core.deleteRelation(t, index))) setSelectedEdge(null);
    },
  }), [editing, runEdit, kindItems]);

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
      { label: 'Rename', hint: 'F2', action: () => setEditing({ kind: 'name', id }) },
      { label: 'Add member', hint: '↵', disabled: el.kind === 'note', action: () => setEditing({ kind: 'new-member', id, after: null }) },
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
    if (isTyping(e.target) || menu || editing) return;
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
    } else if (e.key === 'F2' && selectedIds.length === 1) {
      e.preventDefault();
      setEditing({ kind: 'name', id: selectedIds[0] });
    } else if (e.key === 'Enter' && selectedIds.length === 1) {
      e.preventDefault();
      setEditing({ kind: 'new-member', id: selectedIds[0], after: null });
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
    if (!(e.target as HTMLElement).closest('.react-flow__pane')) return;
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    createElement('class', frameAt(frames, at)?.pkg.id ?? null, at);
  };

  const diagnostics = model?.diagnostics ?? [];
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  const hint = editing
    ? editing.kind === 'name'
      ? 'Enter to confirm · Esc to cancel'
      : 'Enter adds the next member · empty Enter or Esc to stop'
    : dropTarget
      ? `Drop to move into ${dropTarget}`
      : selectedEdge
        ? '1–8 change type · ⌫ delete · right-click for more'
        : selectedIds.length
          ? 'F2 rename · Enter add member · ⌫ delete · drag onto a package to move · right-click for more'
          : 'Double-click to add a class · drag from a dot to connect · right-click for more';

  return (
    <div className="app">
      <header className="toolbar">
        <strong className="brand">umlaut</strong>
        <button className={pane.collapsed ? '' : 'on'} onClick={togglePane} title={`Show or hide the source (${MOD}\\)`}>
          Source
        </button>
        <span className="toolbar-sep" />
        <button onClick={() => editor.current?.undo()} title={`Undo (${MOD}Z)`}>↶</button>
        <button onClick={() => editor.current?.redo()} title={`Redo (${isMac ? '⇧⌘Z' : 'Ctrl+Y'})`}>↷</button>
        <span className="toolbar-sep" />
        <button onClick={autoLayout} disabled={!model}>Auto layout</button>
        <button onClick={fit}>Fit</button>
        <span className="spacer" />
        <button
          className={`diag-count${errors ? ' has-errors' : ''}`}
          onClick={showPane}
          title="Show diagnostics"
        >
          {errors ? `${errors} error${errors === 1 ? '' : 's'}` : `${diagnostics.length} warning${diagnostics.length === 1 ? '' : 's'}`}
        </button>
      </header>
      <div className="split">
        <aside className="source-pane" style={{ width: pane.collapsed ? 0 : pane.width }} aria-hidden={pane.collapsed}>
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
        <Splitter pane={pane} setPane={setPane} toggle={togglePane} />
        <main className="canvas">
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
              onConnectEnd={onConnectEnd}
              onDoubleClick={onDoubleClick}
              connectionMode={ConnectionMode.Loose}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              minZoom={0.1}
              proOptions={{ hideAttribution: false }}
            >
              <Background gap={24} />
              <Controls showInteractive={false} />
            </ReactFlow>
          </InteractionContext>
          <div className="hint-bar">{hint}</div>
          {toast && <div className="toast" role="status">{toast}</div>}
        </main>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

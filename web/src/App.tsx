import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent as ReactFocusEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Background, ConnectionMode, NodeToolbar, Position, ReactFlow, ReactFlowProvider, applyNodeChanges, useConnection, useReactFlow, useStore,
  type AriaLabelConfig, type NodeChange, type OnConnectEnd, type OnNodeDrag, type XYPosition,
} from '@xyflow/react';
import { MENUS, actionForKey, actionById, buildMenu, hintOf, isCopyable, labelOf, isMac, isTyping, type ActionContext, type AppCommands, type CanvasPoint, type ExportFormat, type ExportScope } from './actions';
import { CanvasDock, SequenceDock } from './CanvasDock';
import { ClassBar } from './ClassBar';
import { CommandPalette } from './CommandPalette';
import { ContextMenu, MenuTrigger, SharedMenu, createMenuHandle, type MenuContent, type MenuState } from './ui/Menu';
import { Tip } from './ui/Tooltip';
import { DocName } from './DocName';
import { EmptyCanvas } from './EmptyCanvas';
import { ErrorBoundary } from './ErrorBoundary';
import { Inspector, InspectorRail, selectionKey, useInspector, type FocusRequest } from './Inspector';
import { ELEMENT_CHOICES, PARTICIPANT_CHOICES, QuickCreate, type QuickCreateRequest } from './QuickCreate';
import * as core from './core';
import type { ChangeDesc } from '@codemirror/state';
import { Editor, type EditorHandle } from './Editor';
import { FAR_ZOOM, LabelCulling, ZoomVar } from './farZoom';
import { FOCUS_STEPS, focusDistances, packagesHolding } from './focus';
import type { Host } from './host';
import { MarkerDefs, RELATION_NAMES, connectionLine, edgeTypes, isClause, isNoteLink, relationSentence, sentenceText, type RelationEdge } from './edges';
import {
  EMPTY_PKG, NEW_ELEMENT, PKG_PAD, PKG_TAB, bounds, elementSize, emptyPackages, firstInReadingOrder, freeSlot, nearestToward, packageFrames, placeholderKey, tabRect,
  type Direction, type PackageFrame, type Place, type Rect, type Size, placed,
} from './geometry';
import { BackIcon, FocusIcon, FormatIcon, InspectorIcon, KIND_LABELS, MoreIcon, PARTICIPANT_LABELS, RedoIcon, SearchIcon, UndoIcon } from './icons';
import { NamingContext, type Naming } from './InlineName';
import { renderPng, renderSvg, type Scene } from './exportImage';
import { ExportDialog, useExportSettings, type SourceFormat } from './ExportDialog';
import { InteractionContext, type InlineTarget, type Interaction, type SelectionTarget } from './interaction';
import { NAME_CHAR, displayName, type Version } from './library';
import { LibraryPage } from './LibraryPage';
import { elkLayout } from './layout';
import type { ClassModel, DiagramKind, Element, ElementKind, GroupKind, Message, Package, ParticipantKind, Range, RelationKind, SeqItem, SequenceModel, Slot, StatementRef, TextEdit } from './model';
import { ELEMENT_KINDS, commonPackage, elementLabel, freshName, join, parentOf, plural, shortName, within } from './names';
import { nodeTypes, segmentAt, type ElementNode, type PackageNode } from './nodes';
import { computeRoutes, midpoint, type RouteInput } from './routing';
import { Splitter, ViewTabs, layout, useSourcePane, useWindowWidth } from './Splitter';
import { ThemeToggle, themeMenu } from './ThemeToggle';
import { SequenceCanvas, type DraftHandlers, type SeqTarget, type SequenceHandlers } from './SequenceCanvas';
import { DRAFT, GROUP_KINDS, NEW_PARTICIPANT, answers, findItem, firstGap, hasLabel, holderOf, isBand, isTitle, insertItem, involves, itemAt, layoutSequence, mapSlot, messageBefore, messageIn, noteAt, noteIn, pickedRange, replyIn, rowsBetween, sameSlot, sectionAt, sectionTitle, type BandType, type SeqSlot, type SlotAt } from './seqLayout';
import { useTheme } from './theme';
import { showToast, toastAnchor, type ToastAction } from './toast';
import { Timeline } from './Timeline';
import { VersionsPanel } from './VersionsPanel';
import { useRoutes } from './useRoutes';
import { RelationIds, SequenceIds, flatItems, type RelationRef } from './anchors';
import { applyEdits, diffEdit, mapOffset, mapThrough, reason, sequence, withAt, withId, type Step } from './textEdits';
import { Minimap, ViewportPill, useMinimap } from './ViewportPill';

type Positions = Map<string, [number, number]>;

/** Direction of each arrow key, in flow coordinates. */
const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 }, ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
};

/** Fit the diagram, never past 100%: a small diagram stays at its natural size. */
const FIT = { padding: 0.08, maxZoom: 1 };
/** Minimum width of a node while its name is typed. */
const NAMING_WIDTH = 200;
/** How far (screen px) past its package's frame a class is dragged before it targets the parent. */
const LEAVE_DISTANCE = 80;
/** Narrower than this (px), the toolbar's actions on the right (Versions, Compare, Export, the
 *  theme) go into a More menu, so the document's name keeps room. */
const FULL_TOOLBAR = 1180;
/** Narrower than this (px), Undo and Redo go into the More menu too. */
const TINY_TOOLBAR = 360;

/** The canvas is one tab stop (see `tabStop`): every other element, and every relation, has
 *  tabIndex -1 and is reached with the keys below, so Tab never walks the whole diagram. Screen
 *  readers name the kind ("Crate, entity"; "Vessel navigates to TankService, directed association"). */
const NODE_ATTRS = Object.fromEntries(Object.entries(KIND_LABELS).map(([k, name]) => [k, { tabIndex: -1, 'aria-roledescription': name.toLowerCase() }]));
const EDGE_ATTRS = Object.fromEntries(Object.entries(RELATION_NAMES).map(([k, name]) => [k, { tabIndex: -1, 'aria-roledescription': name.toLowerCase() }]));
const ALT = isMac ? '⌥' : 'Alt';
/** No rows selected with the picked one: the same list each time, so the canvas does not redraw. */
const NO_ROWS: string[] = [];
/** What a screen reader says about a focused element or relation (xyflow's describe its own keys). */
const ARIA: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default':
    `${ALT} plus arrow keys select the nearest element that way; arrow keys move the selected one, further with Shift. ` +
    'L and Shift+L go through its relations. Enter edits it.',
  'edge.a11yDescription.default':
    'L and Shift+L go to the next and previous relation, Escape back to the element. Enter edits it, 1 to 8 change its type, Backspace deletes it.',
};
/** Where xyflow handles keys itself: the canvas offers them to the shortcuts first. */
const XYFLOW_KEYS = '.react-flow__node, .react-flow__edge';
/** 1-based line of `offset` in `text`. */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}
const rectOf = (n: ElementNode): Rect => ({ ...n.position, width: n.width!, height: n.height! });

/** Name for a new element of `kind`: `NewClass`, else `NewClass2`, `NewClass3`… No element has
 *  it as its short name, so it resolves wherever it is written. */
function defaultName(model: ClassModel, kind: ElementKind): string {
  const words = ELEMENT_KINDS.find(([k]) => k === kind)![1].split(' ');
  const base = `New${words.map((w) => w[0].toUpperCase() + w.slice(1)).join('')}`;
  const taken = new Set(model.elements.map((e) => shortName(e.id)));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}${i}`;
  return name;
}

/** "into shop", "to the diagram root": where a drop moves a class. */
const dropPhrase = (d: { pkg: string | null; out?: boolean }) => `${d.out ? 'to' : 'into'} ${d.pkg ?? 'the diagram root'}`;

/** Why `attempt` (a core command tried on the current text) is refused, or null if it is not. */
function refusal(attempt: () => unknown): string | null {
  try {
    attempt();
    return null;
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).replace(/^not possible:\s*/, '');
  }
}

/** A core refusal shown on its own: phrased to follow a colon, it starts a sentence here. */
const sentence = (why: string) => why.charAt(0).toUpperCase() + why.slice(1);

/** What deleting participant `id` from `text` takes with it; null when it is not in `text`. */
function collateralOf(text: string, id: string): core.Collateral | null {
  try {
    return core.participantCollateral(text, id);
  } catch {
    return null;
  }
}

/** Whether `attempt` gave a refusal rather than the edited model. */
const isRefused = (r: ClassModel | core.Refused): r is core.Refused => 'cause' in r;

/** Moves focus out of a text field (the source editor), so the canvas shortcuts work. */
function blurEditor() {
  if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
}

/** Layout places (`fallback`) of the elements an edit renamed, moved to their new ids: an
 *  element's declaration is found again where the edit moved its start. */
function carryPlaces(fallback: Positions, before: ClassModel, after: ClassModel, batches: TextEdit[][]): Positions {
  const at = new Map(after.elements.map((e) => [e.range.start, e]));
  let next = fallback;
  for (const el of before.elements) {
    const place = fallback.get(el.id);
    if (!place || el.position) continue;
    const moved = at.get(mapThrough(batches, el.range.start));
    if (!moved || moved.id === el.id || moved.position || next.has(moved.id)) continue;
    if (next === fallback) next = new Map(fallback);
    next.set(moved.id, place);
  }
  return next;
}

/** The element named `symbol`, else the first with a member that mentions it, with the range to
 *  select: what a library search matched, found again in the open diagram. */
function findSymbol(model: ClassModel, symbol: string): { id: string; range: Range } | null {
  const el = model.elements.find((e) => e.name === symbol);
  if (el) return { id: el.id, range: el.range };
  const c = NAME_CHAR.source;
  const word = new RegExp(`(?<!${c})${symbol.replace(/\$/g, '\\$')}(?!${c})`);
  for (const e of model.elements) {
    const m = e.members.find((x) => word.test(x.text));
    if (m) return { id: e.id, range: m.range };
  }
  return null;
}

/** Deepest package frame containing `p`. */
function frameAt(frames: PackageFrame[], p: XYPosition): PackageFrame | undefined {
  return frames
    .filter(({ rect: r }) => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height)
    .sort((a, b) => b.depth - a.depth)[0];
}

export function App({ host }: { host: Host }) {
  // Loading another file starts a fresh workspace (editor history, layout, selection).
  const doc = useSyncExternalStore(host.subscribe, host.document);
  if (!doc) return <LibraryPage host={host} />;
  return (
    <ReactFlowProvider key={doc.id}>
      <Workspace host={host} initial={doc.text} openAt={doc.focus} diagram={doc.diagram} />
    </ReactFlowProvider>
  );
}

/** A new note of a sequence diagram, before its text is typed. */
const NEW_NOTE: core.SeqNoteSpec = { placement: 'over', over: [], shape: 'note', text: 'Note', color: null };

/** A label typed over a row of the sequence canvas (see seqLabel). */
interface SeqLabel {
  key: string;
  section?: number;
  fresh?: { before: string; create(label: string | null, kind?: GroupKind): Step[]; made(): number; kind?: GroupKind };
}

/** The label of row `item` that a field over it types: a message's, a divider's, a delay's, or a
 *  group's section `section`; null for a row without one. */
const rowLabel = (item: SeqItem | null | undefined, section = 0): string | null =>
  item?.type === 'group' ? (item.sections[section] ? item.sections[section].label ?? '' : null) : hasLabel(item) ? item.label ?? '' : null;

/** What is selected on the sequence canvas (see seqPick). */
type SeqPick = { at: number } | { item: string; through?: string; section?: number } | { participant: string } | null;

/** A message drafted on the sequence canvas with the keyboard, into gap `at`. `from` and `to` are participants, or NEW_PARTICIPANT for the one named
 *  `fresh`, drafted with it past the last lifeline (`naming` while its name is typed). `back`: what
 *  to select when the draft is dropped. */
interface Draft {
  at: SlotAt;
  from: string;
  to: string;
  reply: boolean;
  fresh: string | null;
  naming: boolean;
  back: SeqTarget | null;
}

/** `s` with the drafted message (and participant) in it, as the canvas draws them. */
function withDraft(s: SequenceModel, d: Draft): SequenceModel {
  const participants = d.fresh === null ? s.participants : [...s.participants, {
    id: NEW_PARTICIPANT, label: d.fresh, kind: 'participant' as const, declared: true, color: null, order: null, box: null,
    stereotypes: [], range: { start: 0, end: 0 }, created: null, destroyed: null,
  }];
  const m: Message = {
    type: 'message', key: DRAFT, range: { start: 0, end: 0 }, from: { id: d.from }, to: { id: d.to }, reversed: false,
    arrow: d.reply ? '-->' : '->', head: 'filled', tail: 'none', headCircle: false, tailCircle: false, dashed: d.reply, color: null,
    // A blank label: room for the field it is typed in, no width (the columns stay while it is typed).
    label: ' ', number: null, isReturn: false, activate: false, deactivate: false, create: false, destroy: false, autoactivated: null, notes: [],
  };
  return { ...s, participants, items: insertItem(s.items, liveSlot(s, d.at), m) };
}

/** The name of `id`, an end of the message drafted as `d` in `s`. */
const draftEnd = (s: SequenceModel, d: Draft, id: string) =>
  id === NEW_PARTICIPANT ? d.fresh || 'New participant' : s.participants.find((p) => p.id === id)?.label ?? id;

/** Whether a participant of `s` has `name` for its id or its name. */
const taken = (s: SequenceModel, name: string) => s.participants.some((p) => p.id === name || p.label === name);

/** The participant after `id` in `ids`, else the one before it, else `id`: the other end of a
 *  message drafted from `id`. */
const neighbour = (ids: string[], id: string) => {
  const at = ids.indexOf(id);
  return ids[at + 1] ?? ids[at - 1] ?? id;
};

/** The gap below row `key` (null, or a row no longer there: last in the body); below the title (no
 *  row), the first gap of the body. */
const slotBelow = (s: SequenceModel, key: string | null): SlotAt =>
  (isTitle(s, key) ? firstGap(s) : key === null ? null : holderOf(s.items, key)?.below) ?? { end: true };

/** The gap a new row goes into: last in section `section` of the group selected alone, or inside
 *  it when it holds nothing yet, else under the rows selected. */
const slotUnder = (s: SequenceModel, rows: string[], section?: number): SlotAt => {
  const only = rows.length === 1 ? findItem(s.items, rows[0]) : undefined;
  if (only?.type === 'group' && section !== undefined && only.sections[section]) return { endOf: only.key, section };
  return only?.type === 'group' && only.sections.every((x) => !x.items.length) ? { endOf: only.key, section: 0 } : slotBelow(s, rows.at(-1) ?? null);
};

/** Gap `slot`, else (its row is no longer there) last in the body. */
const liveSlot = (s: SequenceModel, slot: SlotAt): SlotAt =>
  'end' in slot || findItem(s.items, 'before' in slot ? slot.before : slot.endOf) ? slot : { end: true };

/** The steps that write a message into gap `at`, from `from` to `to`, as a call or a reply;
 *  `made` hears where it starts. An end that is NEW_PARTICIPANT is the participant `fresh`,
 *  declared first, last in the order. */
function messageSteps(at: Slot, from: string, to: string, reply: boolean, label: string | null, fresh: { name: string; kind: ParticipantKind } | null, made: (at: number) => void): Step[] {
  let id = '', declared: TextEdit[] = [];
  const end = (x: string) => ({ id: x === NEW_PARTICIPANT ? id : x });
  // In the gap as it is once the declaration is written above it.
  const gap = () => mapSlot(at, (r: StatementRef) => ({ ...r, at: mapOffset(declared, r.at, true) }));
  const add = withAt((t) => core.addItem(t, gap(), { type: 'message', from: end(from), to: end(to), head: 'filled', dashed: reply, label }), made);
  if (!fresh) return [add];
  const declare: Step = (t) => {
    const r = core.addParticipant(t, fresh.kind, fresh.name);
    id = r.id;
    declared = r.edits;
    return r.edits;
  };
  return [declare, add];
}

// Memoised: the document's name and save state change while it is open, and only DocName shows them.
const Workspace = memo(function Workspace({ host, initial, openAt, diagram }: { host: Host; initial: string; openAt?: string; diagram?: DiagramKind }) {
  const editor = useRef<EditorHandle>(null);
  const [ready, setReady] = useState(false);
  const [model, setModel] = useState<ClassModel | null>(null);
  /** Set when the text is a sequence diagram, which has its own canvas: `model` is then an empty
   *  class diagram (with the sequence diagram's diagnostics), so nothing class-only has a target. */
  const [seq, setSeq] = useState<SequenceModel | null>(null);
  /** The type the diagram is shown as: the text's when the text decides one, else the one shown
   *  last, or the one the host kept with the document (`diagram`); null while none is known, when
   *  an empty diagram offers both. The host keeps it, never the text, and it is not part of the
   *  undo history: undoing the first participant of a new diagram leaves an empty sequence
   *  diagram, not a diagram of no type. */
  const [kind, setKind] = useState<DiagramKind | null>(diagram ?? null);
  /** What is selected on the sequence canvas: an item (by key; `through` another one side by
   *  side with it, and those between) or a participant picked there, or the item or declared
   *  participant whose text holds offset `at` of the source (which follows edits). */
  const [seqPick, setSeqPick] = useState<SeqPick>(null);
  const seqPickRef = useRef(seqPick);
  seqPickRef.current = seqPick;
  /** A message drafted on the sequence canvas with the keyboard, not written yet, and the last
   *  one written from a draft. */
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [drafted, setDrafted] = useState<string | null>(null);
  /** The participant whose name is typed on its head (see InlineName), in naming session
   *  `session` (see Naming). A new one has the kind it was created with, the participant it went
   *  before (null: last), the text before it was and once it was, and (in a row of them) the
   *  participant named right before it. */
  const [seqName, setSeqName] = useState<{ id: string; session: number; fresh?: { kind: ParticipantKind; place: string | null; before: string; made: string; after?: string } } | null>(null);
  const namings = useRef(0);
  /** The row (by key: a message, a divider, a delay, a group: `section` 0 its head line, then one
   *  per `else`) whose label is typed over it. One just written has the text before it was, the
   *  steps that write it with a label, and where those put it; a group just written, the kind
   *  those steps give it, which its kind picker changes. */
  const [seqLabel, setSeqLabel] = useState<SeqLabel | null>(null);
  /** A message is being drawn on the sequence canvas: by a drag, or by a click on its target. */
  const [seqConnecting, setSeqConnecting] = useState<'drag' | 'click' | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fallback, setFallback] = useState<Positions>(new Map());
  const [elementNodes, setElementNodes] = useState<ElementNode[]>([]);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** Part of an existing class edited in place on the canvas. */
  const [inline, setInline] = useState<InlineTarget | null>(null);
  /** Inspector field to move the keyboard to once it is shown. */
  const [focusReq, setFocusReq] = useState<FocusRequest | null>(null);
  const [selectedPkg, setSelectedPkg] = useState<string | null>(null);
  /** Live offset of empty-package placeholders while a package tab is dragged. */
  const [pkgDrag, setPkgDrag] = useState<{ ids: Set<string>; dx: number; dy: number } | null>(null);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [menu, setMenu] = useState<MenuState | null>(null);
  /** The open command palette; with `connectFrom`, the picker of what to connect it to. */
  const [palette, setPalette] = useState<{ connectFrom?: string; opening: number } | null>(null);
  /** The versions panel, opened at its release form or at its list. */
  const [versionsShown, setVersionsShown] = useState<{ release: boolean } | null>(null);
  /** Compare mode (Timeline.tsx): the text as it was when it started, which nothing changes until
   *  it ends; the version to pin at each request. The canvas and the source are read only
   *  meanwhile, the inspector hidden. */
  const [comparing, setComparing] = useState<{ text: string; pin?: string; request: number } | null>(null);
  const compareReturn = useRef<HTMLButtonElement>(null);
  /** Leaves compare mode, the keyboard back on the Compare button (the More button on a compact
   *  toolbar). */
  const endCompare = () => {
    setComparing(null);
    requestAnimationFrame(() => compareReturn.current?.focus());
  };
  const openings = useRef(0);
  /** Where a dragged class or package tab would move: the package frame under it, or (`out`) the
   *  parent package or diagram root (null) a class is dragged out to; `refused` says why the move
   *  is not possible. */
  const [drop, setDrop] = useState<{ pkg: string | null; out?: boolean; refused: string | null } | null>(null);
  /** A packaged class being dragged, which it can be dragged out of. */
  const [leaving, setLeaving] = useState<{ id: string; pkg: string } | null>(null);
  /** Element ids ⌘C copied; ⌘V duplicates them. */
  const [clipboard, setClipboard] = useState<string[]>([]);
  /** A class just created, whose name is typed on its node (see InlineName). */
  const [newName, setNewName] = useState<{ id: string; before: string; create(name: string): Step[] } | null>(null);
  const [lastKind, setLastKind] = useState<RelationKind>('directed_association');
  const [quick, setQuick] = useState<QuickCreateRequest | null>(null);
  /** Focus mode, as the steps of relations from the selection that stay (0: off). */
  const [focus, setFocus] = useState(0);
  const [minimap, toggleMinimap] = useMinimap();
  const far = useStore((s) => s.transform[2] < FAR_ZOOM);
  const win = useWindowWidth();
  const { stored: storedPane, setPane, toggle: togglePane, show: showPane, narrow, sourceShown, view, setTab } = useSourcePane(win);
  const besideSource = !narrow && sourceShown;
  const compact = win < FULL_TOOLBAR;
  const tiny = win < TINY_TOOLBAR;
  const [toolbarMore] = useState(createMenuHandle);
  const inspector = useInspector(win, besideSource);
  const showInspector = inspector.show;
  const { pane, paneMax, inspector: inspectorSize } = layout({ pane: storedPane, inspector: inspector.width }, win, inspector.mode, besideSource);
  const { theme, setting: themeSetting } = useTheme();
  const [exportOptions, setExportOptions] = useExportSettings(theme);
  /** The Export dialog, while open, with the part of the diagram it offers and the text. */
  const [exportShown, setExportShown] = useState<{ part: ExportScope | null; text: string } | null>(null);

  const modelRef = useRef(model);
  modelRef.current = model;
  const seqRef = useRef(seq);
  seqRef.current = seq;
  const kindRef = useRef(kind);
  const nodesRef = useRef(elementNodes);
  nodesRef.current = elementNodes;
  const dropRef = useRef(drop);
  dropRef.current = drop;
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;
  /** Elements to select as soon as their nodes exist (after they were created or renamed). */
  const pendingSelect = useRef<string[] | null>(null);
  /** Element whose node takes the keyboard focus once it exists. */
  const pendingFocus = useRef<string | null>(null);
  const pending = useRef<number | undefined>(undefined);
  /** Arrow-key moves not written yet: key repeats, written together once per frame (see onNudgeKey). */
  const nudge = useRef<{ ids: string[]; key: string; dx: number; dy: number; frame: number } | null>(null);
  /** Takes the queued arrow-key moves, cancelling their frame. */
  const takeNudge = () => {
    const n = nudge.current;
    if (n) cancelAnimationFrame(n.frame);
    nudge.current = null;
    return n;
  };
  const { fitView, screenToFlowPosition, setCenter, getZoom, getViewport } = useReactFlow();
  /** The element a connection is being dragged from. */
  const connecting = useConnection((c) => (c.inProgress ? c.fromNode.id : null));

  /** Stable keys of relations and of a sequence diagram's items, following every change to the
   *  text (see anchors.ts). */
  const relationIds = useRef(new RelationIds()).current;
  const seqIds = useRef(new SequenceIds()).current;
  /** The text `model` was parsed from, which its ranges point into. */
  const modelText = useRef('');
  const parse = useCallback((text: string) => {
    // A text that decides no type keeps the one shown: emptied, a sequence diagram stays on its
    // canvas. With none known, it is drawn as an empty class diagram.
    const read = core.parse(text, kindRef.current ?? 'class');
    const sequence = read.diagram === 'sequence' ? read : null;
    const m: ClassModel = sequence ? { diagram: 'class', elements: [], packages: [], relations: [], diagnostics: sequence.diagnostics } : read as ClassModel;
    relationIds.assign(m.relations, text);
    if (sequence) seqIds.assign(sequence, text);
    modelText.current = text;
    return { m, sequence };
  }, [relationIds, seqIds]);

  /** Parses `text` into the model shown; returns it, or null when parsing failed. */
  const reparse = useCallback((text: string): ClassModel | null => {
    if (!ready) return null;
    try {
      const { m, sequence } = parse(text);
      setModel(m);
      setSeq(sequence);
      modelRef.current = m; // for handlers that run before the next render
      seqRef.current = sequence;
      // With a type known, the text read as it is that type or the one the text decides.
      const shown: DiagramKind | null = kindRef.current ? (sequence ? 'sequence' : 'class') : core.detect(text);
      if (shown !== kindRef.current) {
        kindRef.current = shown;
        setKind(shown);
        if (shown) host.diagramChanged(shown);
      }
      editor.current?.setDiagnostics(m.diagnostics); // now, while the editor still holds `text`
      setParseError(null);
      return m;
    } catch (e) {
      setParseError(e instanceof Error ? e.message : String(e)); // keep the last good model on screen
      return null;
    }
  }, [ready, parse, host]);

  useEffect(() => {
    core.loadCore().then(() => setReady(true), (e) => showToast(`Failed to load core: ${e}`));
  }, []);
  useEffect(() => { if (ready && editor.current) reparse(editor.current.getText()); }, [ready, reparse]);

  /** Positions kept outside the text follow a change to it. */
  const mapPositions = useCallback((changes: ChangeDesc) => {
    relationIds.map(changes);
    seqIds.map(changes);
    setSeqPick((p) => (p && 'at' in p ? { at: changes.mapPos(p.at, -1) } : p));
  }, [relationIds, seqIds]);

  const onTextChange = useCallback((text: string, changes: ChangeDesc, fromHistory: boolean) => {
    // Every change to the text passes here (canvas edits, typing, undo from either side). One
    // that is not the queued key repeats' own write (which takes them first) was made after them:
    // written later, they would land on the changed text, so they are dropped.
    takeNudge();
    mapPositions(changes);
    host.textChanged(text);
    clearTimeout(pending.current);
    pending.current = undefined;
    // Typing is parsed once it pauses; an undo or redo at once, so the canvas acts on its result.
    if (fromHistory) reparse(text);
    else pending.current = window.setTimeout(() => { pending.current = undefined; reparse(text); }, 150);
  }, [host, reparse, mapPositions]);

  /** Runs core commands on the live text as one undoable edit and re-parses immediately. Returns
   *  the new model, or the core's refusal.
   *  `nudge`: a move by arrow keys, naming the boxes moved (see EditorHandle.applyEdits). */
  const attempt = useCallback((steps: Step | Step[], nudge?: string): ClassModel | core.Refused => {
    if (!ready || !editor.current) return { message: 'The diagram is still loading', cause: null };
    try {
      const before = modelRef.current;
      const { batches, text } = sequence(editor.current.getText(), Array.isArray(steps) ? steps : [steps]);
      editor.current.applyEdits(batches, nudge);
      clearTimeout(pending.current);
      pending.current = undefined;
      const m = reparse(text);
      if (!m) return { message: 'The edit left the diagram unreadable', cause: null };
      // Elements without a written place keep the one layout gave them when the edit renames them.
      if (before) setFallback((f) => carryPlaces(f, before, m, batches));
      return m;
    } catch (e) {
      return core.refusedBy(e);
    }
  }, [ready, reparse]);

  const select = useCallback((r: Range) => editor.current?.select(r), []);
  const showInSource = useCallback((r: Range) => { showPane(); select(r); }, [showPane, select]);

  /** Shows refusal `r` of `steps` as a toast, offering what lets them through: removing the
   *  `order` that fixes the places, then `steps` again and `done`; or the statement to edit in
   *  the source. */
  const refuse = useCallback((r: core.Refused, steps: Step | Step[], done?: () => void) => {
    const { cause } = r;
    const s = seqRef.current;
    let action: ToastAction | undefined;
    if (cause?.type === 'order') {
      const names = cause.ids.map((id) => s?.participants.find((p) => p.id === id)?.label ?? id);
      const unordered = [(t: string) => core.removeParticipantOrders(t, cause.ids), ...[steps].flat()];
      action = {
        label: `Remove order of ${new Intl.ListFormat('en').format(names)}`,
        run: () => {
          const again = attempt(unordered);
          if (isRefused(again)) showToast(sentence(again.message));
          else done?.();
        },
      };
    } else if (cause?.type === 'cuts') {
      const [first, last] = [cause.first, cause.last].map((at) => (s ? itemAt(s.items, at)?.key : undefined));
      if (first !== undefined && last !== undefined) action = { label: 'Select the rows around them', run: () => setSeqPick({ item: first, through: last }) };
    } else if (cause?.type === 'return' || cause?.type === 'source') {
      const item = s && itemAt(s.items, cause.at);
      if (item) action = { label: 'Show in source', run: () => showInSource(item.range) };
    }
    showToast(sentence(r.message), action);
  }, [attempt, showInSource]);

  /** `attempt`, showing a refusal as a toast; null when refused. */
  const runEdit = useCallback((steps: Step | Step[], nudge?: string): ClassModel | null => {
    const r = attempt(steps, nudge);
    if (!isRefused(r)) return r;
    refuse(r, steps);
    return null;
  }, [attempt, refuse]);

  // ELK places elements that have no "' @pos" line yet.
  useEffect(() => {
    if (!model) return;
    const empty = emptyPackages(model.packages, model.elements);
    if (model.elements.every((el) => el.position || fallback.has(el.id)) && empty.every((p) => p.position || fallback.has(placeholderKey(p.id)))) return;
    let cancelled = false;
    elkLayout(model).then((pos) => {
      if (cancelled) return;
      setFallback((prev) => {
        const next = new Map(prev);
        for (const el of model.elements) if (!el.position && !next.has(el.id) && pos.has(el.id)) next.set(el.id, pos.get(el.id)!);
        for (const p of empty) {
          const key = placeholderKey(p.id);
          if (!p.position && !next.has(key) && pos.has(key)) next.set(key, pos.get(key)!);
        }
        return next;
      });
    }).catch((e) => showToast(`Layout failed: ${e}`));
    return () => { cancelled = true; };
  }, [model, fallback]);

  useEffect(() => {
    if (!model) return;
    // Consumed here, not in the updater below: StrictMode runs updaters twice.
    // Once their nodes can be drawn (each has a place, written or laid out).
    const drawable = new Set(model.elements.filter((el) => el.position || fallback.has(el.id)).map((el) => el.id));
    const select = pendingSelect.current?.every((id) => drawable.has(id)) ? pendingSelect.current : null;
    if (select) pendingSelect.current = null;
    setElementNodes((prev) => {
      // Nothing to draw before and now (a sequence diagram): the same list, so nothing renders.
      if (!prev.length && !model.elements.length) return prev;
      const selected = new Set(select ?? prev.filter((n) => n.selected).map((n) => n.id));
      return model.elements.flatMap((el): ElementNode[] => {
        const pos = el.position ?? fallback.get(el.id);
        if (!pos) return [];
        const size = elementSize(el);
        // Room for the name being typed.
        if (el.id === newName?.id) size.width = Math.max(size.width, NAMING_WIDTH);
        return [{
          id: el.id, type: 'element', position: { x: pos[0], y: pos[1] }, ...size,
          // An attached note has no name to link to: no connections start from it.
          data: { el }, selected: selected.has(el.id), zIndex: 100, connectable: !el.anonymous,
          ariaLabel: elementLabel(el), domAttributes: NODE_ATTRS[el.kind],
        }];
      });
    });
  }, [model, fallback, newName?.id]);

  useEffect(() => {
    const id = pendingFocus.current;
    if (!id) return;
    const frame = requestAnimationFrame(() => {
      const node = document.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
      if (!node) return;
      pendingFocus.current = null;
      node.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [elementNodes, newName]);

  // Package tabs call this through a stable wrapper (set below once commitPositions exists).
  const grabPackage = useRef<(pkg: string, e: ReactPointerEvent) => void>(() => {});
  const onGrab = useCallback((pkg: string, e: ReactPointerEvent) => grabPackage.current(pkg, e), []);

  const openPackage = useRef<(pkg: string) => void>(() => {});
  const onOpenPackage = useCallback((pkg: string) => openPackage.current(pkg), []);

  // Empty packages have no content to wrap: their frame surrounds a placeholder box.
  const placeholders = useMemo(() => {
    const rects = new Map<string, Rect>();
    for (const p of model ? emptyPackages(model.packages, model.elements) : []) {
      const key = placeholderKey(p.id);
      const at = p.position ?? fallback.get(key);
      if (!at) continue;
      const d = pkgDrag?.ids.has(p.id) ? pkgDrag : null;
      rects.set(key, { x: at[0] + (d?.dx ?? 0), y: at[1] + (d?.dy ?? 0), ...EMPTY_PKG });
    }
    return rects;
  }, [model, fallback, pkgDrag]);
  const placeholdersRef = useRef(placeholders);
  placeholdersRef.current = placeholders;

  // Element boxes by id: the same Map until a box moves or resizes, so selecting or measuring
  // nodes neither rebuilds the frames nor reroutes the edges.
  const rectsRef = useRef(new Map<string, Rect>());
  const rects = useMemo(() => {
    const next = new Map(elementNodes.map((n): [string, Rect] => [n.id, rectOf(n)]));
    const prev = rectsRef.current;
    const same = next.size === prev.size && [...next].every(([id, r]) => {
      const p = prev.get(id);
      return p !== undefined && p.x === r.x && p.y === r.y && p.width === r.width && p.height === r.height;
    });
    return same ? prev : (rectsRef.current = next);
  }, [elementNodes]);

  // A class dragged out of its package no longer stretches that package's frame.
  const outOf = drop?.out ? leaving?.id : undefined;
  const frames = useMemo(() => {
    if (!model) return [];
    const boxes = new Map([...rects, ...placeholders]);
    if (outOf) boxes.delete(outOf);
    return packageFrames(model.packages, model.elements, boxes);
  }, [model, rects, placeholders, outOf]);
  const framesRef = useRef(frames);
  framesRef.current = frames;

  const packageNodes = useMemo((): PackageNode[] => frames.map(({ pkg, label, rect, depth }) => ({
    id: `pkg:${pkg.id}`, type: 'package', position: { x: rect.x, y: rect.y }, width: rect.width, height: rect.height,
    data: { pkg, label, onGrab, onOpen: onOpenPackage, drop: pkg.id === drop?.pkg ? (drop.refused ? 'refused' : 'target') : null, selectedPkg, empty: placeholders.has(placeholderKey(pkg.id)), depth },
    draggable: false, selectable: false, connectable: false, focusable: false, zIndex: depth,
  })), [frames, onGrab, onOpenPackage, drop, selectedPkg, placeholders]);

  const selectedKey = elementNodes.filter((n) => n.selected).map((n) => n.id).join('\n');
  const selectedIds = useMemo(() => (selectedKey ? selectedKey.split('\n') : []), [selectedKey]);
  const soleSelected = selectedIds.length === 1 ? selectedIds[0] : null;
  /** Element focused last (read whenever the selection or the boxes change). */
  const lastFocused = useRef<string | null>(null);
  /** The element Tab lands on: the selected one, else the one focused last, else the first. */
  const tabStop = useMemo(
    () => soleSelected ?? (lastFocused.current && rects.has(lastFocused.current) ? lastFocused.current : firstInReadingOrder(rects)),
    [soleSelected, rects],
  );
  const tabStopRef = useRef(tabStop);
  tabStopRef.current = tabStop;

  const visibleRelations = useMemo(
    () => (model?.relations ?? []).filter((r) => r.hidden !== true && rects.has(r.from) && rects.has(r.to)),
    [model, rects],
  );

  // Focus mode: the selected elements and those up to `focus` relations away stay (beyond the
  // first step, fainter), the rest fades back. Clearing the selection ends it.
  useEffect(() => { if (!selectedIds.length) setFocus(0); }, [selectedIds]);
  const focused = useMemo(() => {
    if (!focus || !selectedIds.length || !model) return null;
    const distance = focusDistances(model.relations, selectedIds, focus);
    // A frame stays while anything kept is inside it.
    return { distance, frames: packagesHolding(model.elements, (id) => distance.has(id)) };
  }, [focus, selectedIds, model]);

  /** Which name wins where names overlap when zoomed out: selected, then focused (nearer first),
   *  then the one with more relations. */
  const degree = useMemo(() => {
    const d = new Map<string, number>();
    for (const r of model?.relations ?? []) if (!r.hidden) for (const id of [r.from, r.to]) d.set(id, (d.get(id) ?? 0) + 1);
    return d;
  }, [model]);
  const labelRank = useMemo(() => {
    const selected = new Set(selectedIds);
    return (id: string) => {
      const d = focused?.distance.get(id);
      return (selected.has(id) ? 1e6 : 0) + (d === undefined ? 0 : (FOCUS_STEPS + 1 - d) * 1e4) + (degree.get(id) ?? 0);
    };
  }, [selectedIds, focused, degree]);

  // Copies with a class or as the tab stop are kept per node, so a node that did not change keeps
  // its object (xyflow re-renders a node whose object changed).
  const styledCopies = useRef(new WeakMap<ElementNode | PackageNode, ElementNode | PackageNode>()).current;
  const nodes = useMemo(() => {
    const styled = <N extends ElementNode | PackageNode>(n: N, className: string, tab = false): N => {
      if (!className && !tab) return n;
      const cached = styledCopies.get(n) as N | undefined;
      if (cached && cached.className === className && (cached.domAttributes?.tabIndex === 0) === tab) return cached;
      const copy = { ...n, className, ...(tab && { domAttributes: { ...n.domAttributes, tabIndex: 0 } }) };
      styledCopies.set(n, copy);
      return copy;
    };
    const focusClass = (id: string) => {
      if (!focused) return '';
      const d = focused.distance.get(id);
      return d === undefined ? 'dimmed' : d > 1 ? 'faint' : '';
    };
    return [
      ...packageNodes.map((n) => styled(n, focused && !focused.frames.has(n.data.pkg.id) ? 'dimmed' : '')),
      ...elementNodes.map((n) => {
        const out = styled(n, focusClass(n.id), n.id === tabStop);
        // Only the class edited in place gets new data.
        return inline?.id === n.id ? { ...out, data: { ...out.data, editing: inline } } : out;
      }),
    ];
  }, [packageNodes, elementNodes, focused, tabStop, styledCopies, inline]);

  // Routed globally (ports are shared per box side); recomputed live while dragging.
  const routeInput = useMemo((): RouteInput => ({
    rects,
    edges: visibleRelations.map((r) => ({ key: r.key, from: r.from, to: r.to })),
    pkgs: { tabs: frames.map(tabRect), frames: frames.map((f) => f.rect) },
  }), [rects, visibleRelations, frames]);
  const routes = useRoutes(routeInput);

  const edges = useMemo((): RelationEdge[] => {
    // Edges of the hovered node stand out and the others fade. Else, in focus mode, those of the
    // selection stand out and those that do not lead to a kept element fade.
    const dist = focused?.distance;
    return visibleRelations.map((rel) => {
      const id = rel.key;
      const ends = [rel.from, rel.to];
      const highlight = hovered !== null ? ends.includes(hovered) : ends.some((x) => dist?.get(x) === 0);
      // An end nearer than the last step keeps the other end too.
      const kept = !dist || ends.some((x) => (dist.get(x) ?? Infinity) < focus);
      const sentence = relationSentence(rel, shortName);
      return {
        id, type: 'relation', source: rel.from, target: rel.to, selected: id === selectedEdge, zIndex: highlight || id === selectedEdge ? 1 : 0,
        // xyflow's default names the ends by full id ("Edge from org.example…").
        ariaLabel: sentenceText(sentence),
        domAttributes: EDGE_ATTRS[rel.kind],
        data: { rel, route: routes.get(id) ?? [], highlight, dimmed: hovered !== null ? !highlight : !kept, sentence },
      };
    });
  }, [visibleRelations, routes, hovered, selectedEdge, focused, focus]);

  const seqLayout = useMemo(() => seq && layoutSequence(seq), [seq]);
  /** The canvas' layout: with the drafted message, whose label is not drawn (it is typed over it),
   *  so the columns stay put while it is typed. */
  const canvasLayout = useMemo(() => (seq && draft ? layoutSequence(withDraft(seq, draft)) : seqLayout), [seq, draft, seqLayout]);
  /** The selection on the sequence canvas: an item's key (and the rows selected with it, in text
   *  order; the section of a group selected alone, when one is), or a participant's id. */
  const seqPicked = useMemo((): { item?: string; participant?: string; rows?: string[]; section?: number } => {
    if (!seq || !seqPick) return {};
    if ('participant' in seqPick) return seq.participants.some((p) => p.id === seqPick.participant) ? seqPick : {};
    if ('item' in seqPick) {
      // A note on a message is no row: selected alone. The title is drawn over the participants.
      if (isTitle(seq, seqPick.item)) return { item: seqPick.item, rows: [seqPick.item] };
      if (!seqLayout?.rows.some((r) => r.key === seqPick.item)) return noteIn(seq.items, seqPick.item) ? { item: seqPick.item, rows: NO_ROWS } : {};
      return { item: seqPick.item, rows: rowsBetween(seq, seqPick.item, seqPick.through ?? seqPick.item), section: seqPick.section };
    }
    const { at } = seqPick;
    const item = itemAt(seq.items, at);
    const note = noteAt(item, at);
    if (note) return { item: note.key, rows: NO_ROWS };
    if (item) return { item: item.key, rows: [item.key], section: sectionAt(item, at) };
    return { participant: seq.participants.find((p) => p.declared && p.range.start <= at && at <= p.range.end)?.id };
  }, [seq, seqLayout, seqPick]);
  const participant = seq?.participants.find((p) => p.id === seqPicked.participant) ?? null;
  /** The participant selected last, still in the diagram: its head is the strip's tab stop (else
   *  the first one's), and ↑ from the first row goes back to it. */
  const lastParticipant = useRef<string | null>(null);
  if (participant) lastParticipant.current = participant.id;
  const lastHead = seq?.participants.some((p) => p.id === lastParticipant.current) ? lastParticipant.current : null;
  const alone = (seqPicked.rows?.length ?? 0) <= 1;
  /** The message selected alone (or with a note on it). */
  const message = useMemo(() => (seq && seqPicked.item !== undefined && alone ? messageIn(seq.items, seqPicked.item) : null), [seq, seqPicked.item, alone]);
  /** The row selected alone. */
  const seqItem = useMemo(() => (seq && seqPicked.item !== undefined && seqPicked.rows?.length === 1 ? findItem(seq.items, seqPicked.item) ?? null : null), [seq, seqPicked]);
  /** The note selected alone: a row of its own or one on a message (then with that message). */
  const seqNote = useMemo(() => {
    if (seqItem?.type === 'note') return { note: seqItem, on: null };
    // A note on a message is picked with no rows.
    return seq && seqPicked.item !== undefined && seqPicked.rows === NO_ROWS ? noteIn(seq.items, seqPicked.item) : null;
  }, [seq, seqItem, seqPicked.item, seqPicked.rows]);
  /** The label (or a note's text) being typed, while its row or note is the one selected: an undo
   *  may take it away under the field. */
  const labeling = seqLabel && (seqItem?.key === seqLabel.key || seqNote?.note.key === seqLabel.key) ? seqLabel : null;
  // modelText is the text `seq` came from: parse sets both together.
  const collateral = useMemo(() => (participant ? collateralOf(modelText.current, participant.id) : null), [participant]);

  /** What an export draws: the part of the canvas `scope` names, as laid out now. A part gets its
   *  own package frames, around only what it holds. */
  const scene = (scope: ExportScope): Scene => {
    if (seqLayout) return { sequence: seqLayout };
    const kept = scope.kind === 'all' ? null : new Set(scope.ids);
    const elements = (model?.elements ?? []).flatMap((el) => {
      const rect = rects.get(el.id);
      return rect && (!kept || kept.has(el.id)) ? [{ el, rect }] : [];
    });
    // A package comes with its subpackages, empty ones included; a selection with none of those.
    const shown = scope.kind === 'all' ? frames : scope.kind === 'package'
      ? packageFrames((model?.packages ?? []).filter((p) => within(p.id, scope.id)), elements.map((e) => e.el), new Map([...rects, ...placeholders]))
      : packageFrames(model?.packages ?? [], elements.map((e) => e.el), rects);
    return {
      elements,
      frames: shown.map((f) => ({ ...f, empty: placeholders.has(placeholderKey(f.pkg.id)) })),
      relations: visibleRelations.filter((r) => !kept || (kept.has(r.from) && kept.has(r.to))).map((rel) => ({ rel, route: routes.get(rel.key) ?? [] })),
    };
  };

  /** An export's file name for `scope`, without its extension. */
  const exportName = (scope: ExportScope) => {
    const doc = displayName(host.document()?.name ?? 'diagram');
    return scope.kind === 'all' ? doc : `${doc} - ${scope.name}`;
  };

  /** The text `format` writes for the diagram `text`. */
  const sourceOf = (format: SourceFormat, text: string) => (format === 'mmd' ? core.toMermaid(text, kindRef.current ?? undefined) : text);

  /** Copies or saves; true when done (false: failed, with a toast, or the save was cancelled). */
  const exportDiagram = async (format: ExportFormat, scope: ExportScope): Promise<boolean> => {
    const name = exportName(scope);
    const text = editor.current?.getText() ?? '';
    const save = async (file: string, data: Blob) => {
      const saved = await host.saveExport(file, data);
      if (saved) showToast(`Exported “${file}”.`);
      return saved;
    };
    const copied = (what: string) => {
      showToast(`Copied ${what}.`);
      return true;
    };
    try {
      switch (format) {
        case 'copy-puml':
        case 'copy-mmd': {
          const source = format === 'copy-puml' ? 'puml' : 'mmd';
          await navigator.clipboard.writeText(sourceOf(source, text));
          return copied(source === 'puml' ? 'the PlantUML source' : 'the diagram as Mermaid');
        }
        case 'puml':
        case 'mmd':
          return await save(`${name}.${format}`, new Blob([sourceOf(format, text)], { type: 'text/plain' }));
        case 'copy-svg':
          await navigator.clipboard.writeText(await renderSvg(scene(scope), exportOptions));
          return copied('the diagram as SVG');
        case 'svg':
          return await save(`${name}.svg`, new Blob([await renderSvg(scene(scope), exportOptions)], { type: 'image/svg+xml' }));
        case 'copy-png':
          // Handed over as a promise, so the clipboard is written within the click (Safari asks).
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderPng(scene(scope), exportOptions) })]);
          return copied('the diagram as PNG');
        case 'png':
          return await save(`${name}.png`, await renderPng(scene(scope), exportOptions));
      }
    } catch (e) {
      showToast(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
      return false;
    }
  };

  const selectNode = useCallback((id: string | null) => {
    setElementNodes((nds) => nds.map((n) => (n.selected === (n.id === id) ? n : { ...n, selected: n.id === id })));
  }, []);

  const selectEdge = useCallback((id: string | null) => {
    setSelectedEdge(id);
    setSelectedPkg(null);
    if (id) selectNode(null);
  }, [selectNode]);

  /** Selects exactly `ids` as soon as their nodes exist, instead of any relation or package. */
  const selectOnly = useCallback((ids: string[]) => {
    pendingSelect.current = ids;
    selectEdge(null);
  }, [selectEdge]);

  // Editor cursor -> canvas selection: innermost element containing the cursor, else a relation.
  const onCursor = useCallback((offset: number) => {
    const m = modelRef.current;
    if (!m) return;
    // On a sequence diagram: the item or the participant declared at the cursor.
    if (seqRef.current) return setSeqPick({ at: offset });
    const inside = (r: Range) => r.start <= offset && offset <= r.end;
    const el = m.elements
      .filter((e) => inside(e.range))
      .sort((a, b) => a.range.end - a.range.start - (b.range.end - b.range.start))[0];
    const rel = el ? undefined : m.relations.find((r) => inside(r.range));
    selectNode(el?.id ?? null);
    setSelectedEdge(rel ? rel.key : null);
  }, [selectNode]);

  const onNodesChange = useCallback((changes: NodeChange[]) => {
    const own = changes.filter((c) => c.type !== 'add' && !c.id.startsWith('pkg:')) as NodeChange<ElementNode>[];
    setElementNodes((nds) => applyNodeChanges(own, nds));
  }, []);

  const commitPositions = useCallback((positions: Record<string, [number, number]>) => {
    runEdit((text) => core.setPositions(text, positions));
  }, [runEdit]);

  // Arrow keys on a focused, selected node move the selection: xyflow moves its own copy of the
  // nodes (and prevents the default), and the same step is written here, from the positions in
  // the text. A press is written at once; key repeats are written together, once per frame. The
  // editor's history joins the presses of a burst on the same boxes into one undo step.
  const writeNudge = useCallback(() => {
    const n = takeNudge();
    if (!n) return;
    // From the current text: typed changes may still wait for their parse.
    let m = modelRef.current;
    if (pending.current !== undefined && editor.current) {
      clearTimeout(pending.current);
      pending.current = undefined;
      m = reparse(editor.current.getText()) ?? m;
    }
    if (!m) return;
    const positions = Object.fromEntries(n.ids.flatMap((id): [string, [number, number]][] => {
      const el = m.elements.find((e) => e.id === id);
      const p = el && (el.position ?? fallbackRef.current.get(id));
      return p ? [[id, [Math.round(p[0] + n.dx), Math.round(p[1] + n.dy)]]] : [];
    }));
    if (!Object.keys(positions).length) return;
    runEdit((t) => core.setPositions(t, positions), n.key);
  }, [runEdit, reparse]);
  useEffect(() => () => { takeNudge(); }, []);
  const onNudgeKey = (e: ReactKeyboardEvent) => {
    const dir = ARROWS[e.key];
    if (!dir || !e.isDefaultPrevented() || !(e.target as HTMLElement).closest('.react-flow__node, .react-flow__nodesselection')) return;
    const ids = nodesRef.current.filter((n) => n.selected).map((n) => n.id);
    if (!ids.length) return;
    const key = ids.join('\n');
    if (nudge.current && nudge.current.key !== key) writeNudge();
    const n = (nudge.current ??= { ids, key, dx: 0, dy: 0, frame: 0 });
    const step = e.shiftKey ? 20 : 5; // as xyflow moves
    n.dx += dir.x * step;
    n.dy += dir.y * step;
    if (!e.repeat) writeNudge();
    else n.frame ||= requestAnimationFrame(writeNudge);
  };

  const selectPackage = useCallback((id: string | null) => {
    setSelectedPkg(id);
    if (!id) return;
    selectNode(null);
    setSelectedEdge(null);
    // Show the statement's first line in the source, as clicking a class does.
    const pkg = modelRef.current?.packages.find((p) => p.id === id);
    if (!pkg) return;
    const eol = (editor.current?.getText() ?? '').indexOf('\n', pkg.range.start);
    editor.current?.select({ start: pkg.range.start, end: eol < 0 ? pkg.range.end : Math.min(eol, pkg.range.end) });
  }, [selectNode]);

  // Dragging a package tab moves every element in the package (and its subpackages) by the same
  // delta, live, then commits all positions in one edit. Dropped on another package's frame, the
  // package moves into it. A click without moving selects the package.
  grabPackage.current = (pkg, e) => {
    const m = modelRef.current;
    if (!m || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const inPkg = new Set(m.elements.filter((el) => el.package && within(el.package, pkg)).map((el) => el.id));
    const start = new Map(nodesRef.current.filter((n) => inPkg.has(n.id)).map((n) => [n.id, n.position]));
    const isMoved = (key: string) => within(key.slice(placeholderKey('').length), pkg);
    const empties = new Map([...placeholdersRef.current].filter(([k]) => isMoved(k)).map(([k, r]) => [k.slice(placeholderKey('').length), { x: r.x, y: r.y }]));
    // Frames of everything that stays put: where the package can be dropped.
    const others = new Map<string, Rect>([
      ...nodesRef.current.filter((n) => !inPkg.has(n.id)).map((n): [string, Rect] => [n.id, rectOf(n)]),
      ...[...placeholdersRef.current].filter(([k]) => !isMoved(k)),
    ]);
    const targets = packageFrames(m.packages, m.elements, others);
    const origin = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    let delta = { x: 0, y: 0 };
    let dragging = false;
    let target: string | null = null;
    const move = (ev: PointerEvent) => {
      const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
      delta = { x: p.x - origin.x, y: p.y - origin.y };
      dragging ||= Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 3;
      if (!dragging) return;
      setElementNodes((nds) => nds.map((n) => {
        const s0 = start.get(n.id);
        return s0 ? { ...n, position: { x: s0.x + delta.x, y: s0.y + delta.y } } : n;
      }));
      setPkgDrag({ ids: new Set(empties.keys()), dx: delta.x, dy: delta.y });
      // Not into itself, nor into a package that already contains it (frames grow to keep it).
      const t = frameAt(targets, p)?.pkg.id;
      target = t !== undefined && !within(t, pkg) && !within(pkg, t) ? t : null;
      if (target === (dropRef.current?.pkg ?? null)) return;
      const into = target;
      dropRef.current = into ? { pkg: into, refused: refusal(() => core.movePackage(editor.current?.getText() ?? '', pkg, into)) } : null;
      setDrop(dropRef.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setDrop(null);
      setPkgDrag(null);
      if (!dragging) {
        selectPackage(pkg);
        return;
      }
      const moved = (p: XYPosition): [number, number] => [Math.round(p.x + delta.x), Math.round(p.y + delta.y)];
      const positions: Record<string, [number, number]> = Object.fromEntries([...start, ...empties].map(([id, p]) => [id, moved(p)]));
      const refused = dropRef.current?.refused;
      if (target && refused) {
        setElementNodes((nds) => nds.map((n) => (start.has(n.id) ? { ...n, position: start.get(n.id)! } : n)));
        showToast(`Can't move ${pkg} into ${target}: ${refused}`);
        return;
      }
      if (target) {
        const newId = join(target, shortName(pkg));
        const into = target;
        const renamed = Object.fromEntries(Object.entries(positions).map(([id, p]) => [newId + id.slice(pkg.length), p]));
        if (runEdit([(t) => core.movePackage(t, pkg, into), (t) => core.setPositions(t, renamed)])) {
          setSelectedPkg(newId);
          return;
        }
      }
      commitPositions(positions);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  // While one element is dragged, the package frame under the pointer (ignoring the element
  // itself) becomes the drop target; dropping there moves the declaration into that package.
  // Frames grow to keep a class, so a packaged class leaves its package only when dragged well past
  // the frame it started in, or with Alt held: then the parent package (or diagram root) under the
  // pointer is the target. Each new target is tried on the text first, so a move the core refuses
  // shows as refused, and dropping there puts the element back where the drag started.
  const dragStart = useRef(new Map<string, XYPosition>());
  /** The frame of the dragged class's package when the drag started. */
  const startFrame = useRef<Rect | null>(null);
  const onNodeDragStart: OnNodeDrag<ElementNode | PackageNode> = useCallback((_event, _node, dragged) => {
    dragStart.current = new Map(dragged.map((n) => [n.id, n.position]));
    const el = dragged.length === 1 ? modelRef.current?.elements.find((e) => e.id === dragged[0].id) : undefined;
    const pkg = el?.declared ? el.package : null;
    startFrame.current = framesRef.current.find((f) => f.pkg.id === pkg)?.rect ?? null;
    setLeaving(el && pkg ? { id: el.id, pkg } : null);
  }, []);

  const onNodeDrag: OnNodeDrag<ElementNode | PackageNode> = useCallback((event, _node, dragged) => {
    const m = modelRef.current;
    if (!m || dragged.length !== 1 || dragged[0].type !== 'element') return;
    const id = dragged[0].id;
    const el = m.elements.find((e) => e.id === id);
    if (!el?.declared) return;
    const p = 'clientX' in event ? event : event.touches[0];
    const at = screenToFlowPosition({ x: p.clientX, y: p.clientY });
    const others = new Map<string, Rect>([...nodesRef.current.filter((n) => n.id !== id).map((n): [string, Rect] => [n.id, rectOf(n)]), ...placeholdersRef.current]);
    const under = frameAt(packageFrames(m.packages, m.elements, others), at)?.pkg.id ?? null;
    // Packages that already contain the class are not targets unless it is dragged out.
    const own = el.package;
    const contains = under !== null && own !== null && within(own, under);
    const r = startFrame.current;
    const past = r ? Math.max(r.x - at.x, at.x - r.x - r.width, r.y - at.y, at.y - r.y - r.height) * getZoom() : 0;
    const out = event.altKey || past > LEAVE_DISTANCE;
    // undefined: no target. Dragged out, the class goes to the package under the pointer, or to
    // its parent while still over its own frame.
    const target = under !== null && !contains ? under
      : own !== null && out ? (under === own ? parentOf(own) : under)
      : undefined;
    if (target === (dropRef.current ? dropRef.current.pkg : undefined)) return;
    // Set before the next drag event renders.
    dropRef.current = target === undefined ? null : {
      pkg: target, out: contains || target === null, refused: refusal(() => core.moveElement(editor.current?.getText() ?? '', id, target)),
    };
    setDrop(dropRef.current);
  }, [screenToFlowPosition, getZoom]);

  const onNodeDragStop: OnNodeDrag<ElementNode | PackageNode> = useCallback((_event, _node, dragged) => {
    const moved = dragged.filter((n) => n.type === 'element');
    const d = dropRef.current;
    setDrop(null);
    setLeaving(null);
    const pos = (n: ElementNode | PackageNode): [number, number] => [Math.round(n.position.x), Math.round(n.position.y)];
    if (d?.refused && moved.length === 1) {
      const start = dragStart.current;
      setElementNodes((nds) => nds.map((n) => (start.has(n.id) ? { ...n, position: start.get(n.id)! } : n)));
      showToast(`Can't move ${shortName(moved[0].id)} ${dropPhrase(d)}: ${d.refused}`);
      return;
    }
    if (d && moved.length === 1) {
      const [n] = moved;
      const newId = join(d.pkg, shortName(n.id));
      const m = runEdit([
        (t) => core.moveElement(t, n.id, d.pkg),
        (t) => core.setPositions(t, { [newId]: pos(n) }),
      ]);
      if (m) {
        selectOnly([newId]);
        return;
      }
    }
    if (moved.length) commitPositions(Object.fromEntries(moved.map((n) => [n.id, pos(n)])));
  }, [commitPositions, runEdit, selectOnly]);

  const autoLayout = useCallback(async () => {
    if (!model) return;
    try {
      const pos = await elkLayout(model);
      setFallback(new Map());
      // Empty packages' placeholders are stored under the package id.
      const pkgKey = placeholderKey('');
      commitPositions(Object.fromEntries([...pos].map(([k, p]) => [k.startsWith(pkgKey) ? k.slice(pkgKey.length) : k, p])));
    } catch (e) {
      showToast(`Layout failed: ${e}`);
    }
  }, [model, commitPositions]);

  const seqCanvas = useRef<{ fit(): void; cancel(): void }>(null);
  /** Where the sequence canvas puts its zoom pill: in the canvas' controls, beside the dock. */
  const [pillSlot, setPillSlot] = useState<HTMLDivElement | null>(null);
  const fit = useCallback(() => { if (seqRef.current) seqCanvas.current?.fit(); else fitView({ ...FIT, duration: 200 }); }, [fitView]);

  const getText = useCallback(() => editor.current?.getText() ?? '', []);

  /** Creates an element with a default name, its box's top-left at `anchor` (or at `place` for its
   *  final size), selects it and opens the name field on its node. */
  const createElement = useCallback((kind: ElementKind, pkg: string | null, anchor: [number, number], place?: Place) => {
    setMenu(null);
    const m = modelRef.current;
    if (!m) return;
    const name = defaultName(m, kind);
    const create = (n: string): Step[] => [(t) => core.addElement(t, pkg, kind, n, anchor), ...placed(join(pkg, n), place)];
    const before = getText();
    if (!runEdit(create(name))) return;
    const id = join(pkg, name);
    selectOnly([id]);
    pendingFocus.current = null; // the name field has it, not a class named before
    setNewName({ id, before, create });
  }, [getText, runEdit, selectOnly]);

  /** The steps that give `name` to what `create` just made of the text `before`, as one undo step
   *  with its creation: the creation is taken back and made again under the name, unless the
   *  text changed since (then `rename`). Null when the name is refused, which a toast says. */
  const nameCreated = useCallback((name: string, before: string, create: Step[], rename: Step[]): Step[] | null => {
    const refused = refusal(() => sequence(before, create));
    if (refused) {
      showToast(`Can't name it ${name}: ${refused}`);
      return null;
    }
    return editor.current!.undoLast(before) ? create : rename;
  }, []);

  const naming = useMemo((): Naming => {
    const finish = (id: string) => {
      setNewName(null);
      pendingFocus.current = id;
    };
    return {
      id: newName?.id ?? null,
      commit: (typed, final) => {
        const n = newName;
        if (!n || !editor.current) return true;
        const name = typed.trim();
        if (!name || name === shortName(n.id)) {
          finish(n.id);
          return true;
        }
        const steps = nameCreated(name, n.before, n.create(name), [(t) => core.renameElement(t, n.id, name)]);
        if (!steps) {
          if (final) finish(n.id);
          return final;
        }
        const m = runEdit(steps);
        const id = m ? join(parentOf(n.id), name) : n.id;
        if (m) selectOnly([id]);
        if (m || final) finish(id);
        return !!m;
      },
      cancel: () => { if (newName) finish(newName.id); },
    };
  }, [newName, nameCreated, runEdit, selectOnly]);
  /** Selects on the sequence canvas, dropping a draft, and `range` in the source. */
  const seqSelect = useCallback((pick: SeqPick, range: Range | null) => {
    setDraft(null);
    setSeqPick(pick);
    if (range) editor.current?.select(range);
  }, []);

  /** Selects participant `id` of the sequence canvas, and its text in the source. */
  const selectParticipant = useCallback((id: string) => {
    seqSelect({ participant: id }, seqRef.current?.participants.find((p) => p.id === id)?.range ?? null);
  }, [seqSelect]);

  /** Declares a participant with a default name (`Actor`, `Actor2`…) right before participant
   *  `place` in the order (null: last), selects it and opens the name field on its head. `after`:
   *  the participant named right before it, in a row of them (see seqNaming). */
  const newParticipant = useCallback((kind: ParticipantKind, place: string | null = null, after?: string) => {
    setMenu(null);
    const s = seqRef.current;
    if (kindRef.current === 'class') return;
    const name = freshName(PARTICIPANT_LABELS[kind], (n) => !!s && taken(s, n));
    const before = getText();
    // Its id is the name, or the alias the core gives a name of several words.
    let id = name;
    if (!runEdit(withId((t) => core.addParticipant(t, kind, name, place), (made) => { id = made; }))) return;
    selectParticipant(id);
    setSeqName({ id, session: ++namings.current, fresh: { kind, place, before, made: getText(), after } });
  }, [getText, runEdit, selectParticipant]);

  const renameParticipant = useCallback((id: string) => {
    setMenu(null);
    setSeqPick({ participant: id });
    setSeqName({ id, session: ++namings.current });
  }, []);

  const moveParticipant = useCallback((id: string, to: number) => {
    const move: Step = (t) => core.moveParticipant(t, id, to);
    const picked = () => selectParticipant(id);
    const r = attempt(move);
    if (isRefused(r)) refuse(r, move, picked);
    else picked();
  }, [attempt, refuse, selectParticipant]);

  /** Deletes a participant, then selects the one beside it, so the keys go on from there. */
  const deleteParticipant = useCallback((id: string) => {
    const ids = seqRef.current?.participants.map((p) => p.id) ?? [];
    const next = neighbour(ids, id);
    if (!runEdit((t) => core.deleteParticipant(t, id).edits)) return;
    if (next === id) setSeqPick(null);
    else selectParticipant(next);
  }, [runEdit, selectParticipant]);

  /** The row with key `key` in the diagram as last parsed. */
  const itemOf = useCallback((key: string) => (seqRef.current ? findItem(seqRef.current.items, key) : undefined), []);
  /** The message with key `key` in the diagram as last parsed. */
  const messageOf = useCallback((key: string) => (seqRef.current ? messageIn(seqRef.current.items, key) : null), []);
  /** Selects the statement that starts at `at` of the text just parsed, on the canvas and in the
   *  source (a group's head line or the `else` line there); its key. */
  const pickStatement = useCallback((at: number) => {
    const item = seqRef.current && itemAt(seqRef.current.items, at);
    const picked = noteAt(item, at) ?? item;
    if (!picked) {
      seqSelect(null, null);
      return null;
    }
    // An `else` line: its section, selected.
    const section = sectionAt(picked, at);
    seqSelect({ item: picked.key, section }, pickedRange(picked, section));
    return picked.key;
  }, [seqSelect]);
  /** Selects the row just written, which starts at `made()`, and opens its label field: the label
   *  typed there is written with it by `create`, as one undo step from text `before`. */
  const labelFresh = useCallback((before: string, create: (label: string | null, kind?: GroupKind) => Step[], made: () => number, section?: number, kind?: GroupKind) => {
    const key = pickStatement(made());
    if (key !== null) setSeqLabel({ key, section, fresh: { before, create, made, kind } });
  }, [pickStatement]);
  const statementRef = useCallback((item: SeqItem) => seqIds.ref(item), [seqIds]);

  const updateMessage = useCallback((key: string, change: Partial<core.MessageSpec>) => {
    const m = messageOf(key);
    if (!m) return;
    const ref = seqIds.ref(m);
    let at = -1;
    if (runEdit(core.messageUpdate(ref, m, change, (a) => { at = a; }))) pickStatement(at);
  }, [messageOf, seqIds, runEdit, pickStatement]);

  /** Writes a row with `write` (without a label; a group of kind `kind`), selects it and opens
   *  the label field of its section `section` (a group's; 0 for any other row): the label typed
   *  there, and the kind picked over a group's head, are written with it as one undo step. */
  const addLabelled = useCallback((write: (text: string, label: string | null, kind: GroupKind) => core.ItemEdit, section?: number, kind?: GroupKind) => {
    setMenu(null);
    setDraft(null);
    const before = getText();
    let made = -1;
    const create = (label: string | null, k = kind ?? 'alt'): Step[] => [withAt((t) => write(t, label, k), (a) => { made = a; })];
    if (runEdit(create(null))) labelFresh(before, create, () => made, section, kind);
  }, [getText, runEdit, labelFresh]);

  /** The note with key `key` in the diagram as last parsed, and the message it is on. */
  const noteOf = useCallback((key: string) => (seqRef.current ? noteIn(seqRef.current.items, key) : null), []);

  /** Deletes rows `keys` (side by side in one section, in text order) as one undo step, or a note
   *  on a message (which selects that message then). */
  const deleteRows = useCallback((keys: string[]) => {
    const found = noteOf(keys[0]);
    const [first, last] = [keys[0], keys.at(-1)!].map((k) => itemOf(k) ?? found?.note);
    if (!first || !last || !runEdit((t) => core.deleteBlocks(t, seqIds.ref(first), seqIds.ref(last)))) return;
    // Keys follow the text: the message keeps its own.
    setSeqPick(found?.on ? { item: found.on.key } : null);
  }, [itemOf, noteOf, seqIds, runEdit]);

  /** Selects rows `first` to `last` (side by side in one section, either first; `first` alone by
   *  default) of the sequence canvas, and their text in the source: one row's own (see
   *  pickedRange), else from the start of the one above to the end of the one below. */
  const selectRows = useCallback((first: string, last = first) => {
    const [a, b] = [first, last].map(itemOf);
    const range = !a || !b ? null : first === last ? pickedRange(a) : { start: Math.min(a.range.start, b.range.start), end: Math.max(a.range.end, b.range.end) };
    seqSelect(first === last ? { item: first } : { item: first, through: last }, range);
  }, [itemOf, seqSelect]);

  /** Writes the reply to message `key` right below it, with its label typed over it; selects the
   *  reply already further down its section instead (see replyIn). */
  const replyTo = useCallback((key: string) => {
    const m = messageOf(key), s = seqRef.current;
    if (!m || !s) return;
    const h = holderOf(s.items, key), reply = h && replyIn(s, h.list, h.index);
    if (reply) return selectRows(reply.key);
    const ref = seqIds.ref(m);
    addLabelled((t, label) => core.addReply(t, ref, label));
  }, [messageOf, seqIds, addLabelled, selectRows]);

  /** Deletes section `section` (from 1) of group `key`, its `else` line with all under it, as one
   *  undo step, and selects the group. */
  const deleteElse = useCallback((key: string, section: number) => {
    const g = itemOf(key);
    if (g?.type === 'group' && runEdit((t) => core.deleteElse(t, seqIds.ref(g), section).edits)) selectRows(key);
  }, [itemOf, seqIds, runEdit, selectRows]);

  const editLabel = useCallback((key: string, section?: number) => {
    setMenu(null);
    // Row `key` selected alone stays so, with the section selected in it.
    setSeqPick((p) => (p && 'item' in p && p.item === key && p.through === undefined ? p : { item: key }));
    setSeqLabel({ key, section });
  }, []);

  /** How the core addresses gap `slot` (items by key) in the current text. */
  const slotRef = useCallback((s: SequenceModel, slot: SlotAt): Slot => mapSlot(slot, (key) => seqIds.ref(findItem(s.items, key)!)), [seqIds]);

  /** Writes a message drawn on the canvas into gap `slot`, selects it and opens its label field.
   *  `to` null: asks at (x, y) for a participant to declare, which the message then goes to. Its
   *  arrow is a call, or the reply when the row above is the same call the other way. */
  const drawMessage = useCallback((slot: SeqSlot, from: string, to: string | null, x: number, y: number) => {
    const s = seqRef.current;
    if (!s) return;
    const at = slotRef(s, slot.at);
    const before = getText();
    let made = -1;
    const got = (a: number) => { made = a; };
    const label = (create: (label: string | null) => Step[]) => labelFresh(before, create, () => made);
    if (to !== null) {
      const create = (text: string | null) => messageSteps(at, from, to, answers(slot.prev, from, to), text, null, got);
      if (runEdit(create(null))) label(create);
      return;
    }
    const withParticipant = (name: string, kind: ParticipantKind, text: string | null) => messageSteps(at, from, NEW_PARTICIPANT, false, text, { name, kind }, got);
    setQuick({
      title: `New participant, with a message from ${s.participants.find((p) => p.id === from)?.label ?? from}`,
      kinds: PARTICIPANT_CHOICES,
      steps: (name, kind) => withParticipant(name, kind as ParticipantKind, null),
      created: (name, kind) => label((text) => withParticipant(name, kind as ParticipantKind, text)),
      screen: { x, y },
    });
  }, [slotRef, getText, runEdit, labelFresh]);

  /** How the core addresses gap `slot` now (last in the body once its row is gone). */
  const liveRef = useCallback((slot: SlotAt) => {
    const s = seqRef.current;
    return s && slotRef(s, liveSlot(s, slot));
  }, [slotRef]);

  /** Writes a divider or a delay into gap `slot` with the label typed over it. */
  const insertRow = useCallback((type: BandType, slot: SlotAt) => {
    const at = liveRef(slot);
    if (at) addLabelled((t, label) => core.addItem(t, at, { type, label }));
  }, [liveRef, addLabelled]);

  /** Writes a note right of message `key` with the text typed over it. */
  const noteOnMessage = useCallback((key: string) => {
    const m = messageOf(key);
    if (!m) return;
    const ref = seqIds.ref(m);
    addLabelled((t, text) => core.addMessageNote(t, ref, { ...NEW_NOTE, placement: 'right', text: text || NEW_NOTE.text }));
  }, [messageOf, seqIds, addLabelled]);

  /** Writes a note over participants `over` into gap `slot` with the text typed over it. */
  const noteOver = useCallback((slot: SlotAt, over: string[]) => {
    const at = liveRef(slot);
    if (at) addLabelled((t, text) => core.addItem(t, at, { type: 'note', ...NEW_NOTE, over, text: text || NEW_NOTE.text }));
  }, [liveRef, addLabelled]);

  /** Changes what note `key` says (one undo step) and keeps it selected. */
  const updateNote = useCallback((key: string, change: Partial<core.SeqNoteSpec>) => {
    const found = noteOf(key);
    if (!found) return;
    let at = -1;
    if (runEdit(core.noteUpdate(seqIds.ref(found.note), found.note, change, (a) => { at = a; }))) pickStatement(at);
  }, [noteOf, seqIds, runEdit, pickStatement]);

  /** Wraps rows `rows` (side by side in one section) in an `alt`, with the kinds to pick from over
   *  its label (see addLabelled). */
  const wrapRows = useCallback((rows: string[]) => {
    const s = seqRef.current;
    const [a, b] = [rows[0], rows.at(-1)].map((k) => (s && k !== undefined ? findItem(s.items, k) : undefined));
    if (!a || !b) return;
    const [first, last] = [seqIds.ref(a), seqIds.ref(b)];
    addLabelled((t, label, kind) => core.wrapBlocks(t, first, last, kind, label ?? ''), 0, 'alt');
  }, [seqIds, addLabelled]);

  /** Writes an empty `alt` into gap `slot`, with the kinds to pick from over its label (see
   *  addLabelled). */
  const insertGroup = useCallback((slot: SlotAt) => {
    const at = liveRef(slot);
    if (at) addLabelled((t, label, kind) => core.addItem(t, at, { type: 'group', kind, label }), 0, 'alt');
  }, [liveRef, addLabelled]);

  /** Makes group `key` one of `kind`, keeping it selected. While its label is typed over a group
   *  just written, the group is written again with that kind and the label `typed`, as one undo
   *  step with its creation. */
  const setGroupKind = useCallback((key: string, kind: GroupKind, typed?: string) => {
    const g = itemOf(key);
    if (g?.type !== 'group') return;
    setMenu(null);
    const n = seqLabel?.key === key ? seqLabel : null;
    let at = -1;
    const change = [withAt((t) => core.setGroupKind(t, seqIds.ref(g), kind), (a) => { at = a; })];
    const fresh = n?.fresh;
    if (fresh?.kind === undefined) {
      if (runEdit(change)) pickStatement(at);
      return;
    }
    const steps = nameCreated(kind, fresh.before, fresh.create(typed?.trim() || null, kind), change);
    if (!steps || !runEdit(steps)) return;
    const made = pickStatement(fresh.made());
    if (made !== null) setSeqLabel({ ...n!, key: made, fresh: { ...fresh, kind } });
  }, [itemOf, seqLabel, seqIds, runEdit, pickStatement, nameCreated]);

  /** Adds an `else` at the end of group `key`, and opens its label field: the label typed there is
   *  written with it, as one undo step. */
  const addElse = useCallback((key: string) => {
    const s = seqRef.current, g = itemOf(key);
    if (!s || g?.type !== 'group') return;
    const slot = slotRef(s, { endOf: key, section: g.sections.length - 1 });
    addLabelled((t, label) => core.addElse(t, slot, label ?? ''), g.sections.length);
  }, [itemOf, slotRef, addLabelled]);

  /** Unwraps group `key`, selecting the rows it held. */
  const unwrapGroup = useCallback((key: string) => {
    const g = itemOf(key);
    if (g?.type !== 'group') return;
    setMenu(null);
    const held = g.sections.flatMap((x) => x.items);
    // Where its first and last rows start once unwrapped: only blanks go from in front of them.
    let ends: number[] = [];
    const unwrap: Step = (t) => {
      const edits = core.unwrapGroup(t, seqIds.ref(g));
      ends = [held[0], held.at(-1)].flatMap((it) => (it ? [mapOffset(edits, it.range.start)] : []));
      return edits;
    };
    if (!runEdit(unwrap)) return;
    const [first, last] = ends.map((at) => (seqRef.current ? itemAt(seqRef.current.items, at)?.key : undefined));
    if (first === undefined || last === undefined) setSeqPick(null);
    else selectRows(first, last);
  }, [itemOf, seqIds, runEdit, selectRows]);

  /** Moves rows `first` to `last` (side by side in one section) into gap `slot` (one undo step),
   *  keeping them selected: a `/ note` goes with the note before it. Nothing for their own gaps. */
  const moveRows = useCallback((first: string, last: string, slot: SlotAt) => {
    const s = seqRef.current;
    const [a, b] = [first, last].map((k) => s && findItem(s.items, k));
    if (!s || !a || !b) return;
    const [from, through, to] = [seqIds.ref(a), seqIds.ref(b), slotRef(s, slot)];
    const move: Step = (t) => {
      const r = core.moveBlocks(t, from, through, to);
      // The moved items keep their keys, so the selection stays on them.
      seqIds.carry(r.moved, applyEdits(t, r.edits));
      return r.edits;
    };
    if (runEdit(move)) selectRows(first, last);
  }, [seqIds, slotRef, runEdit, selectRows]);

  /** The message drafted now, written (one undo step) and selected; then the next drafted below
   *  it: the next call from its target, or the reply to it. False when it is refused. */
  const commitDraft = useCallback((d: Draft, label: string, then: 'next' | 'reply') => {
    const s = seqRef.current;
    if (!s) return false;
    let made = -1;
    const fresh = d.fresh === null ? null : { name: d.fresh, kind: 'participant' as const };
    const text = label.trim() || null;
    if (!runEdit(messageSteps(slotRef(s, liveSlot(s, d.at)), d.from, d.to, d.reply, text, fresh, (a) => { made = a; }))) return false;
    const key = pickStatement(made);
    setDrafted(key);
    const m = key === null ? null : messageOf(key);
    if (!m || !('id' in m.from) || !('id' in m.to)) {
      setDraft(null);
      return true;
    }
    const from = m.to.id;
    const to = then === 'reply' ? m.from.id : neighbour(seqRef.current!.participants.map((p) => p.id), from);
    setDraft({ at: slotBelow(seqRef.current!, key), from, to, reply: then === 'reply', fresh: null, naming: false, back: key === null ? null : { item: key } });
    return true;
  }, [slotRef, runEdit, pickStatement, messageOf]);

  /** What the keys of the draft's field do, and the name field of the participant drafted with it. */
  const draftHandlers = useMemo((): DraftHandlers => {
    const ids = () => seqRef.current?.participants.map((p) => p.id) ?? [];
    return {
      step: (end, by) => setDraft((d) => {
        if (!d || d.naming) return d;
        const all = d.fresh === null ? ids() : [...ids(), NEW_PARTICIPANT];
        const at = all.indexOf(d[end]) + by;
        // Past the last lifeline, the target is a new participant, named at once.
        if (end === 'to' && at === all.length && d.fresh === null) {
          const s = seqRef.current!;
          const name = freshName(PARTICIPANT_LABELS.participant, (n) => taken(s, n));
          return { ...d, to: NEW_PARTICIPANT, fresh: name, naming: true };
        }
        if (at < 0 || at >= all.length) return d;
        const next = { ...d, [end]: all[at] };
        // Back from the new participant: it goes unless the other end is it.
        return d.fresh !== null && next.from !== NEW_PARTICIPANT && next.to !== NEW_PARTICIPANT ? { ...next, fresh: null } : next;
      }),
      commit: (label, then) => {
        const d = draftRef.current;
        return !!d && !d.naming && commitDraft(d, label, then);
      },
      cancel: () => {
        setDraft(null);
        setSeqPick(draftRef.current?.back ?? null);
      },
      naming: {
        id: NEW_PARTICIPANT,
        commit: (typed) => {
          const name = typed.trim();
          const s = seqRef.current;
          if (name && s && taken(s, name)) {
            showToast(`A participant named ${name} is already there.`);
            return false;
          }
          setDraft((d) => d && { ...d, fresh: name || d.fresh, naming: false });
          return true;
        },
        cancel: () => setDraft((d) => {
          if (!d) return d;
          const last = ids().at(-1)!;
          const back = (x: string) => (x === NEW_PARTICIPANT ? last : x);
          return { ...d, from: back(d.from), to: back(d.to), fresh: null, naming: false };
        }),
      },
    };
  }, [commitDraft]);

  /** Writes the label (or a note's text) typed over a row; false when it is refused. A row just
   *  written is written again with what was typed, as one undo step. */
  const commitLabel = useCallback((typed: string, final: boolean) => {
    const n = seqLabel;
    const item = n && (itemOf(n.key) ?? noteOf(n.key)?.note);
    let text = typed.trim(), kind = n?.fresh?.kind;
    // A new group's label that starts with a kind (`loop 3 times`, `Loop 3 times`) is a group of that kind.
    const [word, rest] = text.split(/\s+(.*)/s);
    const first = GROUP_KINDS.find((k) => k === word.toLowerCase());
    if (kind !== undefined && first) [kind, text] = [first, rest ?? ''];
    const now = item && 'text' in item ? item.text : rowLabel(item, n?.section);
    if (!n || !item || now === null || (text === now && kind === n.fresh?.kind) || !editor.current) {
      setSeqLabel(null);
      return true;
    }
    const ref = seqIds.ref(item!);
    let at = -1;
    const got = (a: number) => { at = a; };
    // A group's head line is labelled as any other row is; its `else` lines by their section.
    const relabel = [withAt((t) => (n.section ? core.setSectionLabel(t, ref, n.section, text) : core.setItemLabel(t, ref, text)), got)];
    const steps = n.fresh ? nameCreated(text, n.fresh.before, n.fresh.create(text || null, kind), relabel) : relabel;
    const written = !!steps && !!runEdit(steps);
    if (written) pickStatement(n.fresh ? n.fresh.made() : at);
    if (written || final) setSeqLabel(null);
    return written;
  }, [seqLabel, itemOf, noteOf, seqIds, nameCreated, runEdit, pickStatement]);

  const seqNaming = useMemo((): Naming => {
    /** Writes the name typed on the head: the participant's id then, or null when refused. */
    const write = (typed: string): string | null => {
      const n = seqName!;
      const name = typed.trim();
      const p = seqRef.current?.participants.find((x) => x.id === n.id);
      if (!name || !p || name === p.label || !editor.current) return n.id;
      const { fresh } = n;
      let id = n.id;
      const got = (made: string) => { id = made; };
      const rename = [withId((t) => core.renameParticipant(t, n.id, name), got)];
      const steps = fresh ? nameCreated(name, fresh.before, [withId((t) => core.addParticipant(t, fresh.kind, name, fresh.place), got)], rename) : rename;
      return steps && runEdit(steps) ? id : null;
    };
    /** Writes the name typed and selects the participant; its id, or null when refused. */
    const name = (typed: string, final: boolean) => {
      const id = write(typed);
      if (id !== null) selectParticipant(id);
      if (id !== null || final) setSeqName(null);
      return id;
    };
    return {
      id: seqName?.id ?? null,
      session: seqName?.session,
      commit: (typed, final) => !seqName || name(typed, final) !== null,
      cancel: () => {
        const fresh = seqName?.fresh;
        setSeqName(null);
        // The one a Tab added, whatever was typed on it: taken back, as if that Tab were Enter, and
        // kept out of the redo history.
        if (fresh?.after === undefined || getText() !== fresh.made || !editor.current?.dropLast(fresh.before)) return;
        selectParticipant(fresh.after);
      },
      // A row of new participants is named one after the other, each right of the one before.
      next: seqName?.fresh && ((typed) => {
        const { kind, place } = seqName.fresh!;
        const id = name(typed, false);
        if (id === null) return false;
        newParticipant(kind, place, id);
        return true;
      }),
    };
  }, [seqName, nameCreated, runEdit, newParticipant, selectParticipant, getText]);

  /** A new element's top-left when it is created at the point `at`. */
  const pointAnchor = (at: XYPosition): [number, number] => [Math.round(at.x - 60), Math.round(at.y - 15)];

  const canvasEl = useRef<HTMLElement>(null);
  const sourceEl = useRef<HTMLElement>(null);
  /** Where a new box goes without an explicit point: beside element `beside` (by default the one
   *  selected element), in its package, else nearest the middle of the view. Either way clear of
   *  every element, empty package and frame of a package the box would not be in. `place` gives
   *  the top-left for a box size, so a dialog can place the box once its size is known. */
  const freeSpot = useCallback((beside?: string): { pkg: string | null; place: Place } | null => {
    const selected = nodesRef.current.filter((n) => n.selected);
    const next = nodesRef.current.find((n) => n.id === (beside ?? (selected.length === 1 ? selected[0].id : undefined)));
    let want: (size: Size) => XYPosition, pkg: string | null;
    if (next) {
      const at = { x: next.position.x + next.width! + 40, y: next.position.y };
      want = () => at;
      pkg = modelRef.current?.elements.find((e) => e.id === next.id)?.package ?? null;
    } else {
      const r = canvasEl.current?.getBoundingClientRect();
      if (!r) return null;
      const mid = screenToFlowPosition({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
      want = (size) => ({ x: mid.x - size.width / 2, y: mid.y - size.height / 2 });
      pkg = frameAt(frames, mid)?.pkg.id ?? null;
    }
    const taken = [
      ...nodesRef.current.map(rectOf),
      ...placeholdersRef.current.values(),
      ...frames.filter((f) => !(pkg && within(pkg, f.pkg.id))).map((f) => f.rect),
    ];
    return {
      pkg,
      place: (size) => {
        const p = freeSlot(want(size), size, taken);
        return [Math.round(p.x), Math.round(p.y)];
      },
    };
  }, [screenToFlowPosition, frames]);
  const placeBeside = useCallback((id: string) => freeSpot(id)?.place, [freeSpot]);

  /** Copies the declared classes among `ids` (with the relations between them) as one edit and
   *  selects the copies. They keep their layout, moved as a group to free space beside the
   *  originals, or to `at`. */
  const duplicate = useCallback((ids: string[], at: XYPosition | null) => {
    const wanted = new Set(ids);
    const els = (modelRef.current?.elements ?? []).filter((e) => wanted.has(e.id) && isCopyable(e));
    const copied = new Set(els.map((e) => e.id));
    const nodes = nodesRef.current.filter((n) => copied.has(n.id));
    if (!nodes.length) return;
    const box = bounds(nodes.map(rectOf));
    const pkg = commonPackage(els.map((e) => e.package));
    const taken = [
      ...nodesRef.current.map(rectOf),
      ...placeholdersRef.current.values(),
      ...framesRef.current.filter((f) => !(pkg && within(pkg, f.pkg.id))).map((f) => f.rect),
    ];
    const p = freeSlot(at ?? { x: box.x + box.width + 40, y: box.y }, box, taken);
    const positions = Object.fromEntries(nodes.map((n): [string, [number, number]] => [n.id, [Math.round(n.position.x + p.x - box.x), Math.round(n.position.y + p.y - box.y)]]));
    let copies: string[] = [];
    const m = runEdit((t) => {
      const d = core.duplicateElements(t, nodes.map((n) => n.id), positions);
      copies = d.ids;
      return d.edits;
    });
    if (m) selectOnly(copies);
  }, [runEdit, selectOnly]);

  const selectAll = useCallback(() => {
    selectEdge(null);
    setElementNodes((nds) => nds.map((n) => (n.selected ? n : { ...n, selected: true })));
  }, [selectEdge]);

  const copy = useCallback((ids: string[]) => {
    setClipboard(ids);
    showToast(`Copied ${ids.length === 1 ? shortName(ids[0]) : `${ids.length} classes`} · ${hintOf('edit.paste')} pastes`);
  }, []);

  /** Creates at a right-clicked point, or in a free spot (see freeSpot). */
  const newElement = useCallback((kind: ElementKind, at: CanvasPoint | null) => {
    if (at) return createElement(kind, at.pkg, pointAnchor(at.point));
    const spot = freeSpot();
    if (spot) createElement(kind, spot.pkg, spot.place(NEW_ELEMENT), spot.place);
  }, [createElement, freeSpot]);

  /** Shows the inspector and moves the keyboard to `field` of `target` (see FocusRequest) once
   *  the inspector shows that target. */
  const inspect = useCallback((target: string, field: string) => {
    setMenu(null);
    showInspector();
    setFocusReq({ target, field });
  }, [showInspector]);
  const clearFocus = useCallback(() => setFocusReq(null), []);

  /** Selects one element, and nothing else, now. */
  const selectAlone = useCallback((id: string) => {
    setSelectedEdge(null);
    setSelectedPkg(null);
    selectNode(id);
  }, [selectNode]);

  /** Selects an element and moves the keyboard to its first field in the inspector. */
  const openEditor = useCallback((id: string) => {
    const el = modelRef.current?.elements.find((e) => e.id === id);
    if (!el) return;
    selectAlone(id);
    inspect(`el:${id}`, el.kind === 'note' ? 'text' : el.declared ? 'name' : 'declare');
  }, [selectAlone, inspect]);

  openPackage.current = (id) => {
    selectPackage(id);
    inspect(`pkg:${id}`, 'name');
  };

  /** A new package (`newpackage`, `newpackage2`…) in `parent` holding the declared elements
   *  `classes`, selected with its name ready in the inspector; `anchor` places it while empty. */
  const createPackage = useCallback((parent: string | null, anchor: [number, number] | null, classes: string[]) => {
    setMenu(null);
    const m = modelRef.current;
    const name = freshName('newpackage', (n) => !!m && (m.packages.some((p) => p.id === join(parent, n)) || m.elements.some((e) => e.id === join(parent, n))));
    const id = join(parent, name);
    const steps: Step[] = [
      (t) => core.addPackage(t, parent, name, classes.length ? undefined : anchor ?? undefined),
      ...classes.map((c): Step => (t) => core.moveElement(t, c, id)),
    ];
    if (!runEdit(steps)) return;
    selectNode(null);
    setSelectedEdge(null);
    setSelectedPkg(id);
    inspect(`pkg:${id}`, 'name');
  }, [runEdit, selectNode, inspect]);

  /** A new package around the declared elements among `ids`, in their deepest common package. */
  // Only declared elements can move into a package; with any only referenced, nothing is wrapped.
  const wrapInPackage = useCallback((ids: string[]) => {
    const els = (modelRef.current?.elements ?? []).filter((e) => ids.includes(e.id));
    const referenced = els.filter((e) => !e.declared).map((e) => shortName(e.id));
    if (referenced.length) {
      const one = referenced.length === 1;
      showToast(
        `${referenced.join(', ')} ${one ? 'is' : 'are'} only referenced, not declared. Declare ${one ? 'it' : 'them'} to wrap ` +
        `${one ? 'it' : 'them'} in a package, or clear the selection for an empty package.`,
      );
      return;
    }
    if (!els.length) return;
    createPackage(commonPackage(els.map((e) => e.package)), null, els.map((e) => e.id));
  }, [createPackage]);

  const removePackage = useCallback((id: string) => {
    if (runEdit((t) => core.deletePackage(t, id))) setSelectedPkg(null);
  }, [runEdit]);

  // Moves a package into another (or to the root); its contents shift just inside the bottom of
  // the target frame so it lands visibly there.
  const movePackageTo = useCallback((id: string, target: string | null) => {
    const m = modelRef.current;
    if (!m) return;
    const newId = join(target, shortName(id));
    const steps: Step[] = [(t) => core.movePackage(t, id, target)];
    const frame = frames.find((f) => f.pkg.id === target);
    const pkgKey = placeholderKey('');
    const inside = new Set(m.elements.filter((e) => e.package && within(e.package, id)).map((e) => e.id));
    const items: [string, XYPosition][] = [
      ...nodesRef.current.filter((n) => inside.has(n.id)).map((n): [string, XYPosition] => [n.id, n.position]),
      ...[...placeholdersRef.current].filter(([k]) => within(k.slice(pkgKey.length), id)).map(([k, r]): [string, XYPosition] => [k.slice(pkgKey.length), r]),
    ];
    if (frame && items.length) {
      const dx = frame.rect.x + 2 * PKG_PAD - Math.min(...items.map(([, p]) => p.x));
      const dy = frame.rect.y + frame.rect.height + PKG_TAB + PKG_PAD - Math.min(...items.map(([, p]) => p.y));
      const positions = Object.fromEntries(items.map(([k, p]): [string, [number, number]] => [newId + k.slice(id.length), [Math.round(p.x + dx), Math.round(p.y + dy)]]));
      steps.push((t) => core.setPositions(t, positions));
    }
    if (runEdit(steps)) setSelectedPkg(newId);
  }, [frames, runEdit]);

  /** New empty package at a right-clicked point, or in a free spot (see freeSpot). */
  const newPackage = useCallback((at: CanvasPoint | null) => {
    if (at) return createPackage(at.pkg, [Math.round(at.point.x - EMPTY_PKG.width / 2), Math.round(at.point.y - EMPTY_PKG.height / 2)], []);
    // The spot is for the whole frame; the placeholder sits inside it, under the tab.
    const spot = freeSpot();
    if (!spot) return;
    const [x, y] = spot.place({ width: EMPTY_PKG.width + 2 * PKG_PAD, height: EMPTY_PKG.height + 2 * PKG_PAD + PKG_TAB });
    createPackage(spot.pkg, [x + PKG_PAD, y + PKG_PAD + PKG_TAB], []);
  }, [createPackage, freeSpot]);

  /** Replaces the whole text as one undoable edit. */
  const replaceText = useCallback((text: string) => editor.current?.applyEdits([[diffEdit(getText(), text)]]), [getText]);
  useEffect(() => host.connect({ getText, replaceText }), [host, getText, replaceText]);

  const restoreVersion = (v: Version, text: string) => {
    setVersionsShown(null);
    if (comparing) endCompare();
    if (text === getText()) return showToast(`The diagram is already as in ${v.tag}.`);
    replaceText(text);
    showToast(`Restored ${v.tag}. Undo brings back the text from before.`);
  };
  /** A new library diagram, at the top level, holding the version's text, opened. */
  const duplicateVersion = async (v: Version, text: string) => {
    const name = `${displayName(host.document()?.name ?? 'Untitled')} ${v.tag}`.replace(/[/\\:]/g, '-');
    host.openDiagram(await host.library.createDiagram('', name, text));
  };

  // Browser-test hook, dev server and e2e build only: read or replace the whole source.
  useEffect(() => {
    if (!import.meta.env.DEV && import.meta.env.MODE !== 'e2e') return;
    const w = window as unknown as { __umlaut?: object };
    w.__umlaut = {
      getText,
      setText: (text: string) => editor.current?.applyEdits([[{ start: 0, end: getText().length, insert: text }]]),
      // One edit, like typing in the source pane (UTF-16 offsets).
      edit: (start: number, end: number, insert: string) => editor.current?.applyEdits([[{ start, end, insert }]]),
      ready: () => ready && modelRef.current !== null,
      model: () => modelRef.current,
      sequence: () => seqRef.current,
      detect: core.detect,
      // The router itself, to time it in the page.
      computeRoutes,
    };
  }, [getText, ready]);

  // Relations show in the inspector; extends/implements clauses are edited on the class, note
  // links and attached notes on the note.
  const relationByKey = useCallback((key: string) => modelRef.current?.relations.find((r) => r.key === key), []);
  /** How the core addresses relation `key` in the current text. */
  const relationRef = useCallback((key: string): RelationRef | null => {
    const rel = relationByKey(key);
    return rel ? relationIds.ref(rel) : null;
  }, [relationByKey, relationIds]);

  const openRelationEditor = useCallback((key: string) => {
    const rel = relationByKey(key);
    if (!rel) return;
    setMenu(null);
    if (rel.editable) {
      selectEdge(key);
      inspect(`rel:${key}`, 'kind');
    } else if (isClause(rel)) openEditor(rel.from);
    else {
      // An attached note or a note link: edit the note, whichever end it is on.
      const isNote = (id: string) => modelRef.current?.elements.some((e) => e.id === id && e.kind === 'note');
      openEditor(isNote(rel.to) && !isNote(rel.from) ? rel.to : rel.from);
    }
  }, [openEditor, relationByKey, selectEdge, inspect]);

  /** Runs the edit of a dialog; whether it was written. */
  const saveDialog = useCallback((steps: Step[]) => !!runEdit(steps), [runEdit]);

  const deleteElements = useCallback((ids: string[]) => {
    runEdit(ids.map((id) => (t: string) => core.deleteElement(t, id)));
  }, [runEdit]);

  const moveTo = useCallback((id: string, target: string | null) => {
    const frame = frames.find((f) => f.pkg.id === target);
    const newId = join(target, shortName(id));
    const steps: Step[] = [(t) => core.moveElement(t, id, target)];
    // Drop it just inside the bottom of the target frame so it lands visibly in the package.
    if (frame) steps.push((t) => core.setPositions(t, { [newId]: [Math.round(frame.rect.x + PKG_PAD), Math.round(frame.rect.y + frame.rect.height)] }));
    if (runEdit(steps)) selectOnly([newId]);
  }, [frames, runEdit, selectOnly]);

  /** A new note ("New note") at `at`, else in a free spot (beside the element it is attached to,
   *  if any; see freeSpot) for its size, selected with its text ready in the inspector. */
  const newNote = useCallback((at: CanvasPoint | null, attachTo?: string) => {
    setMenu(null);
    const spot = at && !attachTo ? null : freeSpot(attachTo);
    if (!at && !spot) return;
    const pkg = spot ? spot.pkg : at!.pkg;
    const spec: core.NoteSpec = { text: 'New note', alias: null, attach: attachTo ? { target: attachTo, side: 'right' } : null, links: [] };
    // The note's id (its generated alias) is known once the core has written it.
    let id = '';
    const add = withId((t) => core.addNote(t, pkg, spec, spot ? spot.place(NEW_ELEMENT) : [Math.round(at!.point.x), Math.round(at!.point.y)]), (made) => { id = made; });
    if (!runEdit([add, (t) => placed(id, spot?.place).flatMap((s) => s(t))])) return;
    selectOnly([id]);
    inspect(`el:${id}`, 'text');
  }, [freeSpot, runEdit, selectOnly, inspect]);

  /** Action context for the current selection, or for an explicit target (set each render). */
  const contextFor = useRef<(target?: Partial<ActionContext>) => ActionContext>(null!);
  const elementById = (id: string) => modelRef.current?.elements.find((e) => e.id === id);
  const isNote = (id: string) => elementById(id)?.kind === 'note';

  const interaction = useMemo((): Interaction => ({
    openEditor,
    openRelationEditor,
    openKindMenu: (id, x, y) => {
      const el = elementById(id);
      if (el) setMenu({ x, y, title: 'Kind', items: buildMenu(MENUS.classKind, contextFor.current({ elements: [el], relation: null })) });
    },
    setRelationKind: (key, kind) => {
      const ref = relationRef(key);
      if (ref && runEdit((t) => core.setRelationKind(t, ref, kind))) setLastKind(kind);
    },
    swapRelation: (key) => {
      const r = relationByKey(key), ref = relationRef(key);
      if (!r || !ref) return;
      runEdit((t) => core.updateRelation(t, ref, {
        from: r.to, to: r.from, kind: r.kind, label: r.label, fromCard: r.toCard, toCard: r.fromCard, direction: r.direction,
      }));
    },
    deleteRelation: (key) => {
      const ref = relationRef(key);
      if (ref && runEdit((t) => core.deleteRelation(t, ref))) setSelectedEdge(null);
    },
    startInline: (target) => {
      setMenu(null);
      selectAlone(target.id);
      setInline(target);
      // Too far out to read what is typed: bring the class closer.
      const n = nodesRef.current.find((x) => x.id === target.id);
      if (n && getZoom() < 0.75) setCenter(n.position.x + n.width! / 2, n.position.y + n.height! / 2, { zoom: 0.85, duration: 200 });
    },
    stopInline: () => setInline(null),
    check: (steps) => refusal(() => sequence(getText(), steps)),
    commit: (steps, select?: SelectionTarget) => {
      const r = attempt(steps);
      if (isRefused(r)) return reason(r.message);
      const target = typeof select === 'function' ? select() : select;
      if (target && 'element' in target) selectOnly([target.element]);
      else if (target && 'participant' in target) setSeqPick(target);
      else if (target && 'statement' in target) pickStatement(target.statement);
      else if (target) {
        selectNode(null);
        setSelectedEdge(null);
        setSelectedPkg(target.package);
      }
      return null;
    },
  }), [openEditor, openRelationEditor, runEdit, attempt, relationByKey, relationRef, selectAlone, selectOnly, selectNode, getText, getZoom, setCenter, pickStatement]);

  const seqHandlers = useMemo((): SequenceHandlers => {
    /** The action context of participant `id`, for the menu opened on it; `collateral`: for a
     *  menu that deletes. */
    const target = (id: string, collateral: boolean) => {
      const participant = seqRef.current?.participants.find((p) => p.id === id);
      return participant && contextFor.current({ participant, collateral: collateral ? collateralOf(modelText.current, id) : null });
    };
    return {
      pick: (range, picked, extend) => {
        blurEditor(); // the shortcuts then act on the canvas (Esc clears the selection)
        // Shift: from the row selected to this one (a group's, for its `else`), when one section
        // holds both; else this one. The title is no row, and an `else` selected is none to start
        // from.
        const s = seqRef.current, now = seqPickRef.current;
        const row = (p: SeqPick | undefined): p is { item: string } => !!p && 'item' in p && !isTitle(s, p.item);
        const list = (key: string) => (s ? holderOf(s.items, key)?.list : undefined);
        const sameSection = extend && row(picked) && row(now) && now.section === undefined && list(now.item) === list(picked.item);
        if (sameSection) return selectRows(now.item, picked.item);
        seqSelect(picked ?? null, range);
      },
      moveRows,
      draft: draftHandlers,
      rename: renameParticipant,
      move: moveParticipant,
      add: (before) => newParticipant('participant', before),
      kindMenu: (id, x, y) => {
        const c = target(id, false);
        if (c) setMenu({ x, y, title: 'Kind', items: buildMenu(MENUS.participantKind, c) });
      },
      menu: (on, x, y) => {
        if (on && 'participant' in on) {
          const c = target(on.participant, true);
          if (!c) return;
          setSeqPick(on);
          return setMenu({ x, y, title: c.participant!.label, items: buildMenu(MENUS.participant, c) });
        }
        // In the rows selected: those rows.
        const now = contextFor.current();
        if (on && now.rows.length > 1 && now.rows.includes(on.item)) return setMenu({ x, y, title: `${now.rows.length} rows`, items: buildMenu(MENUS.rows, now) });
        const s = seqRef.current;
        const note = on && noteOf(on.item);
        if (s && on && note) {
          setSeqPick(on);
          // A note of its own is a row, with a gap below it; one on a message is not.
          const row = note.on ? null : on.item;
          const c = contextFor.current({ participant: null, collateral: null, message: null, seqNote: note, item: row ? itemOf(row) : null, rows: row ? [row] : NO_ROWS, slot: row ? slotBelow(s, row) : null });
          return setMenu({ x, y, title: 'Note', items: buildMenu(MENUS.seqNote, c) });
        }
        const item = on && itemOf(on.item);
        if (!s || !item) return setMenu({ x, y, items: buildMenu(MENUS.sequence, contextFor.current()) });
        setSeqPick(on);
        const message = item.type === 'message' ? item : null;
        const c = contextFor.current({ participant: null, collateral: null, message, item, section: on.section, rows: [item.key], slot: on.section === undefined ? slotBelow(s, item.key) : { endOf: item.key, section: on.section } });
        const titled = isTitle(s, item.key);
        const spec = message ? MENUS.message : isBand(item) ? MENUS.band : item.type === 'group' ? MENUS.group : titled ? MENUS.title : MENUS.row;
        const title = item.type === 'group' ? sectionTitle(item, on.section) : (hasLabel(item) && item.label) || (titled ? 'Title' : sentence(item.type));
        setMenu({ x, y, title, items: buildMenu(spec, c) });
      },
      insertMenu: (slot, x, y) => setMenu({ x, y, title: 'Insert', items: buildMenu(MENUS.insert, contextFor.current({ slot })) }),
      connect: drawMessage,
      connecting: setSeqConnecting,
      retarget: (key, end, id) => updateMessage(key, { [end]: { id } }),
      editLabel,
      commitLabel,
      cancelLabel: () => setSeqLabel(null),
      groupKind: setGroupKind,
      addElse,
      context: () => contextFor.current(),
    };
  }, [seqSelect, renameParticipant, moveParticipant, newParticipant, itemOf, noteOf, drawMessage, updateMessage, editLabel, commitLabel, setGroupKind, addElse, moveRows, draftHandlers]);

  /** Adds a relation of the last used kind and selects it, so its type is one click (or key) away. */
  const connect = useCallback((from: string, to: string) => {
    const m = runEdit((text) => core.addRelation(text, from, to, lastKind));
    const rel = m?.relations.filter((r) => r.from === from && r.to === to).at(-1);
    if (rel) selectEdge(rel.key);
  }, [runEdit, lastKind, selectEdge]);

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    const from = state.fromNode?.id;
    let to = state.toNode?.id;
    if (!to) {
      const p = 'changedTouches' in event ? event.changedTouches[0] : event;
      const hit = document.elementFromPoint(p.clientX, p.clientY);
      to = hit?.closest('.react-flow__node')?.getAttribute('data-id') ?? undefined;
      // Dropped on empty canvas (or a package frame): offer a new element there, connected.
      // Not from a note: a note links to existing elements only.
      if (from && (!to || to.startsWith('pkg:')) && hit?.closest('.react-flow__pane, .react-flow__node-package')) {
        if (isNote(from)) return;
        const at = screenToFlowPosition({ x: p.clientX, y: p.clientY });
        const pkg = frameAt(frames, at)?.pkg.id ?? null, source = from;
        const anchor: [number, number] = [Math.round(at.x - 60), Math.round(at.y - 15)];
        setQuick({
          title: `New element connected from ${shortName(from)}`,
          kinds: ELEMENT_CHOICES,
          steps: (name, kind) => [
            (t) => core.addElement(t, pkg, kind as ElementKind, name, anchor),
            (t) => core.addRelation(t, source, join(pkg, name), lastKind),
          ],
          created: (name) => selectOnly([join(pkg, name)]),
          screen: { x: p.clientX, y: p.clientY },
        });
        return;
      }
    }
    if (!from || !to || from === to || to.startsWith('pkg:')) return;
    connect(from, to);
  }, [connect, screenToFlowPosition, lastKind, frames, selectOnly]);

  /** Centres the view on `r`, zoomed in to a readable size if the view is further out. */
  const centreOn = useCallback((r: Rect) => {
    setCenter(r.x + r.width / 2, r.y + r.height / 2, { zoom: Math.max(getZoom(), 0.85), duration: 200 });
  }, [setCenter, getZoom]);

  /** Selects element `id` alone, on the canvas and in the source (`range`, else the element);
   *  false if there is none. */
  const selectElement = useCallback((id: string, range?: Range) => {
    const el = modelRef.current?.elements.find((e) => e.id === id);
    if (!el) return false;
    setSelectedEdge(null);
    setSelectedPkg(null);
    selectNode(id);
    select(range ?? el.range);
    return true;
  }, [selectNode, select]);

  /** Set while the app itself moves focus to an element: the caller selects it and pans to it. */
  const movingFocus = useRef(false);
  /** Focuses element `id`'s node; false if it has none. */
  const focusNode = useCallback((id: string) => {
    const node = canvasEl.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
    movingFocus.current = true;
    node?.focus({ preventScroll: true });
    movingFocus.current = false;
    return !!node;
  }, []);

  /** Selects an element and centres the view on it; the source selects `range`, else the element. */
  const goToElement = useCallback((id: string, range?: Range) => {
    if (!selectElement(id, range)) return;
    // Keys go to the canvas next, not to the source editor the palette was opened from.
    if (!focusNode(id)) blurEditor();
    const n = nodesRef.current.find((x) => x.id === id);
    if (n) centreOn(rectOf(n));
  }, [selectElement, focusNode, centreOn]);

  // The first view: the whole diagram, or the class or member it was opened at.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !elementNodes.length || !model) return;
    const target = openAt ? findSymbol(model, openAt) : null;
    if (target && !elementNodes.some((n) => n.id === target.id)) return; // not placed yet
    fitted.current = true;
    requestAnimationFrame(() => (target ? goToElement(target.id, target.range) : fitView(FIT)));
  }, [elementNodes, model, openAt, fitView, goToElement]);

  const goToPackage = useCallback((id: string) => {
    blurEditor(); // packages take no focus: the shortcuts then act on the selected package
    selectPackage(id);
    const frame = frames.find((f) => f.pkg.id === id);
    if (frame) centreOn(frame.rect);
  }, [selectPackage, frames, centreOn]);

  // ---- Keyboard: the canvas is one tab stop; Alt+arrows go between elements, L through relations.

  /** Pans `r` (flow coordinates) into view if any of it is outside, keeping the zoom (xyflow's own
   *  pan on focus waits until a node is wholly out of view, and knows nothing of relations). */
  const reveal = useCallback((r: Rect) => {
    const box = canvasEl.current?.getBoundingClientRect();
    if (!box) return;
    const { x, y, zoom } = getViewport();
    const left = r.x * zoom + x, top = r.y * zoom + y;
    if (left >= 0 && top >= 0 && left + r.width * zoom <= box.width && top + r.height * zoom <= box.height) return;
    setCenter(r.x + r.width / 2, r.y + r.height / 2, { zoom, duration: 200 });
  }, [getViewport, setCenter]);

  const focusElement = useCallback((id: string) => {
    if (!selectElement(id)) return;
    focusNode(id);
    const r = rects.get(id);
    if (r) reveal(r);
  }, [selectElement, focusNode, rects, reveal]);

  /** The relation last reached with L, and the element it was reached from. */
  const [walk, setWalk] = useState<{ from: string; key: string } | null>(null);
  const relationFrom = walk && walk.key === selectedEdge ? walk.from : null;

  const walkRelations = useCallback((of: string, step: 1 | -1) => {
    const list = visibleRelations.filter((r) => r.from === of || r.to === of);
    if (!list.length) return;
    const i = list.findIndex((r) => r.key === selectedEdge);
    const rel = list.at(i < 0 && step < 0 ? -1 : (i + step) % list.length)!;
    selectEdge(rel.key);
    setWalk({ from: of, key: rel.key });
    select(rel.range);
    canvasEl.current?.querySelector<SVGElement>(`.react-flow__edge[data-id="${CSS.escape(rel.key)}"]`)?.focus({ preventScroll: true });
    const route = routes.get(rel.key);
    if (route?.length) reveal({ ...midpoint(route), width: 0, height: 0 });
  }, [visibleRelations, selectedEdge, selectEdge, select, routes, reveal]);

  const goToward = useCallback((from: string, dir: Direction) => {
    const at = rects.get(from);
    const to = at && nearestToward(at, [...rects].filter(([id]) => id !== from), dir);
    if (to) focusElement(to);
  }, [rects, focusElement]);

  /** Whether focus is on an element or relation and came from the keyboard: the hint pill then
   *  explains the keys. */
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const onCanvasFocus = (e: ReactFocusEvent) => {
    const t = e.target;
    const visible = t.matches(':focus-visible');
    const isNode = t.matches('.react-flow__node-element');
    setKeyboardFocus(visible && (isNode || t.matches('.react-flow__edge')));
    if (!isNode) return;
    const id = t.getAttribute('data-id')!;
    lastFocused.current = id;
    const n = nodesRef.current.find((x) => x.id === id);
    if (!visible || !n || movingFocus.current) return; // a click selects on its own
    reveal(rectOf(n));
    // Tabbing onto an element selects it, as a click does.
    if (!n.selected) selectElement(id);
  };
  // A native listener: React does not report the blur of an element it is removing.
  useEffect(() => {
    const canvas = canvasEl.current!;
    const onBlur = (e: FocusEvent) => {
      if (canvas.contains(e.relatedTarget as Node | null)) return;
      setKeyboardFocus(false);
      // An element or relation removed while focused (deleted, moved into a package, undone)
      // would leave the focus on the page: it goes back to the canvas's tab stop.
      const left = e.target as Node;
      if (e.relatedTarget) return;
      requestAnimationFrame(() => {
        if (!left.isConnected && document.activeElement === document.body && tabStopRef.current) focusNode(tabStopRef.current);
      });
    };
    canvas.addEventListener('focusout', onBlur);
    return () => canvas.removeEventListener('focusout', onBlur);
  }, [focusNode]);

  // Hiding the panel that holds the focus (⌘\ in the source, or a narrow window's tab) would
  // drop it on the page: it moves to the panel shown instead.
  const shownBefore = useRef(sourceShown);
  useEffect(() => {
    if (shownBefore.current === sourceShown) return;
    shownBefore.current = sourceShown;
    // Back on the canvas (of a narrow window), the selection the source made is in view.
    const selected = soleSelected && rects.get(soleSelected);
    if (!sourceShown && selected) reveal(selected);
    const hidden = (sourceShown ? canvasEl : sourceEl).current;
    const lost = document.activeElement === document.body || !!hidden?.contains(document.activeElement);
    if (!lost) return;
    if (sourceShown) editor.current?.focus();
    else if (tabStop) focusNode(tabStop);
  }, [sourceShown, soleSelected, rects, tabStop, focusNode, reveal]);

  const closeQuick = useCallback(() => setQuick(null), []);

  // A note's connection is always a plain link.
  const dragKind = connecting && isNote(connecting) ? 'link' : lastKind;
  const ConnectionLine = useMemo(() => connectionLine<ElementNode | PackageNode>(dragKind), [dragKind]);

  const selectedPackage: Package | null = (selectedPkg && model?.packages.find((p) => p.id === selectedPkg)) || null;

  const selectedRel = selectedEdge ? model?.relations.find((r) => r.key === selectedEdge) : undefined;
  /** The gap a new row goes into, for the rows selected (see slotUnder). */
  const below = (s: SequenceModel) => slotUnder(s, seqPicked.rows ?? [], seqPicked.section);
  const commands: AppCommands = {
    ...interaction,
    runEdit, newElement, newNote, deleteElements, moveTo, showInSource, autoLayout, fit, goToElement, goToPackage, connect,
    goToward, walkRelations, focusElement, selectAll, copy, duplicate,
    newPackage, wrapInPackage, movePackage: movePackageTo, deletePackage: removePackage,
    newParticipant, selectParticipant, renameParticipant, moveParticipant, deleteParticipant, editLabel, updateMessage, replyTo, deleteRows, deleteElse,
    insertRow: (type, slot) => seq && insertRow(type, slot ?? below(seq)),
    editTitle: () => inspect('diagram', 'title'),
    noteOnMessage, updateNote,
    insertNote: (slot, over) => {
      if (!seq?.participants.length) return;
      const at = slot ?? below(seq);
      // Over the ends of the message above the gap, else the first participant.
      const above = seqLayout?.slots.find((x) => sameSlot(x.at, at))?.prev;
      const ends = above ? [above.from, above.to].flatMap((e) => ('id' in e ? [e.id] : [])) : [];
      noteOver(at, over ?? (ends.length ? [...new Set(ends)] : [seq.participants[0].id]));
    },
    wrapRows: () => wrapRows(seqPicked.rows ?? []),
    insertGroup: (slot) => seq && insertGroup(slot ?? below(seq)),
    setGroupKind,
    addElse,
    unwrapGroup,
    stepRow: (by) => {
      const rows = seqLayout?.rows ?? [], picked = seqPicked.rows ?? [];
      if (!seq) return;
      // Down from a participant's head: the first row about it (rows are in text order), else the first.
      if (participant) {
        const next = by > 0 && (flatItems(seq.items).find((it) => 'type' in it && involves(it, participant.id)) ?? rows[0]);
        if (next) selectRows(next.key);
        return;
      }
      // Down from the title, over the participants: the first head, else the first row.
      if (isTitle(seq, picked[0])) {
        if (by > 0 && seq.participants.length) selectParticipant(seq.participants[0].id);
        else if (by > 0 && rows.length) selectRows(rows[0].key);
        return;
      }
      const at = rows.findIndex((r) => r.key === (by < 0 ? picked[0] : picked.at(-1)));
      if (at === 0 && by < 0 && seq.participants.length) {
        // Up from the first row: back to the participants' strip.
        const first = findItem(seq.items, rows[0].key);
        return selectParticipant(lastHead ?? seq.participants.find((p) => first && involves(first, p.id))?.id ?? seq.participants[0].id);
      }
      const next = at < 0 ? undefined : rows[at + by];
      if (next) selectRows(next.key);
    },
    moveRowsBy: (by) => {
      const s = seq, slots = seqLayout?.slots ?? [], picked = seqPicked.rows ?? [];
      if (!s || !picked.length) return;
      // One gap up from the one above the rows, or down from the one below them: into the frame
      // beside them, or out of the one they are in.
      const below = holderOf(s.items, picked.at(-1)!)?.below;
      const from = slots.findIndex((x) => sameSlot(x.at, by < 0 ? { before: picked[0] } : below ?? { end: true }));
      const to = from < 0 ? undefined : slots[from + by];
      if (to) moveRows(picked[0], picked.at(-1)!, to.at);
    },
    draftMessage: (slot) => {
      const s = seq;
      if (!s?.participants.length) return;
      const ids = s.participants.map((p) => p.id);
      const after = seqPicked.rows?.at(-1) ?? null;
      const at = slot ?? below(s);
      // Below a message (one picked, or the gap the gutter's `+` picked), from the participant it
      // went to, back to the one it came from; with nothing picked, from the participant selected.
      const above = slot || after !== null ? seqLayout?.slots.find((x) => sameSlot(x.at, at))?.prev ?? messageBefore(s, at) : null;
      let [from, to] = above && 'id' in above.from && 'id' in above.to ? [above.to.id, above.from.id] : [seqPicked.participant ?? ids[0], ''];
      if (!to) to = neighbour(ids, from);
      setMenu(null);
      setSeqLabel(null);
      const back = after !== null ? { item: after } : seqPicked.participant !== undefined ? { participant: seqPicked.participant } : null;
      setDraft({ at, from, to, reply: false, fresh: null, naming: false, back });
    },
    editPackage: (id) => openPackage.current(id),
    toggleSource: togglePane,
    toggleInspector: inspector.toggle,
    undo: () => editor.current?.undo(),
    redo: () => editor.current?.redo(),
    clearSelection: () => { selectEdge(null); selectNode(null); setSelectedPkg(null); setSeqPick(null); },
    stepFocus: () => setFocus((f) => (f + 1) % (FOCUS_STEPS + 1)),
    toggleMinimap,
    openPalette: () => { setMenu(null); setPalette({ opening: ++openings.current }); },
    pickConnectTarget: (from) => { setMenu(null); setPalette({ connectFrom: from, opening: ++openings.current }); },
    exportDiagram: (format, scope) => void exportDiagram(format, scope),
    showVersions: (release) => { setMenu(null); setVersionsShown({ release }); },
    compareVersions: (pin) => {
      setMenu(null);
      setVersionsShown(null);
      seqCanvas.current?.cancel(); // a message being drawn
      if (narrow) setTab('canvas');
      setComparing((c) => ({ text: c?.text ?? getText(), pin, request: (c?.request ?? 0) + 1 }));
    },
    openExport: (part) => { setMenu(null); setExportShown({ part, text: getText() }); },
    saveNow: host.saveNow && (async () => {
      try {
        await host.saveNow!();
        showToast('Saved.');
      } catch (e) {
        showToast(e instanceof Error ? e.message : String(e));
      }
    }),
  };
  contextFor.current = (target) => ({
    model: seq ? null : model,
    sequence: seq,
    diagram: kind,
    sequenceSelected: (seqPicked.item ?? seqPicked.participant) !== undefined,
    participant,
    collateral,
    message,
    draft: draft && seq && { from: draftEnd(seq, draft, draft.from), to: draftEnd(seq, draft, draft.to) },
    seqNote,
    item: seqItem,
    section: seqPicked.section,
    slot: null,
    rows: draft ? [] : seqPicked.rows ?? [],
    elements: selectedIds.map((id) => model?.elements.find((e) => e.id === id)).filter((e): e is Element => !!e),
    relation: selectedRel ?? null,
    relationFrom,
    package: selectedPackage,
    at: null,
    sourceShown,
    inspectorShown: inspector.mode !== 'rail',
    focus: focused ? focus : 0,
    minimap,
    history,
    clipboard,
    app: commands,
    ...target,
  });

  // Global shortcuts, from the action registry. Typing in the editor or an inline field is left
  // alone, except for actions marked `whileTyping` (⌘\, ⌘K).
  /** Runs the action bound to a keydown; whether one ran. */
  const onKey = useRef<(e: KeyboardEvent) => boolean>(() => false);
  onKey.current = (e) => {
    // The palette keeps its keys to itself. Its state is no guard: it clears on the close event, a
    // task after Escape, so a key pressed right after would be dropped.
    if (menu || quick) return false;
    // In the inspector and the class bar, plain keys belong to their controls (Enter on a button,
    // letters in a select, ⌫ in a field); only ⌘ / Ctrl shortcuts reach the canvas. The event's
    // path, not its target: a control may remove itself on the key (Escape closing a select).
    const inPanel = e.composedPath().some((n) => n instanceof Element && n.matches('.inspector, .class-bar'));
    if (inPanel && !(e.metaKey || e.ctrlKey)) return false;
    const c = contextFor.current();
    const action = actionForKey(e, c, isTyping(e.target));
    // Compare mode edits nothing: only the source pane can be shown or hidden meanwhile.
    if (!action || (comparing && action.id !== 'view.toggleSource')) return false;
    e.preventDefault();
    action.run(c);
    return true;
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (!(e.target as HTMLElement).closest?.(XYFLOW_KEYS)) onKey.current(e); // else seen by the canvas
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const onDoubleClick = (e: ReactMouseEvent) => {
    const target = e.target as HTMLElement;
    // Only empty canvas: nodes, edges and their labels sit inside the pane too.
    if (!target.closest('.react-flow__pane') || target.closest('.react-flow__node, .react-flow__edge, .react-flow__edgelabel-renderer')) return;
    const at = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    createElement('class', frameAt(frames, at)?.pkg.id ?? null, pointAnchor(at));
  };

  const diagnostics = model?.diagnostics ?? [];
  // modelText is the text `model` came from: parse sets both together.
  const diagLines = useMemo(() => (model?.diagnostics ?? []).map((d) => lineOf(modelText.current, d.range.start)), [model]);
  const errors = diagnostics.filter((d) => d.severity === 'error').length;
  // A broken document shows its diagnostics instead: the canvas is not truly empty then.
  const blank = !!model && !parseError && errors === 0
    && (seq ? seq.participants.length === 0 && seq.items.length === 0 : model.elements.length === 0 && model.packages.length === 0);
  const more = `right-click or ${hintOf('palette.open')} for more`;
  // Shown only while something is going on: a drag, a connection or a selection beyond one element.
  // With the keyboard on a relation reached with L: how to go on, and back.
  const walking = relationFrom ? ` · L next · Esc back to ${shortName(relationFrom)}` : '';
  const selectedOne = selectedIds.length === 1 && !selectedRel && !selectedPackage ? model?.elements.find((e) => e.id === selectedIds[0]) : undefined;
  /** The one selected class, which gets the class bar (not while it is being named). */
  const barFor = selectedOne && selectedOne.kind !== 'note' && newName?.id !== selectedOne.id ? selectedOne : undefined;
  const hint = draft
      ? draft.naming
        ? '↵ name the participant · Esc drops it'
        : `↵ add · ${isMac ? '⌘↵' : 'Ctrl+↵'} add and reply · Tab / ${isMac ? '⇧' : 'Shift+'}Tab target · ${ALT}+←/→ source · Esc stop`
    : seqName
      ? seqName.fresh ? `↵ save · Tab save and add the next · Esc ${seqName.fresh.after === undefined ? 'keeps the name' : 'drops it'}` : '↵ save · Esc cancel'
    : labeling
      ? `↵ save${seqItem?.type === 'message' || seqNote ? ` · ${isMac ? '⇧↵' : 'Shift+↵'} line break` : ''}${seqItem?.type === 'group' && !labeling.section ? ` · ↑/↓${labeling.fresh ? ' or a first word (loop, opt…)' : ''} picks the kind` : ''} · Esc ${!labeling.fresh ? 'cancel' : seqNote ? 'keeps the text' : 'leaves it without a label'}`
    : seqConnecting
      ? seqConnecting === 'drag'
        ? 'Release on a lifeline · right of its own for a message to self · past the last for a new participant · Esc cancels'
        : 'Click a lifeline to add a message to it · Esc cancels'
    : message
      ? message.isReturn
        ? `↵ label · ⌫ delete · ${more}`
        : '↵ label · 1–4 style · S swap · X bar · R reply · N note · drag an end to another lifeline · ⌫ delete'
    : seqNote
      ? `↵ edit text · ${seqNote.on ? 'moves with its message' : `drag or ${ALT}+↑/↓ move`} · ⌫ delete`
    : isTitle(seq, seqItem?.key)
      ? '↵ edit in the inspector · M message · N note below · ⌫ delete'
    : isBand(seqItem)
      ? `↵ label · drag or ${ALT}+↑/↓ move · G group · M message · D divider · . delay below · ⌫ delete`
    : seqItem?.type === 'group' && seqPicked.section
      ? '↵ label · M message in else · ⌫ delete the else with its rows'
    : seqItem?.type === 'group'
      ? `↵ label · ${isMac ? '⇧' : 'Shift+'}G unwrap · drag or ${ALT}+↑/↓ move · M message ${seqPicked.section !== undefined || seqItem.sections.every((x) => !x.items.length) ? 'inside' : 'below'} · ⌫ delete with what it holds`
    : participant
      ? `←/→ select · ↓ rows · ↵ rename · drag or ${ALT}+←/→ move · M message · N note · ⌫ delete`
    : inline
      ? inline.part === 'new-member' ? null : '↵ save · Esc cancel'
    : drop
      ? drop.refused
        ? `Can't move ${dropPhrase(drop)}: ${drop.refused}`
        : `Drop to move ${dropPhrase(drop)}`
      : leaving
        ? `Drag past the frame of ${shortName(leaving.pkg)}, or hold ${isMac ? '⌥' : 'Alt'}, to move out of it`
      : connecting
        ? dragKind === 'link' && isNote(connecting)
          ? 'Release on a class to link this note'
          : `Release on a class to connect (${RELATION_NAMES[lastKind].toLowerCase()}), or on empty canvas to create one`
      : selectedRel
        ? (selectedRel.editable
          ? 'Enter or double-click to edit · 1–8 change type · ⌫ delete'
          : selectedRel.arrow === 'of'
            ? 'Attached note: Enter or double-click edits the note'
          : isNoteLink(selectedRel)
            ? 'Note link: Enter or double-click edits the note · ⌫ delete'
            : `Declared on the class: Enter or double-click edits ${shortName(selectedRel.from)} · ⌫ removes it`) + walking
        : keyboardFocus && selectedIds.length === 1
          ? `${ALT}+arrows select the next element · arrows move it · L its relations · ↵ ${barFor ? 'rename' : 'edit'}`
        : selectedPackage
          ? `Package ${selectedPackage.id}: Enter or double-click to edit · drag the tab to move it, onto another package to move it there · ⌫ delete (empty only) · ${more}`
        : focused
          ? `Focus: ${focused.distance.size - selectedIds.length} ${focus === 1 ? 'related to' : `within ${focus} steps of`} ${selectedIds.length > 1 ? `${selectedIds.length} selected` : shortName(selectedIds[0])} · ${hintOf('view.focus')} ${focus < FOCUS_STEPS ? `widens to ${focus + 1} steps · Esc exits` : 'or Esc exits'}`
        : selectedIds.length > 1
          ? `${selectedIds.length} selected: ⌫ delete · ${hintOf('class.duplicate')} duplicate · ${hintOf('package.wrap')} wraps them in a new package`
          : null;
  // A floating inspector ends above the controls stacked at the canvas' bottom (the zoom pill, the
  // hint and the dock, in rows on a narrow canvas; not a pill at its top), as `--chrome-h`
  // (styles.css): measured again as the hint, the kind of canvas or its width change.
  useLayoutEffect(() => {
    const el = canvasEl.current;
    if (inspector.mode !== 'floating' || !el) return;
    const c = el.getBoundingClientRect();
    const tops = [...el.querySelectorAll('.canvas-chrome [data-canvas-control]')].map((x) => x.getBoundingClientRect().top).filter((t) => t > c.top + c.height / 2);
    el.parentElement!.style.setProperty('--chrome-h', `${c.bottom - Math.min(c.bottom, ...tops)}px`);
  }, [inspector.mode, hint, !!seq, win, pane.width, pane.collapsed, comparing]);
  const context = contextFor.current();
  const focusAction = actionById('view.focus');
  const problems = errors ? plural(errors, 'error') : plural(diagnostics.length, 'warning');
  const toggleCompare = () => (comparing ? endCompare() : commands.compareVersions());
  const openExport = () => actionById('export.open').run(contextFor.current());
  const [noUndo, noRedo] = [!history.undo || !!comparing, !history.redo || !!comparing];
  const diagCount = !narrow && diagnostics.length > 0 && (
    <Tip label="Show diagnostics">
      <button className={`diag-count${errors ? ' has-errors' : ''}`} onClick={showPane}>{problems}</button>
    </Tip>
  );
  /** The compact toolbar's "More" menu: what the full toolbar shows on its right, on a narrow
   *  window the search and the diagnostics too, and on a tiny one Undo and Redo. */
  const moreMenu: MenuContent = () => ({
    items: [
      ...(tiny
        ? [
          { label: 'Undo', hint: hintOf('edit.undo'), disabled: noUndo, action: commands.undo },
          { label: 'Redo', hint: hintOf('edit.redo'), disabled: noRedo, action: commands.redo },
          { separator: true } as const,
        ]
        : []),
      ...(narrow
        ? [
          { label: 'Search all actions', hint: hintOf('palette.open'), disabled: !!comparing, action: commands.openPalette },
          { label: diagnostics.length ? `Show ${problems}` : 'No problems', disabled: !diagnostics.length, action: showPane },
          { separator: true } as const,
        ]
        : []),
      { label: 'Versions…', action: () => commands.showVersions(true) },
      { label: 'Compare versions', checked: !!comparing, action: toggleCompare },
      { label: 'Export…', hint: hintOf('export.open'), disabled: !!comparing, action: openExport },
      { separator: true },
      { label: 'Theme', items: themeMenu(themeSetting) },
    ],
  });

  return (
    <div className={narrow ? 'app narrow' : 'app'}>
      <header className={`toolbar${compact ? ' compact' : ''}`}>
        <Tip label="Back to the library">
          <button className="back with-icon" aria-label="Library" onClick={() => host.showLibrary()}>
            <BackIcon />
            <span className="label">Library</span>
          </button>
        </Tip>
        <DocName host={host} locked={!!comparing} />
        <span className="toolbar-sep" />
        {narrow ? (
          <ViewTabs shown={view} onSelect={setTab} />
        ) : (
          <Tip label="Show or hide the source" hint={hintOf('view.toggleSource')}>
            <button className={sourceShown ? 'on' : ''} onClick={togglePane}>
              Source
            </button>
          </Tip>
        )}
        <Tip label="Show or hide the inspector" hint={hintOf('view.toggleInspector')}>
          <button className={`with-icon${inspector.mode === 'rail' || comparing ? '' : ' on'}`} aria-label="Inspector" disabled={!!comparing} onClick={inspector.toggle}>
            <InspectorIcon />
            <span className="label">Inspector</span>
          </button>
        </Tip>
        <span className="toolbar-sep" />
        {!tiny && (
          <>
            <Tip label="Undo" hint={hintOf('edit.undo')}>
              <button className="icon" onClick={commands.undo} disabled={noUndo} aria-label="Undo"><UndoIcon /></button>
            </Tip>
            <Tip label="Redo" hint={hintOf('edit.redo')}>
              <button className="icon" onClick={commands.redo} disabled={noRedo} aria-label="Redo"><RedoIcon /></button>
            </Tip>
            <span className="toolbar-sep" />
          </>
        )}
        {!narrow && (
          <Tip label="All actions">
            <button className="search-btn" onClick={commands.openPalette} disabled={!!comparing}><SearchIcon /><span className="label">Search</span> <kbd>{hintOf('palette.open')}</kbd></button>
          </Tip>
        )}
        <span className="spacer" />
        {/* The More button stays last. */}
        {compact && diagCount}
        {compact ? (
          <Tip label="More actions">
            <MenuTrigger
              ref={compareReturn}
              handle={toolbarMore}
              payload={moreMenu}
              className={`icon more${narrow && errors ? ' has-errors' : ''}`}
              aria-label={narrow && diagnostics.length ? `More actions, ${problems}` : 'More actions'}
            >
              <MoreIcon />
            </MenuTrigger>
          </Tip>
        ) : (
          <>
            <Tip label="Release a version of the diagram, or go back to one">
              <button className={versionsShown ? 'on' : ''} aria-haspopup="dialog" onClick={() => commands.showVersions(true)}>
                Versions
              </button>
            </Tip>
            <Tip label="Compare versions on the canvas, from a timeline">
              <button
                ref={compareReturn}
                className={comparing ? 'on' : ''}
                aria-pressed={!!comparing}
                onClick={toggleCompare}
              >
                Compare
              </button>
            </Tip>
            <Tip label="Copy or save the diagram" hint={hintOf('export.open')}>
              <button aria-haspopup="dialog" disabled={!!comparing} onClick={openExport}>Export</button>
            </Tip>
          </>
        )}
        {!compact && diagCount}
        {!compact && !diagnostics.length && <span className="muted">No problems</span>}
        {!compact && <ThemeToggle />}
      </header>
      {compact && <SharedMenu handle={toolbarMore} align="end" />}
      {/* On a narrow window the source and the canvas are tabs, one shown at a time; both stay
          laid out, so the editor and the canvas keep their state and stay in sync. */}
      <div className={`split${narrow ? ` tabbed show-${view}` : ''}`}>
        <aside
          className="source-pane"
          id="source-panel"
          ref={sourceEl}
          style={narrow ? undefined : { width: pane.collapsed ? 0 : pane.width }}
          inert={!sourceShown}
          {...(narrow && { role: 'tabpanel', 'aria-labelledby': 'source-tab' })}
        >
          <div className="source-bar" role="toolbar" aria-label="Source">
            <span className="source-bar-note">{comparing && 'The current text, read only while comparing versions'}</span>
            <Tip label="Format code" hint={hintOf('edit.format')}>
              <button onClick={() => runEdit(core.format)} disabled={!!comparing}><FormatIcon />Format</button>
            </Tip>
          </div>
          <Editor ref={editor} initial={initial} readOnly={!!comparing} onChange={onTextChange} onUndoLast={mapPositions} onCursor={onCursor} onHistory={(undo, redo) => setHistory({ undo, redo })} />
          {(parseError || diagnostics.length > 0) && (
            <details className="diagnostics" open>
              <summary>
                Problems <span className="diag-total">{diagnostics.length + (parseError ? 1 : 0)}</span>
              </summary>
              <div className="diag-list">
                {parseError && <div className="diag error">Parse failed: {parseError}</div>}
                {diagnostics.map((d, i) => (
                  <Tip key={i} label={`Go to line ${diagLines[i]}`}>
                    <button className={`diag ${d.severity}`} onClick={() => { select(d.range); editor.current?.focus(); }}>
                      <span className="diag-line">L{diagLines[i]}</span>{d.severity}: {d.message}
                    </button>
                  </Tip>
                ))}
              </div>
            </details>
          )}
        </aside>
        {!narrow && <Splitter pane={pane} max={paneMax} setPane={setPane} toggle={togglePane} />}
        <main
          className={far ? 'canvas far' : 'canvas'}
          id="canvas-panel"
          ref={canvasEl}
          inert={narrow && sourceShown}
          {...(narrow && { role: 'tabpanel', 'aria-labelledby': 'canvas-tab' })}
          // Shortcuts win over xyflow's own keys on a focused element or relation (it moves the
          // selection on any arrow, Alt or not). Other keys reach the window listener; a field on a
          // node (the name typed on a new class) keeps its keys.
          onKeyDownCapture={(e) => {
            if (!isTyping(e.target) && (e.target as HTMLElement).closest(XYFLOW_KEYS) && onKey.current(e.nativeEvent)) e.stopPropagation();
          }}
          onKeyDown={onNudgeKey}
          onFocus={onCanvasFocus}
        >
          <MarkerDefs />
          {/* While comparing, the canvas under the comparison takes no input, and keeps its state. */}
          <div className="contents" inert={!!comparing}>
          {seqLayout ? (
            <NamingContext value={seqNaming}>
              <SequenceCanvas
                ref={seqCanvas} layout={canvasLayout!} pickedItem={draft ? null : seqPicked.item ?? null} pickedParticipant={draft ? null : seqPicked.participant ?? null}
                tabStop={lastHead ?? seq?.participants[0]?.id ?? null} pillSlot={pillSlot}
                covered={inspector.mode === 'floating'}
                pickedSection={seqPicked.section} labeling={labeling?.key ?? null} labelSection={labeling?.section ?? 0} labelFresh={!!labeling?.fresh} range={draft ? NO_ROWS : seqPicked.rows ?? NO_ROWS} drafting={draft ? (draft.naming ? 'naming' : 'typing') : null} fresh={drafted} handlers={seqHandlers}
              />
            </NamingContext>
          ) : (
          <InteractionContext value={interaction}><NamingContext value={naming}>
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onNodeDragStart={onNodeDragStart}
              onNodeDrag={onNodeDrag}
              onNodeDragStop={onNodeDragStop}
              onNodeClick={(e, n) => {
                if (n.type !== 'element') return; // package tabs handle their own clicks
                setSelectedEdge(null);
                setSelectedPkg(null);
                // ⌘/Ctrl-click adds to the selection; moving the editor cursor would collapse it.
                if (!(e.metaKey || e.ctrlKey)) select((n as ElementNode).data.el.range);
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
                const point = screenToFlowPosition({ x: e.clientX, y: e.clientY });
                const at = { point, pkg: frameAt(frames, point)?.pkg.id ?? null };
                setMenu({ x: e.clientX, y: e.clientY, items: buildMenu(MENUS.canvas, contextFor.current({ at })) });
              }}
              onNodeContextMenu={(e, n) => {
                e.preventDefault();
                if (n.type === 'package') {
                  const id = segmentAt(e.target, (n as PackageNode).data.pkg.id);
                  const pkg = modelRef.current?.packages.find((p) => p.id === id);
                  if (!pkg) return;
                  selectPackage(id);
                  const at = { point: screenToFlowPosition({ x: e.clientX, y: e.clientY + 40 }), pkg: id };
                  setMenu({ x: e.clientX, y: e.clientY, title: `package ${shortName(id)}`, items: buildMenu(MENUS.package, contextFor.current({ elements: [], relation: null, package: pkg, at })) });
                  return;
                }
                if (n.type !== 'element') return;
                if (n.selected && selectedIds.length > 1) {
                  const els = selectedIds.map(elementById).filter((x): x is Element => !!x);
                  setMenu({ x: e.clientX, y: e.clientY, title: `${els.length} selected`, items: buildMenu(MENUS.selection, contextFor.current({ elements: els, relation: null, package: null })) });
                  return;
                }
                setSelectedPkg(null);
                selectNode(n.id);
                setSelectedEdge(null);
                const el = elementById(n.id);
                const spec = el?.kind === 'note' ? MENUS.note : MENUS.class;
                if (el) setMenu({ x: e.clientX, y: e.clientY, title: el.kind === 'note' ? 'Note' : shortName(n.id), items: buildMenu(spec, contextFor.current({ elements: [el], relation: null, package: null })) });
              }}
              onEdgeContextMenu={(e, edge) => {
                e.preventDefault();
                const rel = (edge as RelationEdge).data!.rel;
                selectEdge(edge.id);
                setMenu({ x: e.clientX, y: e.clientY, title: 'Relation', items: buildMenu(MENUS.relation, contextFor.current({ elements: [], relation: rel, package: null })) });
              }}
              onEdgeDoubleClick={(_, edge) => openRelationEditor((edge as RelationEdge).data!.rel.key)}
              onConnectEnd={onConnectEnd}
              connectionLineComponent={ConnectionLine}
              onDoubleClick={onDoubleClick}
              connectionMode={ConnectionMode.Loose}
              zoomOnDoubleClick={false}
              deleteKeyCode={null}
              // While comparing, Space peeks at the comparison without its marks (Timeline.tsx).
              panActivationKeyCode={comparing ? null : 'Space'}
              // Same platform test as the shortcuts (xyflow's own reads the user agent).
              multiSelectionKeyCode={isMac ? 'Meta' : 'Control'}
              minZoom={0.1}
              autoPanOnNodeFocus={false} // see onCanvasFocus
              ariaLabelConfig={ARIA}
              colorMode={theme}
              proOptions={{ hideAttribution: false }}
            >
              <Background gap={24} />
              {far && <ZoomVar el={canvasEl} />}
              {far && <LabelCulling rank={labelRank} layout={rects} />}
              {minimap && <Minimap />}
              {barFor && <ClassBar el={barFor} context={context} inline={inline} />}
              {selectedIds.length > 0 && !barFor && (
                <NodeToolbar nodeId={selectedIds} isVisible position={Position.Top} offset={8} className="selection-toolbar">
                  <Tip label={labelOf(focusAction, context)} hint={hintOf(focusAction)}>
                    <button className={focused ? 'active' : undefined} aria-pressed={!!focused} onClick={() => focusAction.run(context)}>
                      <FocusIcon size={14} />
                      Focus
                      {focused && <span className="count-badge" aria-label={`${focus} step${focus === 1 ? '' : 's'}`}>{focus}</span>}
                    </button>
                  </Tip>
                </NodeToolbar>
              )}
            </ReactFlow>
          </NamingContext></InteractionContext>
          )}
          {blank && <EmptyCanvas context={context} />}
          </div>
          {comparing ? (
            <Timeline
              versions={host.versions}
              current={comparing.text}
              pin={comparing.pin}
              request={comparing.request}
              panelOpen={!!versionsShown}
              onRestore={restoreVersion}
              onRelease={() => commands.showVersions(true)}
              onClose={endCompare}
            />
          ) : (
          <div className={seq ? 'canvas-chrome seq-chrome' : 'canvas-chrome'}>
            {seq ? <div className="pill-slot" ref={setPillSlot} /> : <ViewportPill context={context} />}
            <div className="canvas-center">
              <div className="canvas-above" ref={toastAnchor}>
                {/* Its parts, the last first, give way to the width: none is cut short, but a first alone. */}
                {hint && <div className="hint-pill" data-canvas-control>{hint.split(' · ').map((part, i) => <span key={i}>{i ? ` · ${part}` : part}</span>)}</div>}
              </div>
              {seq ? <SequenceDock context={context} /> : <CanvasDock context={context} />}
            </div>
          </div>
          )}
        </main>
        {inspector.mode !== 'docked' && !comparing && <InspectorRail onOpen={inspector.show} selected={selectionKey(context) !== 'diagram'} />}
        {inspector.mode !== 'rail' && model && !comparing && (
          <ErrorBoundary key={selectionKey(context)} onError={(e) => showToast(`The inspector failed: ${e.message}. Your diagram is unchanged.`)}>
            <Inspector
              context={{ ...context, model }}
              getText={getText}
              relationRef={relationRef}
              statementRef={statementRef}
              placeBeside={placeBeside}
              focus={focusReq}
              onFocused={clearFocus}
              floating={inspector.mode === 'floating'}
              size={inspectorSize}
              onResize={inspector.setWidth}
              onClose={inspector.hide}
            />
          </ErrorBoundary>
        )}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {palette && (
        <CommandPalette
          // Remounted on each opening: the picker opens as the palette closes, and ⌘K can reopen it
          // before the close event of the last one.
          key={palette.opening}
          context={context}
          connectFrom={palette.connectFrom}
          // The close event of a palette that was replaced must not close its successor.
          onClose={() => setPalette((p) => (p === palette ? null : p))}
        />
      )}
      {versionsShown && (
        <VersionsPanel
          versions={host.versions}
          text={getText()}
          release={versionsShown.release}
          onRestore={restoreVersion}
          onDuplicate={duplicateVersion}
          onCompare={(v) => commands.compareVersions(v.id)}
          onClose={() => setVersionsShown(null)}
        />
      )}
      {exportShown && (
        <ExportDialog
          part={exportShown.part}
          scene={scene}
          source={(f) => sourceOf(f, exportShown.text)}
          fileName={exportName}
          settings={exportOptions}
          onSettings={setExportOptions}
          onExport={exportDiagram}
          onClose={() => setExportShown(null)}
        />
      )}
      {quick && <QuickCreate request={quick} getText={getText} onCreate={saveDialog} onClose={closeQuick} />}
    </div>
  );
});

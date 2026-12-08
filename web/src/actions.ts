// The app's action registry. The command palette lists these, the global keyboard shortcuts
// dispatch to them and the right-click menus are built from them, so a label or shortcut is
// written once. To add a feature: add its actions to ACTIONS (and the commands they need to
// AppCommands, implemented in App.tsx), then put their ids in MENUS where they belong.
import type { XYPosition } from '@xyflow/react';
import type { MenuItem } from './ui/Menu';
import * as core from './core';
import { ELEMENT_KINDS, plural, shortName, within } from './names';
import { KIND_ARROWS, RELATION_NAMES, isNoteLink } from './edges';
import { FOCUS_STEPS } from './focus';
import type { Direction } from './geometry';
import { PARTICIPANT_KINDS, PARTICIPANT_LABELS, type KindRef } from './icons';
import type { Interaction } from './interaction';
import {
  EDITABLE_KINDS,
  type ClassModel, type DiagramKind, type Element, type ElementKind, type Message, type Package, type Participant, type ParticipantKind, type Range, type Relation, type SeqHead,
  type Group, type GroupKind, type SeqItem, type SeqNote, type SequenceModel,
} from './model';
import { GROUP_KINDS, findItem, isBand, isTitle, pickedRange, rowsIn, takesElse, type BandType, type SlotAt } from './seqLayout';
import type { Step } from './textEdits';

export const isMac = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac');

/** Whether keys pressed at `t` are meant for the canvas: focus on it (a node, the dock) or nowhere. */
const onCanvas = (t: EventTarget | null) => t === document.body || (t instanceof HTMLElement && !!t.closest('.canvas'));
const NOT_TEXT = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

/** Whether keys typed at `t` go into a text field. */
export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'TEXTAREA' || (t instanceof HTMLInputElement && !NOT_TEXT.has(t.type)));

/** What the app can do, implemented in App.tsx. Actions call these; they never edit text themselves. */
export interface AppCommands extends Interaction {
  /** Runs core edits as one undoable step (a refusal is shown as a toast). */
  runEdit(steps: Step | Step[]): ClassModel | null;
  /** Creates an element at `at`, or in a free spot, and opens the name field on its node. */
  newElement(kind: ElementKind, at: CanvasPoint | null): void;
  /** Creates a note at `at` (or in a free spot), attached to `attachTo` if given, and shows its
   *  text in the inspector. */
  newNote(at: CanvasPoint | null, attachTo?: string): void;
  deleteElements(ids: string[]): void;
  selectAll(): void;
  /** Remembers the elements for `duplicate` (⌘V). */
  copy(ids: string[]): void;
  /** Copies the declared classes among `ids`, with the relations between them, beside the
   *  originals or at `at` (one undo step), and selects the copies. */
  duplicate(ids: string[], at: XYPosition | null): void;
  moveTo(id: string, pkg: string | null): void;
  /** Selects an element, centres the view on it at a readable zoom and shows it in the source. */
  goToElement(id: string): void;
  /** Selects the element nearest `from` in direction `dir` and gives it keyboard focus. */
  goToward(from: string, dir: Direction): void;
  /** Selects the next (`step` 1) or previous (-1) relation of element `of` and gives it keyboard focus. */
  walkRelations(of: string, step: 1 | -1): void;
  /** Selects element `id` and gives it keyboard focus, panning only if it is out of view. */
  focusElement(id: string): void;
  /** Selects a package and centres the view on its frame, like goToElement. */
  goToPackage(id: string): void;
  /** Opens the palette as a picker of the elements to connect `from` to. */
  pickConnectTarget(from: string): void;
  /** Adds a relation of the last used kind from `from` to `to` (one undo step) and selects it. */
  connect(from: string, to: string): void;
  showInSource(range: Range): void;
  autoLayout(): void;
  fit(): void;
  /** Steps focus mode: off, the selection and what it relates to, then also what those relate
   *  to, then off. Everything else fades back. */
  stepFocus(): void;
  toggleMinimap(): void;
  toggleSource(): void;
  toggleInspector(): void;
  undo(): void;
  redo(): void;
  clearSelection(): void;
  openPalette(): void;
  /** Creates an empty package at `at`, or in a free spot, and shows its name in the inspector. */
  newPackage(at: CanvasPoint | null): void;
  /** Creates a package holding these elements and shows its name in the inspector. */
  wrapInPackage(ids: string[]): void;
  editPackage(id: string): void;
  movePackage(id: string, target: string | null): void;
  deletePackage(id: string): void;
  /** Copies or saves the diagram (pictures: the part `scope` names) as a picture or as its
   *  source; never edits the text. */
  exportDiagram(format: ExportFormat, scope: ExportScope): void;
  /** Opens the Export dialog, offering `part` (the selection's) beside the whole diagram. */
  openExport(part: ExportScope | null): void;
  /** Saves the diagram now, where the host saves on its own (the browser); the desktop app's
   *  File menu saves there. */
  saveNow?(): void;
  /** Opens the versions panel, with the keyboard at its release form or at its list. */
  showVersions(release: boolean): void;
  /** Shows the timeline of versions over the canvas, to compare them there; with `pin`, that
   *  version (by id) compared with the one before it. */
  compareVersions(pin?: string): void;
  /** Declares a participant of a sequence diagram right before participant `before` in the order
   *  (by default last), and opens the name field on its head. On a diagram of no known type, the
   *  first participant makes it a sequence diagram. */
  newParticipant(kind: ParticipantKind, before?: string | null): void;
  /** Selects a participant of the sequence canvas, and its text in the source. */
  selectParticipant(id: string): void;
  /** Opens the name field on a participant's head. */
  renameParticipant(id: string): void;
  /** Moves a participant to place `to` of the order (one undo step). */
  moveParticipant(id: string, to: number): void;
  /** Deletes a participant with every statement that is only about it (one undo step). */
  deleteParticipant(id: string): void;
  /** Opens the label field on a row of the sequence canvas that has one: a message, a divider, a
   *  delay, a group (by key; `section` of a group: 0 its head line, then one per `else`). */
  editLabel(key: string, section?: number): void;
  /** Changes what a message says (one undo step) and keeps it selected. */
  updateMessage(key: string, change: Partial<core.MessageSpec>): void;
  /** Writes the reply to a message right below it (one undo step), selects it and opens its
   *  label field. */
  replyTo(key: string): void;
  /** Deletes rows of the sequence canvas (side by side in one section, in text order), or a note
   *  on a message, with the lines that depend on them (one undo step). */
  deleteRows(keys: string[]): void;
  /** Deletes section `section` (from 1) of group `key`: its `else` line with the rows it holds
   *  (one undo step). */
  deleteElse(key: string, section: number): void;
  /** Shows the sequence diagram's title in the inspector, to edit. */
  editTitle(): void;
  /** Selects the row above (-1) or below (1) the selected rows of the sequence canvas. Below a
   *  selected participant: the first row about it, else the first row. Above the first row: the
   *  participant selected last, else the first one that row is about. */
  stepRow(by: 1 | -1): void;
  /** Moves the selected rows one gap up (-1) or down (1), into and out of frames (one undo step). */
  moveRowsBy(by: 1 | -1): void;
  /** Drafts a message, typed and aimed with the keyboard, into gap `slot` (null: below the
   *  selected rows). */
  draftMessage(slot: SlotAt | null): void;
  /** Writes a divider or a delay into gap `slot` (null: below the selected rows), selects it and
   *  opens its label field. */
  insertRow(type: BandType, slot: SlotAt | null): void;
  /** Writes a note right of message `key`, selects it and opens its text field. */
  noteOnMessage(key: string): void;
  /** Writes a note over participants `over` (null: the ends of the message above the gap, else
   *  the first participant) into gap `slot` (null: below the selected rows), selects it and opens
   *  its text field. */
  insertNote(slot: SlotAt | null, over: string[] | null): void;
  /** Changes what a note of a sequence diagram says (one undo step) and keeps it selected. */
  updateNote(key: string, change: Partial<core.SeqNoteSpec>): void;
  /** Wraps the selected rows in an `alt` (one undo step), selects it and opens its label field,
   *  with the kinds to pick from. */
  wrapRows(): void;
  /** Writes an empty `alt` into gap `slot` (null: below the selected rows), selects it and opens
   *  its label field, with the kinds to pick from. */
  insertGroup(slot: SlotAt | null): void;
  /** Changes the kind of group `key` (one undo step), keeping it selected. */
  setGroupKind(key: string, kind: GroupKind): void;
  /** Adds an `else` at the end of group `key` and opens its label field. */
  addElse(key: string): void;
  /** Unwraps group `key`: what it held stays, selected. */
  unwrapGroup(key: string): void;
}

export type ExportFormat = 'copy-svg' | 'copy-png' | 'svg' | 'png' | 'copy-puml' | 'puml' | 'copy-mmd' | 'mmd';

/** What a picture shows: everything, the selected elements, or one package and its contents.
 *  `name` names the part in file names. */
export type ExportScope =
  | { kind: 'all' }
  | { kind: 'elements'; ids: string[]; name: string }
  /** `ids`: the elements in the package and its subpackages. */
  | { kind: 'package'; id: string; ids: string[]; name: string };

/** The selection, else the selected package, else everything; a part comes with the notes
 *  attached to its elements. */
export function exportScope(c: ActionContext): ExportScope {
  // A sequence diagram exports whole.
  if (c.sequence) return { kind: 'all' };
  const withNotes = (ids: string[]) => {
    const kept = new Set(ids);
    const attached = new Set(c.model?.elements.filter((e) => e.anonymous).map((e) => e.id));
    for (const r of c.model?.relations ?? []) {
      if (attached.has(r.from) && kept.has(r.to)) kept.add(r.from);
      if (attached.has(r.to) && kept.has(r.from)) kept.add(r.to);
    }
    return [...kept];
  };
  if (c.elements.length) return { kind: 'elements', ids: withNotes(c.elements.map((e) => e.id)), name: c.elements.length === 1 ? c.elements[0].name : 'selection' };
  const pkg = c.package;
  if (pkg) {
    const ids = (c.model?.elements ?? []).filter((e) => e.package && within(e.package, pkg.id)).map((e) => e.id);
    return { kind: 'package', id: pkg.id, ids: withNotes(ids), name: pkg.name };
  }
  return { kind: 'all' };
}

/** How labels name the part a scope shows ("selection", "package shipping"), or null for all. */
export const scopeSubject = (s: ExportScope) => (s.kind === 'all' ? null : s.kind === 'package' ? `package ${s.name}` : s.name);

/** A point on the canvas (flow coordinates) and the package frame under it. */
export interface CanvasPoint {
  point: XYPosition;
  pkg: string | null;
}

/** What an action acts on: the current selection, or the target of a right-click. */
export interface ActionContext {
  /** The class diagram; null while it loads and on a sequence diagram, which nothing here edits. */
  model: ClassModel | null;
  /** The sequence diagram, when the text is one. */
  sequence: SequenceModel | null;
  /** The type the diagram is shown as; null while neither its text nor its document gave one
   *  (a new, empty file), when the first class or participant decides it. */
  diagram: DiagramKind | null;
  /** Whether something is selected on the sequence canvas. */
  sequenceSelected: boolean;
  /** The participant selected on the sequence canvas (or right-clicked), and what deleting it
   *  takes with it. */
  participant: Participant | null;
  collateral: core.Collateral | null;
  /** The message selected on the sequence canvas (or right-clicked). */
  message: Message | null;
  /** The message drafted on the sequence canvas with the keyboard, not written yet: the names of
   *  its ends. The selection stays for when the draft is dropped. */
  draft: { from: string; to: string } | null;
  /** The note selected on the sequence canvas (or right-clicked), alone: a row of its own, or one
   *  on a message (`on`). */
  seqNote: { note: SeqNote; on: Message | null } | null;
  /** The row selected on the sequence canvas (or right-clicked), whatever its type. */
  item: SeqItem | null;
  /** The gap of the sequence canvas a new row goes into: the one the gutter's `+` picked, or the
   *  one under the row right-clicked; null: under the selected rows. */
  slot: SlotAt | null;
  /** The rows selected on the sequence canvas (by key), side by side, in text order. */
  rows: string[];
  /** The section of the group selected alone (or right-clicked) that is selected: 0 the one under
   *  its head line, then one per `else`; undefined for the whole group. A new row goes last in it,
   *  and its label is the one edited. */
  section?: number;
  /** Selected elements (one for actions that need a single target). */
  elements: Element[];
  relation: Relation | null;
  /** The element the selected relation was reached from with the keyboard (L), if any. */
  relationFrom: string | null;
  /** Selected (or right-clicked) package. */
  package: Package | null;
  /** Where a canvas gesture happened; null means the middle of the view. */
  at: CanvasPoint | null;
  sourceShown: boolean;
  /** Focus mode's steps of relations from the selection (0: off; see stepFocus). It turns off when
   *  the selection is cleared. */
  focus: number;
  minimap: boolean;
  inspectorShown: boolean;
  history: { undo: boolean; redo: boolean };
  /** Element ids copied with ⌘C. */
  clipboard: string[];
  app: AppCommands;
}

export interface Action {
  id: string;
  /** Shown before the label in the palette ("Class: Delete"). */
  group: string;
  label: string | ((c: ActionContext) => string);
  /** Shorter label inside a submenu that already names the subject ("Interface" under "Kind"). */
  menuLabel?: string;
  /** Global key bindings ("Mod+Z", "Shift+Mod+Z", "Backspace", "1"); the first is shown as the hint. */
  keys?: string[];
  /** Hint for a gesture rather than a key ("double-click"). */
  hint?: string;
  /** The keys also work while typing in the source editor or a field. */
  whileTyping?: boolean;
  /** The keys work only with the focus on the canvas, so elsewhere they keep their usual meaning
   *  (⌘A selects text, ⌘C copies it). */
  canvasOnly?: boolean;
  danger?: boolean;
  /** Kind icon shown in menus and the palette, for actions that create or change a kind. */
  icon?: KindRef;
  checked?(c: ActionContext): boolean;
  /** Whether the action applies now: the palette hides it and menus disable it otherwise. */
  enabled?(c: ActionContext): boolean;
  /** Why the action cannot run on what it applies to, when the model tells in advance: it is
   *  disabled then, with this as its tooltip. */
  blocked?(c: ActionContext): string | null;
  run(c: ActionContext): void;
}

/** A fixed action, or a family generated from the diagram (one "Move to" per package). */
export type ActionSource = Action | ((c: ActionContext) => Action[]);

/** The one selected element, when exactly one is selected. */
const one = (c: ActionContext) => (c.elements.length === 1 ? c.elements[0] : undefined);
const oneClass = (c: ActionContext) => {
  const el = one(c);
  return el && el.kind !== 'note' ? el : undefined;
};
const oneNote = (c: ActionContext) => {
  const el = one(c);
  return el?.kind === 'note' ? el : undefined;
};
/** Where keyboard navigation starts (Alt+arrows, L): the selected element, else the one the
 *  selected relation was reached from, else that relation's source. */
const walkFrom = (c: ActionContext) => one(c)?.id ?? c.relationFrom ?? c.relation?.from;
const hasRelations = (c: ActionContext, id: string | undefined) =>
  !!id && !!c.model?.relations.some((r) => !r.hidden && (r.from === id || r.to === id));

/** What `from` can be connected to with "Connect to…": the other elements but notes, which are
 *  linked from their own editor. */
export const connectTargets = (model: ClassModel | null, from: string) =>
  (model?.elements ?? []).filter((e) => e.id !== from && e.kind !== 'note');

/** Whether an element can be copied: a declared class, not a note. */
export const isCopyable = (e: Element) => e.declared && e.kind !== 'note';
const copyable = (c: ActionContext) => c.elements.filter(isCopyable);
const counted = (verb: string) => (c: ActionContext) => {
  const n = copyable(c).length;
  return n > 1 ? `${verb} ${n} classes` : verb;
};

/** The kinds most diagrams use: one click (or key) away in the dock and the canvas menu. */
export const COMMON_KINDS: ElementKind[] = ['class', 'interface', 'abstract_class', 'enum'];
/** The other kinds, behind "More types". */
export const MORE_KINDS = ELEMENT_KINDS.filter(([k]) => !COMMON_KINDS.includes(k));
const KIND_KEYS: Partial<Record<ElementKind, string>> = { class: 'C', interface: 'I', abstract_class: 'A', enum: 'E' };

const newActions = ELEMENT_KINDS.map(([kind, name]): Action => ({
  id: `diagram.new.${kind}`,
  group: 'Diagram',
  label: (c) => `New ${name.toLowerCase()}${c.at?.pkg ? ` in ${shortName(c.at.pkg)}` : ''}`,
  hint: kind === 'class' ? 'double-click' : undefined,
  icon: kind,
  keys: KIND_KEYS[kind] ? [KIND_KEYS[kind]] : undefined,
  enabled: (c) => c.model !== null,
  run: (c) => c.app.newElement(kind, c.at),
}));

const classKindActions = ELEMENT_KINDS.map(([kind, name]): Action => ({
  id: `class.kind.${kind}`,
  group: 'Class',
  label: `Change kind to ${name.toLowerCase()}`,
  menuLabel: name,
  icon: kind,
  checked: (c) => one(c)?.kind === kind,
  enabled: (c) => {
    const el = oneClass(c);
    return !!el && el.declared && el.kind !== kind;
  },
  run: (c) => {
    const id = one(c)!.id;
    c.app.runEdit((t) => core.setElementKind(t, id, kind));
  },
}));

const relationKindActions = EDITABLE_KINDS.map((kind, i): Action => ({
  id: `relation.kind.${kind}`,
  group: 'Relation',
  label: `Change type to ${RELATION_NAMES[kind].toLowerCase()}`,
  menuLabel: `${KIND_ARROWS[kind].padEnd(5, ' ')} ${RELATION_NAMES[kind]}`,
  keys: [String(i + 1)],
  checked: (c) => c.relation?.kind === kind,
  enabled: (c) => !!c.relation?.editable && c.relation.kind !== kind,
  run: (c) => c.app.setRelationKind(c.relation!.key, kind),
}));

// Keyboard navigation of the canvas. Plain arrows move the selected element (xyflow), so going
// to another element takes Alt (⌥).
const goTowardActions = ([['left', 'ArrowLeft', 'to the left'], ['right', 'ArrowRight', 'to the right'], ['up', 'ArrowUp', 'above'], ['down', 'ArrowDown', 'below']] as const)
  .map(([dir, key, where]): Action => ({
    id: `selection.go.${dir}`,
    group: 'Selection',
    label: `Select the element ${where}`,
    keys: [`Alt+${key}`],
    enabled: (c) => !!walkFrom(c),
    run: (c) => c.app.goToward(walkFrom(c)!, dir),
  }));

const walkActions: Action[] = ([['next', 'Next', 1, 'L'], ['prev', 'Previous', -1, 'Shift+L']] as const).map(([id, name, step, key]) => ({
  id: `selection.${id}Relation`,
  group: 'Selection',
  label: (c) => `${name} relation of ${shortName(walkFrom(c) ?? '')}`,
  keys: [key],
  enabled: (c) => hasRelations(c, walkFrom(c)),
  run: (c) => c.app.walkRelations(walkFrom(c)!, step),
}));

const moveToActions = (c: ActionContext): Action[] => {
  const targets: [string | null, string][] = [
    [null, 'Diagram root'],
    ...[...(c.model?.packages ?? [])].sort((a, b) => a.id.localeCompare(b.id)).map((p): [string, string] => [p.id, p.id]),
  ];
  return targets.map(([pkg, name]) => ({
    id: `class.moveTo.${pkg ?? ''}`,
    group: 'Class',
    label: `Move to ${pkg ?? 'diagram root'}`,
    menuLabel: name,
    checked: (c) => !!one(c) && one(c)!.package === pkg,
    enabled: (c) => {
      const el = one(c);
      return !!el?.declared && el.package !== pkg;
    },
    run: (c) => c.app.moveTo(one(c)!.id, pkg),
  }));
};

// ---- Sequence diagrams: participants.

/** The kinds one click (or key) away in the dock and the canvas menu; the others are behind
 *  "More kinds". */
export const COMMON_PARTICIPANTS: ParticipantKind[] = ['participant', 'actor'];
export const MORE_PARTICIPANTS = PARTICIPANT_KINDS.filter((k) => !COMMON_PARTICIPANTS.includes(k));
const PARTICIPANT_KEYS: Partial<Record<ParticipantKind, string>> = { participant: 'P', actor: 'A' };

const newParticipantActions = PARTICIPANT_KINDS.map((kind): Action => ({
  id: `sequence.new.${kind}`,
  group: 'Diagram',
  label: `New ${PARTICIPANT_LABELS[kind].toLowerCase()}`,
  icon: { participant: kind },
  keys: PARTICIPANT_KEYS[kind] ? [PARTICIPANT_KEYS[kind]] : undefined,
  enabled: (c) => c.diagram !== 'class',
  run: (c) => c.app.newParticipant(kind),
}));

const PARTICIPANT_KIND_MENU = PARTICIPANT_KINDS.map((k) => `participant.kind.${k}`);
const participantKindActions = PARTICIPANT_KINDS.map((kind): Action => ({
  id: `participant.kind.${kind}`,
  group: 'Participant',
  label: `Change kind to ${PARTICIPANT_LABELS[kind].toLowerCase()}`,
  menuLabel: PARTICIPANT_LABELS[kind],
  icon: { participant: kind },
  checked: (c) => c.participant?.kind === kind,
  enabled: (c) => !!c.participant && c.participant.kind !== kind,
  run: (c) => {
    const { id } = c.participant!;
    c.app.runEdit((t) => core.setParticipantKind(t, id, kind));
  },
}));

/** The selected participant's place in the order, or -1. */
const placeOf = (c: ActionContext) => (c.sequence && c.participant ? c.sequence.participants.findIndex((p) => p.id === c.participant!.id) : -1);

/** The sides of a participant: the step to the one beside it there, and the arrow key. */
const SIDES = [['left', -1, 'ArrowLeft'], ['right', 1, 'ArrowRight']] as const;

const participantMoveActions = SIDES.map(([side, step, key]): Action => ({
  id: `participant.move.${side}`,
  group: 'Participant',
  label: `Move ${side}`,
  keys: [`Alt+${key}`],
  enabled: (c) => {
    const to = placeOf(c) + step;
    return placeOf(c) >= 0 && to >= 0 && to < c.sequence!.participants.length;
  },
  run: (c) => c.app.moveParticipant(c.participant!.id, placeOf(c) + step),
}));

// A new participant goes before (Alt+Shift+←) or after (Alt+Shift+→) the selected one.
const participantInsertActions = SIDES.map(([, step, key]): Action => {
  const where = step < 0 ? 'before' : 'after';
  return {
    id: `participant.insert.${where}`,
    group: 'Participant',
    label: `Insert participant ${where}`,
    keys: [`Alt+Shift+${key}`],
    enabled: (c) => placeOf(c) >= 0,
    run: (c) => c.app.newParticipant('participant', c.sequence!.participants[placeOf(c) + (step < 0 ? 0 : 1)]?.id ?? null),
  };
});

// ←/→ go from participant to participant, ↓ down into the rows (↑ from the first row comes back).
const participantGoActions: Action[] = [
  ...SIDES.map(([side, step, key]): Action => ({
    id: `participant.go.${side}`,
    group: 'Selection',
    label: `Select the participant to the ${side}`,
    keys: [key],
    enabled: (c) => placeOf(c) >= 0 && !!c.sequence!.participants[placeOf(c) + step],
    run: (c) => c.app.selectParticipant(c.sequence!.participants[placeOf(c) + step].id),
  })),
  {
    id: 'participant.go.down', group: 'Selection', label: 'Select its first row', keys: ['ArrowDown'],
    enabled: (c) => !!c.participant && !!c.sequence?.items.length,
    run: (c) => c.app.stepRow(1),
  },
];

/** "Delete Bob and 4 messages": what goes with the participant, counted. */
function deleteParticipantLabel(c: ActionContext): string {
  if (!c.participant) return 'Delete';
  const { messages = 0, others = 0 } = c.collateral ?? {};
  const more = [messages && plural(messages, 'message'), others && plural(others, 'other line')].filter(Boolean);
  return `Delete ${c.participant.label}${more.length ? ` and ${more.join(', ')}` : ''}`;
}

// ---- Sequence diagrams: messages.

/** The arrows the canvas draws: a call, a call that does not wait for its answer, an answer. */
export const MESSAGE_STYLES: { id: string; label: string; arrow: string; head: SeqHead; dashed: boolean }[] = [
  { id: 'sync', label: 'Sync', arrow: '->', head: 'filled', dashed: false },
  { id: 'async', label: 'Async', arrow: '->>', head: 'open', dashed: false },
  { id: 'reply', label: 'Reply', arrow: '-->', head: 'filled', dashed: true },
];

/** Why the selected message's arrow cannot change here (what the core would refuse). */
export const fixedArrow = (c: ActionContext) =>
  c.message?.isReturn ? 'A `return` takes its ends and its arrow from the message it answers: only its label changes here' : null;

/** Why the selected message's ends cannot swap. */
/** Whether a message goes from a lifeline to a lifeline, not from or to the diagram's edge. */
const onLifelines = (m: Message): m is Message & { from: { id: string }; to: { id: string } } => 'id' in m.from && 'id' in m.to;

export function fixedEnds(c: ActionContext): string | null {
  const m = c.message;
  if (!m) return null;
  if (!onLifelines(m)) return "A message from or to the diagram's edge is written in the source";
  return fixedArrow(c) ?? (m.from.id === m.to.id ? 'A message to itself has nothing to swap' : null);
}

/** Whether participant `id` has a bar open at the message `m`: one started above it that
 *  nothing ends before it. */
function activeAt(model: SequenceModel, m: Message, id: string): boolean {
  const before = (key: string) => (findItem(model.items, key)?.range.start ?? Infinity) < m.range.start;
  return model.activations.some((a) => a.participant === id && before(a.from) && (a.to === null || !before(a.to)));
}

/** Why the selected message cannot start a bar on its receiver (`to`) or end its sender's
 *  (`from`) here (what the core would refuse, or warn about). */
function fixedBar(c: ActionContext, end: 'from' | 'to'): string | null {
  const m = c.message;
  if (!m) return null;
  if (m.isReturn) return 'A `return` ends the bar of the message it answers on its own: edit it in the source';
  const at = m[end];
  if (!('id' in at)) return end === 'to' ? "A message to the diagram's edge activates nothing" : "A message from the diagram's edge deactivates nothing";
  if (end === 'from' && !m.deactivate && c.sequence && !activeAt(c.sequence, m, at.id)) return `\`${at.id}\` is not active here: it has no bar to end`;
  return end === 'to' && m.autoactivated !== null ? '`autoactivate on` activates the receiver of every message: change it in the source' : null;
}

/** The toggles of a message's bars: on its receiver (`++`), and the end of its sender's (`--`). */
export const MESSAGE_BARS = [
  { id: 'activate', label: 'Activate target', end: 'to', key: 'X' },
  { id: 'deactivate', label: 'Deactivate source', end: 'from', key: 'Shift+X' },
] as const;

const messageBarActions = MESSAGE_BARS.map(({ id, label, end, key }): Action => ({
  id: `message.${id}`,
  group: 'Message',
  label,
  keys: [key],
  checked: (c) => !!c.message?.[id],
  enabled: (c) => !!c.message,
  blocked: (c) => fixedBar(c, end),
  run: (c) => c.app.updateMessage(c.message!.key, { [id]: !c.message![id] }),
}));

const messageStyleActions = MESSAGE_STYLES.map(({ id, label, arrow, head, dashed }, i): Action => {
  const checked = (c: ActionContext) => c.message?.head === head && c.message.dashed === dashed;
  return {
    id: `message.style.${id}`,
    group: 'Message',
    label: `${label} (${arrow})`,
    keys: [String(i + 1)],
    checked,
    enabled: (c) => !!c.message && !checked(c),
    blocked: fixedArrow,
    run: (c) => c.app.updateMessage(c.message!.key, { head, dashed }),
  };
});

const messageActions: Action[] = [
  {
    id: 'message.editLabel', group: 'Message', keys: ['Enter', 'F2'],
    label: (c) => (c.message?.label ? 'Edit label' : 'Add label'),
    enabled: (c) => !!c.message,
    run: (c) => c.app.editLabel(c.message!.key),
  },
  ...messageStyleActions,
  {
    id: 'message.dashed', group: 'Message', label: 'Dashed line', keys: ['4'],
    checked: (c) => !!c.message?.dashed,
    enabled: (c) => !!c.message,
    blocked: fixedArrow,
    run: (c) => c.app.updateMessage(c.message!.key, { dashed: !c.message!.dashed }),
  },
  ...messageBarActions,
  {
    id: 'message.reply', group: 'Message', label: 'Add reply', keys: ['R'],
    enabled: (c) => !!c.message,
    blocked: (c) => (c.message && !onLifelines(c.message) ? "A message from or to the diagram's edge has no reply here: write it in the source" : null),
    run: (c) => c.app.replyTo(c.message!.key),
  },
  {
    id: 'message.swap', group: 'Message', label: 'Swap ends', keys: ['S'],
    enabled: (c) => !!c.message,
    blocked: fixedEnds,
    run: (c) => c.app.updateMessage(c.message!.key, { from: c.message!.to, to: c.message!.from }),
  },
  {
    id: 'message.showInSource', group: 'Message', label: 'Show in source',
    enabled: (c) => !!c.message,
    run: (c) => c.app.showInSource(c.message!.range),
  },
  {
    id: 'message.delete', group: 'Message', label: 'Delete', keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!c.message,
    run: (c) => c.app.deleteRows([c.message!.key]),
  },
];

// ---- Sequence diagrams: rows.

/** The rows a gap takes besides a message (drafted with M), with their keys: the gutter's `+` and
 *  "Insert below" list them after it, in this order. */
export const ROW_INSERTS = [['divider', 'Divider', 'D'], ['delay', 'Delay', '.']] as const;

/** What the gutter's `+` and a row's "Insert below" offer. */
const INSERT_MENU = ['sequence.draftMessage', 'sequence.insert.note', ...ROW_INSERTS.map(([type]) => `sequence.insert.${type}`), 'sequence.insert.group'];
const insertBelow = { label: 'Insert below', items: INSERT_MENU };

/** The selected row, when it is a divider or a delay: a band across the diagram, with its label. */
const band = (c: ActionContext) => (isBand(c.item) ? c.item : null);

/** Whether the selected row is the diagram's title, drawn over the participants. */
const titlePicked = (c: ActionContext) => isTitle(c.sequence, c.item?.key);

/** The selected row, when it is a group. */
const groupOf = (c: ActionContext): Group | null => (c.item?.type === 'group' ? c.item : null);
/** Whether an `else` section of the group selected alone is selected. */
const elsePicked = (c: ActionContext) => c.rows.length === 1 && !!groupOf(c) && !!c.section;

const groupActions: Action[] = [
  {
    id: 'sequence.wrap', group: 'Row', label: 'Wrap in group', keys: ['G'],
    // An `else` selected: New group writes one inside it.
    enabled: (c) => !!c.sequence && c.rows.length > 0 && !titlePicked(c) && !elsePicked(c),
    run: (c) => c.app.wrapRows(),
  },
  {
    id: 'sequence.insert.group', group: 'Diagram', label: 'New group', menuLabel: 'Group', keys: ['G'],
    enabled: (c) => !!c.sequence,
    run: (c) => c.app.insertGroup(c.slot),
  },
  {
    id: 'group.editLabel', group: 'Group', keys: ['Enter', 'F2'],
    label: (c) => (groupOf(c)?.sections[c.section ?? 0]?.label ? 'Edit label' : 'Add label'),
    enabled: (c) => !!groupOf(c),
    run: (c) => c.app.editLabel(c.item!.key, c.section ?? 0),
  },
  ...GROUP_KINDS.map((kind): Action => ({
    id: `group.kind.${kind}`, group: 'Group', label: `Make it ${kind === 'group' ? 'a plain group' : `\`${kind}\``}`, menuLabel: kind,
    checked: (c) => groupOf(c)?.kind === kind,
    enabled: (c) => !!groupOf(c) && groupOf(c)!.kind !== kind,
    run: (c) => c.app.setGroupKind(c.item!.key, kind),
  })),
  {
    id: 'group.addElse', group: 'Group', label: 'Add else',
    enabled: (c) => !!groupOf(c) && takesElse(groupOf(c)!),
    run: (c) => c.app.addElse(c.item!.key),
  },
  {
    id: 'group.unwrap', group: 'Group', label: 'Unwrap', keys: ['Shift+G'],
    enabled: (c) => !!groupOf(c),
    run: (c) => c.app.unwrapGroup(c.item!.key),
  },
];

const rowActions: Action[] = [
  ...([['previous', 'above', -1, 'ArrowUp'], ['next', 'below', 1, 'ArrowDown']] as const).map(([id, where, by, key]): Action => ({
    id: `row.${id}`, group: 'Selection', label: `Select the row ${where}`, keys: [key],
    enabled: (c) => c.rows.length > 0,
    run: (c) => c.app.stepRow(by),
  })),
  ...([['up', -1, 'ArrowUp'], ['down', 1, 'ArrowDown']] as const).map(([dir, by, key]): Action => ({
    id: `row.move.${dir}`, group: 'Row', label: (c) => `Move ${c.rows.length > 1 ? 'rows' : 'row'} ${dir}`, keys: [`Alt+${key}`],
    enabled: (c) => c.rows.length > 0 && !titlePicked(c) && !elsePicked(c),
    run: (c) => c.app.moveRowsBy(by),
  })),
  {
    id: 'sequence.draftMessage', group: 'Diagram', label: 'New message', menuLabel: 'Message', keys: ['M'],
    enabled: (c) => !!c.sequence?.participants.length,
    run: (c) => c.app.draftMessage(c.slot),
  },
  ...ROW_INSERTS.map(([type, label, key]): Action => ({
    id: `sequence.insert.${type}`, group: 'Diagram', label: `New ${label.toLowerCase()}`, menuLabel: label, keys: [key],
    enabled: (c) => !!c.sequence,
    run: (c) => c.app.insertRow(type, c.slot),
  })),
  {
    id: 'sequence.autonumber', group: 'Diagram', label: 'Number messages',
    checked: (c) => !!c.sequence?.autonumber,
    enabled: (c) => !!c.sequence,
    blocked: (c) => (c.sequence?.customAutonumber ? 'The `autonumber` in the source numbers the messages its own way: change it there' : null),
    run: (c) => c.app.runEdit((t) => core.setAutonumber(t, !c.sequence!.autonumber)),
  },
  {
    id: 'row.editLabel', group: 'Row', keys: ['Enter', 'F2'],
    label: (c) => (band(c)?.label ? 'Edit label' : 'Add label'),
    enabled: (c) => !!band(c),
    run: (c) => c.app.editLabel(c.item!.key),
  },
  {
    id: 'title.edit', group: 'Title', label: 'Edit in inspector', keys: ['Enter', 'F2'],
    enabled: titlePicked,
    run: (c) => c.app.editTitle(),
  },
  {
    id: 'row.showInSource', group: 'Row', label: 'Show in source',
    enabled: (c) => !!c.item,
    // An `else` selected: its own line, as a click on it selects.
    run: (c) => c.app.showInSource(c.section ? pickedRange(c.item!, c.section) : c.item!.range),
  },
  {
    id: 'row.delete', group: 'Row', keys: ['Backspace', 'Delete'], danger: true,
    label: (c) => {
      if (c.rows.length > 1) return `Delete ${c.rows.length} rows`;
      const g = groupOf(c);
      if (!g) return 'Delete';
      // A section selected: its `else` with its rows; the whole group only from its head.
      const what = elsePicked(c) ? 'else' : 'group', n = rowsIn(g, elsePicked(c) ? c.section : undefined);
      return n ? `Delete ${what} and ${plural(n, 'row')}` : `Delete ${what}`;
    },
    enabled: (c) => c.rows.length > 1 || (!!c.item && !c.message && !c.seqNote),
    run: (c) => (elsePicked(c) ? c.app.deleteElse(c.item!.key, c.section!) : c.app.deleteRows(c.rows)),
  },
];

// ---- Sequence diagrams: notes.

/** Where a note goes, as its inspector and menu offer it. */
export const NOTE_PLACEMENTS = [['left', 'Left'], ['right', 'Right'], ['over', 'Over'], ['across', 'Across']] as const;
/** A note's shapes: PlantUML's `note`, `hnote` and `rnote`. */
export const NOTE_SHAPES = [['note', 'Note'], ['hnote', 'Hexagon'], ['rnote', 'Box']] as const;

/** The participants a note placed `placement` is beside or over, from those it names now: one
 *  beside, all it names (or the first participant) over, none across or on a message. */
export function noteTargets(c: ActionContext, placement: SeqNote['placement']): string[] {
  const { note, on } = c.seqNote!;
  if (on || placement === 'across') return [];
  const now = note.over.length ? note.over : [c.sequence!.participants[0].id];
  return placement === 'over' ? now : now.slice(0, 1);
}

/** Why note placement `placement` is not offered for the selected note. */
export const fixedPlacement = (c: ActionContext, placement: SeqNote['placement']) =>
  c.seqNote?.on && (placement === 'over' || placement === 'across') ? 'A note on a message is left or right of it' : null;

const noteActions: Action[] = [
  {
    id: 'sequence.insert.note', group: 'Diagram', label: 'New note', menuLabel: 'Note', keys: ['N'],
    enabled: (c) => !!c.sequence?.participants.length,
    // On the message selected, over the participant selected, else in the gap.
    run: (c) => (c.slot === null && c.message ? c.app.noteOnMessage(c.message.key) : c.app.insertNote(c.slot, c.participant ? [c.participant.id] : null)),
  },
  {
    id: 'message.note', group: 'Message', label: 'Add note', hint: 'N',
    enabled: (c) => !!c.message,
    run: (c) => c.app.noteOnMessage(c.message!.key),
  },
  {
    id: 'participant.note', group: 'Participant', label: 'Add note over it', hint: 'N',
    enabled: (c) => !!c.participant,
    run: (c) => c.app.insertNote(null, [c.participant!.id]),
  },
  {
    id: 'seqNote.edit', group: 'Note', label: 'Edit text', keys: ['Enter', 'F2'],
    enabled: (c) => !!c.seqNote,
    run: (c) => c.app.editLabel(c.seqNote!.note.key),
  },
  ...NOTE_PLACEMENTS.map(([placement, label]): Action => ({
    id: `seqNote.place.${placement}`, group: 'Note', label: `Place ${label.toLowerCase()}`, menuLabel: label,
    checked: (c) => c.seqNote?.note.placement === placement,
    enabled: (c) => !!c.seqNote && c.seqNote.note.placement !== placement && !fixedPlacement(c, placement),
    blocked: (c) => fixedPlacement(c, placement),
    run: (c) => c.app.updateNote(c.seqNote!.note.key, { placement, over: noteTargets(c, placement) }),
  })),
  ...NOTE_SHAPES.map(([shape, label]): Action => ({
    id: `seqNote.shape.${shape}`, group: 'Note', label: `Shape: ${label.toLowerCase()}`, menuLabel: label,
    checked: (c) => c.seqNote?.note.shape === shape,
    enabled: (c) => !!c.seqNote && c.seqNote.note.shape !== shape,
    run: (c) => c.app.updateNote(c.seqNote!.note.key, { shape }),
  })),
  {
    id: 'seqNote.showInSource', group: 'Note', label: 'Show in source',
    enabled: (c) => !!c.seqNote,
    run: (c) => c.app.showInSource(c.seqNote!.note.range),
  },
  {
    id: 'seqNote.delete', group: 'Note', label: 'Delete', keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!c.seqNote,
    run: (c) => c.app.deleteRows([c.seqNote!.note.key]),
  },
];

const isEmptyPackage = (c: ActionContext, pkg: Package) => !c.model?.elements.some((e) => e.package && within(e.package, pkg.id));

const packageMoveActions = (c: ActionContext): Action[] => {
  const targets: [string | null, string][] = [
    [null, 'Diagram root'],
    ...[...(c.model?.packages ?? [])].sort((a, b) => a.id.localeCompare(b.id)).map((p): [string, string] => [p.id, p.id]),
  ];
  return targets.map(([target, name]) => ({
    id: `package.move.${target ?? ''}`,
    group: 'Package',
    label: `Move package to ${target ?? 'diagram root'}`,
    menuLabel: name,
    checked: (c) => !!c.package && c.package.parent === target,
    // Not into itself or anything inside it.
    enabled: (c) => !!c.package && c.package.parent !== target && (target === null || !within(target, c.package.id)),
    run: (c) => c.app.movePackage(c.package!.id, target),
  }));
};

export const ACTIONS: ActionSource[] = [
  // Relation actions come first: with a relation selected, its Enter / ⌫ / Esc win.
  {
    id: 'relation.back', group: 'Relation', keys: ['Escape'],
    label: (c) => `Back to ${shortName(c.relationFrom ?? '')}`,
    enabled: (c) => !!c.relation && !!c.relationFrom,
    run: (c) => c.app.focusElement(c.relationFrom!),
  },
  {
    id: 'relation.edit', group: 'Relation', keys: ['Enter', 'F2'],
    label: (c) => (c.relation && isNoteLink(c.relation) ? 'Edit note' : 'Edit in inspector'),
    enabled: (c) => !!c.relation,
    run: (c) => c.app.openRelationEditor(c.relation!.key),
  },
  ...relationKindActions,
  {
    id: 'relation.swap', group: 'Relation', label: 'Swap ends',
    enabled: (c) => !!c.relation?.editable,
    run: (c) => c.app.swapRelation(c.relation!.key),
  },
  {
    id: 'relation.showInSource', group: 'Relation', label: 'Show in source',
    enabled: (c) => !!c.relation,
    run: (c) => c.app.showInSource(c.relation!.range),
  },
  {
    id: 'relation.delete', group: 'Relation', label: 'Delete', keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!c.relation && c.relation.arrow !== 'of',
    run: (c) => c.app.deleteRelation(c.relation!.key),
  },

  {
    id: 'participant.rename', group: 'Participant', label: 'Rename', keys: ['Enter', 'F2'],
    enabled: (c) => !!c.participant,
    run: (c) => c.app.renameParticipant(c.participant!.id),
  },
  ...participantMoveActions,
  ...participantInsertActions,
  ...participantGoActions,
  {
    id: 'participant.declare', group: 'Participant', label: 'Declare',
    enabled: (c) => !!c.participant && !c.participant.declared,
    run: (c) => {
      const { id } = c.participant!;
      c.app.runEdit((t) => core.declareParticipant(t, id));
    },
  },
  {
    id: 'participant.showInSource', group: 'Participant', label: 'Show in source',
    enabled: (c) => !!c.participant,
    run: (c) => c.app.showInSource(c.participant!.range),
  },
  {
    id: 'participant.delete', group: 'Participant', label: deleteParticipantLabel, keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!c.participant,
    run: (c) => c.app.deleteParticipant(c.participant!.id),
  },
  ...participantKindActions,
  ...messageActions,
  ...noteActions,
  ...groupActions,
  ...rowActions,

  // Note actions come before class ones: with a note selected, its Enter / ⌫ win.
  {
    id: 'note.edit', group: 'Note', label: 'Edit text', keys: ['Enter', 'F2'],
    enabled: (c) => !!oneNote(c),
    run: (c) => c.app.openEditor(one(c)!.id),
  },
  {
    id: 'note.showInSource', group: 'Note', label: 'Show in source',
    enabled: (c) => !!oneNote(c),
    run: (c) => c.app.showInSource(one(c)!.range),
  },
  {
    id: 'note.delete', group: 'Note', label: 'Delete', keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!oneNote(c),
    run: (c) => c.app.deleteElements([one(c)!.id]),
  },

  {
    id: 'class.rename', group: 'Class', label: 'Rename', keys: ['Enter', 'F2'],
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.startInline({ id: one(c)!.id, part: 'name' }),
  },
  {
    id: 'class.inspect', group: 'Class', label: 'Edit in inspector', hint: 'double-click',
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.openEditor(one(c)!.id),
  },
  {
    id: 'class.addMember', group: 'Class', keys: ['M'],
    label: (c) => (one(c)?.kind === 'enum' ? 'Add value' : 'Add member'),
    enabled: (c) => !!oneClass(c)?.declared,
    run: (c) => c.app.startInline({ id: one(c)!.id, part: 'new-member' }),
  },
  {
    id: 'class.connect', group: 'Class', label: 'Connect to…', keys: ['R'],
    enabled: (c) => !!oneClass(c) && connectTargets(c.model, one(c)!.id).length > 0,
    run: (c) => c.app.pickConnectTarget(one(c)!.id),
  },
  {
    // Before note.new: with one class selected, N attaches the new note to it.
    id: 'class.addNote', group: 'Class', label: 'Add note', icon: 'note', keys: ['N'],
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.newNote(null, one(c)!.id),
  },
  {
    // Before package.create: with elements selected, P wraps them.
    id: 'package.wrap', group: 'Class', keys: ['P'],
    label: (c) => (c.elements.length > 1 ? `Wrap ${c.elements.length} in new package` : 'Wrap in new package'),
    enabled: (c) => c.elements.length > 0 && c.elements.every((e) => e.declared),
    run: (c) => c.app.wrapInPackage(c.elements.map((e) => e.id)),
  },
  {
    id: 'class.duplicate', group: 'Class', label: counted('Duplicate'), keys: ['Mod+D'], canvasOnly: true,
    enabled: (c) => copyable(c).length > 0,
    run: (c) => c.app.duplicate(copyable(c).map((e) => e.id), null),
  },
  {
    id: 'class.copy', group: 'Class', label: counted('Copy'), keys: ['Mod+C'], canvasOnly: true,
    enabled: (c) => copyable(c).length > 0,
    run: (c) => c.app.copy(copyable(c).map((e) => e.id)),
  },
  {
    id: 'class.showInSource', group: 'Class', label: 'Show in source',
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.showInSource(one(c)!.range),
  },
  {
    id: 'class.delete', group: 'Class', keys: ['Backspace', 'Delete'], danger: true,
    label: (c) => (c.elements.length > 1 ? `Delete ${c.elements.length} elements` : 'Delete'),
    enabled: (c) => c.elements.length > 0 && !oneNote(c),
    run: (c) => c.app.deleteElements(c.elements.map((e) => e.id)),
  },
  // After the actions above, which the palette lists first for a selected class.
  ...classKindActions,
  moveToActions,

  {
    id: 'package.edit', group: 'Package', label: 'Rename or move', keys: ['Enter', 'F2'],
    enabled: (c) => !!c.package && !c.elements.length && !c.relation,
    run: (c) => c.app.editPackage(c.package!.id),
  },
  packageMoveActions,
  {
    id: 'package.showInSource', group: 'Package', label: 'Show in source',
    enabled: (c) => !!c.package,
    run: (c) => c.app.showInSource(c.package!.range),
  },
  {
    id: 'package.delete', group: 'Package', keys: ['Backspace', 'Delete'], danger: true,
    label: (c) => (c.package && !isEmptyPackage(c, c.package) ? 'Delete (only when empty)' : 'Delete'),
    enabled: (c) => !!c.package && !c.elements.length && !c.relation && isEmptyPackage(c, c.package),
    run: (c) => c.app.deletePackage(c.package!.id),
  },

  ...newActions,
  ...newParticipantActions,
  {
    id: 'note.new', group: 'Diagram', icon: 'note', keys: ['N'],
    label: (c) => `New note${c.at?.pkg ? ` in ${shortName(c.at.pkg)}` : ''}`,
    enabled: (c) => c.model !== null,
    run: (c) => c.app.newNote(c.at),
  },
  {
    id: 'package.create', group: 'Diagram', icon: 'package', keys: ['P'],
    label: (c) => `New package${c.at?.pkg ? ` in ${shortName(c.at.pkg)}` : ''}`,
    enabled: (c) => c.model !== null,
    // From the dock, the P key or the palette with a selection that package.wrap refuses (some
    // elements are only referenced): explain why instead of creating an unrelated empty package.
    run: (c) => (!c.at && c.elements.some((e) => !e.declared)
      ? c.app.wrapInPackage(c.elements.map((e) => e.id))
      : c.app.newPackage(c.at)),
  },
  { id: 'diagram.autoLayout', group: 'Diagram', label: 'Auto layout', enabled: (c) => c.model !== null, run: (c) => c.app.autoLayout() },
  { id: 'view.fit', group: 'View', label: 'Fit view', run: (c) => c.app.fit() },
  {
    id: 'view.focus', group: 'View', keys: ['F'],
    label: (c) => (!c.focus ? 'Focus on related elements' : c.focus < FOCUS_STEPS ? `Widen focus to ${c.focus + 1} steps` : 'Exit focus'),
    enabled: (c) => c.elements.length > 0,
    run: (c) => c.app.stepFocus(),
  },
  {
    id: 'view.minimap', group: 'View',
    label: (c) => (c.minimap ? 'Hide minimap' : 'Show minimap'),
    enabled: (c) => !c.sequence,
    checked: (c) => c.minimap,
    run: (c) => c.app.toggleMinimap(),
  },
  {
    id: 'view.toggleSource', group: 'View', keys: ['Mod+\\'], whileTyping: true,
    label: (c) => (c.sourceShown ? 'Hide source' : 'Show source'),
    run: (c) => c.app.toggleSource(),
  },
  ...goTowardActions,
  ...walkActions,
  {
    id: 'view.toggleInspector', group: 'View', keys: ['Mod+I'], whileTyping: true,
    label: (c) => (c.inspectorShown ? 'Hide inspector' : 'Show inspector'),
    run: (c) => c.app.toggleInspector(),
  },
  {
    id: 'selection.clear', group: 'Selection', label: 'Clear selection', keys: ['Escape'],
    enabled: (c) => c.elements.length > 0 || !!c.relation || !!c.package || c.sequenceSelected,
    run: (c) => c.app.clearSelection(),
  },
  {
    id: 'edit.selectAll', group: 'Selection', label: 'Select all', keys: ['Mod+A'], canvasOnly: true,
    enabled: (c) => !!c.model?.elements.length,
    run: (c) => c.app.selectAll(),
  },
  {
    id: 'edit.paste', group: 'Edit', label: 'Paste', keys: ['Mod+V'], canvasOnly: true,
    enabled: (c) => c.clipboard.some((id) => c.model?.elements.some((e) => e.id === id)),
    run: (c) => c.app.duplicate(c.clipboard, c.at?.point ?? null),
  },
  { id: 'edit.format', group: 'Edit', label: 'Format code', keys: ['Alt+Shift+F'], whileTyping: true, run: (c) => c.app.runEdit(core.format) },
  { id: 'edit.undo', group: 'Edit', label: 'Undo', keys: ['Mod+Z'], enabled: (c) => c.history.undo, run: (c) => c.app.undo() },
  {
    id: 'edit.redo', group: 'Edit', label: 'Redo', keys: isMac ? ['Shift+Mod+Z', 'Mod+Y'] : ['Mod+Y', 'Shift+Mod+Z'],
    enabled: (c) => c.history.redo, run: (c) => c.app.redo(),
  },
  ...([
    ['copy-svg', 'Copy as SVG', 'Copy', 'SVG'], ['copy-png', 'Copy as PNG', 'Copy', 'PNG'],
    ['svg', 'Download SVG', 'Download', 'SVG'], ['png', 'Download PNG', 'Download', 'PNG'],
  ] as const).map(([format, label, verb, type]): Action => ({
    id: `export.${format}`, group: 'Export',
    // With a selection: "Copy selection as SVG".
    label: (c) => {
      const subject = scopeSubject(exportScope(c));
      return subject ? `${verb} ${subject} as ${type}` : label;
    },
    // A picture of nothing is no use.
    enabled: (c) => (!!c.model && c.model.elements.length + c.model.packages.length > 0) || !!c.sequence?.participants.length,
    run: (c) => c.app.exportDiagram(format, exportScope(c)),
  })),
  ...([['copy-puml', 'Copy PlantUML'], ['puml', 'Download .puml'], ['copy-mmd', 'Copy Mermaid'], ['mmd', 'Download .mmd']] as const).map(([format, label]): Action => ({
    id: `export.${format}`, group: 'Export', label,
    enabled: (c) => !!c.model || !!c.sequence,
    run: (c) => c.app.exportDiagram(format, { kind: 'all' }),
  })),
  {
    id: 'export.open', group: 'Export', label: 'Export…', keys: ['Mod+E'],
    enabled: (c) => !!c.model || !!c.sequence,
    run: (c) => {
      const part = exportScope(c);
      c.app.openExport(part.kind === 'all' ? null : part);
    },
  },
  {
    id: 'file.save', group: 'File', label: 'Save', keys: ['Mod+S'], whileTyping: true,
    enabled: (c) => !!c.app.saveNow,
    run: (c) => c.app.saveNow!(),
  },
  { id: 'versions.release', group: 'Versions', label: 'Release version', run: (c) => c.app.showVersions(true) },
  { id: 'versions.show', group: 'Versions', label: 'Show versions', run: (c) => c.app.showVersions(false) },
  { id: 'versions.compare', group: 'Versions', label: 'Compare versions on canvas', run: (c) => c.app.compareVersions() },
  { id: 'palette.open', group: 'View', label: 'Command palette', keys: ['Mod+K'], whileTyping: true, run: (c) => c.app.openPalette() },
];

/** Every action, with generated families expanded for this context. */
export function actionsFor(c: ActionContext): Action[] {
  return ACTIONS.flatMap((a) => (typeof a === 'function' ? a(c) : [a]));
}

export const isEnabled = (a: Action, c: ActionContext) => (a.enabled?.(c) ?? true) && !a.blocked?.(c);
export const labelOf = (a: Action, c: ActionContext) => (typeof a.label === 'function' ? a.label(c) : a.label);

const fixed = new Map(ACTIONS.flatMap((a) => (typeof a === 'function' ? [] : [[a.id, a] as const])));

/** An action that is not part of a generated family, by id. */
export function actionById(id: string): Action {
  const action = fixed.get(id);
  if (!action) throw new Error(`unknown action ${id}`);
  return action;
}

/** Shortcut hint as shown to the user: "⌘\" on a Mac, "Ctrl+\" elsewhere. */
export function hintOf(a: Action | string): string | undefined {
  const action = typeof a === 'string' ? actionById(a) : a;
  if (action.hint) return action.hint;
  const key = action.keys?.[0];
  if (!key) return undefined;
  const parts = key.split('+');
  const k = parts.pop()!;
  const name = ({
    Backspace: '⌫', Delete: '⌦', Enter: '↵', Escape: 'Esc', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
  } as Record<string, string>)[k] ?? k.toUpperCase();
  if (isMac) return parts.map((p) => ({ Alt: '⌥', Shift: '⇧', Mod: '⌘' } as Record<string, string>)[p]).join('') + name;
  return [...parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).sort(), name].join('+');
}

/** Whether a keydown matches a binding like "Shift+Mod+Z" (Mod is ⌘ or Ctrl). */
export function matchesKey(e: KeyboardEvent, key: string): boolean {
  const parts = key.split('+');
  const k = parts.pop()!;
  const mod = parts.includes('Mod'), shift = parts.includes('Shift');
  if ((e.metaKey || e.ctrlKey) !== mod || e.altKey !== parts.includes('Alt')) return false;
  // Shifted digits and punctuation are told apart by e.key itself; letters and named keys (Enter,
  // ArrowLeft) by the Shift key (e.key is compared lowercased, so Caps Lock does not matter).
  if ((mod || k.length > 1 || /^[a-z]$/i.test(k)) && e.shiftKey !== shift) return false;
  if (e.key?.toLowerCase() === k.toLowerCase()) return true; // autofill sends keydowns without a key
  // With Alt, macOS types a character for a letter (⌥⇧F gives Ï): the key's place names it.
  return e.altKey && /^[a-z]$/i.test(k) && e.code === `Key${k.toUpperCase()}`;
}

/** The enabled action bound to this key, if any. */
export function actionForKey(e: KeyboardEvent, c: ActionContext, typing: boolean): Action | undefined {
  return actionsFor(c).find((a) => (!typing || a.whileTyping) && (!a.canvasOnly || onCanvas(e.target)) && a.keys?.some((k) => matchesKey(e, k)) && isEnabled(a, c));
}

/** A menu entry: an action id, a separator, or a submenu of entries. */
export type MenuSpec = string | '-' | { label: string; items: MenuSpec[] | ((c: ActionContext) => MenuSpec[]) };

/** Right-click menus, by target. */
export const MENUS = {
  canvas: [
    ...COMMON_KINDS.map((k) => `diagram.new.${k}`),
    { label: 'More types', items: MORE_KINDS.map(([k]) => `diagram.new.${k}`) },
    'note.new', 'package.create', '-', 'edit.paste', '-', 'diagram.autoLayout', 'view.fit', '-', 'view.toggleSource', 'view.toggleInspector',
  ],
  classKind: ELEMENT_KINDS.map(([k]) => `class.kind.${k}`),
  class: [
    'class.rename',
    'class.inspect',
    'class.addMember',
    { label: 'Kind', items: ELEMENT_KINDS.map(([k]) => `class.kind.${k}`) },
    { label: 'Move to', items: (c) => moveToActions(c).map((a, i) => (i === 0 ? [a.id, '-'] : [a.id])).flat() },
    'class.addNote',
    'package.wrap',
    'view.focus',
    'class.duplicate',
    'class.copy',
    '-',
    'class.showInSource',
    '-',
    'class.delete',
  ],
  note: ['note.edit', '-', 'note.showInSource', '-', 'note.delete'],
  /** Several selected elements. */
  selection: ['package.wrap', 'view.focus', 'class.duplicate', 'class.copy', '-', 'class.delete'],
  /** A package tab (a segment of a dotted tab names one package). */
  package: [
    'package.edit',
    'diagram.new.class',
    'package.create',
    { label: 'Move to', items: (c) => packageMoveActions(c).map((a, i) => (i === 0 ? [a.id, '-'] : [a.id])).flat() },
    '-',
    'package.showInSource',
    '-',
    'package.delete',
  ],
  relation: [
    'relation.edit', '-', ...EDITABLE_KINDS.map((k) => `relation.kind.${k}`), '-', 'relation.swap', 'relation.showInSource', 'relation.delete',
  ],
  /** Empty canvas of a sequence diagram. */
  sequence: [
    ...COMMON_PARTICIPANTS.map((k) => `sequence.new.${k}`),
    { label: 'More kinds', items: MORE_PARTICIPANTS.map((k) => `sequence.new.${k}`) },
    '-', 'sequence.autonumber', '-', 'view.toggleSource', 'view.toggleInspector',
  ],
  participantKind: PARTICIPANT_KIND_MENU,
  /** A participant's head. */
  participant: [
    'participant.rename',
    { label: 'Kind', items: PARTICIPANT_KIND_MENU },
    'participant.move.left',
    'participant.move.right',
    '-',
    'participant.insert.before',
    'participant.insert.after',
    'participant.note',
    '-',
    'participant.showInSource',
    '-',
    'participant.delete',
  ],
  /** A message of a sequence diagram. */
  message: [
    'message.editLabel', 'message.note', '-', ...MESSAGE_STYLES.map((s) => `message.style.${s.id}`), 'message.dashed', '-',
    ...MESSAGE_BARS.map((b) => `message.${b.id}`), 'message.reply', '-',
    'message.swap', 'sequence.wrap', insertBelow, 'message.showInSource', '-', 'message.delete',
  ],
  /** A note of a sequence diagram: on a message, nothing goes below it (its message's block). */
  seqNote: [
    'seqNote.edit', '-',
    { label: 'Placement', items: NOTE_PLACEMENTS.map(([p]) => `seqNote.place.${p}`) },
    { label: 'Shape', items: NOTE_SHAPES.map(([shape]) => `seqNote.shape.${shape}`) },
    { label: 'Insert below', items: (c) => (c.seqNote?.on ? [] : INSERT_MENU) },
    'seqNote.showInSource', '-', 'seqNote.delete',
  ],
  /** A divider or a delay. */
  band: ['row.editLabel', 'sequence.wrap', insertBelow, '-', 'row.showInSource', '-', 'row.delete'],
  /** A group (`alt`, `loop`...). */
  group: [
    'group.editLabel', { label: 'Kind', items: GROUP_KINDS.map((k) => `group.kind.${k}`) }, 'group.addElse', 'group.unwrap', '-',
    'sequence.wrap', insertBelow, '-', 'row.showInSource', '-', 'row.delete',
  ],
  /** Any other row of a sequence diagram. */
  row: ['sequence.wrap', insertBelow, '-', 'row.showInSource', '-', 'row.delete'],
  /** Several rows of a sequence diagram. */
  rows: ['sequence.wrap', '-', 'row.delete'],
  /** The title of a sequence diagram, drawn over the participants. */
  title: ['title.edit', insertBelow, '-', 'row.showInSource', '-', 'row.delete'],
  /** The gutter's `+` at a gap of a sequence diagram. */
  insert: INSERT_MENU,
} satisfies Record<string, MenuSpec[]>;

/** Builds a context menu whose items run their actions on `c`. A submenu whose items are all
 *  disabled is disabled itself. */
export function buildMenu(spec: MenuSpec[], c: ActionContext): MenuItem[] {
  const byId = new Map(actionsFor(c).map((a) => [a.id, a]));
  const build = (specs: MenuSpec[]): MenuItem[] => specs.map((s): MenuItem => {
    if (s === '-') return { separator: true };
    if (typeof s === 'object') {
      const items = build(typeof s.items === 'function' ? s.items(c) : s.items);
      return { label: s.label, items, disabled: items.every((i) => 'separator' in i || i.disabled) };
    }
    const a = byId.get(s);
    if (!a) throw new Error(`unknown action ${s}`);
    return {
      label: a.menuLabel ?? labelOf(a, c),
      hint: hintOf(a),
      checked: a.checked?.(c),
      danger: a.danger,
      icon: a.icon,
      disabled: !isEnabled(a, c),
      title: a.blocked?.(c) ?? undefined,
      action: () => a.run(c),
    };
  });
  return build(spec);
}

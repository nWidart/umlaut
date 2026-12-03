// The app's action registry. The command palette lists these, the global keyboard shortcuts
// dispatch to them and the right-click menus are built from them, so a label or shortcut is
// written once. To add a feature: add its actions to ACTIONS (and the commands they need to
// AppCommands, implemented in App.tsx), then put their ids in MENUS where they belong.
import type { XYPosition } from '@xyflow/react';
import type { MenuItem } from './ContextMenu';
import * as core from './core';
import { ELEMENT_KINDS, shortName } from './EditorDialog';
import { KIND_ARROWS, kindLabel } from './edges';
import type { Interaction } from './interaction';
import { EDITABLE_KINDS, type Element, type ElementKind, type Model, type Range, type Relation } from './model';
import type { Step } from './textEdits';

export const isMac = typeof navigator !== 'undefined' && navigator.platform.startsWith('Mac');

/** What the app can do, implemented in App.tsx. Actions call these; they never edit text themselves. */
export interface AppCommands extends Interaction {
  /** Runs core edits as one undoable step (a refusal is shown as a toast). */
  runEdit(steps: Step | Step[]): Model | null;
  /** Opens the class editor to create an element at `at`, or in the middle of the view. */
  newElement(kind: ElementKind, at: CanvasPoint | null): void;
  /** Opens the note editor to create a note at `at` (or mid-view), attached to `attachTo` if given. */
  newNote(at: CanvasPoint | null, attachTo?: string): void;
  deleteElements(ids: string[]): void;
  moveTo(id: string, pkg: string | null): void;
  showInSource(range: Range): void;
  autoLayout(): void;
  fit(): void;
  toggleSource(): void;
  undo(): void;
  redo(): void;
  clearSelection(): void;
  openPalette(): void;
}

/** A point on the canvas (flow coordinates) and the package frame under it. */
export interface CanvasPoint {
  point: XYPosition;
  pkg: string | null;
}

/** What an action acts on: the current selection, or the target of a right-click. */
export interface ActionContext {
  model: Model | null;
  /** Selected elements (one for actions that need a single target). */
  elements: Element[];
  relation: Relation | null;
  /** Where a canvas gesture happened; null means the middle of the view. */
  at: CanvasPoint | null;
  sourceShown: boolean;
  history: { undo: boolean; redo: boolean };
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
  danger?: boolean;
  checked?(c: ActionContext): boolean;
  /** Whether the action applies now: the palette hides it and menus disable it otherwise. */
  enabled?(c: ActionContext): boolean;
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

const newActions = ELEMENT_KINDS.map(([kind, name]): Action => ({
  id: `diagram.new.${kind}`,
  group: 'Diagram',
  label: (c) => `New ${name.toLowerCase()}${c.at?.pkg ? ` in ${shortName(c.at.pkg)}` : ''}`,
  hint: kind === 'class' ? 'double-click' : undefined,
  enabled: (c) => c.model !== null,
  run: (c) => c.app.newElement(kind, c.at),
}));

const classKindActions = ELEMENT_KINDS.map(([kind, name]): Action => ({
  id: `class.kind.${kind}`,
  group: 'Class',
  label: `Change kind to ${name.toLowerCase()}`,
  menuLabel: name,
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
  label: `Change type to ${kindLabel(kind)}`,
  menuLabel: `${KIND_ARROWS[kind].padEnd(5, ' ')} ${kindLabel(kind)}`,
  keys: [String(i + 1)],
  checked: (c) => c.relation?.kind === kind,
  enabled: (c) => !!c.relation?.editable && c.relation.kind !== kind,
  run: (c) => c.app.setRelationKind(c.relation!.index, kind),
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

export const ACTIONS: ActionSource[] = [
  // Relation actions come first: with a relation selected, its Enter / ⌫ win.
  {
    id: 'relation.edit', group: 'Relation', keys: ['Enter', 'F2'],
    label: (c) => (c.relation?.arrow === 'of' ? 'Edit note…' : 'Edit…'),
    enabled: (c) => !!c.relation,
    run: (c) => c.app.openRelationEditor(c.relation!.index),
  },
  ...relationKindActions,
  {
    id: 'relation.swap', group: 'Relation', label: 'Swap ends',
    enabled: (c) => !!c.relation?.editable,
    run: (c) => c.app.swapRelation(c.relation!.index),
  },
  {
    id: 'relation.showInSource', group: 'Relation', label: 'Show in source',
    enabled: (c) => !!c.relation,
    run: (c) => c.app.showInSource(c.relation!.range),
  },
  {
    id: 'relation.delete', group: 'Relation', label: 'Delete', keys: ['Backspace', 'Delete'], danger: true,
    enabled: (c) => !!c.relation && c.relation.arrow !== 'of',
    run: (c) => c.app.deleteRelation(c.relation!.index),
  },

  // Note actions come before class ones: with a note selected, its Enter / ⌫ win.
  {
    id: 'note.edit', group: 'Note', label: 'Edit…', keys: ['Enter', 'F2'], hint: 'double-click',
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
    id: 'class.edit', group: 'Class', label: 'Edit…', keys: ['Enter', 'F2'],
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.openEditor(one(c)!.id),
  },
  ...classKindActions,
  moveToActions,
  {
    id: 'class.addNote', group: 'Class', label: 'Add note…',
    enabled: (c) => !!oneClass(c),
    run: (c) => c.app.newNote(null, one(c)!.id),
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

  ...newActions,
  {
    id: 'note.new', group: 'Diagram',
    label: (c) => `New note${c.at?.pkg ? ` in ${shortName(c.at.pkg)}` : ''}`,
    enabled: (c) => c.model !== null,
    run: (c) => c.app.newNote(c.at),
  },
  { id: 'diagram.autoLayout', group: 'Diagram', label: 'Auto layout', enabled: (c) => c.model !== null, run: (c) => c.app.autoLayout() },
  { id: 'view.fit', group: 'View', label: 'Fit view', run: (c) => c.app.fit() },
  {
    id: 'view.toggleSource', group: 'View', keys: ['Mod+\\'], whileTyping: true,
    label: (c) => (c.sourceShown ? 'Hide source' : 'Show source'),
    run: (c) => c.app.toggleSource(),
  },
  {
    id: 'selection.clear', group: 'Selection', label: 'Clear selection', keys: ['Escape'],
    enabled: (c) => c.elements.length > 0 || !!c.relation,
    run: (c) => c.app.clearSelection(),
  },
  { id: 'edit.undo', group: 'Edit', label: 'Undo', keys: ['Mod+Z'], enabled: (c) => c.history.undo, run: (c) => c.app.undo() },
  {
    id: 'edit.redo', group: 'Edit', label: 'Redo', keys: isMac ? ['Shift+Mod+Z', 'Mod+Y'] : ['Mod+Y', 'Shift+Mod+Z'],
    enabled: (c) => c.history.redo, run: (c) => c.app.redo(),
  },
  { id: 'palette.open', group: 'View', label: 'Command palette', keys: ['Mod+K'], whileTyping: true, run: (c) => c.app.openPalette() },
];

/** Every action, with generated families expanded for this context. */
export function actionsFor(c: ActionContext): Action[] {
  return ACTIONS.flatMap((a) => (typeof a === 'function' ? a(c) : [a]));
}

export const isEnabled = (a: Action, c: ActionContext) => a.enabled?.(c) ?? true;
export const labelOf = (a: Action, c: ActionContext) => (typeof a.label === 'function' ? a.label(c) : a.label);

const fixed = new Map(ACTIONS.flatMap((a) => (typeof a === 'function' ? [] : [[a.id, a] as const])));

/** Shortcut hint as shown to the user: "⌘\" on a Mac, "Ctrl+\" elsewhere. */
export function hintOf(a: Action | string): string | undefined {
  const action = typeof a === 'string' ? fixed.get(a) : a;
  if (!action) throw new Error(`unknown action ${a}`);
  if (action.hint) return action.hint;
  const key = action.keys?.[0];
  if (!key) return undefined;
  const parts = key.split('+');
  const k = parts.pop()!;
  const name = ({ Backspace: '⌫', Delete: '⌦', Enter: '↵', Escape: 'Esc' } as Record<string, string>)[k] ?? k.toUpperCase();
  if (isMac) return parts.map((p) => (p === 'Shift' ? '⇧' : '⌘')).join('') + name;
  return [...parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).sort(), name].join('+');
}

/** Whether a keydown matches a binding like "Shift+Mod+Z" (Mod is ⌘ or Ctrl). */
export function matchesKey(e: KeyboardEvent, key: string): boolean {
  const parts = key.split('+');
  const k = parts.pop()!;
  const mod = parts.includes('Mod'), shift = parts.includes('Shift');
  if ((e.metaKey || e.ctrlKey) !== mod || e.altKey) return false;
  // Shifted characters (digits, punctuation) are told apart by e.key itself.
  if (mod && e.shiftKey !== shift) return false;
  return e.key?.toLowerCase() === k.toLowerCase(); // autofill sends keydowns without a key
}

/** The enabled action bound to this key, if any. */
export function actionForKey(e: KeyboardEvent, c: ActionContext, typing: boolean): Action | undefined {
  return actionsFor(c).find((a) => (!typing || a.whileTyping) && a.keys?.some((k) => matchesKey(e, k)) && isEnabled(a, c));
}

/** A menu entry: an action id, a separator, or a submenu of entries. */
export type MenuSpec = string | '-' | { label: string; items: MenuSpec[] | ((c: ActionContext) => MenuSpec[]) };

/** Right-click menus, by target. */
export const MENUS = {
  canvas: [...ELEMENT_KINDS.slice(0, 5).map(([k]) => `diagram.new.${k}`), 'note.new', '-', 'diagram.autoLayout', 'view.fit', '-', 'view.toggleSource'],
  classKind: ELEMENT_KINDS.map(([k]) => `class.kind.${k}`),
  class: [
    'class.edit',
    { label: 'Kind', items: ELEMENT_KINDS.map(([k]) => `class.kind.${k}`) },
    { label: 'Move to', items: (c) => moveToActions(c).map((a, i) => (i === 0 ? [a.id, '-'] : [a.id])).flat() },
    'class.addNote',
    '-',
    'class.showInSource',
    '-',
    'class.delete',
  ],
  note: ['note.edit', '-', 'note.showInSource', '-', 'note.delete'],
  relation: [
    'relation.edit', '-', ...EDITABLE_KINDS.map((k) => `relation.kind.${k}`), '-', 'relation.swap', 'relation.showInSource', 'relation.delete',
  ],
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
      disabled: !isEnabled(a, c),
      action: () => a.run(c),
    };
  });
  return build(spec);
}

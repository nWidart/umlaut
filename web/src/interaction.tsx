import { createContext, useContext } from 'react';
import type { RelationKind } from './model';
import type { Step } from './textEdits';

/** Part of a class edited in place on the canvas: its name, one member, or a member to add. */
export type InlineTarget =
  | { id: string; part: 'name' }
  | { id: string; part: 'member'; index: number }
  | { id: string; part: 'new-member' };

/** What to select after an edit that gives an element, a package or a participant its id, or
 *  that says where the statement of a sequence diagram it wrote starts in the edited text;
 *  `rename`: then edit the element's name in place. */
export type Selection = { element: string; rename?: boolean } | { package: string } | { participant: string } | { statement: number };
/** A selection, or one worked out once the edit ran (when the edit gives the id). */
export type SelectionTarget = Selection | (() => Selection);

/** Canvas actions available to node and edge components. Relations are named by their stable
 *  key (`Relation.key`), not their position in the model. */
export interface Interaction {
  /** Selects the element and moves the keyboard to its first field in the inspector. */
  openEditor(id: string): void;
  /** Selects the relation (or the class or note that owns it) and shows it in the inspector. */
  openRelationEditor(key: string): void;
  openKindMenu(id: string, x: number, y: number): void;
  setRelationKind(key: string, kind: RelationKind): void;
  deleteRelation(key: string): void;
  /** Exchanges the two ends, reversing what the relation means. */
  swapRelation(key: string): void;
  startInline(target: InlineTarget): void;
  stopInline(): void;
  /** Why the core would refuse `steps` on the current text, or null. */
  check(steps: Step[]): string | null;
  /** Writes `steps` as one undoable edit, then selects `select` (worked out after the edit when it
   *  is a function). Returns why the core refused it, or null once written. */
  commit(steps: Step[], select?: SelectionTarget): string | null;
}

export const InteractionContext = createContext<Interaction | null>(null);

export function useInteraction(): Interaction {
  const ctx = useContext(InteractionContext);
  if (!ctx) throw new Error('InteractionContext missing');
  return ctx;
}

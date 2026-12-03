import { createContext, useContext } from 'react';
import type { RelationKind } from './model';

/** Canvas actions available to node and edge components. Relations are named by their stable
 *  key (`Relation.key`), not their position in the model. */
export interface Interaction {
  openEditor(id: string): void;
  openRelationEditor(key: string): void;
  openKindMenu(id: string, x: number, y: number): void;
  setRelationKind(key: string, kind: RelationKind): void;
  deleteRelation(key: string): void;
  /** Exchanges the two ends, reversing what the relation means. */
  swapRelation(key: string): void;
}

export const InteractionContext = createContext<Interaction | null>(null);

export function useInteraction(): Interaction {
  const ctx = useContext(InteractionContext);
  if (!ctx) throw new Error('InteractionContext missing');
  return ctx;
}

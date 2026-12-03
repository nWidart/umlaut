import { createContext, useContext } from 'react';
import type { RelationKind } from './model';

/** Canvas actions available to node and edge components. */
export interface Interaction {
  openEditor(id: string): void;
  openRelationEditor(index: number): void;
  openKindMenu(id: string, x: number, y: number): void;
  setRelationKind(index: number, kind: RelationKind): void;
  deleteRelation(index: number): void;
  /** Exchanges the two ends, reversing what the relation means. */
  swapRelation(index: number): void;
}

export const InteractionContext = createContext<Interaction | null>(null);

export function useInteraction(): Interaction {
  const ctx = useContext(InteractionContext);
  if (!ctx) throw new Error('InteractionContext missing');
  return ctx;
}

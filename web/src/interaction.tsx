import { createContext, useContext, useEffect, useRef } from 'react';
import type { RelationKind } from './model';

/** What is being edited inline on the canvas. */
export type EditTarget =
  | { kind: 'name'; id: string; created?: boolean }
  | { kind: 'member'; id: string; index: number }
  | { kind: 'new-member'; id: string; after: number | null };

export interface Interaction {
  editing: EditTarget | null;
  startEdit(target: EditTarget): void;
  /** `next`: the user pressed Enter (continue with the next member). */
  commitEdit(value: string, next: boolean): void;
  cancelEdit(): void;
  openKindMenu(id: string, x: number, y: number): void;
  setRelationKind(index: number, kind: RelationKind): void;
  deleteRelation(index: number): void;
}

export const InteractionContext = createContext<Interaction | null>(null);

export function useInteraction(): Interaction {
  const ctx = useContext(InteractionContext);
  if (!ctx) throw new Error('InteractionContext missing');
  return ctx;
}

/** Text field used for every inline edit: Enter commits, Escape cancels, blur commits. */
export function InlineInput({ initial, placeholder, className }: { initial: string; placeholder?: string; className?: string }) {
  const { commitEdit, cancelEdit } = useInteraction();
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  return (
    <input
      ref={ref}
      className={`inline-input nodrag nopan ${className ?? ''}`}
      defaultValue={initial}
      placeholder={placeholder}
      spellCheck={false}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          done.current = true;
          commitEdit(e.currentTarget.value, true);
        } else if (e.key === 'Escape') {
          done.current = true;
          cancelEdit();
        }
      }}
      onBlur={(e) => {
        if (!done.current) {
          done.current = true;
          commitEdit(e.currentTarget.value, false);
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

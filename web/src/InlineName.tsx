import { createContext, useContext, useEffect, useRef } from 'react';
import { TextInput } from './TextInput';

/** The element being named on the canvas, right after it was created. */
export interface Naming {
  id: string | null;
  /** Enter (`final` false) or leaving the field (`final` true). Returns false when the name is
   *  refused and the field stays open. */
  commit(name: string, final: boolean): boolean;
  /** Escape: the element keeps the name it was created with. */
  cancel(): void;
  /** Tab, where a row of new elements is named one after the other: commits like Enter, then
   *  creates the next one and names it. Returns false when the name is refused. */
  next?(name: string): boolean;
}

export const NamingContext = createContext<Naming>({ id: null, commit: () => true, cancel: () => {} });
export const useNaming = () => useContext(NamingContext);

/** Name field drawn in place of a new node's name: Enter renames, Escape keeps the name. */
export function InlineName({ name }: { name: string }) {
  const { commit, cancel, next } = useNaming();
  const input = useRef<HTMLInputElement>(null);
  /** Set once Enter or Escape closed the field, so the blur that follows does not commit again. */
  const done = useRef(false);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);

  return (
    <TextInput
      ref={input}
      className="uml-name-input nodrag nopan"
      aria-label="Name"
      defaultValue={name}
      spellCheck={false}
      onKeyDown={(e) => {
        // Keys belong to the field: no shortcuts, no moving the node with the arrows.
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          done.current = commit(e.currentTarget.value, false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done.current = true;
          cancel();
        } else if (e.key === 'Tab' && !e.shiftKey && next) {
          e.preventDefault();
          done.current = next(e.currentTarget.value);
        }
      }}
      onBlur={(e) => { if (!done.current) commit(e.currentTarget.value, true); }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

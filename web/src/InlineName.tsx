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

/** Name field drawn in place of a new node's name: Enter renames, Escape keeps the name. It names
 *  other text too (`label`, a message's): with `breaks`, Shift+Enter writes a line break as `\n`. */
export function InlineName({ name, label = 'Name', placeholder, breaks = false }: { name: string; label?: string; placeholder?: string; breaks?: boolean }) {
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
      aria-label={label}
      placeholder={placeholder}
      defaultValue={name}
      spellCheck={false}
      onKeyDown={(e) => {
        // Keys belong to the field: no shortcuts, no moving the node with the arrows.
        e.stopPropagation();
        const el = e.currentTarget;
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          if (breaks && e.shiftKey) el.setRangeText('\\n', el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
          else done.current = commit(el.value, false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done.current = true;
          cancel();
        } else if (e.key === 'Tab' && !e.shiftKey && next) {
          e.preventDefault();
          done.current = next(el.value);
        }
      }}
      onBlur={(e) => { if (!done.current) commit(e.currentTarget.value, true); }}
      onDoubleClick={(e) => e.stopPropagation()}
    />
  );
}

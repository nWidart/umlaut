import { createContext, useContext, useEffect, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { FIELD_SIZING, fitHeight } from './fields';
import { TextArea, TextInput } from './TextInput';

/** The element being named on the canvas, right after it was created. */
export interface Naming {
  id: string | null;
  /** Changes with each element named, so that each gets a field of its own: the next of a row
   *  can take the id the one before had. */
  session?: number;
  /** Enter (`final` false) or leaving the field (`final` true). Returns false when the name is
   *  refused and the field stays open. */
  commit(name: string, final: boolean): boolean;
  /** Escape, with what the field holds: the element keeps the name it was created with. */
  cancel(typed: string): void;
  /** Tab, where a row of new elements is named one after the other: commits like Enter, then
   *  creates the next one and names it. Returns false when the name is refused. */
  next?(name: string): boolean;
}

export const NamingContext = createContext<Naming>({ id: null, commit: () => true, cancel: () => {} });
export const useNaming = () => useContext(NamingContext);

/** Name field drawn in place of a new node's name: Enter renames, Escape keeps the name. It names
 *  other text too (`label`, a message's): with `breaks`, Shift+Enter writes a line break as `\n`;
 *  with `lines` (a note's text) it is a field of several lines, growing with them, where
 *  Shift+Enter breaks the line. It opens with `name` selected, or (`selectAll` false) the caret
 *  after it. */
export function InlineName({ name, label = 'Name', placeholder, breaks = false, lines = false, selectAll = true }: { name: string; label?: string; placeholder?: string; breaks?: boolean; lines?: boolean; selectAll?: boolean }) {
  const { commit, cancel, next } = useNaming();
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  /** Set once Enter or Escape closed the field, so the blur that follows does not commit again. */
  const done = useRef(false);
  const fit = () => { if (lines && !FIELD_SIZING && input.current) fitHeight(input.current); };

  useEffect(() => {
    fit();
    input.current?.focus();
    if (selectAll) input.current?.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const Field = lines ? TextArea : TextInput;
  return (
    <Field
      ref={input}
      className="uml-name-input nodrag nopan"
      aria-label={label}
      placeholder={placeholder}
      defaultValue={name}
      spellCheck={false}
      rows={lines ? 1 : undefined}
      onInput={fit}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement & HTMLTextAreaElement>) => {
        // Keys belong to the field: no shortcuts, no moving the node with the arrows.
        e.stopPropagation();
        const el = e.currentTarget;
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
          if (lines && e.shiftKey) return; // the textarea's own line break
          e.preventDefault();
          if (breaks && e.shiftKey) el.setRangeText('\\n', el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end');
          else done.current = commit(el.value, false);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          done.current = true;
          cancel(el.value);
        } else if (e.key === 'Tab' && !e.shiftKey && next) {
          e.preventDefault();
          done.current = next(el.value);
        }
      }}
      onBlur={(e: FocusEvent<HTMLInputElement & HTMLTextAreaElement>) => { if (!done.current) commit(e.currentTarget.value, true); }}
      onDoubleClick={(e: MouseEvent) => e.stopPropagation()}
    />
  );
}

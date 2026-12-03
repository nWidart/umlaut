import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { ChangeSet, type ChangeDesc } from '@codemirror/state';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import type { Range, TextEdit } from './model';

export interface EditorHandle {
  getText(): string;
  /** Applies edit batches as one undoable transaction; each batch is relative to the text after
   *  the previous batches. */
  applyEdits(batches: TextEdit[][]): void;
  select(range: Range): void;
  undo(): void;
  redo(): void;
}

interface Props {
  ref: Ref<EditorHandle>;
  initial: string;
  /** After every change to the text, with what changed (to map positions through it). */
  onChange(text: string, changes: ChangeDesc): void;
  /** Cursor moved by the user (not by `select`). Offset in UTF-16 code units. */
  onCursor?(offset: number): void;
  /** Whether undo / redo are possible, after every change. */
  onHistory?(canUndo: boolean, canRedo: boolean): void;
}

// Marks selections made by the canvas so they are not echoed back through onCursor.
const CANVAS_SELECT = 'select.canvas';

export function Editor({ ref, initial, onChange, onCursor, onHistory }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;
  const onHistoryRef = useRef(onHistory);
  onHistoryRef.current = onHistory;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        basicSetup,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) {
            onChangeRef.current(u.state.doc.toString(), u.changes);
            onHistoryRef.current?.(undoDepth(u.state) > 0, redoDepth(u.state) > 0);
          }
          if (u.selectionSet && !u.transactions.some((tr) => tr.isUserEvent(CANVAS_SELECT))) {
            // A cursor in the indentation belongs to the statement on that line.
            const head = u.state.selection.main.head;
            const line = u.state.doc.lineAt(head);
            const indent = line.text.length - line.text.trimStart().length;
            onCursorRef.current?.(Math.max(head, line.from + Math.min(indent, line.text.length)));
          }
        }),
      ],
    });
    view.current = v;
    return () => v.destroy();
    // The editor owns the document after mount; `initial` is only the seed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    getText: () => view.current!.state.doc.toString(),
    applyEdits: (batches) => {
      const v = view.current!;
      let changes: ChangeSet | null = null;
      let length = v.state.doc.length;
      for (const edits of batches) {
        if (!edits.length) continue;
        const next = ChangeSet.of(edits.map((e) => ({ from: e.start, to: e.end, insert: e.insert })), length);
        changes = changes ? changes.compose(next) : next;
        length = next.newLength;
      }
      if (changes) v.dispatch({ changes, userEvent: 'input.canvas' });
    },
    undo: () => undo(view.current!),
    redo: () => redo(view.current!),
    select: ({ start, end }) => {
      const len = view.current!.state.doc.length;
      const from = Math.min(start, len), to = Math.min(end, len);
      view.current!.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }), userEvent: CANVAS_SELECT });
    },
  }), []);

  return <div className="editor" ref={host} />;
}

import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import { keymap, type Command } from '@codemirror/view';
import { ChangeSet, Compartment, EditorState, type ChangeDesc } from '@codemirror/state';
import { indentLess, indentMore, isolateHistory, redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import { indentUnit } from '@codemirror/language';
import { lintGutter, setDiagnostics } from '@codemirror/lint';
import type { Diagnostic, Range, TextEdit } from './model';
import { plantumlSupport } from './pumlLang';

/** CodeMirror's `insertTab` with the indent unit instead of a tab character: Tab inserts it at
 *  the cursor, or indents the selected lines. Not `indentWithTab`, which indents the whole line. */
const insertIndent: Command = (view) => {
  if (view.state.readOnly) return false;
  if (view.state.selection.ranges.some((r) => !r.empty)) return indentMore(view);
  view.dispatch({ ...view.state.replaceSelection(view.state.facet(indentUnit)), scrollIntoView: true, userEvent: 'input' });
  return true;
};

export interface EditorHandle {
  getText(): string;
  /** Applies edit batches as one undoable transaction; each batch is relative to the text after
   *  the previous batches. Its own undo step, unless it is a `nudge` (a move by arrow keys, given
   *  as a key naming the boxes moved) that goes on from the previous edit, a nudge of the same
   *  boxes: the history joins a burst of those. */
  applyEdits(batches: TextEdit[][], nudge?: string): void;
  select(range: Range): void;
  focus(): void;
  /** Shows diagnostics of the current text inline; they follow later edits until replaced. */
  setDiagnostics(diagnostics: Diagnostic[]): void;
  undo(): void;
  redo(): void;
  /** Undoes the last step when that brings the text back to `before`, reporting the change to
   *  `onUndoLast` only: the caller applies its replacement edits right after. Otherwise leaves the
   *  text as it is and returns false. */
  undoLast(before: string): boolean;
  /** Undoes the last step when that brings the text back to `before`, as undoLast, and keeps it
   *  out of the redo history: the step before it is undone and made again as a new step.
   *  Reported to `onChange` as one change from the history. */
  dropLast(before: string): boolean;
}

interface Props {
  ref: Ref<EditorHandle>;
  initial: string;
  /** After every change to the text, with what changed (to map positions through it), and
   *  whether it is an undo or redo. */
  onChange(text: string, changes: ChangeDesc, fromHistory: boolean): void;
  /** What `undoLast` took back, which `onChange` does not hear of: positions follow it too. */
  onUndoLast?(changes: ChangeDesc): void;
  /** Cursor moved by the user (not by `select`). Offset in UTF-16 code units. */
  onCursor?(offset: number): void;
  /** Whether undo / redo are possible, after every change. */
  onHistory?(canUndo: boolean, canRedo: boolean): void;
  /** Typing, undo and redo do nothing; the text can still be read, selected and copied. */
  readOnly?: boolean;
}

const readOnlyState = new Compartment();

// Colours from the theme tokens in styles.css, so the editor follows light and dark.
const tokens = EditorView.theme({
  '&': { color: 'var(--text-primary)', backgroundColor: 'var(--bg-chrome)' },
  '.cm-content': { caretColor: 'var(--accent)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--accent-ring)',
  },
  '.cm-activeLine': { backgroundColor: 'color-mix(in srgb, var(--surface-hover) 60%, transparent)' },
  '.cm-gutters': { backgroundColor: 'var(--bg-chrome)', color: 'var(--text-tertiary)', borderRight: '1px solid var(--border-subtle)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--surface-hover)', color: 'var(--text-secondary)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-sunken)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-soft-strong)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--accent-soft-strong)', outline: '1px solid var(--accent-ring)' },
  '&.cm-focused .cm-nonmatchingBracket': { backgroundColor: 'var(--danger-soft)' },
  '.cm-searchMatch': { backgroundColor: 'var(--warning-soft)', outline: '1px solid var(--warning-border)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--accent-soft-strong)' },
  '.cm-panels': { backgroundColor: 'var(--surface-sunken)', color: 'var(--text-primary)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border-subtle)' },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--border-subtle)' },
  '.cm-textfield': { backgroundColor: 'var(--bg-chrome)', color: 'var(--text-primary)', border: '1px solid var(--border-node)' },
  '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)', border: '1px solid var(--border-node)' },
  '.cm-tooltip': { backgroundColor: 'var(--surface-elevated)', color: 'var(--text-primary)', border: '1px solid var(--border-node)' },
  '.cm-tooltip-autocomplete ul li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--on-accent)' },
});

// Marks selections made by the canvas so they are not echoed back through onCursor.
const CANVAS_SELECT = 'select.canvas';

/** User event of a canvas move by arrow keys. The history joins an `input.type` event to the
 *  previous one when it touches the same text within its group delay (500 ms), so a burst of
 *  presses on the same boxes is one undo step. */
const NUDGE = 'input.type.nudge';

export function Editor({ ref, initial, onChange, onUndoLast, onCursor, onHistory, readOnly = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  /** Set while `undoLast` and `dropLast` probe the history: those changes are not reported, the
   *  last one kept. */
  const quiet = useRef(false);
  const probed = useRef<ChangeSet | null>(null);
  const onUndoLastRef = useRef(onUndoLast);
  onUndoLastRef.current = onUndoLast;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;
  const onHistoryRef = useRef(onHistory);
  onHistoryRef.current = onHistory;
  /** The boxes the last edit moved by arrow keys; null after any other edit. */
  const lastNudge = useRef<string | null>(null);

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        basicSetup,
        indentUnit.of('    '),
        keymap.of([{ key: 'Tab', run: insertIndent, shift: indentLess }]),
        tokens,
        plantumlSupport,
        lintGutter(),
        readOnlyState.of([]),
        EditorView.updateListener.of((u) => {
          if (quiet.current) {
            if (u.docChanged) probed.current = u.changes;
            return;
          }
          if (u.docChanged) {
            if (!u.transactions.some((tr) => tr.isUserEvent(NUDGE))) lastNudge.current = null;
            const fromHistory = u.transactions.some((tr) => tr.isUserEvent('undo') || tr.isUserEvent('redo'));
            onChangeRef.current(u.state.doc.toString(), u.changes, fromHistory);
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

  useEffect(() => {
    view.current!.dispatch({ effects: readOnlyState.reconfigure(readOnly ? EditorState.readOnly.of(true) : []) });
  }, [readOnly]);

  /** Runs `f` without reporting the changes it makes; `probed` holds the last one. */
  const silent = <T,>(f: () => T): T => {
    quiet.current = true;
    probed.current = null;
    try {
      return f();
    } finally {
      quiet.current = false;
    }
  };
  /** Undoes the last step when that brings the text back to `before`, unreported: what it changed,
   *  else null (and the text as it was). */
  const undoTo = (v: EditorView, before: string) => silent(() => {
    if (!undo(v)) return null;
    if (v.state.doc.toString() === before) return probed.current;
    redo(v); // the last step was not the one that left `before`
    return null;
  });

  useImperativeHandle(ref, () => ({
    getText: () => view.current!.state.doc.toString(),
    applyEdits: (batches, nudge) => {
      const v = view.current!;
      let changes: ChangeSet | null = null;
      let length = v.state.doc.length;
      for (const edits of batches) {
        if (!edits.length) continue;
        const next = ChangeSet.of(edits.map((e) => ({ from: e.start, to: e.end, insert: e.insert })), length);
        changes = changes ? changes.compose(next) : next;
        length = next.newLength;
      }
      if (!changes) return;
      // Other canvas edits are never joined, neither to the previous step nor by the next.
      const goesOn = nudge !== undefined && nudge === lastNudge.current;
      const isolate = goesOn ? [] : isolateHistory.of(nudge === undefined ? 'full' : 'before');
      v.dispatch({ changes, userEvent: nudge === undefined ? 'input.canvas' : NUDGE, annotations: isolate });
      lastNudge.current = nudge ?? null;
    },
    setDiagnostics: (diagnostics) => {
      const v = view.current!;
      const len = v.state.doc.length;
      v.dispatch(setDiagnostics(v.state, diagnostics.map((d) => ({
        from: Math.min(d.range.start, len), to: Math.min(d.range.end, len), severity: d.severity, message: d.message,
      }))));
    },
    focus: () => view.current!.focus(),
    undo: () => undo(view.current!),
    redo: () => redo(view.current!),
    undoLast: (before) => {
      const changes = undoTo(view.current!, before);
      if (changes) onUndoLastRef.current?.(changes);
      return !!changes;
    },
    dropLast: (before) => {
      const v = view.current!, dropped = undoTo(v, before);
      if (!dropped) return false;
      // A new step empties the redo history: the one before, undone and made again.
      const doc = v.state.doc, back = silent(() => (undo(v) ? probed.current : null));
      if (back) silent(() => v.dispatch({ changes: back.invert(doc), userEvent: 'input.canvas', annotations: isolateHistory.of('full') }));
      lastNudge.current = null;
      onChangeRef.current(v.state.doc.toString(), dropped, true);
      onHistoryRef.current?.(undoDepth(v.state) > 0, redoDepth(v.state) > 0);
      return true;
    },
    select: ({ start, end }) => {
      const len = view.current!.state.doc.length;
      const from = Math.min(start, len), to = Math.min(end, len);
      view.current!.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }), userEvent: CANVAS_SELECT });
    },
  }), []);

  return <div className="editor" ref={host} />;
}

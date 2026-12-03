import { useEffect, useImperativeHandle, useRef, type Ref } from 'react';
import { EditorView, basicSetup } from 'codemirror';
import type { Range, TextEdit } from './model';

export interface EditorHandle {
  getText(): string;
  applyEdits(edits: TextEdit[]): void;
  select(range: Range): void;
}

interface Props {
  ref: Ref<EditorHandle>;
  initial: string;
  onChange(text: string): void;
}

export function Editor({ ref, initial, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      doc: initial,
      extensions: [
        basicSetup,
        EditorView.updateListener.of((u) => {
          if (u.docChanged) onChangeRef.current(u.state.doc.toString());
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
    // All edits are relative to the current document, so they go in one transaction.
    applyEdits: (edits) => {
      if (edits.length) view.current!.dispatch({ changes: edits.map((e) => ({ from: e.start, to: e.end, insert: e.insert })) });
    },
    select: ({ start, end }) => {
      const len = view.current!.state.doc.length;
      const from = Math.min(start, len), to = Math.min(end, len);
      view.current!.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
    },
  }), []);

  return <div className="editor" ref={host} />;
}

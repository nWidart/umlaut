// PlantUML syntax highlighting for the source editor, completion of names, and dimming of the
// app's layout comments.
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language';
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import { classHighlighter, tags as t } from '@lezer/highlight';
import { NAME_CHAR } from './library';
import { completions, loadCore } from './core';
import type { ElementKind } from './model';

const KEYWORDS = new Set([
  'package', 'namespace', 'class', 'abstract', 'interface', 'enum', 'annotation', 'entity', 'record',
  'exception', 'struct', 'protocol', 'metaclass', 'stereotype', 'circle', 'diamond', 'note', 'end',
  'extends', 'implements', 'as', 'of', 'left', 'right', 'top', 'bottom',
]);

// Optional head, a dashed or dotted body with an optional [style] and direction, optional head:
// `<|--`, `..|>`, `*-`, `o--`, `-left->`, `.[#red]up.|>`, `-[hidden]-`.
const ARROW = /^(?:<\||<|\*|o|#|x|\}|\+|\^)?(?:-+|\.+)(?:\[[^\]\n]*\])?(?:(?:left|right|up|down|le|ri|do|l|r|u|d)?(?:-+|\.+))?(?:\|>|>|\*|o|#|x|\{|\+|\^)?/;

interface State { blockComment: boolean }

/** Skips a balanced `<...>` (generics may nest: `Future<List<Manifest>>`). */
function eatGenerics(stream: StringStream): boolean {
  const start = stream.pos;
  let depth = 0;
  do {
    const ch = stream.next();
    if (ch === '<') depth++;
    else if (ch === '>') depth--;
    else if (ch === undefined) break;
  } while (depth > 0);
  if (depth === 0) return true;
  stream.pos = start;
  return false;
}

const plantuml = StreamLanguage.define<State>({
  name: 'plantuml',
  startState: () => ({ blockComment: false }),
  copyState: (s) => ({ ...s }),
  token(stream, state) {
    if (state.blockComment) {
      if (stream.skipTo("'/")) {
        stream.pos += 2;
        state.blockComment = false;
      } else stream.skipToEnd();
      return 'blockComment';
    }
    if (stream.eatSpace()) return null;
    const first = stream.string.slice(0, stream.pos).trim() === '';
    if (stream.match("/'")) {
      state.blockComment = true;
      return 'blockComment';
    }
    if (first && stream.peek() === "'") {
      stream.skipToEnd();
      return 'lineComment';
    }
    if (first && stream.match(/^@(?:start|end)\w*/)) return 'meta';
    if (first && stream.match(/^[+\-#~](?=[\w{"])/)) return 'modifier';
    if (stream.match(/^"[^"\n]*"?/)) return 'string';
    if (stream.match(/^<<[^>\n]*>>/)) return 'annotation';
    // `<` straight after a name opens generics: `CrateRepository<Crate>`.
    if (stream.peek() === '<' && /\w/.test(stream.string.charAt(stream.pos - 1)) && eatGenerics(stream)) return 'typeName';
    const arrow = stream.match(ARROW, false) as RegExpMatchArray | null;
    if (arrow && arrow[0].length > 1) {
      stream.pos += arrow[0].length;
      return 'operator';
    }
    if (stream.eatWhile(NAME_CHAR)) return KEYWORDS.has(stream.current()) ? 'keyword' : null;
    if (stream.eat(/[{}]/)) return 'brace';
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "'", block: { open: "/'", close: "'/" } } },
});

// Colours come from CSS variables (defaults for light and dark are in styles.css).
const pumlHighlight = HighlightStyle.define([
  { tag: t.meta, color: 'var(--syntax-meta, #9333ea)', fontWeight: '600' },
  { tag: t.keyword, color: 'var(--syntax-keyword, #7c3aed)' },
  { tag: t.modifier, color: 'var(--syntax-modifier, #c2410c)' },
  { tag: t.operator, color: 'var(--syntax-operator, #0e7490)' },
  { tag: t.annotation, color: 'var(--syntax-stereotype, #be185d)' },
  { tag: t.typeName, color: 'var(--syntax-type, #2563eb)' },
  { tag: t.string, color: 'var(--syntax-string, #15803d)' },
  { tag: [t.lineComment, t.blockComment], color: 'var(--syntax-comment, #6b7280)', fontStyle: 'italic' },
  { tag: t.brace, color: 'var(--syntax-brace, #64748b)' },
]);

/** Completion icons (CodeMirror option types) by element kind; else a class. */
const ICONS: Partial<Record<ElementKind, string>> = { interface: 'interface', enum: 'enum', note: 'text' };
/** A name being typed, which may be qualified: `shop.Ord`. */
const WORD = new RegExp(`(?:${NAME_CHAR.source}|\\.)*`);
const WHOLE_WORD = new RegExp(`^${WORD.source}$`);

/** Offers the elements or participants a reference being typed can name, written as they resolve
 *  from there (the core decides where a reference goes and how to write each name). */
async function completeNames(context: CompletionContext): Promise<CompletionResult | null> {
  const word = context.matchBefore(WORD);
  if (!word || (word.from === word.to && !context.explicit)) return null;
  await loadCore();
  const options: Completion[] = completions(context.state.doc.toString(), word.from, context.pos).map((c) => ({
    label: c.text,
    detail: c.detail ?? undefined,
    type: 'participant' in c.kind ? 'variable' : (ICONS[c.kind.element] ?? 'class'),
  }));
  // The names are the same for every word typed at this place.
  return options.length ? { from: word.from, options, validFor: WHOLE_WORD } : null;
}

/** `' @pos <id> x y` lines the app writes to remember the layout. */
const POS_LINE = /^\s*'\s*@pos\b/;
const posLine = Decoration.line({ class: 'cm-pos-line' });

function posLines(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to;) {
      const line = view.state.doc.lineAt(pos);
      if (POS_LINE.test(line.text)) builder.add(line.from, line.from, posLine);
      pos = line.to + 1;
    }
  }
  return builder.finish();
}

const dimPosLines = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = posLines(view); }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged) this.decorations = posLines(u.view); }
  },
  { decorations: (v) => v.decorations },
);

/** PlantUML language, its name completion, its colours (plus stable `tok-*` classes) and dimmed
 *  layout comments. */
export const plantumlSupport = [plantuml, plantuml.data.of({ autocomplete: completeNames }), syntaxHighlighting(pumlHighlight), syntaxHighlighting(classHighlighter), dimPosLines];

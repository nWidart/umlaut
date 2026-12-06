// Two sequence diagrams as one, for drawing what changed between them: the participants and the
// rows of both sides, in the order of their diff (core.ts `diff`), so that a removed row is drawn
// where it was and nothing around it moves. The result is an ordinary SequenceModel, laid out
// and drawn as any other (seqLayout.ts, SeqDrawing.tsx), with a mark per row and participant.
import { participantLines, rowLine, sectionLine, type ChangeLine, type ChangeTarget } from './changes';
import type { DiffStatus, Participant, RowDiff, SeqEnd, SeqItem, SeqNote, SequenceDiff, SequenceModel } from './model';
import type { SeqLayout } from './seqLayout';

export interface ChangeMark {
  status: DiffStatus;
  /** What changed, in words: none for an unchanged thing. */
  lines: ChangeLine[];
}

/** A row's mark. A message whose label changed carries its old label first, `oldLines` lines,
 *  then its new one: the layout makes room for both. A group has one mark per section, the first
 *  (its head line) being the group's. */
export interface RowMark extends ChangeMark {
  oldLines?: number;
  sections?: ChangeMark[];
}

/** By row key and participant id of the merged model. */
export interface SeqMarks {
  rows: Map<string, RowMark>;
  participants: Map<string, ChangeMark>;
}

/** The lines PlantUML breaks a label into (as seqLayout.ts reads it). */
const lineCount = (text: string) => text.split(/\\n|\n/).length;

/** `before` and `after` as one model, following `diff` (theirs). Rows and participants taken from
 *  the after side keep its ids; those only the before side has are renamed to the after side's
 *  ids. Item keys are prefixed by their side (`a:`, `b:`), which keeps them apart. */
export function mergeSequence(before: SequenceModel, after: SequenceModel, diff: SequenceDiff): { model: SequenceModel; marks: SeqMarks } {
  const marks: SeqMarks = { rows: new Map(), participants: new Map() };
  /** Before ids and keys to merged ones. */
  const ids = new Map<string, string>();
  const keys = new Map<string, string>();
  for (const d of diff.participants) if (d.before !== null) ids.set(d.before, d.after ?? d.before);
  const id = (side: 'a' | 'b', x: string) => (side === 'a' ? x : ids.get(x) ?? x);
  const end = (side: 'a' | 'b', e: SeqEnd): SeqEnd => ('id' in e ? { id: id(side, e.id) } : e);
  const note = (side: 'a' | 'b', n: SeqNote): SeqNote => ({ ...n, key: `${side}:${n.key}`, over: n.over.map((x) => id(side, x)) });

  /** One item of a side, its key and the participants it names made those of the merged model.
   *  A group's sections are merged by the caller. */
  const take = (side: 'a' | 'b', it: SeqItem): SeqItem => {
    const key = `${side}:${it.key}`;
    switch (it.type) {
      case 'message': return { ...it, key, from: end(side, it.from), to: end(side, it.to), notes: it.notes.map((n) => note(side, n)) };
      case 'note': return { ...note(side, it), type: 'note' };
      case 'ref': return { ...it, key, over: it.over.map((x) => id(side, x)) };
      case 'lifecycle': return { ...it, key, id: id(side, it.id) };
      default: return { ...it, key };
    }
  };

  const merge = (rows: RowDiff[], b: SeqItem[], a: SeqItem[]): SeqItem[] => rows.map((r) => {
    const x = r.before === null ? undefined : b[r.before];
    const y = r.after === null ? undefined : a[r.after];
    const item = y ? take('a', y) : take('b', x!);
    if (x) keys.set(x.key, item.key);
    const mark: RowMark = { status: r.status, lines: [rowLine(r)].filter((l) => l !== null) };
    const label = r.changes.find((c) => c.field === 'label');
    if (item.type === 'message' && label?.before) {
      // A cleared label keeps an empty line for the message's number.
      const now = label.after ?? (item.number ? '' : null);
      item.label = now === null ? label.before : `${label.before}\n${now}`;
      mark.oldLines = lineCount(label.before);
    }
    if (item.type === 'group' && r.sections) {
      const groupOf = (i: SeqItem | undefined) => (i?.type === 'group' ? i : undefined);
      const bg = groupOf(x), ag = groupOf(y);
      mark.sections = r.sections.map((s, k) => (k ? { status: s.status, lines: [sectionLine(s)].filter((l) => l !== null) } : mark));
      item.sections = r.sections.map((s) => {
        const bs = s.before === null ? undefined : bg?.sections[s.before];
        const as = s.after === null ? undefined : ag?.sections[s.after];
        return { ...(as ?? bs)!, items: merge(s.rows, bs?.items ?? [], as?.items ?? []) };
      });
    }
    marks.rows.set(item.key, mark);
    return item;
  });
  const items = merge(diff.rows, before.items, after.items);

  const participants = diff.participants.map((d): Participant => {
    const a = after.participants.find((p) => p.id === d.after);
    const b = before.participants.find((p) => p.id === d.before);
    const p: Participant = a
      ? { ...a, created: a.created && `a:${a.created}`, destroyed: a.destroyed && `a:${a.destroyed}` }
      : { ...b!, box: null, created: (b!.created && keys.get(b!.created)) ?? null, destroyed: (b!.destroyed && keys.get(b!.destroyed)) ?? null };
    marks.participants.set(p.id, { status: d.status, lines: participantLines(d) });
    return p;
  });

  return {
    model: {
      ...after,
      participants,
      items,
      // The after side's bars: a removed row's are not drawn.
      activations: after.activations.map((v) => ({ ...v, from: `a:${v.from}`, to: v.to && `a:${v.to}` })),
    },
    marks,
  };
}

/** The ids the drawing gives a changed participant, row and `else` line (SeqDrawing.tsx). */
export const changeId = {
  participant: (id: string) => `p:${id}`,
  row: (key: string) => `r:${key}`,
  section: (key: string, k: number) => `s:${key}:${k}`,
};

/** The marked changes in drawing order: the participants left to right, then the rows (and the
 *  `else` lines of a group) top to bottom. */
export function changesOf(layout: SeqLayout, marks: SeqMarks): ChangeTarget[] {
  const out: ChangeTarget[] = [];
  const add = (id: string, m: ChangeMark | undefined) => {
    if (m && m.status !== 'unchanged') out.push({ id, lines: m.lines });
  };
  for (const c of layout.columns) add(changeId.participant(c.p.id), marks.participants.get(c.p.id));
  for (const r of layout.rows) {
    const m = marks.rows.get(r.key);
    add(changeId.row(r.key), m);
    if (r.type === 'group') r.sections.forEach((_, i) => add(changeId.section(r.key, i + 1), m?.sections?.[i + 1]));
  }
  return out;
}

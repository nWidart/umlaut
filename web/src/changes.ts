// The words for a diff (core.ts `diff`): a short summary, and one line per change. Every place that
// shows what changed between two versions says it with these.
import type { Diff, DiffEntry, DiffStatus, DiffSummary, ElementDiff, ElementKind, FieldChange, MemberDiff, ParticipantDiff, RelationDiff, RowDiff, SectionDiff, SeqItem } from './model';

export type Glyph = '+' | '−' | '~';

/** The class that colours a change by its glyph: `change-added`… */
export const GLYPH_CLASS: Record<Glyph, string> = { '+': 'added', '−': 'removed', '~': 'changed' };

export interface ChangeLine {
  glyph: Glyph;
  text: string;
}

/** How a thing drawn on a comparison changed, and that in words: none for an unchanged thing. */
export interface ChangeMark {
  status: DiffStatus;
  lines: ChangeLine[];
}

/** A change drawn on a comparison, by the id its shape carries there (`data-change-id`), with
 *  what it is in words. */
export interface ChangeTarget {
  id: string;
  lines: ChangeLine[];
}

/** `2 added, 1 changed, 1 removed`; `Layout only` when only saved positions moved. */
export function summarize({ added, changed, removed, moved }: DiffSummary): string {
  const parts = [[added, 'added'], [changed, 'changed'], [removed, 'removed'], [moved, 'moved']] as const;
  const said = parts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  if (!said.length) return 'No changes';
  if (said.length === 1 && moved) return 'Layout only';
  return said.join(', ');
}

/** One line per change, in the order the diagram reads. */
export function describe(diff: Diff): ChangeLine[] {
  switch (diff.diagram) {
    case 'kind_changed':
      return [{ glyph: '~', text: `Changed the diagram from a ${diff.before} diagram to a ${diff.after} diagram` }];
    case 'class':
      return [...diff.elements.flatMap(elementLines), ...diff.relations.map(relationLine), ...diff.packages.map(packageLine)];
    case 'sequence': {
      const out = diff.participants.flatMap(participantLines);
      rowLines(diff.rows, out);
      return out;
    }
  }
}

/** What changed about one element of a class diagram, its members included. */
export function elementLines(e: ElementDiff): ChangeLine[] {
  const out: ChangeLine[] = [];
  if (e.status !== 'changed') out.push(line(e, `${kindName(e.kind)} ${e.name}`));
  for (const c of e.changes) out.push({ glyph: '~', text: elementChange(e.name, e.kind, c) });
  for (const m of e.members) if (m.status !== 'unchanged') out.push(memberLine(e.name, m));
  return out;
}

/** What changed about one member of element `name`. */
export function memberLine(name: string, m: MemberDiff): ChangeLine {
  const moved = m.changes.some((c) => c.field === 'order');
  const text = m.status === 'changed' && !moved ? `changed member ${m.changes[0].before} to ${m.text}` : `${verb(m.status)} member ${m.text}`;
  return { glyph: glyph(m.status), text: `${name}: ${text}${moved ? ' in the order' : ''}` };
}

export const relationLine = (r: RelationDiff): ChangeLine => line(r, `relation ${r.text}`, r.changes);

export const packageLine = (p: DiffEntry<string>): ChangeLine => line(p, `package ${(p.after ?? p.before)!}`);

/** What changed about one participant of a sequence diagram: nothing for an unchanged one. */
export function participantLines(p: ParticipantDiff): ChangeLine[] {
  const what = `${p.kind} ${p.name}`;
  if (p.status !== 'changed') return p.status === 'unchanged' ? [] : [line(p, what)];
  return p.changes.map((c) => ({
    glyph: '~',
    text: c.field === 'label' ? `Renamed ${c.before} to ${c.after}`
      : c.field === 'id' ? `${p.name}: changed alias ${c.before} to ${c.after}`
      : c.field === 'order' ? `Moved ${what} in the order`
      : `${p.name}: ${fieldChange(c)}`,
  }));
}

/** What changed about one row of a sequence diagram's body (not the rows inside it); null when
 *  it is unchanged. */
export function rowLine(r: RowDiff): ChangeLine | null {
  if (r.status === 'unchanged') return null;
  const statement = r.changes.find((c) => c.field === 'statement');
  return statement
    ? { glyph: '~', text: `Changed ${ROW_NAME[r.type]}${statement.before} to ${statement.after}` }
    : line(r, `${ROW_NAME[r.type]}${r.text}`, r.changes);
}

function rowLines(rows: RowDiff[], out: ChangeLine[]) {
  for (const r of rows) {
    const own = rowLine(r);
    if (own) out.push(own);
    r.sections?.forEach((s, k) => {
      if (k > 0 && s.status !== r.status) {
        const own = sectionLine(s);
        if (own) out.push(own);
      }
      rowLines(s.rows, out);
    });
  }
}

/** What changed about a group's section (its `else` line, not the rows in it); null when it is
 *  unchanged. */
export const sectionLine = (s: SectionDiff): ChangeLine | null =>
  s.status === 'unchanged' ? null : line(s, `branch ${s.text}`, s.changes);

/** What a row's text starts with: a group's, a note's and a ref's already say what they are. */
const ROW_NAME: Record<SeqItem['type'], string> = {
  message: 'message ', note: '', group: '', divider: 'divider ', delay: 'delay ', space: 'space ', ref: '', lifecycle: '', raw: 'statement ',
};

/** `Added class Order`; a changed thing with its changes in brackets; `Moved … on the canvas`. */
function line(e: DiffEntry<unknown>, what: string, changes: FieldChange[] = []): ChangeLine {
  const detail = changes.length ? ` (${changes.map(fieldChange).join('; ')})` : '';
  const tail = e.status === 'moved' ? ' on the canvas' : detail;
  return { glyph: glyph(e.status), text: `${capital(verb(e.status))} ${what}${tail}` };
}

function elementChange(name: string, kind: ElementKind, c: FieldChange): string {
  switch (c.field) {
    case 'name': return `Renamed ${c.before} to ${c.after}`;
    case 'package': return `Moved ${kindName(kind)} ${name} from ${place(c.before)} to ${place(c.after)}`;
    case 'text': return `Changed ${kindName(kind)} text from “${c.before}” to “${c.after}”`;
    default: return `${name}: ${fieldChange(c)}`;
  }
}

const place = (pkg: string | null) => (pkg ? `package ${pkg}` : 'the top level');

const FIELD_NAMES: Record<string, string> = {
  generics: 'type parameters', fromCard: 'cardinality at the start', toCard: 'cardinality at the end', box: 'box', color: 'colour',
};

/** `kind class → entity`, `label none → reads`. */
function fieldChange({ field, before, after }: FieldChange): string {
  const value = (v: string | null) => (v === null ? 'none' : v.replaceAll('_', ' '));
  return `${FIELD_NAMES[field] ?? field} ${value(before)} → ${value(after)}`;
}

const kindName = (kind: ElementKind) => kind.replace('_', ' ');

const verb = (status: DiffEntry<unknown>['status']) =>
  ({ added: 'added', removed: 'removed', changed: 'changed', moved: 'moved', unchanged: 'kept' })[status];

const glyph = (status: DiffEntry<unknown>['status']): Glyph => (status === 'added' ? '+' : status === 'removed' ? '−' : '~');

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

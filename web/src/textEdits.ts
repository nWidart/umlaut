import type { TextEdit } from './model';

/** Applies sorted, non-overlapping edits (UTF-16 offsets). */
export function applyEdits(text: string, edits: TextEdit[]): string {
  let out = '';
  let at = 0;
  for (const e of edits) {
    out += text.slice(at, e.start) + e.insert;
    at = e.end;
  }
  return out + text.slice(at);
}

/** Where `pos` ends up after `edits` (sorted, on the same text); a position inside a replaced
 *  range moves to the start of the replacement. Text inserted at `pos` goes after it, or before
 *  it with `pushed`: the start of a statement that lines are inserted above. */
export function mapOffset(edits: TextEdit[], pos: number, pushed = false): number {
  let shift = 0;
  for (const e of edits) {
    if (e.end <= pos && (pushed || e.start < pos)) shift += e.insert.length - (e.end - e.start);
    else if (e.start < pos) return e.start + shift;
  }
  return pos + shift;
}

export type Step = (text: string) => TextEdit[];

/** Runs core commands one after another, each on the result of the previous one. */
export function sequence(text: string, steps: Step[]): { batches: TextEdit[][]; text: string } {
  const batches: TextEdit[][] = [];
  for (const step of steps) {
    const edits = step(text);
    batches.push(edits);
    text = applyEdits(text, edits);
  }
  return { batches, text };
}

/** A step from a command that gives more than its edits: `got` hears the result each time the
 *  step runs. */
const hearing = <R extends { edits: TextEdit[] }>(command: (text: string) => R, got: (result: R) => void): Step => (text) => {
  const r = command(text);
  got(r);
  return r.edits;
};

/** A step from a command that also gives the id of what it made or renamed. */
export const withId = (command: (text: string) => { edits: TextEdit[]; id: string }, got: (id: string) => void): Step =>
  hearing(command, (r) => got(r.id));

/** A step from a command that also says where what it made or changed starts in the edited text. */
export const withAt = (command: (text: string) => { edits: TextEdit[]; at: number }, got: (at: number) => void): Step =>
  hearing(command, (r) => got(r.at));

/** One edit turning `from` into `to`: the part between their common prefix and suffix, so a
 *  whole-text replacement keeps the cursor and touches only what changed. */
export function diffEdit(from: string, to: string): TextEdit {
  const max = Math.min(from.length, to.length);
  let start = 0;
  while (start < max && from[start] === to[start]) start++;
  let end = 0;
  while (end < max - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { start, end: from.length - end, insert: to.slice(start, to.length - end) };
}

/** Where `pos` ends up after `batches` applied one after another (see sequence). */
export const mapThrough = (batches: TextEdit[][], pos: number) => batches.reduce((p, b) => mapOffset(b, p), pos);

/** The message of a caught error. */
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A core refusal as shown next to the control that asked for it: without its "not possible:" lead. */
export const reason = (message: string) => message.replace(/^not possible:\s*/, '');

/** Why the core would refuse `steps` on `text` (see reason), or null when they apply. A dry run:
 *  nothing is written. */
export function refusal(text: string, steps: Step[]): string | null {
  try {
    sequence(text, steps);
    return null;
  } catch (e) {
    return reason(errorMessage(e));
  }
}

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
 *  range moves to the start of the replacement. */
export function mapOffset(edits: TextEdit[], pos: number): number {
  let shift = 0;
  for (const e of edits) {
    if (e.end <= pos && e.start < pos) shift += e.insert.length - (e.end - e.start);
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

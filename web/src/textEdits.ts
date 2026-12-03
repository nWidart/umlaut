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

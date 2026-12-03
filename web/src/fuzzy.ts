/** Fuzzy match of `query` (spaces ignored, case-insensitive) as a subsequence of `text`.
 *  Characters at word starts and runs of consecutive characters score higher, so "nwi" ranks
 *  "New interface" above "Show in source". Returns null when `query` is not a subsequence. */
export function fuzzyMatch(query: string, text: string): { score: number; indices: number[] } | null {
  const q = query.replace(/\s+/g, '').toLowerCase();
  if (!q) return { score: 0, indices: [] };
  const t = text.toLowerCase();
  const n = t.length, m = q.length;
  if (m > n) return null;

  const bonus = (j: number) => {
    if (j === 0) return 10;
    const prev = text[j - 1], c = text[j];
    if (/[\s:._\-/(]/.test(prev)) return 8;
    if (prev === prev.toLowerCase() && c !== c.toLowerCase()) return 6; // camelCase
    return 0;
  };

  // best[i][j]: best score with query[i] matched at text[j]; from[i][j]: where query[i-1] matched.
  const NONE = -Infinity;
  const best: number[][] = [];
  const from: number[][] = [];
  for (let i = 0; i < m; i++) {
    const row = new Array<number>(n).fill(NONE);
    const back = new Array<number>(n).fill(-1);
    let prefixBest = NONE, prefixAt = -1; // best of the previous row strictly before j - 1
    for (let j = i; j < n; j++) {
      if (i > 0 && j >= 2 && best[i - 1][j - 2] > prefixBest) {
        prefixBest = best[i - 1][j - 2];
        prefixAt = j - 2;
      }
      if (t[j] !== q[i]) continue;
      const base = 1 + bonus(j);
      if (i === 0) {
        row[j] = base - j * 0.05; // earlier first matches win ties
        continue;
      }
      const consecutive = best[i - 1][j - 1] + base + 5;
      const gapped = prefixBest + base - 1;
      if (consecutive >= gapped && consecutive > NONE) {
        row[j] = consecutive;
        back[j] = j - 1;
      } else if (gapped > NONE) {
        row[j] = gapped;
        back[j] = prefixAt;
      }
    }
    best.push(row);
    from.push(back);
  }

  let end = -1;
  for (let j = 0; j < n; j++) if (best[m - 1][j] > NONE && (end < 0 || best[m - 1][j] > best[m - 1][end])) end = j;
  if (end < 0) return null;
  const indices: number[] = [];
  for (let i = m - 1, j = end; i >= 0; j = from[i][j], i--) indices.push(j);
  return { score: best[m - 1][end], indices: indices.reverse() };
}

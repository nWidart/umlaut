// Layout of a sequence diagram: where every participant, message, note and frame is drawn. It is
// a function of the model alone (text widths measured in the bundled fonts), so the canvas, the
// export and the library's miniature draw the same picture. Participants are columns, spaced so
// that every label between two of them fits; the body's items are rows, top to bottom.
import { FONTS, GAP, ICON, LINE_H, NOTE_BAR, TITLE_PAD, stereoText, textWidth, type Rect } from './geometry';
import { flatItems } from './anchors';
import type { Group, GroupKind, Message, Participant, ParticipantBox, Range, SeqEnd, SeqItem, SeqNote, SequenceModel, Slot } from './model';

export const SEQ_FONTS = {
  name: FONTS.title,
  small: FONTS.stereo,
  /** A frame's conditions: `[payment accepted]`. */
  condition: FONTS.note,
  text: FONTS.note,
  number: '600 12px "Inter Variable"',
  tab: FONTS.tab,
  raw: FONTS.label,
  title: '600 15px "Inter Variable"',
};

/** Space around the drawing. */
const PAD = 24;
/** A participant's box: sized like a class's title row (geometry.ts). */
export const HEAD = { pad: TITLE_PAD, min: 84, height: 36, icon: ICON, gap: GAP, stereo: 13 };
/** Between the head boxes of two neighbours. */
const COL_GAP = 28;
/** One line of a message label, and of a note. */
export const LINE = 16;
export const NOTE_LINE = LINE_H;
/** Each side of a message label, between its ends. */
const MSG_PAD = 12;
/** An activation bar's width, and how far a nested bar is shifted to the right. */
export const BAR = 8;
const BAR_STEP = 4;
/** A message to self: how far its loop goes right, and down. */
export const SELF = { width: 28, height: 18 };
/** How far a message to self reaches right of its lifeline, its label included. */
const selfReach = (label: number) => SELF.width + 8 + label;
/** An arrow that stops near its participant (`?->`) is at least this long. */
const SHORT = 44;
/** Between a note and the lifeline or arrow end it is beside; how far a note over participants goes past them. */
const NOTE_GAP = 10;
const NOTE_OVER = 18;
export const NOTE_PAD = { x: 10, y: 6, bar: NOTE_BAR };
/** A frame: `foot` is under its last statement, so that the gap that ends its last section and
 *  the gap below the frame are far enough apart to point at. */
export const GROUP = { pad: 12, head: 26, section: 24, margin: 5, foot: 10, empty: 30 };
const BOX_TITLE = 24;
/** The diagram's title, over the participants' strip. */
export const TITLE_HEIGHT = 34;
/** Around a frame's tab and the label beside it. */
const HEAD_SLACK = 52;

export interface SeqColumn {
  p: Participant;
  /** The lifeline's x. */
  x: number;
  /** The label's lines, and the box around them. A created participant's box is in the body. */
  lines: string[];
  head: Rect;
  created: boolean;
  /** Where the lifeline ends; `destroyed` when an item ends it there. */
  bottom: number;
  destroyed: boolean;
}

export interface NoteBox {
  note: SeqNote;
  rect: Rect;
  lines: string[];
}

interface RowBase {
  key: string;
  range: Range;
  /** The band the row takes, across the whole drawing. */
  y: number;
  height: number;
  /** How many frames it is in. */
  depth: number;
}

export interface MessageRow extends RowBase {
  type: 'message';
  m: Message;
  /** The arrow, from the sender's x to the receiver's, at `lineY`. A message to self leaves at
   *  `x1`, loops to the right and comes back at `x2`, `SELF.height` lower. */
  x1: number;
  x2: number;
  lineY: number;
  self: boolean;
  /** Its lines, drawn from `x` (`start`) or about it (`middle`), `width` wide. */
  label: { lines: string[]; number: string | null; x: number; y: number; width: number; anchor: 'start' | 'middle' };
  notes: NoteBox[];
}

export interface GroupRow extends RowBase {
  type: 'group';
  group: Group;
  frame: Rect;
  /** The tab's text, and the label beside it. */
  tab: string;
  label: string | null;
  /** The `else` lines: their label and the y of their band (`GROUP.section` high). */
  sections: { label: string | null; y: number }[];
  /** The sections that hold nothing (by index, 0 under the head line): the room they keep, from
   *  `y` down `GROUP.empty`. */
  empty: { section: number; y: number }[];
}

export type SeqRow =
  | MessageRow
  | GroupRow
  | (RowBase & { type: 'note'; box: NoteBox })
  | (RowBase & { type: 'divider' | 'delay'; label: string | null })
  | (RowBase & { type: 'space' })
  | (RowBase & { type: 'ref'; rect: Rect; lines: string[] })
  | (RowBase & { type: 'lifecycle'; op: string; x: number })
  | (RowBase & { type: 'raw'; text: string; full: string });

/** A gap between two rows, where a new statement goes: before an item, last in a section of a
 *  frame, or last in the body. Items are named by key. */
export type SlotAt = Slot<string>;

/** `slot` with its statement named by `f`. */
export const mapSlot = <A, B>(slot: Slot<A>, f: (a: A) => B): Slot<B> =>
  'before' in slot ? { before: f(slot.before) } : 'endOf' in slot ? { endOf: f(slot.endOf), section: slot.section } : slot;

export interface SeqSlot {
  y: number;
  at: SlotAt;
  /** The message right above it in its section, if one is. */
  prev: Message | null;
  /** The innermost frame section it is in, as its tab and label read ("alt [paid]"); null at the
   *  top level. */
  scope: string | null;
  /** The key of the frame it is in, the innermost; null at the top level. */
  frame: string | null;
}

export interface SeqLayout {
  /** The drawing spans `x0 .. x0 + width` and `0 .. height`. */
  x0: number;
  width: number;
  height: number;
  /** The strip at the top that holds the title (`TITLE_HEIGHT` high) and the participants' boxes. */
  headerHeight: number;
  title: SequenceModel['title'];
  columns: SeqColumn[];
  /** Participant boxes (`box "Title"`): a band behind their columns, top to bottom. */
  bands: { box: ParticipantBox; x: number; width: number }[];
  rows: SeqRow[];
  /** The gaps between the rows, top to bottom. */
  slots: SeqSlot[];
  /** Activation bars. */
  bars: { x: number; y1: number; y2: number; color: string | null }[];
  /** Vertical spans where time is skipped (`...`): lifelines are dotted there. */
  delays: [number, number][];
}

/** The lines of a text as drawn: PlantUML breaks at a written `\n`. */
const textLines = (text: string) => text.split(/\\n|\n/).map((l) => l.trim());

const widest = (lines: string[], font: string) => Math.max(0, ...lines.map((l) => textWidth(l, font)));

/** `text` cut to fit `max` px, with an ellipsis. */
function fit(text: string, font: string, max: number): string {
  let w = textWidth(text, font);
  if (w <= max) return text;
  let cut = text;
  while (cut.length > 1 && w > max) {
    cut = cut.slice(0, Math.max(1, Math.min(cut.length - 1, Math.floor((cut.length * max) / w))));
    w = textWidth(`${cut}…`, font);
  }
  return `${cut}…`;
}

/** How wide a line of a message label grows before it wraps. */
const WRAP = 240;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Where a word wider than WRAP px may break: after a '/', ',' or '.', and a part still too wide
 *  (a checksum, an ID) between any two of its characters, never inside one. */
const breaks = (word: string, font: string) => word.split(/(?<=[/,.])/).flatMap((part) =>
  (textWidth(part, font) > WRAP ? Array.from(graphemes.segment(part), (g) => g.segment) : [part]));

/** The lines a message label is drawn in: broken where written (`\n`), then each line wrapped to
 *  WRAP px at its spaces, and inside a word still too wide (see `breaks`). Only the drawing wraps:
 *  the text keeps its lines. */
export function labelLines(label: string): string[] {
  const font = SEQ_FONTS.text;
  return textLines(label).flatMap((line) => {
    if (textWidth(line, font) <= WRAP) return [line];
    // Each piece with what joins it to the piece before: the space it was written with, or
    // nothing inside a word.
    const pieces = line.split(' ').flatMap((word, i) =>
      (textWidth(word, font) > WRAP ? breaks(word, font) : [word]).map((text, j) => ({ text, join: i && !j ? ' ' : '' })));
    const lines: string[] = [];
    let now = '', width = 0;
    for (const { text, join } of pieces) {
      // Measured piece by piece: a line's width is near enough the sum of its pieces'.
      const more = textWidth(join + text, font);
      if (now && width + more > WRAP) {
        lines.push(now);
        [now, width] = [text, textWidth(text, font)];
      } else [now, width] = [now + join + text, width + more];
    }
    return [...lines, now];
  });
}

function messageLabel(m: Message) {
  const lines = m.label ? labelLines(m.label) : m.number ? [''] : [];
  const number = m.number ? textWidth(m.number, SEQ_FONTS.number) + (lines[0] ? 5 : 0) : 0;
  // The number may go on any line (a comparison puts it on the new label, under the old one).
  const width = Math.max(0, ...lines.map((l) => textWidth(l, SEQ_FONTS.text))) + number;
  return { lines, width };
}

function noteSize(note: SeqNote) {
  const lines = textLines(note.text);
  return { lines, width: widest(lines, SEQ_FONTS.text) + 2 * NOTE_PAD.x + NOTE_PAD.bar, height: lines.length * NOTE_LINE + 2 * NOTE_PAD.y };
}

/** A frame's tab and the label beside it: `alt` and `[payment accepted]`. A `group` shows its own
 *  label in the tab, and one written in brackets after it beside. */
function groupHead(g: Group): { tab: string; label: string | null; width: number } {
  const written = g.sections[0]?.label ?? null;
  const m = g.kind === 'group' ? written?.match(/^(.*?)\s*\[(.*)\]$/) : null;
  const tab = g.kind !== 'group' ? g.kind : m ? m[1] || 'group' : written ?? 'group';
  const label = g.kind !== 'group' ? written : m ? m[2] : null;
  return { tab, label, width: textWidth(tab, SEQ_FONTS.tab) + textWidth(bracketed(label), SEQ_FONTS.condition) + HEAD_SLACK };
}

const bracketed = (label: string | null) => (label ? `[${label}]` : '');
/** A keyword and the label beside it: "alt [paid]". */
const titled = (keyword: string, label: string | null) => `${keyword}${label ? ` ${bracketed(label)}` : ''}`;

/** A frame section as its tab and label read: "alt [paid]"; `label` instead of the head line's. */
export const groupTitle = (g: Group, label = groupHead(g).label) => titled(groupHead(g).tab, label);
/** Section `section` of group `g` as its line reads: the whole group's title for its head line
 *  (0), else "else [declined]". */
export const sectionTitle = (g: Group, section = 0) => (section ? titled('else', g.sections[section]?.label ?? null) : groupTitle(g));

/** The left edge of a frame's tab pill, its width, and where the label beside it starts. */
export const tabWidth = (tab: string) => textWidth(tab, SEQ_FONTS.tab) + 14;
export const groupLabelX = (r: GroupRow) => r.frame.x + 6 + tabWidth(r.tab) + 8;

/** The item with key `key`. */
export function findItem(items: SeqItem[], key: string): SeqItem | undefined {
  const h = holderOf(items, key);
  return h?.list[h.index];
}

/** The types of the rows across the diagram with a one-line label of their own. */
export type BandType = 'divider' | 'delay';
/** Whether item or row `it` is a divider or a delay. */
export const isBand = <T extends { type: string }>(it: T | null | undefined): it is Extract<T, { type: BandType }> =>
  it?.type === 'divider' || it?.type === 'delay';
/** Whether item or row `it` has a label typed over it on the canvas: a message, a divider, a delay. */
export const hasLabel = <T extends { type: string }>(it: T | null | undefined): it is Extract<T, { type: 'message' | BandType }> =>
  it?.type === 'message' || isBand(it);

/** Whether the item `key` is the title of `model`, drawn over the participants. */
export const isTitle = (model: SequenceModel | null | undefined, key: string | null | undefined) => key != null && key === model?.title?.key;
/** Whether item `it` of `model` is drawn as no row: the title, over the participants, and a plain
 *  `autonumber`, by the numbers. */
export const isHidden = (model: SequenceModel, it: SeqItem) => isTitle(model, it.key) || (it.type === 'raw' && /^autonumber$/i.test(it.text.trim()));
/** The first gap of the body: above its first row drawn, else last in it. */
export function firstGap(model: SequenceModel): SlotAt {
  const first = model.items.find((it) => !isHidden(model, it));
  return first ? { before: first.key } : { end: true };
}

/** The kinds of group the canvas writes, in the order its pickers list them. */
export const GROUP_KINDS: GroupKind[] = ['alt', 'opt', 'loop', 'par', 'break', 'critical', 'group'];
/** The kinds of group whose sections the canvas offers to split with `else`: those that read as
 *  alternatives (PlantUML takes an `else` in any group). */
export const ELSE_KINDS: readonly GroupKind[] = ['alt', 'par', 'critical', 'group'];
/** Whether the canvas offers `+ else` on group `g`: one of ELSE_KINDS, or one with an `else` already. */
export const takesElse = (g: Group) => ELSE_KINDS.includes(g.kind) || g.sections.length > 1;
/** How many rows group `g` (or only its section `section`) holds, those of the groups in it
 *  included. */
export const rowsIn = (g: Group, section?: number): number =>
  (section === undefined ? g.sections : g.sections.slice(section, section + 1))
    .reduce((n, s) => n + s.items.reduce((m, it) => m + 1 + (it.type === 'group' ? rowsIn(it) : 0), 0), 0);

/** The message with key `key`, if that item is one. */
export function messageIn(items: SeqItem[], key: string): Message | null {
  const item = findItem(items, key);
  return item?.type === 'message' ? item : null;
}

/** The note with key `key`: a row of its own, or one on a message (then with that message). */
export function noteIn(items: SeqItem[], key: string): { note: SeqNote; on: Message | null } | null {
  for (const it of items) {
    if (it.type === 'note' && it.key === key) return { note: it, on: null };
    if (it.type === 'message') {
      const note = it.notes.find((n) => n.key === key);
      if (note) return { note, on: it };
    }
    if (it.type === 'group') {
      for (const s of it.sections) {
        const found = noteIn(s.items, key);
        if (found) return found;
      }
    }
  }
  return null;
}

/** The text a click on statement `it` selects in the source: a group's head line, or the `else`
 *  line of its section `section`; any other statement's whole text. */
export const pickedRange = (it: SeqItem | SeqNote, section = 0): Range => ('type' in it && it.type === 'group' ? it.sections[section].headRange : it.range);

/** The section of group `it` whose `else` line holds offset `at`; undefined elsewhere (its head
 *  line too) and for any other statement. */
export function sectionAt(it: SeqItem | SeqNote, at: number): number | undefined {
  if (!('type' in it) || it.type !== 'group') return undefined;
  const i = it.sections.findIndex((s) => s.headRange.start <= at && at <= s.headRange.end);
  return i > 0 ? i : undefined;
}

/** The note on message `item` (an item at offset `at`, see itemAt) that holds `at`. */
export const noteAt = (item: SeqItem | null | undefined, at: number) =>
  item?.type === 'message' ? item.notes.find((n) => n.range.start <= at && at <= n.range.end) : undefined;

/** Whether item `it` itself (not what a frame holds) is about participant `id`. */
export function involves(it: SeqItem, id: string): boolean {
  switch (it.type) {
    case 'message': return [it.from, it.to].some((e) => 'id' in e && e.id === id);
    case 'note': case 'ref': return it.over.includes(id);
    case 'lifecycle': return it.id === id;
    default: return false;
  }
}

/** The key of a message drafted with the keyboard, and the id of the participant drafted with it:
 *  no statement or participant has them (names are trimmed). */
export const DRAFT = ' draft';
export const NEW_PARTICIPANT = ' new';

/** The list that holds item `key` (the body, or a section of a frame), its place in it, and the
 *  gap right under it in that list. */
export function holderOf(items: SeqItem[], key: string, end: SlotAt = { end: true }): { list: SeqItem[]; index: number; below: SlotAt } | null {
  for (const [index, it] of items.entries()) {
    if (it.key === key) {
      const next = items[index + 1];
      return { list: items, index, below: next ? { before: next.key } : end };
    }
    if (it.type !== 'group') continue;
    for (const [section, s] of it.sections.entries()) {
      const found = holderOf(s.items, key, { endOf: it.key, section });
      if (found) return found;
    }
  }
  return null;
}

/** The keys of the rows of `model` from `a` to `b` (either first) when one list holds both, the
 *  lines not drawn (see isHidden) left out; else `a`'s. */
export function rowsBetween(model: SequenceModel, a: string, b: string): string[] {
  const h = holderOf(model.items, a);
  const j = h?.list.findIndex((it) => it.key === b) ?? -1;
  if (!h || j < 0) return [a];
  return h.list.slice(Math.min(h.index, j), Math.max(h.index, j) + 1).filter((it) => !isHidden(model, it)).map((it) => it.key);
}

/** Whether two gaps are the same. */
export const sameSlot = (a: SlotAt, b: SlotAt) =>
  'before' in a ? 'before' in b && a.before === b.before : 'endOf' in a ? 'endOf' in b && a.endOf === b.endOf && a.section === b.section : 'end' in b;

/** `items` with `item` written into gap `slot`. */
export function insertItem(items: SeqItem[], slot: SlotAt, item: SeqItem): SeqItem[] {
  if ('end' in slot) return [...items, item];
  return items.flatMap((it): SeqItem[] => {
    const here = 'before' in slot && slot.before === it.key ? [item] : [];
    if (it.type !== 'group') return [...here, it];
    const sections = it.sections.map((s, i) => ({
      ...s,
      items: 'endOf' in slot && slot.endOf === it.key && slot.section === i ? [...s.items, item] : insertItem(s.items, slot, item),
    }));
    return [...here, { ...it, sections }];
  });
}

/** The message nearest above gap `slot` of `model` in text order, in any frame; null when none is. */
export function messageBefore(model: SequenceModel, slot: SlotAt): Message | null {
  let at = Infinity;
  if ('before' in slot) at = findItem(model.items, slot.before)?.range.start ?? at;
  else if ('endOf' in slot) {
    const g = findItem(model.items, slot.endOf);
    if (g?.type === 'group') at = g.sections[slot.section + 1]?.headRange.start ?? g.range.end;
  }
  return flatItems(model.items).findLast((it): it is Message => 'type' in it && it.type === 'message' && it.range.start < at) ?? null;
}

/** Whether a message from `from` to `to` right under `prev` answers it: `prev` is the same call
 *  the other way. The canvas then draws a reply (`-->`). */
export const answers = (prev: Message | null, from: string, to: string) =>
  !!prev && from !== to && !prev.dashed && 'id' in prev.from && 'id' in prev.to && prev.from.id === to && prev.to.id === from;

/** Whether message `m` is the reply to the call `call`: dashed, from its receiver to its sender. */
const repliesTo = (m: Message, call: Message) => m.dashed && 'id' in m.from && 'id' in m.to && answers(call, m.from.id, m.to.id);

/** The reply to the call at `index` of `list` (the body, or a section of a group) further down
 *  `list`: the message back that ends the bar the call opened, else the first reply to it before
 *  the next same call; null when there is none. */
export function replyIn(model: SequenceModel, list: SeqItem[], index: number): Message | null {
  const call = list[index];
  if (call?.type !== 'message' || !('id' in call.from) || !('id' in call.to)) return null;
  const [from, to] = [call.from.id, call.to.id];
  /** Whether `m` goes from `a` to `b`. */
  const goes = (m: Message, a: string, b: string) => 'id' in m.from && 'id' in m.to && m.from.id === a && m.to.id === b;
  const later = list.slice(index + 1).filter((it): it is Message => it.type === 'message');
  const bar = model.activations.find((a) => a.from === call.key && a.participant === to);
  const closing = later.find((m) => m.key === bar?.to);
  if (closing && goes(closing, to, from)) return closing;
  for (const m of later) {
    if (repliesTo(m, call)) return m;
    if (!m.dashed && goes(m, from, to)) return null;
  }
  return null;
}

/** The innermost item whose text holds `offset`. */
export function itemAt(items: SeqItem[], offset: number): SeqItem | undefined {
  const it = items.find((i) => i.range.start <= offset && offset <= i.range.end);
  if (it?.type !== 'group') return it;
  for (const s of it.sections) {
    const inner = itemAt(s.items, offset);
    if (inner) return inner;
  }
  return it;
}

export function layoutSequence(model: SequenceModel): SeqLayout {
  const ps = model.participants;
  const n = ps.length;
  // Columns 1..n are the participants; 0 and n + 1 are the diagram's edges.
  const index = new Map(ps.map((p, i) => [p.id, i + 1]));
  const at = (end: SeqEnd) => ('id' in end ? index.get(end.id) ?? 0 : end.edge === 'left' ? 0 : n + 1);
  const isShort = (end: SeqEnd) => 'edge' in end && end.short;
  const heads = ps.map((p) => {
    const lines = textLines(p.label);
    const text = Math.max(widest(lines, SEQ_FONTS.name), textWidth(stereoText(p), SEQ_FONTS.small) - HEAD.icon - HEAD.gap);
    return { lines, width: Math.max(HEAD.min, Math.ceil(HEAD.icon + HEAD.gap + text + 2 * HEAD.pad)) };
  });
  const headHeight = HEAD.height
    + (ps.some((p) => p.stereotypes.length) ? HEAD.stereo : 0)
    + (Math.max(1, ...heads.map((h) => h.lines.length)) - 1) * LINE;
  const half = (i: number) => (i >= 1 && i <= n ? heads[i - 1].width / 2 : 0);
  /** Each message's label, wrapped once for both passes below. */
  const labels = new Map<Message, ReturnType<typeof messageLabel>>();
  const labelOf = (m: Message) => labels.get(m) ?? labels.set(m, messageLabel(m)).get(m)!;

  // Each need: column `b` is at least `d` right of column `a`.
  const needs: [number, number, number][] = [];
  const need = (a: number, b: number, d: number) => {
    if (a >= 0 && b <= n + 1 && a < b) needs.push([a, b, d]);
  };
  for (let i = 0; i <= n; i++) need(i, i + 1, half(i) + half(i + 1) + (i === 0 || i === n ? PAD : COL_GAP));
  need(0, n + 1, 240);

  /** The columns the items touch, first and last; all of them for nothing. */
  const span = (items: SeqItem[]): [number, number] => {
    let lo = Infinity, hi = -Infinity;
    const add = (...cols: number[]) => {
      lo = Math.min(lo, ...cols);
      hi = Math.max(hi, ...cols);
    };
    for (const it of items) {
      if (it.type === 'message') add(at(it.from), at(it.to));
      else if (it.type === 'note' || it.type === 'ref') add(...it.over.map((id) => index.get(id)!));
      else if (it.type === 'group') add(...span(it.sections.flatMap((s) => s.items)));
    }
    return lo > hi ? [Math.min(1, n), n] : [lo, hi];
  };
  /** The columns a note is beside or over; a bare `note left` is beside the first one. */
  const noteColumns = (note: SeqNote): [number, number] | null => {
    const cols = note.over.map((id) => index.get(id)!);
    if (cols.length) return [Math.min(...cols), Math.max(...cols)];
    if (note.placement === 'across' || !n) return null;
    return note.placement === 'right' ? [n, n] : [1, 1];
  };
  /** Room for a box `width` wide over columns `a..b`, reaching `over` past them. */
  const needOver = (a: number, b: number, width: number, over: number) => {
    if (a === b) {
      need(a - 1, a, width / 2 + NOTE_GAP);
      need(a, a + 1, width / 2 + NOTE_GAP);
    } else {
      need(a, b, width - 2 * over);
    }
  };
  const constrain = (items: SeqItem[]) => {
    for (const it of items) {
      if (it.type === 'message') {
        const a = at(it.from), b = at(it.to), lo = Math.min(a, b), hi = Math.max(a, b);
        const w = labelOf(it).width;
        const loop = a === b ? selfReach(w) : 0;
        if (a === b) need(a, a + 1, loop + MSG_PAD);
        else if (!isShort(it.from) && !isShort(it.to)) need(lo, hi, w + 2 * MSG_PAD + BAR + (it.create ? half(b) : 0));
        for (const note of it.notes) {
          const room = noteSize(note).width + 2 * NOTE_GAP;
          if (note.placement === 'right') need(hi, hi + 1, room + loop);
          else need(lo - 1, lo, room);
        }
      } else if (it.type === 'note') {
        const cols = noteColumns(it);
        const w = noteSize(it).width;
        if (!cols) need(0, n + 1, w + PAD);
        else if (it.placement === 'left') need(cols[0] - 1, cols[0], w + 2 * NOTE_GAP);
        else if (it.placement === 'right') need(cols[1], cols[1] + 1, w + 2 * NOTE_GAP);
        else needOver(cols[0], cols[1], w, NOTE_OVER);
      } else if (it.type === 'ref') {
        const [a, b] = span([it]);
        needOver(a, b, widest(textLines(it.text), SEQ_FONTS.text) + 2 * NOTE_PAD.x, NOTE_OVER);
      } else if (it.type === 'divider' || it.type === 'delay') {
        need(0, n + 1, textWidth(it.label ?? '', SEQ_FONTS.tab) + 96);
      } else if (it.type === 'group') {
        const [a, b] = span([it]);
        need(a, a === b ? b + 1 : b, groupHead(it).width - (a === b ? 1 : 2) * GROUP.pad);
        it.sections.forEach((s) => constrain(s.items));
      }
    }
  };
  constrain(model.items);
  if (model.title) need(0, n + 1, textWidth(model.title.text, SEQ_FONTS.title) + PAD);
  const xs: number[] = new Array(n + 2).fill(0);
  for (let b = 1; b <= n + 1; b++) xs[b] = Math.max(...needs.filter((c) => c[1] === b).map(([a, , d]) => xs[a] + d));

  const headTop = (model.title ? TITLE_HEIGHT : 0) + (model.boxes.length ? BOX_TITLE : 12);
  const headerHeight = headTop + headHeight + 10;
  const rows: SeqRow[] = [];
  const slots: SeqSlot[] = [];
  const delays: [number, number][] = [];
  /** Where each item happens on the lifelines: an arrow's y, else the middle of its row. */
  const eventY = new Map<string, number>();
  const creates = new Map(ps.flatMap((p) => (p.created ? [[p.created, p.id] as const] : [])));
  let y = headerHeight + 8;

  /** Places `items` as rows from `y` down, with the gap before each and the one that ends them
   *  (`end`, in frame section `scope`); returns the x span of what they draw. */
  const place = (items: SeqItem[], depth: number, end: SlotAt, scope: string | null, frame: string | null): [number, number] => {
    const above = (i: number) => {
      const prev = items[i - 1];
      return prev?.type === 'message' ? prev : null;
    };
    let lo = Infinity, hi = -Infinity;
    const grow = (a: number, b: number) => {
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    };
    const growRect = (r: Rect) => grow(r.x, r.x + r.width);
    /** The row above, when it is a note: a `/ note` goes beside it. */
    let noteAbove: { y: number; bottom: number } | null = null;
    for (const [i, it] of items.entries()) {
      if (isHidden(model, it)) continue;
      // A `/ note` is beside the note above it: nothing goes between the two.
      if (!(it.type === 'note' && it.aligned && noteAbove)) slots.push({ y, at: { before: it.key }, prev: above(i), scope, frame });
      const base = { key: it.key, range: it.range, y, depth };
      const row = (height: number, at = y + height / 2) => {
        eventY.set(it.key, at);
        y += height;
        return { ...base, height };
      };
      let isNote = false;
      if (it.type === 'message') {
        const label = labelOf(it);
        const a = at(it.from), b = at(it.to), self = a === b;
        const text = label.lines.length * LINE;
        let x1 = xs[a], x2 = xs[b];
        const reach = Math.max(SHORT, label.width + 2 * MSG_PAD);
        if (isShort(it.from)) x1 = x2 + (a < b ? -reach : reach);
        if (isShort(it.to)) x2 = x1 + (a < b ? reach : -reach);
        const creating = creates.get(it.key) !== undefined && !self;
        if (creating) x2 += x1 < x2 ? -half(b) : half(b);
        const above = self ? 8 + Math.max(0, (text - SELF.height) / 2) : 6 + text + (text ? 3 : 4);
        const lineY = y + (creating ? Math.max(above, headHeight / 2 + 4) : above);
        const below = self ? SELF.height + 8 + Math.max(0, (text - SELF.height) / 2) : creating ? Math.max(10, headHeight / 2 + 4) : 10;
        const loop = self ? selfReach(label.width) : 0;
        const left = Math.min(x1, x2), right = Math.max(x1, x2) + loop;
        // Notes on the message stack beside its ends.
        const stacked = { left: y + 4, right: y + 4 };
        const notes = it.notes.map((note): NoteBox => {
          const size = noteSize(note);
          const side = note.placement === 'right' ? 'right' : 'left';
          const rect = { x: side === 'right' ? right + NOTE_GAP : left - NOTE_GAP - size.width, y: stacked[side], width: size.width, height: size.height };
          stacked[side] += size.height + 4;
          growRect(rect);
          return { note, rect, lines: size.lines };
        });
        const height = Math.max(lineY - y + below, stacked.left - y, stacked.right - y);
        const mid = (x1 + x2) / 2;
        grow(Math.min(left, mid - label.width / 2), Math.max(right, mid + label.width / 2));
        rows.push({
          ...row(height, lineY), type: 'message', m: it, x1, x2, lineY, self, notes,
          label: self
            ? { lines: label.lines, number: it.number, width: label.width, x: x1 + selfReach(0), y: lineY + SELF.height / 2 - text / 2 + LINE / 2, anchor: 'start' }
            : { lines: label.lines, number: it.number, width: label.width, x: mid, y: lineY - 3 - text + LINE / 2, anchor: 'middle' },
        });
      } else if (it.type === 'note') {
        const size = noteSize(it);
        const cols = noteColumns(it);
        let x: number, width = size.width;
        if (!cols) {
          x = xs[0] + PAD / 2;
          width = Math.max(width, xs[n + 1] - xs[0] - PAD);
        } else if (it.placement === 'left') {
          x = xs[cols[0]] - NOTE_GAP - width;
        } else if (it.placement === 'right') {
          x = xs[cols[1]] + NOTE_GAP;
        } else {
          width = Math.max(width, xs[cols[1]] - xs[cols[0]] + 2 * NOTE_OVER);
          x = (xs[cols[0]] + xs[cols[1]]) / 2 - width / 2;
        }
        // `/ note`: level with the note above.
        const top: number = it.aligned && noteAbove ? noteAbove.y : y;
        const rect = { x, y: top + 4, width, height: size.height };
        growRect(rect);
        const bottom: number = Math.max(noteAbove && it.aligned ? noteAbove.bottom : 0, top + size.height + 8);
        y = top;
        rows.push({ ...row(bottom - top), y: top, type: 'note', box: { note: it, rect, lines: size.lines } });
        noteAbove = { y: top, bottom };
        isNote = true;
      } else if (it.type === 'group') {
        y += GROUP.margin;
        const top = y;
        const slot = rows.length;
        rows.push(null!); // the frame's row comes before its content's
        y += GROUP.head;
        const sections: GroupRow['sections'] = [];
        const empty: GroupRow['empty'] = [];
        const head = groupHead(it);
        let glo = Infinity, ghi = -Infinity;
        it.sections.forEach((s, i) => {
          if (i > 0) {
            sections.push({ label: s.label, y });
            y += GROUP.section;
          }
          const before = y;
          const label = i ? s.label ?? 'else' : head.label;
          const [a, b] = place(s.items, depth + 1, { endOf: it.key, section: i }, groupTitle(it, label), it.key);
          glo = Math.min(glo, a);
          ghi = Math.max(ghi, b);
          if (y === before) {
            // An empty section keeps room for rows to be dropped in.
            empty.push({ section: i, y });
            y += GROUP.empty;
          }
        });
        y += GROUP.foot;
        if (glo > ghi) {
          const [a, b] = span([]);
          [glo, ghi] = [xs[a] - half(a), xs[b] + half(b)];
        }
        const labels = Math.max(head.width, ...sections.map((s) => textWidth(bracketed(s.label), SEQ_FONTS.condition) + 24));
        const frame = { x: glo - GROUP.pad, y: top, width: Math.max(ghi - glo + 2 * GROUP.pad, labels), height: y - top };
        growRect(frame);
        eventY.set(it.key, top + GROUP.head / 2);
        rows[slot] = { ...base, y: top, height: GROUP.head, type: 'group', group: it, frame, tab: head.tab, label: head.label, sections, empty };
        y += GROUP.margin;
      } else if (it.type === 'divider') {
        rows.push({ ...row(32), type: 'divider', label: it.label });
      } else if (it.type === 'delay') {
        delays.push([y + 3, y + 31]);
        rows.push({ ...row(34), type: 'delay', label: it.label });
      } else if (it.type === 'space') {
        rows.push({ ...row(Math.min(400, Math.max(8, it.px ?? 20))), type: 'space' });
      } else if (it.type === 'ref') {
        const lines = textLines(it.text);
        const [a, b] = span([it]);
        const width = Math.max(widest(lines, SEQ_FONTS.text) + 2 * NOTE_PAD.x, xs[b] - xs[a] + 2 * NOTE_OVER, 96);
        const rect = { x: (xs[a] + xs[b]) / 2 - width / 2, y: y + 4, width, height: 20 + lines.length * NOTE_LINE + NOTE_PAD.y };
        growRect(rect);
        rows.push({ ...row(rect.height + 8), type: 'ref', rect, lines });
      } else if (it.type === 'lifecycle') {
        rows.push({ ...row(16), type: 'lifecycle', op: it.op, x: xs[index.get(it.id) ?? 0] });
      } else {
        const [first, ...more] = it.text.split('\n');
        const room = xs[n + 1] - xs[0] - PAD - 2 * depth * GROUP.pad - 16;
        rows.push({ ...row(26), type: 'raw', text: fit(more.length ? `${first} …` : first, SEQ_FONTS.raw, room), full: it.text });
      }
      if (!isNote) noteAbove = null;
    }
    // In the middle of the room an empty section keeps.
    slots.push({ y: items.length ? y : y + 6, at: end, prev: above(items.length), scope, frame });
    return [lo, hi];
  };
  const [lo, hi] = place(model.items, 0, { end: true }, null, null);
  const bottom = y + 14;

  const columns = ps.map((p, i): SeqColumn => {
    const x = xs[i + 1], { lines, width } = heads[i];
    const createdAt = p.created ? eventY.get(p.created) : undefined;
    const destroyedAt = p.destroyed ? eventY.get(p.destroyed) : undefined;
    return {
      p, x, lines,
      head: { x: x - width / 2, y: createdAt === undefined ? headTop : createdAt - headHeight / 2, width, height: headHeight },
      created: createdAt !== undefined,
      bottom: destroyedAt ?? bottom - 8,
      destroyed: destroyedAt !== undefined,
    };
  });
  const bars = model.activations.flatMap((a) => {
    const c = columns[(index.get(a.participant) ?? 0) - 1];
    if (!c) return [];
    const y1 = eventY.get(a.from) ?? headerHeight;
    const y2 = Math.max(y1 + 6, (a.to && eventY.get(a.to)) || c.bottom);
    return [{ id: a.participant, x: c.x - BAR / 2 + a.level * BAR_STEP, y1, y2, color: a.color }];
  });
  // Arrows end at the side of the bar they meet, not at the lifeline under it.
  const side = (end: SeqEnd, at: number, toward: 1 | -1) => {
    const level = 'id' in end ? bars.filter((b) => b.id === end.id && b.y1 <= at && at <= b.y2).length : 0;
    return !level ? 0 : toward < 0 ? -BAR / 2 : BAR / 2 + (level - 1) * BAR_STEP;
  };
  for (const r of rows) {
    if (r.type !== 'message') continue;
    if (r.self) {
      r.x2 = r.x1 + side(r.m.to, r.lineY + SELF.height, 1);
      r.x1 += side(r.m.from, r.lineY, 1);
      r.label.x = Math.max(r.x1, r.x2) + selfReach(0);
    } else {
      const right = r.x1 < r.x2 ? 1 : -1;
      r.x1 += side(r.m.from, r.lineY, right);
      if (!creates.has(r.key)) r.x2 += side(r.m.to, r.lineY, right < 0 ? 1 : -1);
    }
  }
  const bands = model.boxes.flatMap((box, i) => {
    const inside = columns.filter((c) => c.p.box === i);
    if (!inside.length) return [];
    const x = Math.min(...inside.map((c) => c.head.x)) - 8;
    return [{ box, x, width: Math.max(...inside.map((c) => c.head.x + c.head.width)) + 8 - x }];
  });
  const x0 = Math.min(0, lo - 8, ...bands.map((b) => b.x - 8));
  const right = Math.max(xs[n + 1], hi + 8, ...bands.map((b) => b.x + b.width + 8));
  return { x0, width: Math.ceil(right - x0), height: Math.ceil(bottom), headerHeight, title: model.title, columns, bands, rows, slots, bars, delays };
}

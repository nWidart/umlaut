// A laid-out sequence diagram as SVG shapes, the same for the canvas, the export and the
// library's miniature. Colours come from the theme tokens through `t`: CSS variables on the page,
// their values in an exported file.
import { memo, type ReactNode } from 'react';
import { DASH } from './edges';
import { stereoText, textWidth } from './geometry';
import { PARTICIPANT_COLORS, PARTICIPANT_GLYPHS, PARTICIPANT_LABELS } from './icons';
import type { DiffStatus, SeqHead } from './model';
import { changeId, type SeqMarks } from './seqCompare';
import {
  BAR, GROUP, HEAD, LINE, NOTE_LINE, NOTE_PAD, SELF, SEQ_FONTS, TITLE_HEIGHT, groupLabelX, tabWidth,
  type GroupRow, type MessageRow, type NoteBox, type SeqColumn, type SeqLayout, type SeqRow,
} from './seqLayout';
import { FRAME_FILLS, baseline, fill, sansFont, stroke, type Tokens } from './svgPaint';

interface Props {
  layout: SeqLayout;
  t: Tokens;
  /** The canvas draws the participants' strip and the body as two pictures (the strip stays in
   *  view), with the bands that take clicks: one per item, under what is drawn. The export and
   *  the miniature draw everything as one picture. */
  part: 'all' | 'header' | 'body';
  /** What is selected on the canvas: an item of the body (by key) or a participant (by id). */
  pickedItem?: string | null;
  /** Of a group picked: the section selected alone (1 on: an `else`), when one is. */
  pickedSection?: number;
  pickedParticipant?: string | null;
  /** The participant whose head Tab lands on: the heads are one tab stop, the arrow keys go
   *  between them. */
  tabStop?: string | null;
  /** The participant being dragged along the strip, and how far. */
  drag?: { id: string; dx: number } | null;
  /** The row (a message, a divider, a delay, a group) whose label, or the note whose text, is
   *  typed in a field over it: that is not drawn. Of a group, the label of section `labelSection`
   *  (0: its head line). */
  labeling?: string | null;
  labelSection?: number;
  /** More rows selected with the picked item: a range of rows side by side. */
  range?: ReadonlySet<string>;
  /** Rows being dragged up or down, with all they hold: drawn lifted, moved down by the CSS
   *  variable `--lift-dy` (negative: up). */
  lifted?: ReadonlySet<string> | null;
  /** A message just written from the keyboard: it settles into its place. */
  fresh?: string | null;
  /** What changed, on a comparison's drawing (seqCompare.ts): changed rows and participants are
   *  coloured and get a glyph in the left gutter, unchanged rows are dimmed. */
  marks?: SeqMarks | null;
}

/** A change's colour tokens (its text and marks, the band behind its row) and the glyph that says
 *  it without colour. */
export const CHANGE: Partial<Record<DiffStatus, { color: string; band: string; glyph: string }>> = {
  added: { color: 'added-text', band: 'added-band', glyph: '+' },
  removed: { color: 'danger-text', band: 'removed-band', glyph: '−' },
  changed: { color: 'warning-text', band: 'changed-band', glyph: '~' },
};
/** A change's glyph in a badge `size` wide centred on (x, y). */
export function changeBadge(t: Tokens, c: NonNullable<(typeof CHANGE)[DiffStatus]>, x: number, y: number, size = 18) {
  const h = size / 2, font = Math.round(size * 0.72);
  return (
    <g className="change-badge" aria-hidden="true">
      <rect x={x - h} y={y - h} width={size} height={size} rx={size * 0.28} {...fill(t('bg-canvas'))} />
      <rect x={x - h} y={y - h} width={size} height={size} rx={size * 0.28} {...fill(t(c.band))} {...stroke(t(c.color), 0.6)} />
      <text x={x} y={baseline(y, font)} textAnchor="middle" {...sansFont(t)(font, 700)} fill={t(c.color)}>{c.glyph}</text>
    </g>
  );
}

/** How far left of the drawing the glyphs of changed rows are (their centre). */
export const GUTTER = 14;
/** A changed row's band: the bar at its left edge. */
const BAND_BAR = 3;

/** A colour as PlantUML writes it (`#red`, `#FF8800`), for SVG; null when it is not a plain one. */
function cssColor(c: string | null): string | null {
  if (!c) return null;
  if (/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c)) return c;
  return /^#[a-z]+$/i.test(c) ? c.slice(1) : null;
}

/** The head at one end of an arrow: its tip at `x`, pointing along `dir` (1: to the right). */
export function arrowHead(kind: SeqHead, x: number, y: number, dir: number, color: string): ReactNode {
  const back = x - dir * 9;
  const line = { fill: 'none', stroke: color, strokeWidth: 1.25, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  const solid = { ...line, fill: color };
  switch (kind) {
    case 'none': return null;
    case 'filled': return <path d={`M${x},${y}L${back},${y - 4}V${y + 4}z`} {...solid} />;
    case 'open': return <path d={`M${back},${y - 4.5}L${x},${y}L${back},${y + 4.5}`} {...line} />;
    case 'half_up': return <path d={`M${x},${y}L${back},${y - 4.5}V${y}z`} {...solid} />;
    case 'half_down': return <path d={`M${x},${y}L${back},${y + 4.5}V${y}z`} {...solid} />;
    case 'open_half_up': return <path d={`M${back},${y - 4.5}L${x},${y}`} {...line} />;
    case 'open_half_down': return <path d={`M${back},${y + 4.5}L${x},${y}`} {...line} />;
    case 'cross': return <path d={`M${x - dir * 3 - 4},${y - 4}l8,8m0,-8l-8,8`} {...line} strokeWidth={1.5} />;
  }
}

// Memoised: a dragged head redraws the strip on every move, not the body under it.
export const SeqDrawing = memo(function SeqDrawing({ layout, t, part, pickedItem = null, pickedSection, pickedParticipant = null, tabStop = null, drag = null, labeling = null, labelSection = 0, range, lifted = null, fresh = null, marks = null }: Props) {
  const picked = (key: string) => key === pickedItem || !!range?.has(key);
  /** The section of group `key` selected alone (1 on: an `else`); 0 for the whole group. */
  const sectionPicked = (key: string) => (key === pickedItem && pickedSection) || 0;
  /** Whether band `section` of row `key` is selected: a group's `else` selected alone is the only
   *  band of its group that is; a whole group has its head band (its frame is tinted). */
  const bandPicked = (key: string, section = 0) => picked(key) && section === sectionPicked(key);
  const { x0, width, height } = layout;
  const interactive = part !== 'all';
  const sans = sansFont(t);
  const changeOf = (status: DiffStatus | undefined) => (status ? CHANGE[status] : undefined);
  const participantStatus = (id: string) => marks?.participants.get(id)?.status;
  /** What does not change on a comparison's drawing is dimmed, by the theme's amount. */
  const dim = { style: { opacity: t('compare-dim') } };
  type Change = NonNullable<ReturnType<typeof changeOf>>;
  /** A row's glyph is in the gutter, centred on its band. */
  const rowGlyph = (c: Change, y: number, h: number) => changeBadge(t, c, x0 - GUTTER, y + h / 2);
  /** A band across the drawing behind a changed row, from `y` down `h`, with a bar at its left. */
  const changeBandAt = (id: string, c: Change, y: number, h: number) => (
    <g key={id} data-change-id={id}>
      <rect x={x0} y={y} width={width} height={h} {...fill(t(c.band))} />
      <rect x={x0} y={y} width={BAND_BAR} height={h} {...fill(t(c.color))} />
    </g>
  );
  /** Text drawn over lifelines keeps a rim in the canvas colour, so the lines do not cross it. */
  const rim = { stroke: t('bg-canvas'), strokeWidth: 3, strokeLinejoin: 'round', paintOrder: 'stroke' } as const;

  /** A small label pill, as on package frames: its left edge at `x`, centred on `y`. */
  const tab = (text: string, x: number, y: number) => {
    const w = tabWidth(text);
    return (
      <>
        <rect x={x + 0.5} y={y - 8.5} width={w - 1} height={17} rx={5} {...fill(t('package-tab'))} {...stroke(t('package-border'))} />
        <text x={x + 7} y={baseline(y, 11.5)} {...sans(11.5, 600)} fill={t('text-primary')}>{text}</text>
      </>
    );
  };

  const head = (c: SeqColumn) => {
    const { p, head: r } = c;
    const own = cssColor(p.color);
    const color = own ?? t(`kind-${PARTICIPANT_COLORS[p.kind]}-fg`);
    const selected = pickedParticipant === p.id;
    const status = participantStatus(p.id);
    const change = changeOf(status);
    const removed = status === 'removed';
    const stereo = stereoText(p);
    const mid = r.y + r.height / 2 + 1.5 + (stereo ? HEAD.stereo / 2 : 0);
    const text = Math.max(...c.lines.map((l) => textWidth(l, SEQ_FONTS.name)));
    const left = c.x - (HEAD.icon + HEAD.gap + text) / 2;
    return (
      <g
        key={p.id} data-participant={p.id} data-change-id={change && changeId.participant(p.id)} className={drag?.id === p.id ? 'seq-dragged' : undefined} transform={drag?.id === p.id ? `translate(${drag.dx},0)` : undefined}
        {...(interactive && {
          role: 'option', 'aria-selected': selected, tabIndex: p.id === tabStop ? 0 : -1,
          'aria-label': `${p.label}, ${PARTICIPANT_LABELS[p.kind].toLowerCase()}${p.declared ? '' : ', not declared'}`,
        })}
        data-change={status} opacity={removed ? 0.7 : undefined}
      >
        <title>{`${PARTICIPANT_LABELS[p.kind]} ${p.id}${p.declared ? '' : ' (not declared)'}`}</title>
        {interactive && <rect className="seq-focus" x={r.x - 3} y={r.y - 3} width={r.width + 6} height={r.height + 6} rx={11} />}
        <rect
          x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={8} {...fill(t('surface-node'))}
          {...stroke(t(change ? change.color : selected ? 'accent' : 'border-node'))} strokeWidth={selected || change ? 1.5 : 1}
          strokeDasharray={p.declared && !removed ? undefined : '4 3'}
        />
        {/* Its own colour tints the box, as PlantUML fills it. */}
        {own && <rect data-tint x={r.x + 1} y={r.y + 1} width={r.width - 2} height={r.height - 2} rx={7.5} {...fill(own, 0.2)} />}
        <path d={`M${r.x + 9},${r.y + 2.5}H${r.x + r.width - 9}`} stroke={color} strokeWidth={2.5} strokeLinecap="round" />
        {stereo && <text x={c.x} y={baseline(r.y + 5 + HEAD.stereo / 2, 11)} textAnchor="middle" {...sans(11)} fill={t('text-secondary')}>{stereo}</text>}
        {/* On the canvas the icon is a button: a click offers the other kinds. */}
        <g data-kind-of={interactive ? p.id : undefined}>
          {interactive && <title>{`${PARTICIPANT_LABELS[p.kind]}: change kind`}</title>}
          <rect x={left + 0.5} y={mid - HEAD.icon / 2 + 0.5} width={HEAD.icon - 1} height={HEAD.icon - 1} rx={4.5} {...fill(color, 0.14)} {...stroke(color, 0.32)} />
          <svg x={left + (HEAD.icon - 13) / 2} y={mid - 13 / 2} width={13} height={13} viewBox="0 0 16 16" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            {PARTICIPANT_GLYPHS[p.kind]}
          </svg>
        </g>
        <text {...sans(13, 600)} fill={t('text-primary')}>
          {c.lines.map((l, i) => (
            <tspan key={i} x={left + HEAD.icon + HEAD.gap} y={baseline(mid + (i - (c.lines.length - 1) / 2) * LINE, 13)}>{l}</tspan>
          ))}
        </text>
        {change && changeBadge(t, change, r.x + 1, r.y + 1)}
      </g>
    );
  };

  /** Where the participants' strip starts: under the title. */
  const top = layout.title ? TITLE_HEIGHT : 0;
  const band = (b: SeqLayout['bands'][number], i: number) => {
    const color = cssColor(b.box.color);
    return (
      <g key={i} data-box={b.box.title ?? ''}>
        <rect x={b.x + 0.5} y={top + 0.5} width={b.width - 1} height={height - top - 1} rx={10} {...fill(color ?? t('package-fill-1'), color ? 0.16 : 1)} {...stroke(t('package-border'))} />
        {b.box.title && <text x={b.x + b.width / 2} y={baseline(top + 12, 11.5)} textAnchor="middle" {...sans(11.5, 600)} fill={t('text-secondary')}>{b.box.title}</text>}
      </g>
    );
  };

  /** A column's lifeline, dotted where time is skipped, and the cross where it is destroyed. */
  const lifeline = (c: SeqColumn) => {
    const parts: ReactNode[] = [];
    let y = c.head.y + c.head.height;
    // A removed participant's column is a ghost: its lifeline in the colour of what was removed.
    const color = t(participantStatus(c.p.id) === 'removed' ? 'danger-text' : 'border-strong');
    const segment = (to: number, dotted: boolean) => {
      if (to > y) parts.push(<line key={y} x1={c.x} x2={c.x} y1={y} y2={to} {...stroke(color)} strokeDasharray={dotted ? '1 5' : DASH} strokeLinecap={dotted ? 'round' : undefined} strokeWidth={dotted ? 1.5 : 1} />);
      y = Math.max(y, to);
    };
    for (const [a, b] of layout.delays) {
      segment(Math.min(a, c.bottom), false);
      segment(Math.min(b, c.bottom), true);
    }
    segment(c.bottom, false);
    return (
      <g key={c.p.id}>
        {parts}
        {c.destroyed && <path d={`M${c.x - 5},${c.bottom - 5}l10,10m0,-10l-10,10`} fill="none" stroke={t('danger')} strokeWidth={1.75} strokeLinecap="round" />}
      </g>
    );
  };

  const noteBox = ({ note, rect: r, lines }: NoteBox) => {
    const accent = cssColor(note.color) ?? t('note-accent');
    const selected = interactive && picked(note.key);
    const box = { ...fill(t('note-bg')), ...stroke(t(selected ? 'accent' : 'note-border')), strokeWidth: selected ? 1.5 : 1 };
    return (
      <g key={note.key} data-note={note.key}>
        {note.shape === 'hnote' ? (
          <path d={`M${r.x + 7},${r.y + 0.5}H${r.x + r.width - 7}l6.5,${r.height / 2 - 0.5}l-6.5,${r.height / 2 - 0.5}H${r.x + 7}l-6.5,${-(r.height / 2 - 0.5)}z`} {...box} />
        ) : (
          <>
            <rect x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={note.shape === 'rnote' ? 0 : 3} {...box} />
            <rect x={r.x} y={r.y} width={NOTE_PAD.bar} height={r.height} rx={note.shape === 'rnote' ? 0 : 1.5} fill={accent} />
          </>
        )}
        {note.key !== labeling && <text {...sans(12)} fill={t('text-primary')} style={{ whiteSpace: 'pre' }}>
          {lines.map((l, i) => (
            <tspan key={i} x={r.x + NOTE_PAD.bar + NOTE_PAD.x} y={baseline(r.y + NOTE_PAD.y + i * NOTE_LINE + NOTE_LINE / 2, 12)}>{l}</tspan>
          ))}
        </text>}
      </g>
    );
  };

  const message = (r: MessageRow) => {
    const { m, x1, x2, lineY: y } = r;
    const mark = marks?.rows.get(r.key);
    const change = changeOf(mark?.status);
    const removed = mark?.status === 'removed';
    const color = change ? t(change.color) : cssColor(m.color) ?? t('edge');
    const line = { fill: 'none', stroke: color, strokeWidth: change ? 1.5 : 1.25, strokeDasharray: m.dashed || removed ? DASH : undefined, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
    /** A changed label's old lines come first: muted and struck through, as a removed label. */
    const old = mark?.oldLines ?? 0;
    const struck = (i: number) => removed || i < old;
    // A removed label stands a little clear of its struck-through arrow.
    const lift = removed ? 2 : 0;
    const circle = (x: number, cy: number) => <circle cx={x} cy={cy} r={3.5} {...fill(t('bg-canvas'))} stroke={color} strokeWidth={1.25} />;
    // A circle sits at the lifeline; the head then points at the circle.
    const inset = (on: boolean) => (on ? 7.5 : 0);
    let shapes: ReactNode;
    if (r.self) {
      const right = Math.max(x1, x2) + SELF.width, y2 = y + SELF.height;
      const tip = x2 + inset(m.headCircle);
      shapes = (
        <>
          <path d={`M${x1 + inset(m.tailCircle)},${y}H${right - 5}a5,5 0 0 1 5,5V${y2 - 5}a5,5 0 0 1 -5,5H${tip + (m.head === 'none' ? 0 : 5)}`} {...line} />
          {m.tailCircle && circle(x1 + 3.5, y)}
          {m.headCircle && circle(x2 + 3.5, y2)}
          {arrowHead(m.head, tip, y2, -1, color)}
        </>
      );
    } else {
      const dir = x1 < x2 ? 1 : -1;
      const tip = x2 - dir * inset(m.headCircle), tail = x1 + dir * inset(m.tailCircle);
      // The line stops inside a head, so its end does not show past the tip.
      const short = (h: SeqHead) => (h === 'none' || h === 'cross' ? 0 : 5);
      shapes = (
        <>
          <line x1={tail + dir * short(m.tail)} x2={tip - dir * short(m.head)} y1={y} y2={y} {...line} />
          {m.tailCircle && circle(x1 + dir * 3.5, y)}
          {m.headCircle && circle(x2 - dir * 3.5, y)}
          {arrowHead(m.tail, tail, y, -dir, color)}
          {arrowHead(m.head, tip, y, dir, color)}
        </>
      );
    }
    return (
      <g key={r.key} data-message={r.key} className={r.key === fresh ? 'seq-fresh' : undefined}>
        {shapes}
        {r.label.lines.length > 0 && r.key !== labeling && (
          // A changed row's band shows through its label: no rim there.
          <text textAnchor={r.label.anchor} {...sans(12)} fill={t(removed ? 'danger-text' : 'text-primary')} {...(change ? {} : rim)} style={{ whiteSpace: 'pre' }}>
            {r.label.lines.map((l, i) => (
              <tspan
                key={i} x={r.label.x} y={baseline(r.label.y + i * LINE - lift, 12)} data-old={i < old || undefined}
                fill={i < old ? t('text-secondary') : undefined} textDecoration={struck(i) ? 'line-through' : undefined}
              >
                {i === old && r.label.number && <tspan fontWeight={600} fill={t('text-secondary')}>{r.label.number}{l ? ' ' : ''}</tspan>}
                {l}
              </tspan>
            ))}
          </text>
        )}
        {r.notes.map(noteBox)}
      </g>
    );
  };

  /** A frame's box: its shape, and the clip of the tint inside it. */
  const frameBox = (f: GroupRow['frame']) => ({ x: f.x + 0.5, y: f.y + 0.5, width: f.width - 1, height: f.height - 1, rx: 8 });
  /** The tint inside the frame of group `r` while it is selected: all of it, or the part of the
   *  section selected alone, from its `else` line down; clipped to the frame's rounded box. */
  const frameTint = (r: GroupRow) => {
    if (!interactive || !picked(r.key)) return null;
    const f = r.frame, section = sectionPicked(r.key), clip = `seq-frame-${r.key}`;
    const end = f.y + f.height, [top, bottom] = section ? [r.sections[section - 1].y, r.sections[section]?.y ?? end] : [f.y, end];
    return (
      <>
        <clipPath id={clip}><rect {...frameBox(f)} /></clipPath>
        <rect className="seq-frame-picked" clipPath={`url(#${CSS.escape(clip)})`} x={f.x} y={top} width={f.width} height={bottom - top} {...fill(t('accent'), 0.09)} />
      </>
    );
  };

  /** A frame's box and the lines between its sections: under the lifelines. */
  const frame = (r: GroupRow) => {
    const f = r.frame;
    const mark = marks?.rows.get(r.key);
    const change = changeOf(mark?.status);
    return (
      <g key={r.key} data-group={r.key} {...(mark && !change && dim)}>
        <rect
          {...frameBox(f)}
          {...fill(t(FRAME_FILLS[r.depth % 3]))} {...stroke(t(change ? change.color : bandPicked(r.key) ? 'accent' : 'package-border'))}
          strokeDasharray={mark?.status === 'removed' ? DASH : undefined}
        />
        {frameTint(r)}
        {r.sections.map((s, i) => {
          const section = changeOf(mark?.sections?.[i + 1]?.status);
          return <line key={i} x1={f.x + 1} x2={f.x + f.width - 1} y1={s.y + 0.5} y2={s.y + 0.5} {...stroke(t(section ? section.color : 'package-border'))} strokeDasharray={DASH} />;
        })}
      </g>
    );
  };
  /** A frame's tab and labels: over the lifelines and bars they cross. */
  const frameLabels = (r: GroupRow) => {
    const f = r.frame;
    const mark = marks?.rows.get(r.key);
    /** Whether the label of section `i` is typed in a field over it. */
    const typed = (i: number) => r.key === labeling && i === labelSection;
    /** A label of the frame's head line (section 0) or of an `else` line, in its change's colour. */
    const label = (text: string, x: number, y: number, section: number) => {
      const change = changeOf(mark?.sections?.[section]?.status);
      return <text data-condition={`${r.key}:${section}`} x={x} y={baseline(y, 12)} {...sans(12)} fill={t(change ? change.color : 'text-secondary')} {...(change ? {} : rim)}>[{text}]</text>;
    };
    return (
      <g key={r.key}>
        {tab(r.tab, f.x + 6, f.y + GROUP.head / 2)}
        {r.label && !typed(0) && label(r.label, groupLabelX(r), f.y + GROUP.head / 2, 0)}
        {r.sections.map((s, i) => s.label && !typed(i + 1) && <g key={i}>{label(s.label, f.x + 12, s.y + GROUP.section / 2 + 1, i + 1)}</g>)}
      </g>
    );
  };

  const centre = x0 + width / 2;
  const row = (r: SeqRow) => {
    const mid = r.y + r.height / 2;
    switch (r.type) {
      case 'message': return message(r);
      case 'group': return frameLabels(r);
      case 'note': return noteBox(r.box);
      case 'divider': {
        const w = r.label ? textWidth(r.label, SEQ_FONTS.tab) + 22 : 0;
        return (
          <g key={r.key} data-divider={r.key}>
            <path d={`M${x0 + 8},${mid - 1.5}H${x0 + width - 8}M${x0 + 8},${mid + 1.5}H${x0 + width - 8}`} {...stroke(t('border-strong'))} />
            {r.label && r.key !== labeling && (
              <>
                <rect x={centre - w / 2 + 0.5} y={mid - 10.5} width={w - 1} height={21} rx={10.5} {...fill(t('surface-node'))} {...stroke(t('border-strong'))} />
                <text x={centre} y={baseline(mid, 11.5)} textAnchor="middle" {...sans(11.5, 600)} fill={t('text-primary')}>{r.label}</text>
              </>
            )}
          </g>
        );
      }
      case 'delay':
        return r.label && r.key !== labeling && (
          <text key={r.key} x={centre} y={baseline(mid, 11.5)} textAnchor="middle" {...sans(11.5, undefined, true)} fill={t('text-secondary')} {...rim}>{r.label}</text>
        );
      case 'space': return null;
      case 'ref': {
        const b = r.rect;
        return (
          <g key={r.key} data-ref={r.key}>
            <rect x={b.x + 0.5} y={b.y + 0.5} width={b.width - 1} height={b.height - 1} rx={6} {...fill(t('surface-header'))} {...stroke(t('border-node'))} />
            {tab('ref', b.x + 5, b.y + 13)}
            <text textAnchor="middle" {...sans(12)} fill={t('text-primary')}>
              {r.lines.map((l, i) => <tspan key={i} x={b.x + b.width / 2} y={baseline(b.y + 22 + i * NOTE_LINE + NOTE_LINE / 2, 12)}>{l}</tspan>)}
            </text>
          </g>
        );
      }
      case 'lifecycle':
        return <text key={r.key} x={r.x + BAR + 6} y={baseline(mid, 10)} {...sans(10)} fill={t('text-tertiary')} {...rim}>{r.op}</text>;
      case 'raw': {
        const inset = 8 + r.depth * GROUP.pad;
        return (
          <g key={r.key} data-raw={r.key}>
            <title>{r.full}</title>
            <rect x={x0 + inset + 0.5} y={r.y + 3.5} width={width - 2 * inset - 1} height={r.height - 7} rx={5} {...fill(t('surface-sunken'))} {...stroke(t('border-node'))} strokeDasharray="3 3" />
            <text x={x0 + inset + 8} y={baseline(mid, 11)} fontFamily={t('mono')} fontSize={11} fill={t('text-secondary')} style={{ whiteSpace: 'pre' }}>{r.text}</text>
          </g>
        );
      }
    }
  };

  /** The bands that take clicks: an item's row; a frame's head line and its `else` lines. */
  const hit = (r: SeqRow) => {
    const one = (y: number, h: number, section?: number) => (
      <rect
        key={`${r.key}:${section ?? 0}`} className="seq-row" data-seq-item={r.key} data-type={r.type} data-section={section}
        aria-selected={bandPicked(r.key, section)} x={x0} y={y} width={width} height={h}
      />
    );
    // A note on a message takes its own clicks, over the message's band.
    const note = ({ note: n, rect: b }: NoteBox) => (
      <rect key={n.key} className="seq-note-hit" data-seq-item={n.key} data-type="note" x={b.x} y={b.y} width={b.width} height={b.height} />
    );
    if (r.type === 'message') return [one(r.y, r.height), ...r.notes.map(note)];
    return r.type === 'group' ? [one(r.y, r.height), ...r.sections.map((s, i) => one(s.y, GROUP.section, i + 1))] : one(r.y, r.height);
  };

  /** A row on a comparison's drawing: an unchanged one dimmed, a changed one on a band of its
   *  colour with its glyph in the gutter. */
  const marked = (r: SeqRow) => {
    const mark = marks?.rows.get(r.key);
    if (!mark) return row(r);
    const change = changeOf(mark.status);
    return (
      <g key={r.key} data-change={mark.status} {...(!change && dim)}>
        {row(r)}
        {change && rowGlyph(change, r.y, r.height)}
        {r.type === 'group' && r.sections.map((s, i) => {
          const section = mark.sections?.[i + 1];
          const c = changeOf(section?.status);
          return c && <g key={i} data-section-change={section!.status}>{rowGlyph(c, s.y, GROUP.section)}</g>;
        })}
      </g>
    );
  };
  /** The bands behind a changed row, and behind a group's changed `else` lines. */
  const changeBand = (r: SeqRow) => {
    const mark = marks?.rows.get(r.key);
    const change = changeOf(mark?.status);
    return (
      <g key={r.key}>
        {change && changeBandAt(changeId.row(r.key), change, r.y, r.height)}
        {r.type === 'group' && r.sections.map((s, i) => {
          const c = changeOf(mark?.sections?.[i + 1]?.status);
          return c && changeBandAt(changeId.section(r.key, i + 1), c, s.y, GROUP.section);
        })}
      </g>
    );
  };

  const frames = layout.rows.filter((r): r is GroupRow => r.type === 'group');
  const isLifted = (r: SeqRow) => !!lifted?.has(r.key);
  const heads = layout.columns.filter((c) => part === 'all' || c.created === (part === 'body'));
  const title = layout.title;
  return (
    <g>
      {title && part !== 'body' && (
        <g data-seq-title={title.key}>
          {interactive && <rect className="seq-title-hit" data-seq-item={title.key} data-type="title" aria-selected={picked(title.key)} x={x0} y={4} width={width} height={TITLE_HEIGHT - 8} rx={6} />}
          <text x={x0 + width / 2} y={baseline(TITLE_HEIGHT / 2, 15)} textAnchor="middle" {...sans(15, 600)} fill={t('text-primary')}>{title.text}</text>
        </g>
      )}
      {layout.bands.map(band)}
      {part !== 'header' && (
        <>
          {interactive && layout.rows.map(hit)}
          <g className="seq-shapes">
            {marks && layout.rows.map(changeBand)}
            {frames.filter((r) => !isLifted(r)).map(frame)}
            {layout.columns.map(lifeline)}
            {layout.bars.map((b, i) => (
              <rect key={i} {...(marks && dim)} data-bar x={b.x + 0.5} y={b.y1} width={BAR - 1} height={b.y2 - b.y1} rx={2} {...fill(cssColor(b.color) ?? t('surface-node'))} {...stroke(t('border-strong'))} />
            ))}
            {layout.rows.filter((r) => !isLifted(r)).map(marked)}
            {lifted && (
              <g className="seq-lifted">
                {frames.filter(isLifted).map(frame)}
                {layout.rows.filter(isLifted).map(row)}
              </g>
            )}
          </g>
        </>
      )}
      <g {...(interactive && heads.length > 0 && { role: 'listbox', 'aria-label': 'Participants', 'aria-orientation': 'horizontal' })}>{heads.map(head)}</g>
    </g>
  );
});

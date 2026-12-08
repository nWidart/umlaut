// Export of the diagram as a picture: a standalone SVG drawn from the model and the layout the
// canvas computed (box sizes, package frames, routed edges; a sequence diagram's columns and
// rows), not a screenshot of the page, so it is crisp at any size and needs nothing from the app. PNG is that SVG rasterised at a chosen scale.
import type { ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { changeId, MEMBER_GLYPH, RENAME_ARROW, oldNameWidth, type ClassMarks } from './classCompare';
import { createRoot } from 'react-dom/client';
import { DASH, Markers, nearEnd } from './edges';
import {
  ACCENT_H, BORDER, COMP_PAD, FONTS, GAP, ICON, LINE_H, MEMBER_PAD, NOTE_BAR, NOTE_PAD, STEREO_H, TAB_ICON, TAB_PAD, TITLE_H,
  compartmentHeight, headerHeight, lineCounts, moreText, shownCompartments, isSeparator, italicName, stereoText, tabRect, textWidth,
  type PackageFrame, type Rect,
} from './geometry';
import { GLYPHS } from './icons';
import type { DiffStatus, Element, Head, Member, Relation } from './model';
import { SEPARATOR, VISIBILITY, memberParts } from './nodes';
import { midpoint, roundedPath, type Pt } from './routing';
import { CHANGE, SeqDrawing, changeBadge } from './SeqDrawing';
import type { SeqLayout } from './seqLayout';
import { FRAME_FILLS, baseline, fill, paint, sansFont, stroke, type Tokens } from './svgPaint';

/** What the export draws: a class diagram's part, or a sequence diagram, as laid out. */
export type Scene = ClassScene | { sequence: SeqLayout };

/** The class canvas's elements, frames and visible relations. */
export interface ClassScene {
  elements: { el: Element; rect: Rect }[];
  frames: (PackageFrame & { empty: boolean })[];
  relations: { rel: Relation; route: Pt[] }[];
}

/** Light or dark drawing on its canvas colour, or light drawing on nothing. */
export type Background = 'light' | 'dark' | 'transparent';
export const BACKGROUNDS: [Background, string][] = [['light', 'Light'], ['dark', 'Dark'], ['transparent', 'Transparent']];
/** PNG pixels per diagram pixel. */
export const SCALES = [1, 2, 4] as const;

export interface ExportOptions {
  background: Background;
  scale: (typeof SCALES)[number];
  /** Inline the fonts in SVGs, so they draw exactly the same anywhere (and weigh some 200 KB more). */
  embedFonts: boolean;
  /** Space around the drawing, in diagram pixels. */
  margin: number;
}

/** The margin pictures get unless one is chosen. */
export const MARGIN = 24;

/** Bounds of everything drawn: boxes, frames and their tabs, edges and their labels; with `marks`,
 *  the badges and where moved boxes were too; `pad` around them. */
export function sceneView(scene: Scene, marks: ClassMarks | null = null, pad = MARGIN): Rect {
  if ('sequence' in scene) {
    const { x0, width, height } = scene.sequence;
    return { x: x0 - pad, y: -pad, width: width + 2 * pad, height: height + 2 * pad };
  }
  const tabs = scene.frames.map((f) => {
    const tab = tabRect(f);
    return marks?.packages.has(f.pkg.id) ? { ...tab, width: tab.width + TAB_BADGE + BADGE / 2 } : tab;
  });
  const was = marks ? [...marks.elements.values()].flatMap((m) => (m.was ? [m.was] : [])) : [];
  const rects = [...scene.elements.map((e) => e.rect), ...scene.frames.map((f) => f.rect), ...tabs, ...was];
  const points = scene.relations.flatMap((r) => r.route);
  const xs = [...rects.flatMap((r) => [r.x, r.x + r.width]), ...points.map((p) => p.x)];
  const ys = [...rects.flatMap((r) => [r.y, r.y + r.height]), ...points.map((p) => p.y)];
  for (const { rel, route } of scene.relations) {
    if (route.length < 2) continue;
    const m = midpoint(route), w = rel.label ? labelWidth(rel.label) : 0;
    xs.push(m.x - w / 2, m.x + w / 2 + (marks?.relations.has(rel.key) ? relBadgeOffset(w) + BADGE_SMALL / 2 : 0));
  }
  if (!xs.length) return { x: 0, y: 0, width: 2 * pad, height: 2 * pad };
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, width: Math.ceil(Math.max(...xs) + pad - x), height: Math.ceil(Math.max(...ys) + pad - y) };
}

/** A main label's pill: 7px padding and a 1px border on each side, as .uml-edge-label.main. */
const labelWidth = (text: string) => textWidth(text, FONTS.label) + 16;
/** The change badges: a box's and a package's, and the smaller one of a relation. */
const BADGE = 18;
const BADGE_SMALL = 14;
/** How far right of its tab a package's badge is centred. */
const TAB_BADGE = 12;
/** How far right of its middle a relation's badge is centred: beside its label pill, if any. */
const relBadgeOffset = (labelW: number) => (labelW ? labelW / 2 + BADGE_SMALL / 2 + 3 : 0);

/** A change's colours and glyph; a package moved (its empty frame) reads as changed. */
const changeOf = (status: DiffStatus | undefined) => (status ? CHANGE[status === 'moved' ? 'changed' : status] : undefined);

/** Where the line from the centre of `r` toward `p` leaves `r`. */
function edgeToward(r: Rect, p: Pt): Pt {
  const c = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  const dx = p.x - c.x, dy = p.y - c.y;
  const s = Math.min(dx ? r.width / 2 / Math.abs(dx) : Infinity, dy ? r.height / 2 / Math.abs(dy) : Infinity, 1);
  return { x: c.x + dx * s, y: c.y + dy * s };
}

/** A marked member line: a bar at its left, a band behind it, its glyph at the right. */
const MEMBER_BAR = 3;

interface DiagramProps {
  scene: Scene;
  background: Background;
  t: Tokens;
  /** What changed, on a comparison's drawing (classCompare.ts): changed things are coloured and
   *  get a glyph, unchanged ones are dimmed. */
  marks?: ClassMarks | null;
  /** The changes (their ids) stepped to or hovered: a moved box among them shows where it was. */
  shown?: (string | null | undefined)[];
  /** The part of the drawing shown (sceneView by default), at `zoom`. */
  view?: Rect;
  zoom?: number;
  /** Drawn over everything, in the drawing's coordinates. */
  children?: ReactNode;
}

export function Diagram({ scene, background, t, marks = null, shown = [], view = sceneView(scene, marks), zoom = 1, children }: DiagramProps) {
  const canvas = background !== 'transparent' && <rect x={view.x} y={view.y} width={view.width} height={view.height} {...fill(t('bg-canvas'))} />;
  const svg = { xmlns: 'http://www.w3.org/2000/svg', width: view.width * zoom, height: view.height * zoom, viewBox: `${view.x} ${view.y} ${view.width} ${view.height}` };
  if ('sequence' in scene) return <svg {...svg}>{canvas}<SeqDrawing layout={scene.sequence} t={t} part="all" /></svg>;
  const kindTint = parseFloat(t('kind-tint')) / 100;
  // Hollow arrowheads are filled with what is behind them, so the edge does not show through.
  const markerBg = background === 'transparent' ? t('surface-node') : t('bg-canvas');
  const routed = scene.relations.filter((r) => r.route.length >= 2);
  const sans = sansFont(t);
  const mono = (size: number) => ({ fontFamily: t('mono'), fontSize: size });
  /** What does not change on a comparison's drawing is dimmed, by the theme's amount; what was
   *  removed is faded, less. */
  const dim = { style: { opacity: t('compare-dim') } };
  const faded = { opacity: 0.7 };
  /** What a marked shape changed, in words (the compare canvas's hover reads it by `data-words`). */
  const tagged = (id: string, status: DiffStatus) => ({ 'data-change-id': id, 'data-words': id, 'data-change': status });

  const frame = (f: ClassScene['frames'][number]) => {
    const { rect: r } = f;
    const tab = tabRect(f);
    const fillToken = FRAME_FILLS[f.depth % 3];
    const mark = marks?.packages.get(f.pkg.id);
    const change = changeOf(mark?.status);
    const border = { ...stroke(t(change ? change.color : 'package-border')), strokeWidth: change ? 1.5 : 1, strokeDasharray: mark?.status === 'removed' ? DASH : undefined };
    return (
      <g key={`pkg:${f.pkg.id}`} data-package={f.pkg.id} {...(mark ? tagged(changeId.package(f.pkg.id), mark.status) : marks && dim)}>
        <rect x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={10} {...fill(t(fillToken))} {...border} data-outline />
        <rect x={tab.x + 0.5} y={tab.y + 0.5} width={tab.width - 1} height={tab.height - 1} rx={6} {...fill(t('package-tab'))} {...border} strokeDasharray={undefined} />
        <svg x={tab.x + BORDER + TAB_PAD} y={tab.y + tab.height / 2 - 6} width={12} height={12} viewBox="0 0 16 16" fill="none" stroke={t('text-secondary')} strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round">
          {GLYPHS.package}
        </svg>
        <text
          x={tab.x + BORDER + TAB_PAD + TAB_ICON} y={baseline(tab.y + tab.height / 2, 11.5)} {...sans(11.5, 600)} fill={t('text-primary')}
          textDecoration={mark?.status === 'removed' ? 'line-through' : undefined}
        >
          {f.label}
        </text>
        {change && changeBadge(t, change, tab.x + tab.width + TAB_BADGE, tab.y + tab.height / 2)}
        {f.empty && (
          <text x={r.x + r.width / 2} y={baseline(r.y + r.height - 14 - 7, 11)} textAnchor="middle" {...sans(11, undefined, true)} fill={t('text-tertiary')}>empty</text>
        )}
      </g>
    );
  };

  const note = (el: Element, r: Rect, i: number) => (
    <g key={el.id} data-element={el.id} {...tags(el)}>
      <g {...look(el)}>
        <clipPath id={`clip-${i}`}><rect x={r.x} y={r.y} width={r.width} height={r.height} rx={8} /></clipPath>
        <rect x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={8} {...fill(t('note-bg'))} {...border(el, 'note-border')} data-outline />
        <rect x={r.x} y={r.y} width={NOTE_BAR} height={r.height} clipPath={`url(#clip-${i})`} {...fill(t('note-accent'))} />
        <text {...sans(12)} fill={t('text-primary')} style={{ whiteSpace: 'pre' }} textDecoration={struck(el)}>
          {(el.text ?? '').split('\n').map((line, j) => (
            <tspan key={j} x={r.x + NOTE_BAR + NOTE_PAD.left} y={baseline(r.y + BORDER + NOTE_PAD.y + j * LINE_H + LINE_H / 2, 12)}>{line}</tspan>
          ))}
        </text>
      </g>
      {badge(el, r)}
    </g>
  );

  /** An element's mark, the status a box is drawn with (a move only shows when stepped to or
   *  hovered: not here), the attributes of its shape, and how it looks: unchanged boxes are
   *  dimmed, moved ones too unless shown, removed ones faded (not their badge). */
  const markOf = (el: Element) => marks?.elements.get(el.id);
  const changeOfEl = (el: Element) => changeOf(markOf(el)?.status === 'moved' ? undefined : markOf(el)?.status);
  const removed = (el: Element) => markOf(el)?.status === 'removed';
  const tags = (el: Element) => {
    const mark = markOf(el);
    return mark ? tagged(changeId.element(el.id), mark.status) : {};
  };
  const look = (el: Element) => {
    const mark = markOf(el);
    if (!marks) return { opacity: el.declared ? undefined : 0.72 };
    if (removed(el)) return faded;
    return (!mark || (mark.status === 'moved' && !shown.includes(changeId.element(el.id)))) ? dim : {};
  };
  const border = (el: Element, token: string) => {
    const change = changeOfEl(el);
    return { ...stroke(t(change ? change.color : token)), strokeWidth: change ? 1.5 : 1, strokeDasharray: removed(el) ? DASH : el.declared ? undefined : '4 3' };
  };
  const struck = (el: Element) => (removed(el) ? 'line-through' : undefined);
  const badge = (el: Element, r: Rect) => {
    const change = changeOfEl(el);
    return change && changeBadge(t, change, r.x + r.width - 1, r.y + 1);
  };
  /** Where a box was, drawn behind the boxes: its outline, and a dotted line from its edge to the
   *  box's. A moved box's, with an arrow, shows when it is stepped to or hovered (styles.css); a
   *  removed box drawn aside always has its, fainter. */
  const trail = (el: Element, r: Rect) => {
    const mark = markOf(el);
    const w = mark?.was;
    if (!w) return null;
    const a = { x: w.x + w.width / 2, y: w.y + w.height / 2 }, b = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    const [p, q] = [edgeToward(w, b), edgeToward(r, a)];
    const apart = Math.hypot(q.x - p.x, q.y - p.y) > 12 && (p.x - q.x) * (a.x - b.x) + (p.y - q.y) * (a.y - b.y) > 0;
    const outline = <rect x={w.x + 0.5} y={w.y + 0.5} width={w.width - 1} height={w.height - 1} rx={8} fill="none" {...stroke(t('text-tertiary'))} strokeDasharray="4 4" />;
    const line = apart && (
      <line
        x1={p.x} y1={p.y} x2={q.x} y2={q.y} {...stroke(t('text-tertiary'))} strokeWidth={1.5} strokeDasharray="1 5" strokeLinecap="round"
        markerEnd={mark.nudged ? undefined : 'url(#trail-head)'}
      />
    );
    if (mark.nudged) return <g key={`was:${el.id}`} className="ghost-trail" pointerEvents="none" opacity={0.6}>{outline}{line}</g>;
    return (
      <g key={`was:${el.id}`} className="move-trail" data-shown={shown.includes(changeId.element(el.id)) || undefined} pointerEvents="none">
        {outline}{line}
      </g>
    );
  };

  /** One member line of box `r`, centred on `mid`: a separator, or a member's text; a marked one
   *  on a band of its colour, with its glyph. */
  const member = (el: Element, m: Member, r: Rect, mid: number, key: number) => {
    const sep = isSeparator(m) && m.text.match(SEPARATOR);
    if (!sep) {
      const { vis, name, type } = memberParts(m.text);
      const mark = markOf(el)?.members.get(m);
      const change = changeOf(mark?.status);
      const gone = mark?.status === 'removed';
      // A marked line is one colour, on its band: the removed one's, else the text's.
      const text = (
        <text
          key={key} x={r.x + BORDER + MEMBER_PAD} y={baseline(mid, 11.5)} {...mono(11.5)} fill={t(gone ? 'danger-text' : 'text-primary')} style={{ whiteSpace: 'pre' }}
          textDecoration={gone ? 'line-through' : undefined}
        >
          {vis && <tspan fill={change ? undefined : t(`vis-${VISIBILITY[vis]}`)}>{vis}</tspan>}
          {name}
          {type && <tspan fill={change ? undefined : t('text-secondary')}>{type}</tspan>}
        </text>
      );
      if (!mark || !change) return text;
      // Inside the box's border, which is thicker on a changed box.
      const x = r.x + BORDER + 1;
      return (
        <g key={key} data-words={changeId.member(el.id, el.members.indexOf(m))} data-member-change={mark.status}>
          <rect x={x} y={mid - LINE_H / 2} width={r.width - 2 * (BORDER + 1)} height={LINE_H} {...fill(t(change.band))} />
          <rect x={x} y={mid - LINE_H / 2} width={MEMBER_BAR} height={LINE_H} {...fill(t(change.color))} />
          {text}
          <text x={r.x + r.width - BORDER - MEMBER_GLYPH / 2} y={baseline(mid, 12)} textAnchor="middle" {...sans(12, 700)} fill={t(change.color)} aria-hidden="true">{change.glyph}</text>
        </g>
      );
    }
    const label = sep[2].trim();
    const lw = label ? textWidth(label, FONTS.stereo) + 8 : 0;
    const line = (y: number) => <line x1={r.x + BORDER} x2={r.x + r.width - BORDER} y1={y} y2={y} {...stroke(t('border-node'))} strokeDasharray={sep[1] === '..' ? '1 2' : undefined} />;
    return (
      <g key={key}>
        {sep[1] === '==' ? <>{line(mid - 1)}{line(mid + 1)}</> : line(mid + 0.5)}
        {label && (
          <>
            <rect x={r.x + r.width / 2 - lw / 2} y={mid - 7} width={lw} height={14} {...fill(t('surface-node'))} />
            <text x={r.x + r.width / 2} y={baseline(mid, 11)} textAnchor="middle" {...sans(11)} fill={t('text-secondary')}>{label}</text>
          </>
        )}
      </g>
    );
  };

  const box = (el: Element, r: Rect, i: number) => {
    const color = t(`kind-${el.kind}-fg`);
    const oldName = markOf(el)?.oldName;
    const oldW = oldName ? oldNameWidth(oldName) : 0;
    const stereo = stereoText(el);
    const head = headerHeight(el);
    const titleY = r.y + BORDER + ACCENT_H + (stereo ? STEREO_H : 0) + TITLE_H / 2;
    const italic = italicName(el);
    const nameW = textWidth(el.name, italic ? FONTS.titleItalic : FONTS.title);
    const genW = el.generics ? textWidth(el.generics, FONTS.generics) + 8 : 0;
    const left = r.x + r.width / 2 - (ICON + GAP + oldW + nameW + (genW ? GAP + genW : 0)) / 2 + oldW;
    let top = r.y + BORDER + head;
    const parts = shownCompartments(el, markOf(el)?.status === 'changed');
    const lines = lineCounts(parts);
    return (
      <g key={el.id} data-element={el.id} {...tags(el)}>
        <g {...look(el)}>
          <clipPath id={`clip-${i}`}><rect x={r.x + BORDER} y={r.y + BORDER} width={r.width - 2 * BORDER} height={r.height - 2 * BORDER} rx={7} /></clipPath>
          <rect x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={8} {...fill(t('surface-node'))} />
          <g clipPath={`url(#clip-${i})`}>
            {el.declared && <rect x={r.x} y={r.y} width={r.width} height={BORDER + head} {...fill(t('surface-header'))} />}
            <rect x={r.x} y={r.y} width={r.width} height={BORDER + 2.5} {...fill(color)} />
          </g>
          {stereo && (
            <text x={r.x + r.width / 2} y={baseline(r.y + BORDER + ACCENT_H + STEREO_H / 2, 11)} textAnchor="middle" {...sans(11)} fill={t('text-secondary')}>{stereo}</text>
          )}
          <rect x={left - oldW + 0.5} y={titleY - ICON / 2 + 0.5} width={ICON - 1} height={ICON - 1} rx={4.5} {...fill(color, kindTint)} {...stroke(color, 0.32)} />
          <svg x={left - oldW + (ICON - 13) / 2} y={titleY - 13 / 2} width={13} height={13} viewBox="0 0 16 16" fill="none" stroke={paint(color)[0]} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            {GLYPHS[el.kind]}
          </svg>
          {oldName && (
            <>
              <text x={left - oldW + ICON + GAP} y={baseline(titleY, 13)} {...sans(13, 600)} fill={t('text-secondary')} textDecoration="line-through" data-old-name>{oldName}</text>
              <text x={left + ICON - textWidth(RENAME_ARROW, FONTS.title)} y={baseline(titleY, 13)} {...sans(13, 600)} fill={t('text-tertiary')} aria-hidden="true">{RENAME_ARROW}</text>
            </>
          )}
          <text x={left + ICON + GAP} y={baseline(titleY, 13)} {...sans(13, 600, italic)} fill={t('text-primary')} textDecoration={struck(el)}>{el.name}</text>
          {el.generics && (
            <>
              <rect x={left + ICON + GAP + nameW + GAP + 0.5} y={titleY - 8.5} width={genW - 1} height={17} rx={4} {...fill(t('surface-node'))} {...stroke(t('border-strong'))} strokeDasharray="3 2" />
              <text x={left + ICON + GAP + nameW + GAP + 4} y={baseline(titleY, 11)} {...mono(11)} fill={t('text-secondary')}>{el.generics}</text>
            </>
          )}
          {parts.lists.map((members, c) => {
            const at = top;
            top += compartmentHeight(lines[c]);
            const mid = (j: number) => at + 1 + COMP_PAD + j * LINE_H + LINE_H / 2;
            return (
              <g key={c}>
                <line x1={r.x + BORDER} x2={r.x + r.width - BORDER} y1={at + 0.5} y2={at + 0.5} {...stroke(t('border-subtle'))} />
                {members.map((m, j) => member(el, m, r, mid(j), j))}
                {parts.more > 0 && c === parts.lists.length - 1 && (
                  <text x={r.x + BORDER + MEMBER_PAD} y={baseline(mid(members.length), 11.5)} {...mono(11.5)} fontStyle="italic" fill={t('text-secondary')}>{moreText(parts.more)}</text>
                )}
              </g>
            );
          })}
          <rect
            x={r.x + 0.5} y={r.y + 0.5} width={r.width - 1} height={r.height - 1} rx={8} fill="none" {...border(el, 'border-node')} data-outline
          />
        </g>
        {badge(el, r)}
      </g>
    );
  };

  const relMark = (rel: Relation) => marks?.relations.get(rel.key);
  /** How a relation is drawn: as it changed, or as its note did (a note's link). */
  const relStatus = (rel: Relation) => relMark(rel)?.status ?? marks?.links.get(rel.key);
  const edge = ({ rel, route }: ClassScene['relations'][number]) => {
    const mark = relMark(rel);
    const status = relStatus(rel);
    const change = changeOf(status);
    const marker = (h: Head) => (h === 'none' ? undefined : `url(#head-${change ? `${status === 'moved' ? 'changed' : status}-` : ''}${h})`);
    const d = roundedPath(route);
    const path = (
      <path
        key={rel.key} data-relation={rel.key} d={d} fill="none" {...stroke(t(change ? change.color : 'edge'))} strokeWidth={change ? 1.75 : 1.25}
        strokeLinecap="round" strokeLinejoin="round" strokeDasharray={rel.dashed ? DASH : undefined}
        markerStart={marker(rel.leftHead)} markerEnd={marker(rel.rightHead)}
      />
    );
    if (!marks) return path;
    return (
      <g key={rel.key} {...(mark && tagged(changeId.relation(rel.key), mark.status))} {...(status === 'removed' ? faded : !status && dim)}>
        {path}
        {/* A wider stroke the pointer finds. */}
        {mark && <path d={d} fill="none" stroke="transparent" strokeWidth={10} />}
      </g>
    );
  };

  const labels = ({ rel, route }: ClassScene['relations'][number]) => {
    const n = route.length;
    const mark = relMark(rel);
    const status = relStatus(rel);
    const change = changeOf(status);
    const gone = status === 'removed';
    const words = { fill: t(gone ? 'danger-text' : 'text-primary'), textDecoration: gone ? 'line-through' : undefined };
    const card = (text: string, p: Pt, key: string) => (
      <text key={key} x={p.x} y={baseline(p.y, 11)} textAnchor="middle" {...mono(11)} {...words}>{text}</text>
    );
    const m = midpoint(route);
    const w = rel.label ? labelWidth(rel.label) : 0;
    // A struck label's pill is a little taller, so the strike does not crowd it.
    const h = gone ? 19 : 17;
    return (
      <g key={rel.key} {...(marks && !status && dim)} data-words={mark && changeId.relation(rel.key)}>
        {rel.label && (
          <>
            <rect x={m.x - w / 2 + 0.5} y={m.y - h / 2} width={w - 1} height={h} rx={h / 2} {...fill(t('surface-node'))} {...stroke(t(change ? change.color : 'border-subtle'))} />
            <text x={m.x} y={baseline(m.y, 11)} textAnchor="middle" {...mono(11)} {...words}>{rel.label}</text>
          </>
        )}
        {rel.fromCard && card(rel.fromCard, nearEnd(route[0], route[1]), 'from')}
        {rel.toCard && card(rel.toCard, nearEnd(route[n - 1], route[n - 2]), 'to')}
        {mark && change && changeBadge(t, change, m.x + relBadgeOffset(w), m.y, BADGE_SMALL)}
      </g>
    );
  };

  return (
    <svg {...svg}>
      <defs>
        <Markers id={(h) => `head-${h}`} color={paint(t('edge'))[0]} bg={paint(markerBg)[0]} />
        {marks && (['added', 'removed', 'changed'] as const).map((s) => (
          <Markers key={s} id={(h) => `head-${s}-${h}`} color={paint(t(CHANGE[s]!.color))[0]} bg={paint(markerBg)[0]} />
        ))}
        {marks && (
          <marker id="trail-head" markerUnits="userSpaceOnUse" orient="auto" viewBox="0 0 10 10" refX={8} refY={5} markerWidth={10} markerHeight={10}>
            <path d="M2 1.5 8 5 2 8.5" fill="none" {...stroke(t('text-tertiary'))} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
          </marker>
        )}
      </defs>
      {canvas}
      {[...scene.frames].sort((a, b) => a.depth - b.depth).map(frame)}
      {routed.map(edge)}
      {scene.elements.map(({ el, rect }) => trail(el, rect))}
      {scene.elements.map(({ el, rect }, i) => (el.kind === 'note' ? note(el, rect, i) : box(el, rect, i)))}
      {routed.map(labels)}
      {children}
    </svg>
  );
}

/** The scene as a standalone SVG document; with `embedFonts`, the fonts it uses are inlined. */
export async function renderSvg(scene: Scene, { background, embedFonts, margin }: Pick<ExportOptions, 'background' | 'embedFonts' | 'margin'>): Promise<string> {
  // The tokens of the theme drawn in, from a hidden element that carries it.
  const probe = Object.assign(document.createElement('div'), { hidden: true });
  probe.dataset.theme = background === 'dark' ? 'dark' : 'light';
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    flushSync(() => root.render(<Diagram scene={scene} background={background} view={sceneView(scene, null, margin)} t={(name) => style.getPropertyValue(`--${name}`).trim()} />));
    const svg = host.firstElementChild!;
    if (embedFonts) {
      const css = document.createElementNS(svg.namespaceURI, 'style');
      css.textContent = await embeddedFonts(svg.textContent ?? '');
      svg.prepend(css);
    }
    return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`;
  } finally {
    root.unmount();
    probe.remove();
  }
}

/** The measured fonts' families (geometry.ts), the ones the export embeds. */
const FAMILIES = new Set(Object.values(FONTS).map((f) => f.match(/"([^"]+)"/)![1]));

/** `@font-face` rules with their font inlined, by font URL: fetched once. */
const inlined = new Map<string, Promise<string>>();

/** The bundled fonts' faces that cover characters of `text`, as `@font-face` rules with the font
 *  inlined. */
async function embeddedFonts(text: string): Promise<string> {
  const chars = [...new Set(text)].map((c) => c.codePointAt(0)!);
  const covers = (range: string) => !range || range.split(',').some((part) => {
    const [a, b] = part.trim().replace(/^U\+/i, '').split('-');
    const lo = parseInt(a.replace(/\?/g, '0'), 16), hi = parseInt((b ?? a).replace(/\?/g, 'F'), 16);
    return chars.some((c) => c >= lo && c <= hi);
  });
  const faces: Promise<string>[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of rules) {
      if (!(r instanceof CSSFontFaceRule)) continue;
      const s = r.style;
      const src = s.getPropertyValue('src').match(/url\(["']?([^"')]+)["']?\)/)?.[1];
      const family = s.getPropertyValue('font-family');
      if (!src || !FAMILIES.has(family.replace(/["']/g, '')) || !covers(s.getPropertyValue('unicode-range'))) continue;
      const url = new URL(src, sheet.href ?? location.href).href;
      if (!inlined.has(url)) inlined.set(url, (async () => {
        const blob = await (await fetch(url)).blob();
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).replace(/^data:[^;,]*/, 'data:font/woff2'));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        return `@font-face{font-family:${family};font-style:${s.getPropertyValue('font-style') || 'normal'};` +
          `font-weight:${s.getPropertyValue('font-weight') || '400'};src:url(${data}) format('woff2');}`;
      })().catch((e) => {
        inlined.delete(url); // tried again next time
        throw e;
      }));
      faces.push(inlined.get(url)!);
    }
  }
  return (await Promise.all(faces)).join('');
}

/** Most browsers refuse canvases larger than this, in pixels per side and in total. */
const MAX_SIDE = 16384;
const MAX_AREA = 16384 * 8192;

/** The PNG's pixels per diagram pixel: `scale`, or less for a picture of `width` × `height`
 *  too large for a canvas. */
export const pngScale = ({ width, height }: { width: number; height: number }, scale: number) =>
  Math.min(scale, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));

/** The scene as a PNG at `scale` (less for a diagram too large for a canvas). Fonts are always
 *  inlined: an SVG drawn as an image cannot load the page's fonts. */
export async function renderPng(scene: Scene, { background, scale, margin }: ExportOptions): Promise<Blob> {
  return rasterize(await renderSvg(scene, { background, embedFonts: true, margin }), sceneView(scene, null, margin), scale);
}

/** `svg` (its fonts inlined), `width` × `height` diagram pixels, as a PNG at `scale` (less for a
 *  picture too large for a canvas). */
export async function rasterize(svg: string, { width, height }: { width: number; height: number }, scale: number): Promise<Blob> {
  const s = pngScale({ width, height }, scale);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * s);
    canvas.height = Math.round(height * s);
    const ctx = canvas.getContext('2d')!;
    ctx.scale(s, s);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The image is too large to export.'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

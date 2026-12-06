// The canvas of a sequence diagram: the layout drawn as SVG in a scrolling sheet, the
// participants' strip staying in view at its top. Read-only: a click selects an item or a
// participant, which the source pane follows.
import { memo, useEffect, useRef, type MouseEvent } from 'react';
import type { Range } from './model';
import { SeqDrawing } from './SeqDrawing';
import type { SeqLayout } from './seqLayout';
import { cssTokens } from './svgPaint';

interface Props {
  layout: SeqLayout;
  zoom: number;
  /** What is selected: an item of the body (by key) or a participant (by id). */
  pickedItem: string | null;
  pickedParticipant: string | null;
  /** A click: the text of the item or the participant under it (then also its id); null on
   *  empty canvas. */
  onPick(range: Range | null, participant?: string): void;
}

/** Space around the drawing, in its own units. */
export const SEQ_PAD = 16;
const PAD = SEQ_PAD;

// Memoised: the workspace renders on every cursor move and keystroke; the drawing changes with
// the parsed text, the zoom and the selection only.
export const SequenceCanvas = memo(function SequenceCanvas({ layout, zoom, pickedItem, pickedParticipant, onPick }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const { x0, height, headerHeight } = layout;
  const width = layout.width + 2 * PAD;

  const onClick = (e: MouseEvent) => {
    const data = (e.target as Element).closest<SVGElement>('[data-seq-item], [data-participant]')?.dataset;
    const column = data?.participant !== undefined && layout.columns.find((c) => c.p.id === data.participant);
    if (column) return onPick(column.p.range, column.p.id);
    const row = layout.rows.find((r) => r.key === data?.seqItem);
    // A frame's head line or one of its `else` lines.
    onPick(!row ? null : row.type === 'group' ? row.group.sections[Number(data!.section ?? 0)].headRange : row.range);
  };

  // The selection scrolls into view, below the participants' strip (the source cursor moves it).
  useEffect(() => {
    const el = scroller.current;
    const row = layout.rows.find((r) => r.key === pickedItem);
    if (!el || !row) return;
    const top = row.y * zoom, bottom = (row.y + row.height) * zoom, strip = headerHeight * zoom;
    if (top < el.scrollTop + strip) el.scrollTop = top - strip - 12;
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight + 12;
  }, [pickedItem, layout, zoom, headerHeight]);

  const drawing = (part: 'header' | 'body') => <SeqDrawing layout={layout} t={cssTokens} part={part} pickedItem={pickedItem} pickedParticipant={pickedParticipant} />;
  return (
    <div className="seq-canvas" ref={scroller} onClick={onClick} data-zoom={zoom}>
      <div className="seq-sheet" style={{ width: width * zoom }}>
        <svg className="seq-header" width={width * zoom} height={headerHeight * zoom} viewBox={`${x0 - PAD} 0 ${width} ${headerHeight}`} aria-label="Participants">
          {drawing('header')}
        </svg>
        <svg className="seq-body" width={width * zoom} height={(height - headerHeight + PAD) * zoom} viewBox={`${x0 - PAD} ${headerHeight} ${width} ${height - headerHeight + PAD}`} aria-label="Sequence diagram">
          {drawing('body')}
        </svg>
      </div>
    </div>
  );
});

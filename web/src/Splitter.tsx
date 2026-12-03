import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { hintOf } from './actions';
import { ChevronRightIcon } from './icons';

export interface PaneState {
  width: number;
  collapsed: boolean;
}

const KEY = 'umlaut.sourcePane';
const MIN = 240;
const SNAP = 120; // dragging narrower than this collapses the pane
/** The canvas keeps at least this much of the window, and at least half of it (the pane never
 *  goes below MIN). */
const CANVAS_MIN = 480;

/** Widest the pane may be in a window `win` px wide. */
const maxWidth = (win: number) => Math.max(MIN, Math.min(win - CANVAS_MIN, Math.round(win / 2)));
/** Narrower than this, the source and the canvas no longer fit side by side: they become tabs. */
const NARROW = MIN + CANVAS_MIN;

export type View = 'source' | 'canvas';

function load(): PaneState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (typeof v?.width === 'number' && typeof v?.collapsed === 'boolean') return v;
  } catch {
    // storage unavailable: use defaults
  }
  return { width: Math.round(innerWidth * 0.36), collapsed: false };
}

/** Width and visibility of the source pane, remembered per browser. The width in effect is
 *  clamped to the window, so a width remembered from a wider window never crushes the canvas;
 *  the remembered width comes back when the window widens again. On a narrow window the source
 *  and the canvas are tabs instead, the canvas first; toggling the source switches tabs. */
export function useSourcePane() {
  const [stored, setPane] = useState<PaneState>(load);
  const [win, setWin] = useState(innerWidth);
  useEffect(() => {
    const resize = () => setWin(innerWidth);
    addEventListener('resize', resize);
    return () => removeEventListener('resize', resize);
  }, []);
  const pane = useMemo(() => ({ ...stored, width: Math.min(stored.width, maxWidth(win)) }), [stored, win]);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(stored));
    } catch {
      // storage unavailable: not remembered
    }
  }, [stored]);
  const narrow = win < NARROW;
  const [tab, setTab] = useState<View>('canvas');
  const sourceShown = narrow ? tab === 'source' : !pane.collapsed;
  const setSourceShown = useCallback((shown: boolean) => {
    if (narrow) setTab(shown ? 'source' : 'canvas');
    else setPane((p) => ({ ...p, collapsed: !shown }));
  }, [narrow]);
  const toggle = useCallback(() => setSourceShown(!sourceShown), [setSourceShown, sourceShown]);
  const show = useCallback(() => setSourceShown(true), [setSourceShown]);
  const view: View = sourceShown ? 'source' : 'canvas';
  return { pane, setPane, toggle, show, narrow, sourceShown, view, setTab };
}

/** Source | Canvas, in place of the source toggle on a narrow window. The panels they control
 *  carry the ids `source-panel` and `canvas-panel`. */
export function ViewTabs({ shown, onSelect }: { shown: View; onSelect(view: View): void }) {
  const tab = (view: View, label: string) => (
    <button
      role="tab"
      id={`${view}-tab`}
      aria-selected={shown === view}
      aria-controls={`${view}-panel`}
      tabIndex={shown === view ? 0 : -1}
      title={`${label} (${hintOf('view.toggleSource')} switches)`}
      onClick={() => onSelect(view)}
    >
      {label}
    </button>
  );
  return (
    <div
      className="view-tabs"
      role="tablist"
      aria-label="View"
      // Left and right move between the two tabs, as in any tab list.
      onKeyDown={(e) => {
        if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.metaKey || e.ctrlKey) return;
        e.preventDefault();
        const next = shown === 'source' ? 'canvas' : 'source';
        onSelect(next);
        document.getElementById(`${next}-tab`)?.focus();
      }}
    >
      {tab('source', 'Source')}
      {tab('canvas', 'Canvas')}
    </div>
  );
}

/** Drag to resize, drag to the edge or double-click to collapse; click the rail to reopen. */
export function Splitter({ pane, setPane, toggle }: { pane: PaneState; setPane: Dispatch<SetStateAction<PaneState>>; toggle(): void }) {
  return (
    <div
      className={`splitter${pane.collapsed ? ' collapsed' : ''}`}
      role="separator"
      aria-orientation="vertical"
      title={`Drag to resize · double-click to hide (${hintOf('view.toggleSource')})`}
      onDoubleClick={toggle}
      onPointerDown={(e) => {
        if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const startX = e.clientX;
        const startW = pane.collapsed ? 0 : pane.width;
        document.body.classList.add('resizing');
        const move = (ev: PointerEvent) => {
          const w = startW + ev.clientX - startX;
          setPane((p) =>
            w < SNAP
              ? { width: Math.max(p.width, MIN), collapsed: true }
              : { width: Math.min(Math.max(w, MIN), maxWidth(innerWidth)), collapsed: false },
          );
        };
        const up = () => {
          document.body.classList.remove('resizing');
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      }}
    >
      {pane.collapsed && (
        <button className="splitter-open" onClick={toggle} title={`Show source (${hintOf('view.toggleSource')})`} aria-label="Show source">
          <ChevronRightIcon />
        </button>
      )}
    </div>
  );
}

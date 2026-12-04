import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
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
/** Width of the docked inspector and of its rail, in px; the splitter's hairline takes 1px. */
export const INSPECTOR_W = 288;
export const RAIL_W = 36;
const SPLITTER_W = 1;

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

/** Window width, following resizes. */
export function useWindowWidth() {
  const [win, setWin] = useState(innerWidth);
  useEffect(() => {
    const resize = () => setWin(innerWidth);
    addEventListener('resize', resize);
    return () => removeEventListener('resize', resize);
  }, []);
  return win;
}

/** Visibility of the source pane and its width as the user left it, remembered per browser (the
 *  width in effect: paneLayout). On a window `win` px wide too narrow for both, the source and the
 *  canvas are tabs instead, the canvas first; toggling the source switches tabs. */
export function useSourcePane(win: number) {
  const [stored, setPane] = useState<PaneState>(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(stored));
    } catch {
      // storage unavailable: not remembered
    }
  }, [stored]);
  const narrow = win < NARROW;
  const [tab, setTab] = useState<View>('canvas');
  const sourceShown = narrow ? tab === 'source' : !stored.collapsed;
  const setSourceShown = useCallback((shown: boolean) => {
    if (narrow) setTab(shown ? 'source' : 'canvas');
    else setPane((p) => ({ ...p, collapsed: !shown }));
  }, [narrow]);
  const toggle = useCallback(() => setSourceShown(!sourceShown), [setSourceShown, sourceShown]);
  const show = useCallback(() => setSourceShown(true), [setSourceShown]);
  const view: View = sourceShown ? 'source' : 'canvas';
  return { stored, setPane, toggle, show, narrow, sourceShown, view, setTab };
}

/** Whether the inspector fits docked beside the canvas (CANVAS_MIN) and the source pane, if
 *  shown, at its narrowest. */
export const canDock = (win: number, sourceShown: boolean) =>
  win - (sourceShown ? MIN + SPLITTER_W : 0) - INSPECTOR_W >= CANVAS_MIN;

/** The pane in effect: its width clamped to the window less what the inspector takes (docked or
 *  as a rail), so a width remembered from a wider window never crushes the canvas; the remembered
 *  width comes back when there is room again. `max` bounds a resize. */
export function paneLayout(stored: PaneState, win: number, inspectorDocked: boolean) {
  const max = maxWidth(win - (inspectorDocked ? INSPECTOR_W : RAIL_W) - SPLITTER_W);
  return { pane: { ...stored, width: Math.min(stored.width, max) }, max };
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
export function Splitter({ pane, max, setPane, toggle }: { pane: PaneState; max: number; setPane: Dispatch<SetStateAction<PaneState>>; toggle(): void }) {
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
              : { width: Math.min(Math.max(w, MIN), max), collapsed: false },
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

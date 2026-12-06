import { useCallback, useEffect, useState, type Dispatch, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction } from 'react';
import { hintOf } from './actions';
import { ChevronRightIcon } from './icons';
import { Tip } from './ui/Tooltip';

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
/** Widths of the inspector, in px: its narrowest, widest and default; and of its rail. The
 *  splitter's hairline takes 1px. */
const INSPECTOR_MIN = 260;
const INSPECTOR_MAX = 640;
const INSPECTOR_DEFAULT = 288;
const INSPECTOR_KEY = 'umlaut.inspectorWidth';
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
 *  width in effect: layout). On a window `win` px wide too narrow for both, the source and the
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

/** Whether the inspector fits docked, at its narrowest, beside the canvas (CANVAS_MIN) and the
 *  source pane, if shown, at its narrowest. */
export const canDock = (win: number, sourceShown: boolean) =>
  win - (sourceShown ? MIN + SPLITTER_W : 0) - INSPECTOR_MIN >= CANVAS_MIN;

const clamp = (w: number, min: number, max: number) => Math.min(Math.max(w, min), max);

/** The inspector's width as the user left it, remembered per browser (the width in effect:
 *  layout). */
export function useInspectorWidth() {
  const [width, setWidth] = useState(() => {
    try {
      const v = Number(localStorage.getItem(INSPECTOR_KEY));
      if (Number.isFinite(v) && v > 0) return v;
    } catch {
      // storage unavailable: use the default
    }
    return INSPECTOR_DEFAULT;
  });
  useEffect(() => {
    try {
      localStorage.setItem(INSPECTOR_KEY, String(width));
    } catch {
      // storage unavailable: not remembered
    }
  }, [width]);
  return [width, setWidth] as const;
}

/**
 * The widths in effect, from those the user left (`stored`) clamped to a window `win` px wide,
 * so a width remembered from a wider window never crushes the canvas; it comes back when there is
 * room again. The docked inspector takes at most half the window and leaves the canvas its
 * CANVAS_MIN beside the source pane at its narrowest; the source pane gets what is left. A
 * floating inspector covers the canvas but not the whole window. Each `max` bounds a resize: the
 * inspector's also keeps the source pane at its current width.
 */
export function layout(stored: { pane: PaneState; inspector: number }, win: number, inspectorMode: 'docked' | 'floating' | 'rail', sourceShown: boolean) {
  const docked = inspectorMode === 'docked';
  const inspectorBound = Math.max(INSPECTOR_MIN, docked
    ? Math.min(INSPECTOR_MAX, Math.round(win / 2), win - CANVAS_MIN - (sourceShown ? MIN + SPLITTER_W : 0))
    : Math.min(INSPECTOR_MAX, win - RAIL_W - 48));
  const inspector = clamp(stored.inspector, INSPECTOR_MIN, inspectorBound);
  const paneMax = maxWidth(win - (docked ? inspector : RAIL_W) - SPLITTER_W);
  const pane = { ...stored.pane, width: Math.min(stored.pane.width, paneMax) };
  const inspectorMax = docked && sourceShown
    ? clamp(win - CANVAS_MIN - pane.width - SPLITTER_W, inspector, inspectorBound)
    : inspectorBound;
  return { pane, paneMax, inspector: { width: inspector, min: INSPECTOR_MIN, max: inspectorMax } };
}

/** Source | Canvas, in place of the source toggle on a narrow window. The panels they control
 *  carry the ids `source-panel` and `canvas-panel`. */
export function ViewTabs({ shown, onSelect }: { shown: View; onSelect(view: View): void }) {
  const tab = (view: View, label: string) => (
    <Tip label="Switch view" hint={hintOf('view.toggleSource')}>
      <button
        role="tab"
        id={`${view}-tab`}
        aria-selected={shown === view}
        aria-controls={`${view}-panel`}
        tabIndex={shown === view ? 0 : -1}
        onClick={() => onSelect(view)}
      >
        {label}
      </button>
    </Tip>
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

/** Keyboard steps of a splitter, in px: an arrow key, and Shift with an arrow key. */
const STEP = 16;
const BIG_STEP = 48;

/**
 * A vertical splitter: a hairline with a wider grip, which resizes the panel on one side of it
 * by drag or, when it is a `tabStop`, by keyboard (arrows move it, Home and End take the panel
 * to `min` and `max`). `grows` says which way moving it widens the panel. It reports the width
 * asked for, for the caller to clamp (or collapse).
 */
function ResizeHandle({ className, label, controls, width, min, max, grows, tabStop, title, onResize, onDoubleClick, children }: {
  className: string;
  label: string;
  controls: string;
  width: number;
  min: number;
  max: number;
  grows: 'left' | 'right';
  tabStop?: boolean;
  title?: string;
  onResize(width: number): void;
  onDoubleClick(): void;
  children?: ReactNode;
}) {
  const sign = grows === 'right' ? 1 : -1;
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    document.body.classList.add('resizing');
    el.classList.add('dragging');
    const drag = new AbortController();
    const end = () => {
      document.body.classList.remove('resizing');
      el.classList.remove('dragging');
      drag.abort();
    };
    el.addEventListener('pointermove', (ev: PointerEvent) => onResize(width + sign * (ev.clientX - startX)), { signal: drag.signal });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(type, end, { signal: drag.signal });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const step = e.shiftKey ? BIG_STEP : STEP;
    const next = e.key === 'ArrowRight' ? width + sign * step
      : e.key === 'ArrowLeft' ? width - sign * step
      : e.key === 'Home' ? min
      : e.key === 'End' ? max
      : null;
    if (next === null) return;
    e.preventDefault();
    onResize(next);
  };
  return (
    <div
      className={className}
      role="separator"
      tabIndex={tabStop ? 0 : undefined}
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      title={title}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      onKeyDown={tabStop ? onKeyDown : undefined}
    >
      {children}
    </div>
  );
}

/** The source pane's splitter: drag to resize, drag to the edge or double-click to collapse;
 *  click the rail to reopen. Not a tab stop: Tab goes from the source straight to the canvas. */
export function Splitter({ pane, max, setPane, toggle }: { pane: PaneState; max: number; setPane: Dispatch<SetStateAction<PaneState>>; toggle(): void }) {
  return (
    <ResizeHandle
      className={`splitter${pane.collapsed ? ' collapsed' : ''}`}
      label="Resize source"
      controls="source-panel"
      width={pane.collapsed ? 0 : pane.width}
      min={MIN}
      max={max}
      grows="right"
      // Collapsed, it is the rail around the button that shows the source.
      title={pane.collapsed ? undefined : `Drag to resize · double-click to hide (${hintOf('view.toggleSource')})`}
      onDoubleClick={toggle}
      onResize={(w) => setPane((p) =>
        w < SNAP
          ? { width: Math.max(p.width, MIN), collapsed: true }
          : { width: clamp(w, MIN, max), collapsed: false },
      )}
    >
      {pane.collapsed && (
        <Tip label="Show source" hint={hintOf('view.toggleSource')} side="right">
          <button className="splitter-open" onClick={toggle} aria-label="Show source">
            <ChevronRightIcon />
          </button>
        </Tip>
      )}
    </ResizeHandle>
  );
}

/** The inspector's splitter, on its left edge: drag or arrow keys to resize, double-click for
 *  the default width. */
export function InspectorSplitter({ width, min, max, controls, onResize }: { width: number; min: number; max: number; controls: string; onResize(width: number): void }) {
  return (
    <ResizeHandle
      className="splitter inspector-splitter"
      label="Resize inspector"
      controls={controls}
      width={width}
      min={min}
      max={max}
      grows="left"
      tabStop
      title="Drag to resize · double-click for the default width"
      onDoubleClick={() => onResize(INSPECTOR_DEFAULT)}
      onResize={(w) => onResize(clamp(w, min, max))}
    />
  );
}

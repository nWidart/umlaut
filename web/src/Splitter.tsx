import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { ChevronRightIcon } from './icons';

export interface PaneState {
  width: number;
  collapsed: boolean;
}

const KEY = 'umlaut.sourcePane';
const MIN = 240;
const SNAP = 120; // dragging narrower than this collapses the pane

function load(): PaneState {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (typeof v?.width === 'number' && typeof v?.collapsed === 'boolean') return v;
  } catch {
    // storage unavailable: use defaults
  }
  return { width: Math.round(innerWidth * 0.36), collapsed: false };
}

/** Width and visibility of the source pane, remembered per browser. */
export function useSourcePane() {
  const [pane, setPane] = useState<PaneState>(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(pane));
    } catch {
      // storage unavailable: not remembered
    }
  }, [pane]);
  const toggle = useCallback(() => setPane((p) => ({ ...p, collapsed: !p.collapsed })), []);
  const show = useCallback(() => setPane((p) => ({ ...p, collapsed: false })), []);
  return { pane, setPane, toggle, show };
}

/** Drag to resize, drag to the edge or double-click to collapse; click the rail to reopen. */
export function Splitter({ pane, setPane, toggle }: { pane: PaneState; setPane: Dispatch<SetStateAction<PaneState>>; toggle(): void }) {
  return (
    <div
      className={`splitter${pane.collapsed ? ' collapsed' : ''}`}
      role="separator"
      aria-orientation="vertical"
      title="Drag to resize · double-click to hide (⌘\)"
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
              : { width: Math.min(Math.max(w, MIN), innerWidth - 320), collapsed: false },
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
        <button className="splitter-open" onClick={toggle} title="Show source (⌘\)" aria-label="Show source">
          <ChevronRightIcon />
        </button>
      )}
    </div>
  );
}

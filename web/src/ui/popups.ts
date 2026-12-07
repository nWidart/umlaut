// Every Base UI popup (menus, dialogs, popovers; tooltips and toasts later) portals into `#popups`, a
// sibling of the isolated app root (index.html), so popups stack above the app whatever its
// z-indexes, and spreads KEEP_EVENTS on its outermost part.
import { useEffect, useMemo, useState, type SyntheticEvent } from 'react';

/** The element popups portal into. */
export const popupRoot = () => document.getElementById('popups')!;

/** An anchor for a popup at viewport point (x, y). */
export const usePointAnchor = (x: number, y: number) =>
  useMemo(() => ({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) }), [x, y]);

/** Whether an event at `target` comes from inside a popup. */
export const inPopup = (target: EventTarget | null) => target instanceof Node && popupRoot().contains(target);

const stop = (e: SyntheticEvent) => e.stopPropagation();
/** React bubbles a portal's events to the components around it (a library card that opens on a
 *  click, the canvas's keys), and stopping them also stops the native event at `#popups`, before
 *  the window's shortcut listeners: a popup keeps its clicks and keys. */
export const KEEP_EVENTS = {
  onClick: stop,
  onDoubleClick: stop,
  onPointerDown: stop,
  onMouseDown: stop,
  onKeyDown: stop,
};

/** The element focused last outside the popups. */
let lastOutside: Element | null = null;
addEventListener('focusin', (e) => { if (!inPopup(e.target)) lastOutside = e.target as Element; }, true);

/** Closed (unmounted), the popup calling this gives the focus back to what had it when the popup
 *  opened, unless what it ran put the focus somewhere. Base UI would not focus an SVG element (a
 *  participant's head), so popups pass `finalFocus={false}` and use this instead. */
export function useReturnFocus() {
  // Read while rendering: by the first effect the popup has taken the focus. Opened from another
  // popup (a menu's item), it gives the focus back to where that one would.
  const [opener] = useState(() => (inPopup(document.activeElement) ? lastOutside : document.activeElement));
  useEffect(() => () => {
    const back = opener instanceof HTMLElement || opener instanceof SVGElement ? opener : null;
    if (document.activeElement === document.body && back?.isConnected) back.focus({ preventScroll: true });
  }, [opener]);
}

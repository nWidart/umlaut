// Every Base UI popup (menus now; dialogs, tooltips and toasts later) portals into `#popups`, a
// sibling of the isolated app root (index.html), so popups stack above the app whatever its
// z-indexes, and spreads KEEP_EVENTS on its outermost part.
import type { SyntheticEvent } from 'react';

/** The element popups portal into. */
export const popupRoot = () => document.getElementById('popups')!;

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

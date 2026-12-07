// Modal dialogs on Base UI: portaled into `#popups` over a backdrop, so menus and selects opened
// inside them, portaled there after them, stack above them.
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { KeyboardEvent, ReactNode } from 'react';
import { KEEP_EVENTS, popupRoot, useReturnFocus } from './popups';

/** Names the dialog: give it a visible heading with `render` (`<DialogTitle render={<h1 />}>`). */
export const DialogTitle = BaseDialog.Title;

interface Props extends Pick<BaseDialog.Popup.Props, 'initialFocus' | 'onKeyDown' | 'aria-label'> {
  /** Adds to `ui-dialog`, which centres it. */
  className: string;
  onClose(): void;
  /** A press outside closes it too; else only Escape and its own buttons do. */
  dismissible?: boolean;
  children: ReactNode;
}

const CANDIDATES = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]:not([contenteditable="false"])';

/** What Tab reaches in `root`, in order: shown, enabled, not taken out of the order, and of each
 *  group of radios only the checked one (or every one while none is). */
function tabbable(root: HTMLElement) {
  const checked = new Set([...root.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].map((r) => r.name));
  const skippedRadio = (el: HTMLElement) =>
    el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && !!el.name && checked.has(el.name);
  return [...root.querySelectorAll<HTMLElement>(CANDIDATES)].filter((el) =>
    el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]') && el.getClientRects().length > 0 && !skippedRadio(el));
}

/** Wraps Tab from the last control to the first and Shift+Tab from the first to the last. Base UI
 *  does it only a frame after the focus lands on its guards, which sit outside the dialog: until
 *  then the next Tab leaves the dialog for the page behind it. */
function keepTab(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const order = tabbable(e.currentTarget);
  if (e.shiftKey) order.reverse();
  const active = document.activeElement;
  if (order.length && (active === order.at(-1) || active === e.currentTarget)) {
    e.preventDefault();
    order[0].focus();
  }
}

/** A modal dialog, open while mounted: Escape (unless a field in it handled the key, with
 *  `preventDefault`) and, when `dismissible`, a press outside call `onClose` to unmount it. */
export function Dialog({ onClose, dismissible = false, className, onKeyDown, children, ...popup }: Props) {
  useReturnFocus();
  return (
    <BaseDialog.Root
      open
      disablePointerDismissal={!dismissible}
      onOpenChange={(open, { reason, event }) => {
        if (!open && !(reason === 'escape-key' && event.defaultPrevented)) onClose();
      }}
    >
      {/* The portal's own element is no parent of its parts in React: each part keeps its events. */}
      <BaseDialog.Portal container={popupRoot()}>
        <BaseDialog.Backdrop className="ui-backdrop" {...KEEP_EVENTS} />
        <BaseDialog.Popup
          finalFocus={false}
          {...popup}
          className={`ui-dialog ${className}`}
          {...KEEP_EVENTS}
          onKeyDown={(e) => {
            onKeyDown?.(e);
            keepTab(e);
            e.stopPropagation();
          }}
        >
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

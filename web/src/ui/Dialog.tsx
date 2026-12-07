// Modal dialogs on Base UI: portaled into `#popups` over a backdrop, so menus and selects opened
// inside them, portaled there after them, stack above them.
import { Dialog as BaseDialog } from '@base-ui/react/dialog';
import type { ReactNode } from 'react';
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
            e.stopPropagation();
          }}
        >
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

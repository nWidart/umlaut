import { Toast } from '@base-ui/react/toast';

/** What a toast offers to do about what it says. */
export interface ToastAction {
  label: string;
  run(): void;
}

/** Every toast of the app, rendered by `ToastRegion` (ui/Toast.tsx). */
export const toastManager = Toast.createToastManager();

/** One toast at a time: a new one replaces the one showing. */
const ID = 'toast';

let anchor: HTMLElement | null = null;
const placement = () => (anchor ? { anchor, sideOffset: 8 } : undefined);

/** Ref for the element toasts stand 8px above (the canvas's, over its dock and hint pill); without
 *  one, they stand at the bottom of the window. The toast showing follows it. */
export function toastAnchor(el: HTMLElement | null) {
  anchor = el;
  toastManager.update(ID, { positionerProps: placement() });
  return () => {
    if (anchor !== el) return;
    anchor = null;
    toastManager.update(ID, { positionerProps: undefined });
  };
}

/** Shows `message` for a few seconds, longer when it offers an action, which also closes it. */
export function showToast(message: string, action?: ToastAction) {
  toastManager.add({
    id: ID,
    title: message,
    timeout: action ? 8000 : 4000,
    actionProps: action && { children: action.label, onClick: () => { toastManager.close(ID); action.run(); } },
    positionerProps: placement(),
  });
}

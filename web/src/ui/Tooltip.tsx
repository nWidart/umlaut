// Button tooltips on Base UI: one provider shares the delay, so moving along a toolbar shows the
// next tooltip at once; `Tip` wraps a button (or any element) with a label and its shortcut.
import { Tooltip } from '@base-ui/react/tooltip';
import { cloneElement, useRef, type ReactElement, type ReactNode } from 'react';
import { popupRoot } from './popups';

/** Around the app: the delay every tooltip shares. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return <Tooltip.Provider delay={500}>{children}</Tooltip.Provider>;
}

/** Shows `label` and the shortcut `hint` as a keycap while `children` (one element taking a ref)
 *  is hovered or keyboard-focused; no `label`, no tooltip. The tooltip is visual: an icon-only
 *  button keeps its `aria-label`. A disabled button gets no pointer events or focus: one whose
 *  tooltip says why it is disabled takes `aria-disabled` instead. Other props go to the element,
 *  so a `Tip` can be another trigger's `render` (a menu's button). */
export function Tip({ label, hint, side = 'bottom', children, ...trigger }: Omit<Tooltip.Trigger.Props, 'render'> & { label: ReactNode; hint?: string; side?: Tooltip.Positioner.Props['side']; children: ReactElement }) {
  const actions = useRef<Tooltip.Root.Actions>(null);
  if (!label) return Object.keys(trigger).length ? cloneElement(children, trigger) : children;
  return (
    <Tooltip.Root
      actionsRef={actions}
      disableHoverablePopup
      onOpenChange={(open, details) => {
        // A pointer moving with a button held (dragging on the canvas) only passes over the button.
        if (open && details.reason === 'trigger-hover' && (details.event as MouseEvent).buttons) details.cancel();
        // Escape still does what it does under the tooltip (deselect, leave compare mode): the
        // tooltip closes without taking the key.
        if (details.reason === 'escape-key') {
          details.cancel();
          details.allowPropagation();
          actions.current?.close();
        }
      }}
    >
      <Tooltip.Trigger {...trigger} render={children} />
      <Tooltip.Portal container={popupRoot()}>
        <Tooltip.Positioner className="ui-positioner tip-positioner" side={side} sideOffset={6} collisionPadding={4}>
          <Tooltip.Popup className="tip">
            {label}
            {hint && <kbd>{hint}</kbd>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

// Menus on Base UI: the styled popup every menu uses, the items of a `MenuItem[]`, a menu opened
// at a point (right-click, the menu key) and one menu shared by many trigger buttons.
import { Menu } from '@base-ui/react/menu';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { CheckIcon, ChevronRightIcon, KindIcon, type KindRef } from '../icons';
import { inPopup, KEEP_EVENTS, popupRoot, usePointAnchor, useReturnFocus } from './popups';

export type MenuItem =
  | { separator: true }
  | {
      label: string;
      /** Shortcut shown on the right (display only). */
      hint?: string;
      /** Kind icon before the label (for items that create or change a kind). */
      icon?: KindRef;
      action?(): void;
      items?: MenuItem[];
      disabled?: boolean;
      /** Tooltip: why a disabled item cannot run. */
      title?: string;
      checked?: boolean;
      danger?: boolean;
    };

type Entry = Exclude<MenuItem, { separator: true }>;
const isEntry = (i: MenuItem): i is Entry => !('separator' in i);

/** A menu at viewport point (x, y). */
export interface MenuState {
  x: number;
  y: number;
  items: MenuItem[];
  title?: string;
}

/** What a menu shows: read only while it is open. */
export type MenuContent = () => { title?: string; items: MenuItem[] };

type PositionerProps = Pick<Menu.Positioner.Props, 'anchor' | 'side' | 'align' | 'sideOffset' | 'alignOffset'>;

/** The portaled, positioned popup of a menu (or submenu); `className` adds to `ctx-menu`. */
export function MenuPopup({ className, onKeyDown, finalFocus, children, ...positioner }: PositionerProps & Pick<Menu.Popup.Props, 'onKeyDown' | 'finalFocus'> & { className?: string; children: ReactNode }) {
  return (
    <Menu.Portal container={popupRoot()}>
      <Menu.Positioner className="ui-positioner" collisionPadding={4} {...positioner} {...KEEP_EVENTS}>
        <Menu.Popup
          className={className ? `ctx-menu ${className}` : 'ctx-menu'}
          finalFocus={finalFocus}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => e.preventDefault()}
        >
          {children}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
}

function Contents({ content }: { content: MenuContent }) {
  const { title, items } = content();
  return (
    <>
      {title && <div className="ctx-title">{title}</div>}
      <MenuItems items={items} />
    </>
  );
}

function MenuItems({ items }: { items: MenuItem[] }) {
  return items.map((item, i) => (isEntry(item) ? <MenuEntry key={i} item={item} /> : <Menu.Separator key={i} className="ctx-sep" />));
}

function MenuEntry({ item }: { item: Entry }) {
  const props = {
    className: item.danger ? 'ctx-item danger' : 'ctx-item',
    label: item.label,
    disabled: item.disabled,
    title: item.title,
  };
  const body = (
    <>
      <span className="ctx-check">{item.checked && <CheckIcon size={12} />}</span>
      {item.icon && <KindIcon kind={item.icon} size={16} />}
      <span className="ctx-label">{item.label}</span>
      {item.hint && <kbd className="ctx-hint">{item.hint}</kbd>}
    </>
  );
  if (item.items) return <Submenu {...props} items={item.items}>{body}</Submenu>;
  if (item.checked !== undefined)
    return <Menu.CheckboxItem {...props} checked={item.checked} closeOnClick onClick={item.action}>{body}</Menu.CheckboxItem>;
  return <Menu.Item {...props} onClick={item.action}>{body}</Menu.Item>;
}

/** An item that opens a submenu of `items`: on hover, from the keyboard, and on a click too (Base UI
 *  leaves a mouse's to the hover, which a pointer already resting on the item never starts). */
function Submenu({ items, children, ...props }: Pick<Entry, 'label' | 'disabled' | 'title'> & { className: string; items: MenuItem[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Menu.SubmenuRoot open={open} onOpenChange={setOpen}>
      <Menu.SubmenuTrigger {...props} onClick={(e) => { if ((e.nativeEvent as PointerEvent).pointerType === 'mouse') setOpen(true); }}>
        {children}
        <span className="ctx-arrow"><ChevronRightIcon /></span>
      </Menu.SubmenuTrigger>
      <MenuPopup alignOffset={-5}>
        <MenuItems items={items} />
      </MenuPopup>
    </Menu.SubmenuRoot>
  );
}

/** A menu at a viewport point, open while mounted: `onClose` unmounts it (an item ran, Escape,
 *  a press outside, a wheel or the window losing focus). */
export function ContextMenu({ x, y, items, title, onClose }: MenuState & { onClose(): void }) {
  const anchor = usePointAnchor(x, y);
  // The menu stands for a point under it: scrolling or zooming would move the point away.
  const close = useEffectEvent(onClose);
  useEffect(() => {
    const wheel = (e: WheelEvent) => { if (!inPopup(e.target)) close(); };
    const blur = () => close();
    addEventListener('wheel', wheel, { passive: true });
    addEventListener('blur', blur);
    return () => {
      removeEventListener('wheel', wheel);
      removeEventListener('blur', blur);
    };
  }, []);
  // The menu key opens it on a participant's head: an SVG element.
  useReturnFocus();
  return (
    <Menu.Root open modal={false} onOpenChange={(open) => { if (!open) onClose(); }}>
      <MenuPopup anchor={anchor} side="bottom" align="start" finalFocus={false}>
        <Contents content={() => ({ title, items })} />
      </MenuPopup>
    </Menu.Root>
  );
}

/** One menu for many triggers (a list's ⋯ buttons): `<MenuTrigger handle={handle} payload={content}>`
 *  opens it showing that trigger's `content`. */
export function SharedMenu({ handle, ...positioner }: PositionerProps & { handle: Menu.Handle<MenuContent> }) {
  return (
    <Menu.Root handle={handle} modal={false}>
      {({ payload }) =>
        payload && (
          <MenuPopup sideOffset={4} align="start" {...positioner}>
            <Contents content={payload} />
          </MenuPopup>
        )}
    </Menu.Root>
  );
}

export const createMenuHandle = () => Menu.createHandle<MenuContent>();
export const MenuTrigger = Menu.Trigger;

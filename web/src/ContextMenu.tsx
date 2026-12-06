import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon, KindIcon, type KindRef } from './icons';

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

export interface MenuState {
  /** Names a menu its opener shows as open (the toolbar's Export button). */
  id?: string;
  x: number;
  y: number;
  items: MenuItem[];
  title?: string;
}

interface Props extends MenuState {
  onClose(): void;
  /** Submenus close on ArrowLeft back to their parent. */
  onBack?(): void;
  /** The pointer entered this (sub)menu. */
  onPointerInside?(): void;
}

/** Keyboard-navigable context menu at viewport coordinates, with nested submenus. */
export function ContextMenu({ x, y, items, title, onClose, onBack, onPointerInside }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [active, setActive] = useState(-1);
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null);
  // Leaving a submenu's item closes the submenu only after a short delay, so the pointer can
  // travel diagonally across other items into it; entering the submenu cancels the close.
  const closeTimer = useRef<number | undefined>(undefined);
  const cancelClose = () => clearTimeout(closeTimer.current);
  const closeSubSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setSub(null), 300);
  };
  useEffect(() => cancelClose, []);

  // Keep the menu inside the viewport.
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({ x: Math.max(4, Math.min(x, innerWidth - r.width - 4)), y: Math.max(4, Math.min(y, innerHeight - r.height - 4)) });
  }, [x, y]);

  useEffect(() => {
    if (onBack) return; // the root menu owns the global listeners
    const close = (e: Event) => {
      if (!(e.target instanceof Node) || !(e.target as Element).closest?.('.ctx-menu')) onClose();
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('wheel', onClose, { passive: true });
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('wheel', onClose);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose, onBack]);

  // Closed, the menu gives the focus back to what had it (a participant's head the menu key opened
  // it on), unless what it ran put the focus somewhere.
  useEffect(() => {
    if (onBack) return;
    const opener = document.activeElement;
    return () => {
      const back = opener instanceof HTMLElement || opener instanceof SVGElement ? opener : null;
      if (document.activeElement === document.body && back?.isConnected) back.focus({ preventScroll: true });
    };
  }, [onBack]);

  useEffect(() => {
    if (!sub) ref.current?.focus();
  }, [sub]);

  const openSub = (index: number) => {
    const el = ref.current?.querySelector<HTMLElement>(`[data-index="${index}"]`);
    const r = el?.getBoundingClientRect();
    if (r) setSub({ index, x: r.right - 2, y: r.top - 5 });
  };

  const activate = (index: number) => {
    const item = items[index];
    if (!item || !isEntry(item) || item.disabled) return;
    if (item.items) openSub(index);
    else {
      onClose();
      item.action?.();
    }
  };

  const move = (dir: 1 | -1) => {
    for (let i = 1; i <= items.length; i++) {
      const next = (active + dir * i + items.length * 2) % items.length;
      const item = items[next];
      if (isEntry(item) && !item.disabled) return setActive(next);
    }
  };

  const subItem = sub && items[sub.index];
  return (
    <>
      <div
        ref={ref}
        className="ctx-menu"
        role="menu"
        tabIndex={-1}
        style={{ left: pos.x, top: pos.y }}
        onContextMenu={(e) => e.preventDefault()}
        onPointerEnter={onPointerInside}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
          else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(active); }
          else if (e.key === 'ArrowRight') {
            e.preventDefault();
            const item = items[active];
            if (item && isEntry(item) && item.items && !item.disabled) openSub(active); // only opens submenus
          }
          else if (e.key === 'ArrowLeft' && onBack) onBack();
          else if (e.key === 'Escape') (onBack ?? onClose)();
        }}
      >
        {title && <div className="ctx-title">{title}</div>}
        {items.map((item, i) =>
          isEntry(item) ? (
            <button
              key={i}
              data-index={i}
              role={item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
              aria-checked={item.checked === undefined ? undefined : item.checked}
              aria-haspopup={item.items ? 'menu' : undefined}
              aria-expanded={item.items ? sub?.index === i : undefined}
              className={`ctx-item${i === active ? ' active' : ''}${item.danger ? ' danger' : ''}`}
              disabled={item.disabled}
              title={item.title}
              onPointerEnter={() => {
                setActive(i);
                if (item.items && !item.disabled) {
                  cancelClose();
                  openSub(i);
                } else if (sub) closeSubSoon();
              }}
              onClick={() => activate(i)}
            >
              <span className="ctx-check">{item.checked && <CheckIcon size={12} />}</span>
              {item.icon && <KindIcon kind={item.icon} size={16} />}
              <span className="ctx-label">{item.label}</span>
              {item.hint && <kbd className="ctx-hint">{item.hint}</kbd>}
              {item.items && <span className="ctx-arrow"><ChevronRightIcon /></span>}
            </button>
          ) : (
            <div key={i} className="ctx-sep" role="separator" />
          ),
        )}
      </div>
      {sub && subItem && isEntry(subItem) && subItem.items && (
        <ContextMenu
          x={sub.x}
          y={sub.y}
          items={subItem.items}
          onClose={onClose}
          onBack={() => setSub(null)}
          onPointerInside={cancelClose}
        />
      )}
    </>
  );
}

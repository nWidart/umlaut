import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { COMMON_KINDS, MORE_KINDS, actionsFor, hintOf, isEnabled, labelOf, type Action, type ActionContext } from './actions';
import { ELEMENT_KINDS } from './EditorDialog';
import { ChevronUpIcon, KindIcon } from './icons';
import type { ElementKind } from './model';

const NAMES = new Map(ELEMENT_KINDS);
const SHORT: Partial<Record<ElementKind, string>> = { abstract_class: 'Abstract' };

interface ButtonProps {
  icon: ReactNode;
  /** Shown next to the icon on wide canvases. */
  label: string;
  /** Accessible name and tooltip. */
  name: string;
  action: Action;
  context: ActionContext;
  className?: string;
  /** Shown after the label, also when labels are hidden. */
  badge?: ReactNode;
}

/** A dock button that runs `action`; its key binding shows in the tooltip. */
function DockButton({ icon, label, name, action, context, className, badge }: ButtonProps) {
  const key = action.keys?.[0];
  return (
    <button
      className={`dock-btn${className ? ` ${className}` : ''}`}
      aria-label={name}
      aria-keyshortcuts={key}
      title={key ? `${name} (${key})` : name}
      disabled={!isEnabled(action, context)}
      onClick={() => action.run(context)}
    >
      {icon}
      <span className="dock-label">{label}</span>
      {badge}
    </button>
  );
}

/** Floating creation dock at the bottom of the canvas. Every button runs an action from the
 *  registry, so it does what the same key, palette entry or menu item does. */
export function CanvasDock({ context }: { context: ActionContext }) {
  const byId = new Map(actionsFor(context).map((a) => [a.id, a]));
  const action = (id: string) => byId.get(id)!;
  /** The last kind picked under "More types", kept in the dock for this session. */
  const [recent, setRecent] = useState<ElementKind | null>(null);
  const [open, setOpen] = useState(false);
  const more = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    more.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !more.current?.contains(e.target)) setOpen(false);
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onMenuKey = (e: KeyboardEvent) => {
    e.stopPropagation(); // single-key shortcuts must not fire while the menu has focus
    if (e.key === 'Escape') return close();
    const items = [...(more.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    // Two columns: left/right step by one, up/down by a row.
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 } as Record<string, number>)[e.key];
    if (step === undefined || i < 0) return;
    e.preventDefault();
    items[Math.min(items.length - 1, Math.max(0, i + step))].focus();
  };

  const kindButton = (kind: ElementKind) => (
    <DockButton
      key={kind}
      icon={<KindIcon kind={kind} size={18} />}
      label={SHORT[kind] ?? NAMES.get(kind)!}
      name={NAMES.get(kind)!}
      action={action(`diagram.new.${kind}`)}
      context={context}
    />
  );

  // One class selected: the note attaches to it. Elements selected: the package wraps them.
  const addNote = action('class.addNote');
  const note = isEnabled(addNote, context) ? addNote : action('note.new');
  const wrap = action('package.wrap');
  const wrapping = isEnabled(wrap, context);

  return (
    <div className="canvas-dock" role="toolbar" aria-label="Create" data-canvas-control>
      {COMMON_KINDS.map(kindButton)}
      {recent && kindButton(recent)}
      <div
        className="dock-more"
        ref={more}
        onKeyDown={open ? onMenuKey : undefined}
        // Tabbing out closes the menu.
        onBlur={(e) => { if (!more.current?.contains(e.relatedTarget)) setOpen(false); }}
      >
        <button
          ref={trigger}
          className="dock-btn dock-more-btn"
          aria-label="More types"
          title="More types"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={!context.model}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronUpIcon />
        </button>
        {open && (
          <div className="dock-popover" role="menu" aria-label="More types">
            <div className="dock-popover-grid">
              {MORE_KINDS.map(([kind, name]) => {
                const a = action(`diagram.new.${kind}`);
                return (
                  <button
                    key={kind}
                    role="menuitem"
                    disabled={!isEnabled(a, context)}
                    onClick={() => {
                      setRecent(kind);
                      setOpen(false);
                      a.run(context);
                    }}
                  >
                    <KindIcon kind={kind} size={16} />
                    {name}
                  </button>
                );
              })}
            </div>
            <div className="dock-popover-foot">Click to place · {hintOf('palette.open')} for all actions</div>
          </div>
        )}
      </div>
      <span className="dock-sep" />
      <DockButton
        icon={<KindIcon kind="note" size={18} />}
        label="Note"
        name={note === addNote ? `Note on ${context.elements[0].name}` : 'Note'}
        action={note}
        context={context}
      />
      <DockButton
        icon={<KindIcon kind="package" size={18} />}
        label={wrapping ? 'Wrap' : 'Package'}
        badge={wrapping && <span className="count-badge">{context.elements.length}</span>}
        name={wrapping ? labelOf(wrap, context) : 'Package'}
        action={wrapping ? wrap : action('package.create')}
        context={context}
        className={wrapping ? 'on' : undefined}
      />
    </div>
  );
}

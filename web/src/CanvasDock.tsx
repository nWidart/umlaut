import { useState, type ReactNode } from 'react';
import { Menu } from '@base-ui/react/menu';
import { Toolbar } from '@base-ui/react/toolbar';
import { MenuPopup } from './ui/Menu';
import { Tip } from './ui/Tooltip';
import { COMMON_KINDS, COMMON_PARTICIPANTS, MORE_KINDS, MORE_PARTICIPANTS, ROW_INSERTS, actionById, actionsFor, hintOf, isEnabled, labelOf, type Action, type ActionContext } from './actions';
import { ELEMENT_KINDS } from './names';
import { ChevronUpIcon, KindIcon, PARTICIPANT_LABELS, type KindRef } from './icons';
import type { ElementKind, ParticipantKind } from './model';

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
    <Tip label={name} hint={key} side="top">
      <Toolbar.Button
        className={`dock-btn${className ? ` ${className}` : ''}`}
        aria-label={name}
        aria-keyshortcuts={key}
        disabled={!isEnabled(action, context)}
        onClick={() => action.run(context)}
      >
        {icon}
        <span className="dock-label">{label}</span>
        {badge}
      </Toolbar.Button>
    </Tip>
  );
}

interface Kind<K> {
  kind: K;
  name: string;
  icon: KindRef;
  action: Action;
}

/** The `⌃` button of a dock and its menu of the kinds that have no button; `onPick` runs after
 *  the picked kind's action, and `hint` says what a click does. */
function MoreKinds<K extends string>({ label, hint, kinds, context, onPick }: { label: string; hint: string; kinds: Kind<K>[]; context: ActionContext; onPick?(kind: K): void }) {
  // Two columns: left and right step by one, up and down by a row; the first arrow (the menu
  // opened by a click) goes to the first kind.
  const onGridKey = (e: Parameters<NonNullable<Menu.Popup.Props['onKeyDown']>>[0]) => {
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: 2, ArrowUp: -2 } as Record<string, number>)[e.key];
    if (step === undefined) return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const i = items.indexOf(e.target as HTMLElement);
    e.preventDefault();
    e.preventBaseUIHandler();
    items[i < 0 ? 0 : Math.min(items.length - 1, Math.max(0, i + step))].focus();
  };
  return (
    <Menu.Root modal={false}>
      <Tip label={label} side="top">
        <Toolbar.Button
          render={<Menu.Trigger />}
          className="dock-btn dock-more-btn"
          aria-label={label}
          disabled={kinds.every((k) => !isEnabled(k.action, context))}
        >
          <ChevronUpIcon />
        </Toolbar.Button>
      </Tip>
      <MenuPopup className="dock-popover" side="top" sideOffset={10} onKeyDown={onGridKey}>
        <div className="dock-popover-grid">
          {kinds.map(({ kind, name, icon, action }) => (
            <Menu.Item
              key={kind}
              className="ctx-item"
              disabled={!isEnabled(action, context)}
              onClick={() => {
                action.run(context);
                onPick?.(kind);
              }}
            >
              <KindIcon kind={icon} size={16} />
              {name}
            </Menu.Item>
          ))}
        </div>
        <div className="dock-popover-foot">{hint} · {hintOf('palette.open')} for all actions</div>
      </MenuPopup>
    </Menu.Root>
  );
}

/** Floating creation dock at the bottom of the canvas. Every button runs an action from the
 *  registry, so it does what the same key, palette entry or menu item does. */
export function CanvasDock({ context }: { context: ActionContext }) {
  const byId = new Map(actionsFor(context).map((a) => [a.id, a]));
  const action = (id: string) => byId.get(id)!;
  /** The last kind picked under "More types", kept in the dock for this session. */
  const [recent, setRecent] = useState<ElementKind | null>(null);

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
    <Toolbar.Root className="canvas-dock" aria-label="Create" data-canvas-control>
      {COMMON_KINDS.map(kindButton)}
      {recent && kindButton(recent)}
      <MoreKinds<ElementKind>
        label="More types"
        hint="Click to place"
        kinds={MORE_KINDS.map(([kind, name]) => ({ kind, name, icon: kind, action: action(`diagram.new.${kind}`) }))}
        context={context}
        onPick={setRecent}
      />
      <Toolbar.Separator className="dock-sep" />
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
    </Toolbar.Root>
  );
}

/** The creation dock of a sequence diagram: a participant of each kind, declared last; once there
 *  are participants, the rows that go below the selection, as their keys write them. */
export function SequenceDock({ context }: { context: ActionContext }) {
  const action = (kind: ParticipantKind) => actionById(`sequence.new.${kind}`);
  // Rows selected: the group wraps them.
  const wrap = actionById('sequence.wrap');
  const wrapping = isEnabled(wrap, context);
  const rowButton = (icon: KindRef, label: string, id: string) => (
    <DockButton icon={<KindIcon kind={icon} size={18} />} label={label} name={label} action={actionById(id)} context={context} />
  );
  /** The last kind picked under "More kinds", kept in the dock for this session. */
  const [recent, setRecent] = useState<ParticipantKind | null>(null);

  const kindButton = (kind: ParticipantKind) => (
    <DockButton
      key={kind}
      icon={<KindIcon kind={{ participant: kind }} size={18} />}
      label={PARTICIPANT_LABELS[kind]}
      name={PARTICIPANT_LABELS[kind]}
      action={action(kind)}
      context={context}
    />
  );

  return (
    <Toolbar.Root className="canvas-dock" aria-label="Create" data-canvas-control>
      {COMMON_PARTICIPANTS.map(kindButton)}
      {recent && kindButton(recent)}
      <MoreKinds<ParticipantKind>
        label="More kinds"
        hint="Click to add after the last"
        kinds={MORE_PARTICIPANTS.map((kind) => ({ kind, name: PARTICIPANT_LABELS[kind], icon: { participant: kind }, action: action(kind) }))}
        context={context}
        onPick={setRecent}
      />
      {!!context.sequence?.participants.length && (
        <>
          <Toolbar.Separator className="dock-sep" />
          {rowButton({ row: 'message' }, 'Message', 'sequence.draftMessage')}
          {rowButton('note', 'Note', 'sequence.insert.note')}
          <DockButton
            icon={<KindIcon kind={{ row: 'group' }} size={18} />}
            label={wrapping ? 'Wrap' : 'Group'}
            badge={wrapping && <span className="count-badge">{context.rows.length}</span>}
            name={wrapping ? labelOf(wrap, context) : 'Group'}
            action={wrapping ? wrap : actionById('sequence.insert.group')}
            context={context}
            className={wrapping ? 'on' : undefined}
          />
          <MoreKinds
            label="More rows"
            hint="Click to add below the selection"
            kinds={ROW_INSERTS.map(([row, name]) => ({ kind: row, name, icon: { row }, action: actionById(`sequence.insert.${row}`) }))}
            context={context}
          />
        </>
      )}
    </Toolbar.Root>
  );
}

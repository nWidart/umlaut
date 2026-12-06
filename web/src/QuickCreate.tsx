import { Popover } from '@base-ui/react/popover';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { COMMON_KINDS } from './actions';
import { KIND_LABELS, KindIcon, PARTICIPANT_KINDS, PARTICIPANT_LABELS, type KindRef } from './icons';
import type { ElementKind, ParticipantKind } from './model';
import { TextInput } from './TextInput';
import { refusal, type Step } from './textEdits';
import { KEEP_EVENTS, popupRoot, usePointAnchor, useReturnFocus } from './ui/popups';

/** A kind the popover offers. */
export interface QuickKind<K extends string> {
  kind: K;
  label: string;
  /** In the grid, when the label is too long for it. */
  short?: string;
  icon: KindRef;
}

/** A connection dropped where nothing is: create what it connects to there, named and of a kind
 *  picked in the popover (a class on empty canvas, a participant past the last lifeline). */
export interface QuickCreateRequest<K extends string = string> {
  /** What it makes, as the dialog is named: "New element connected from Order". */
  title: string;
  /** The first is picked. */
  kinds: QuickKind<K>[];
  /** The edit that makes it under `name` as a `kind`, with its connection. */
  steps(name: string, kind: K): Step[];
  /** After the edit ran: selects what it made. */
  created(name: string, kind: K): void;
  /** Release point on screen, where the popover opens. */
  screen: { x: number; y: number };
}

export const ELEMENT_CHOICES: QuickKind<ElementKind>[] = COMMON_KINDS.map((kind) => (
  { kind, label: KIND_LABELS[kind], short: kind === 'abstract_class' ? 'Abstract' : undefined, icon: kind }
));
export const PARTICIPANT_CHOICES: QuickKind<ParticipantKind>[] = PARTICIPANT_KINDS.map((kind) => (
  { kind, label: PARTICIPANT_LABELS[kind], icon: { participant: kind } }
));

interface Props {
  request: QuickCreateRequest;
  getText: () => string;
  /** Applies the steps as one edit; false when refused. */
  onCreate: (steps: Step[]) => boolean;
  onClose: () => void;
}

/** Name and kind of what to create where a connection was dropped, in a popover at the drop
 *  point. Enter (or Create) creates it and the connection in one edit; Escape or a press elsewhere
 *  cancels. */
export function QuickCreate({ request, getText, onCreate, onClose }: Props) {
  const { title, kinds, screen } = request;
  const [typed, setTyped] = useState('');
  const [kind, setKind] = useState(kinds[0].kind);
  const input = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const anchor = usePointAnchor(screen.x, screen.y);
  useReturnFocus();

  // Trimmed only here: the core's reason for a name with spaces inside shows as typed.
  const name = typed.trim();
  const steps = useMemo(() => request.steps(name, kind), [request, name, kind]);

  // Dry run, so the core's reason (invalid name, already exists) shows before Enter.
  const error = useMemo(() => (name ? refusal(getText(), steps) : null), [name, steps, getText]);

  const canCreate = !!name && !error;
  const create = () => {
    if (!canCreate || !onCreate(steps)) return;
    request.created(name, kind);
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    create();
  };

  return (
    <Popover.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Popover.Portal container={popupRoot()}>
        <Popover.Positioner className="ui-positioner" anchor={anchor} side="bottom" align="start" collisionPadding={8} sticky {...KEEP_EVENTS}>
          <Popover.Popup className="quick-create" aria-label={title} initialFocus={input} finalFocus={false} onKeyDown={onKeyDown}>
            <TextInput
              ref={input}
              className="mono"
              aria-label="Name"
              placeholder="Name"
              spellCheck={false}
              value={typed}
              aria-invalid={!!error}
              aria-describedby={error ? `${fieldId}-error` : undefined}
              onChange={(e) => setTyped(e.target.value)}
            />
            <div className="quick-kinds" role="radiogroup" aria-label="Kind">
              {kinds.map((k) => (
                <label key={k.kind} className={k.kind === kind ? 'checked' : ''} title={k.label}>
                  <input type="radio" name={`${fieldId}-kind`} aria-label={k.label} checked={k.kind === kind} onChange={() => setKind(k.kind)} />
                  <KindIcon kind={k.icon} size={16} />
                  {k.short ?? k.label}
                </label>
              ))}
            </div>
            {error && <p id={`${fieldId}-error`} className="quick-error" role="alert">{error}</p>}
            <div className="quick-foot">
              <span>↵ create · Esc cancel</span>
              <button type="button" className="btn primary" disabled={!canCreate} onClick={create}>Create</button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

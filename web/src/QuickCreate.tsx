import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { COMMON_KINDS } from './actions';
import { KIND_LABELS, KindIcon, PARTICIPANT_KINDS, PARTICIPANT_LABELS, type KindRef } from './icons';
import type { ElementKind, ParticipantKind } from './model';
import { TextInput } from './TextInput';
import { refusal, type Step } from './textEdits';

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

/** Name and kind of what to create where a connection was dropped. Enter (or Create) creates it
 *  and the connection in one edit; Escape or a click elsewhere cancels. */
export function QuickCreate({ request, getText, onCreate, onClose }: Props) {
  const { title, kinds, screen } = request;
  const [typed, setTyped] = useState('');
  const [kind, setKind] = useState(kinds[0].kind);
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(screen);
  const fieldId = useId();

  // Trimmed only here: the core's reason for a name with spaces inside shows as typed.
  const name = typed.trim();
  const steps = useMemo(() => request.steps(name, kind), [request, name, kind]);

  // Dry run, so the core's reason (invalid name, already exists) shows before Enter.
  const error = useMemo(() => (name ? refusal(getText(), steps) : null), [name, steps, getText]);

  // Keep the whole popover on screen: after every render (the error line changes its height)
  // and when the window resizes.
  const clamp = useCallback(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const x = Math.max(8, Math.min(screen.x, window.innerWidth - r.width - 8));
    const y = Math.max(8, Math.min(screen.y, window.innerHeight - r.height - 8));
    setAt((at) => (x === at.x && y === at.y ? at : { x, y }));
  }, [screen]);
  useLayoutEffect(clamp);
  useEffect(() => {
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [clamp]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !box.current?.contains(e.target)) onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [onClose]);

  const canCreate = !!name && !error;
  const create = () => {
    if (!canCreate || !onCreate(steps)) return;
    request.created(name, kind);
    onClose();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // canvas shortcuts must not fire while typing here
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      create();
    }
  };

  return (
    <div
      ref={box}
      className="quick-create"
      role="dialog"
      aria-label={title}
      style={{ left: at.x, top: at.y }}
      onKeyDown={onKeyDown}
    >
      <TextInput
        className="mono"
        aria-label="Name"
        placeholder="Name"
        autoFocus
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
    </div>
  );
}

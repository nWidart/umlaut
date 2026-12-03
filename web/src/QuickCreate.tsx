import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { COMMON_KINDS } from './actions';
import * as core from './core';
import { join, shortName } from './EditorDialog';
import { KIND_LABELS, KindIcon } from './icons';
import type { ElementKind, RelationKind } from './model';
import { TextInput } from './TextInput';
import { sequence, type Step } from './textEdits';

/** A connection dropped on empty canvas: create an element there, connected from `from`. */
export interface QuickCreateRequest {
  from: string;
  relation: RelationKind;
  /** Package frame under the release point (null = root). */
  pkg: string | null;
  /** Where the new box goes, in flow coordinates. */
  anchor: [number, number];
  /** Release point on screen, where the popover opens. */
  screen: { x: number; y: number };
}

const SHORT: Partial<Record<ElementKind, string>> = { abstract_class: 'Abstract' };

interface Props {
  request: QuickCreateRequest;
  getText: () => string;
  /** Applies the steps as one edit and selects `id`; false when refused. */
  onCreate: (steps: Step[], id: string) => boolean;
  onClose: () => void;
}

/** Name and kind of an element to create where a connection was dropped. Enter (or Create)
 *  creates it and the relation in one edit; Escape or a click elsewhere cancels. */
export function QuickCreate({ request, getText, onCreate, onClose }: Props) {
  const { from, relation, pkg, anchor, screen } = request;
  const [typed, setTyped] = useState('');
  const [kind, setKind] = useState<ElementKind>('class');
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(screen);
  const fieldId = useId();

  // Trimmed only here: the core's reason for a name with spaces inside shows as typed.
  const name = typed.trim();
  const id = join(pkg, name);
  const steps = useMemo((): Step[] => [
    (t) => core.addElement(t, pkg, kind, name, anchor),
    (t) => core.addRelation(t, from, id, relation),
  ], [pkg, kind, name, anchor, from, id, relation]);

  // Dry run, so the core's reason (invalid name, already exists) shows before Enter.
  const error = useMemo(() => {
    if (!name) return null;
    try {
      sequence(getText(), steps);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [name, steps, getText]);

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
    if (canCreate && onCreate(steps, id)) onClose();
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
      aria-label={`New element connected from ${shortName(from)}`}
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
        {COMMON_KINDS.map((k) => (
          <label key={k} className={k === kind ? 'checked' : ''} title={KIND_LABELS[k]}>
            <input type="radio" name={`${fieldId}-kind`} aria-label={KIND_LABELS[k]} checked={k === kind} onChange={() => setKind(k)} />
            <KindIcon kind={k} size={16} />
            {SHORT[k] ?? KIND_LABELS[k]}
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

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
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

/** Name and kind of an element to create where a connection was dropped. Enter creates it and
 *  the relation in one edit; Escape or a click elsewhere cancels. */
export function QuickCreate({ request, getText, onCreate, onClose }: Props) {
  const { from, relation, pkg, anchor, screen } = request;
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ElementKind>('class');
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(screen);
  const fieldId = useId();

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

  // Keep the whole popover on screen.
  useLayoutEffect(() => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const x = Math.max(8, Math.min(screen.x, window.innerWidth - r.width - 8));
    const y = Math.max(8, Math.min(screen.y, window.innerHeight - r.height - 8));
    if (x !== at.x || y !== at.y) setAt({ x, y });
  }, [screen, at]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Node) || !box.current?.contains(e.target)) onClose();
    };
    window.addEventListener('pointerdown', outside, true);
    return () => window.removeEventListener('pointerdown', outside, true);
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation(); // canvas shortcuts must not fire while typing here
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (name && !error && onCreate(steps, id)) onClose();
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
        value={name}
        aria-invalid={!!error}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        onChange={(e) => setName(e.target.value.trim())}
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
      <p className="quick-foot">↵ create · Esc cancel</p>
    </div>
  );
}

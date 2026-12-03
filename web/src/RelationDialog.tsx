import { useId, useMemo, useRef, useState } from 'react';
import * as core from './core';
import { KIND_ARROWS, kindLabel } from './edges';
import { EditorDialog, shortName, tail } from './EditorDialog';
import { EDITABLE_KINDS, type Model, type Relation, type RelationKind } from './model';
import { sequence, type Step } from './textEdits';

type Direction = core.RelationPatch['direction'];
const DIRECTIONS: [Direction, string][] = [[null, 'Auto'], ['up', '↑ Up'], ['down', '↓ Down'], ['left', '← Left'], ['right', '→ Right']];

interface Props {
  index: number;
  model: Model;
  getText(): string;
  onSave(steps: Step[]): boolean;
  onClose(): void;
}

/** What a relation means, in words, from where its heads are. */
export function describe(rel: Pick<Relation, 'from' | 'to' | 'kind' | 'leftHead' | 'rightHead'>): string {
  const [from, to] = [shortName(rel.from), shortName(rel.to)];
  // The decorated end: parent, whole or target.
  const [tail_, head] = rel.rightHead !== 'none' || rel.leftHead === 'none' ? [from, to] : [to, from];
  switch (rel.kind) {
    case 'extension': return `${tail_} extends ${head}`;
    case 'implementation': return `${tail_} implements ${head}`;
    case 'composition': return `${head} is composed of ${tail_}`;
    case 'aggregation': return `${head} aggregates ${tail_}`;
    case 'dependency': return `${tail_} depends on ${head}`;
    case 'directed_association': return `${tail_} navigates to ${head}`;
    case 'association': return `${from} is associated with ${to}`;
    case 'link': return `${from} is linked to ${to}`;
    default: return `${from} relates to ${to}`;
  }
}

const toPatch = (r: Relation): core.RelationPatch => ({
  from: r.from, to: r.to, kind: r.kind, label: r.label, fromCard: r.fromCard, toCard: r.toCard, direction: r.direction,
});

const samePatch = (a: core.RelationPatch, b: core.RelationPatch) =>
  a.from === b.from && a.to === b.to && a.kind === b.kind && (a.label ?? '') === (b.label ?? '') &&
  (a.fromCard ?? '') === (b.fromCard ?? '') && (a.toCard ?? '') === (b.toCard ?? '') && a.direction === b.direction;

/** Modal editor for one relation statement. */
export function RelationDialog({ index, model, getText, onSave, onClose }: Props) {
  const id = useId();
  const rel = model.relations[index];
  const initial = useMemo(() => toPatch(rel), [rel]);
  const [draft, setDraft] = useState(initial);
  const first = useRef<HTMLSelectElement>(null);
  const update = (patch: Partial<core.RelationPatch>) => setDraft((d) => ({ ...d, ...patch }));

  const elements = useMemo(
    () => model.elements.filter((e) => e.kind !== 'note').sort((a, b) => shortName(a.id).localeCompare(shortName(b.id)) || a.id.localeCompare(b.id)),
    [model],
  );
  const options = elements.map((e) => <option key={e.id} value={e.id}>{shortName(e.id)} — {tail(e.package ?? '(root)')}</option>);

  const steps = useMemo((): Step[] => [(t) => core.updateRelation(t, index, draft)], [index, draft]);
  const dryRun = useMemo(() => {
    try {
      const { text } = sequence(getText(), steps);
      const after = core.parse(text).relations[index];
      return { error: null, preview: after ? text.slice(after.range.start, after.range.end) : '', meaning: after ? describe(after) : '' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '', meaning: '' };
    }
  }, [steps, getText, index]);

  const dirty = !samePatch(draft, initial);
  const text = (v: string) => (v.trim() ? v : null);

  return (
    <EditorDialog
      title="Edit relation"
      note={dryRun.meaning && <span className="meaning">{dryRun.meaning}</span>}
      dirty={dirty}
      canSave={dirty && !dryRun.error}
      error={dryRun.error}
      preview={dryRun.preview}
      saveLabel="Save"
      onSave={() => onSave(steps)}
      onClose={onClose}
      initialFocus={first}
      className="relation-dialog"
    >
      <div className="row ends">
        <div className="field grow">
          <label htmlFor={`${id}-from`}>From</label>
          <select id={`${id}-from`} ref={first} value={draft.from} onChange={(e) => update({ from: e.target.value })}>{options}</select>
          <input
            className="card-input mono"
            aria-label="Cardinality at From"
            placeholder="cardinality, e.g. 1"
            value={draft.fromCard ?? ''}
            onChange={(e) => update({ fromCard: text(e.target.value) })}
          />
        </div>
        <button
          type="button"
          className="swap"
          title="Swap ends"
          aria-label="Swap ends"
          onClick={() => update({ from: draft.to, to: draft.from, fromCard: draft.toCard, toCard: draft.fromCard })}
        >
          ⇄
        </button>
        <div className="field grow">
          <label htmlFor={`${id}-to`}>To</label>
          <select id={`${id}-to`} value={draft.to} onChange={(e) => update({ to: e.target.value })}>{options}</select>
          <input
            className="card-input mono"
            aria-label="Cardinality at To"
            placeholder="cardinality, e.g. 0..*"
            value={draft.toCard ?? ''}
            onChange={(e) => update({ toCard: text(e.target.value) })}
          />
        </div>
      </div>

      <fieldset className="kind-list">
        <legend>Type</legend>
        {EDITABLE_KINDS.map((k: RelationKind) => (
          <label key={k} className={draft.kind === k ? 'checked' : ''}>
            <input type="radio" name="relation-kind" value={k} checked={draft.kind === k} onChange={() => update({ kind: k })} />
            <code className="edge-arrow">{KIND_ARROWS[k]}</code>
            <span>{kindLabel(k)}</span>
          </label>
        ))}
      </fieldset>

      <div className="row">
        <div className="field grow">
          <label htmlFor={`${id}-label`}>Label</label>
          <input id={`${id}-label`} value={draft.label ?? ''} placeholder="uses >" onChange={(e) => update({ label: text(e.target.value) })} />
        </div>
        <fieldset className="field direction">
          <legend>Layout direction</legend>
          <div className="segmented">
            {DIRECTIONS.map(([d, label]) => (
              <label key={label} className={draft.direction === d ? 'checked' : ''} title={d ? `Hint PlantUML to place To ${d} of From` : 'Let PlantUML decide'}>
                <input type="radio" name="direction" checked={draft.direction === d} onChange={() => update({ direction: d })} />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
      </div>
    </EditorDialog>
  );
}

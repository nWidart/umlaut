import { useId, useMemo, useRef, useState } from 'react';
import * as core from './core';
import { RELATION_NAMES } from './edges';
import { SwapIcon } from './icons';
import { AddOptions, EditorDialog, Section, shortName, tail, useSections } from './EditorDialog';
import { EDITABLE_KINDS, type Model, type Relation, type RelationKind } from './model';
import type { RelationRef } from './relationIds';
import { mapOffset, sequence, type Step } from './textEdits';
import { TextInput } from './TextInput';

type Direction = core.RelationPatch['direction'];
type Optional = 'label' | 'cards' | 'direction';
const DIRECTIONS: [Direction, string][] = [[null, 'Auto'], ['up', '↑ Up'], ['down', '↓ Down'], ['left', '← Left'], ['right', '→ Right']];

interface Props {
  /** Stable key of the relation (`Relation.key`). */
  relationKey: string;
  model: Model;
  getText(): string;
  /** How the core addresses the relation in the current text; null once it is gone. */
  getRef(): RelationRef | null;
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
export function RelationDialog({ relationKey, model: liveModel, getText, getRef, onSave, onClose }: Props) {
  // The diagram as it was when the dialog opened (saving changes the live model first).
  const [model] = useState(liveModel);
  const id = useId();
  const rel = model.relations.find((r) => r.key === relationKey)!;
  const initial = useMemo(() => toPatch(rel), [rel]);
  const [draft, setDraft] = useState(initial);
  const first = useRef<HTMLSelectElement>(null);
  const sections = useSections<Optional>(
    ([['label', initial.label], ['cards', initial.fromCard || initial.toCard], ['direction', initial.direction]] as const)
      .filter(([, v]) => v)
      .map(([k]) => k),
  );
  const update = (patch: Partial<core.RelationPatch>) => setDraft((d) => ({ ...d, ...patch }));

  const elements = useMemo(
    () => model.elements.filter((e) => e.kind !== 'note').sort((a, b) => shortName(a.id).localeCompare(shortName(b.id)) || a.id.localeCompare(b.id)),
    [model],
  );
  const options = elements.map((e) => <option key={e.id} value={e.id}>{shortName(e.id)} — {tail(e.package ?? '(root)')}</option>);

  // The parent passes a fresh function each render; the edit only depends on the draft.
  const refOf = useRef(getRef);
  refOf.current = getRef;
  const steps = useMemo((): Step[] => [(t) => {
    const ref = refOf.current();
    if (!ref) throw new Error('This relation is no longer in the diagram');
    return core.updateRelation(t, ref, draft);
  }], [draft]);
  const dryRun = useMemo(() => {
    try {
      const { batches, text } = sequence(getText(), steps);
      // The rewritten statement: the first relation from where the old one started.
      const at = mapOffset(batches[0], refOf.current()!.at);
      const after = core.parse(text).relations.filter((r) => r.range.start >= at).sort((a, b) => a.range.start - b.range.start)[0];
      return { error: null, preview: after ? text.slice(after.range.start, after.range.end) : '', meaning: after ? describe(after) : '' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '', meaning: '' };
    }
  }, [steps, getText]);

  const dirty = !samePatch(draft, initial);
  const text = (v: string) => (v.trim() ? v : null);

  const optional: [Optional, string][] = [['label', 'Label'], ['cards', 'Cardinalities'], ['direction', 'Layout direction']];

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
      <div className="ends">
        <div className="field grow">
          <label htmlFor={`${id}-from`}>From</label>
          <select id={`${id}-from`} value={draft.from} onChange={(e) => update({ from: e.target.value })}>{options}</select>
        </div>
        <button
          type="button"
          className="swap"
          title="Swap ends"
          aria-label="Swap ends"
          onClick={() => update({ from: draft.to, to: draft.from, fromCard: draft.toCard, toCard: draft.fromCard })}
        >
          <SwapIcon />
        </button>
        <div className="field grow">
          <label htmlFor={`${id}-to`}>To</label>
          <select id={`${id}-to`} value={draft.to} onChange={(e) => update({ to: e.target.value })}>{options}</select>
        </div>
      </div>

      <div className="field">
        <label htmlFor={`${id}-kind`}>Type</label>
        <select id={`${id}-kind`} ref={first} className="mono" value={draft.kind} onChange={(e) => update({ kind: e.target.value as RelationKind })}>
          {EDITABLE_KINDS.map((k) => (
            <option key={k} value={k}>{`${core.rewriteArrow(rel.arrow, k).padEnd(6, '\u2007')} ${RELATION_NAMES[k]}`}</option>
          ))}
        </select>
      </div>

      {sections.has('label') && (
        <Section name="label" label="Label" htmlFor={`${id}-label`} onRemove={() => { update({ label: null }); sections.hide('label'); }}>
          <TextInput id={`${id}-label`} value={draft.label ?? ''} placeholder="uses >" onChange={(e) => update({ label: text(e.target.value) })} />
        </Section>
      )}
      {sections.has('cards') && (
        <Section name="cards" label="Cardinalities" onRemove={() => { update({ fromCard: null, toCard: null }); sections.hide('cards'); }}>
          <div className="row">
            <TextInput
              className="mono grow"
              aria-label={`Cardinality at ${shortName(draft.from)}`}
              placeholder={`at ${shortName(draft.from)}, e.g. 1`}
              value={draft.fromCard ?? ''}
              onChange={(e) => update({ fromCard: text(e.target.value) })}
            />
            <TextInput
              className="mono grow"
              aria-label={`Cardinality at ${shortName(draft.to)}`}
              placeholder={`at ${shortName(draft.to)}, e.g. 0..*`}
              value={draft.toCard ?? ''}
              onChange={(e) => update({ toCard: text(e.target.value) })}
            />
          </div>
        </Section>
      )}
      {sections.has('direction') && (
        <Section name="direction" label="Layout direction" onRemove={() => { update({ direction: null }); sections.hide('direction'); }}>
          <div className="segmented" role="radiogroup" aria-label="Layout direction">
            {DIRECTIONS.map(([d, label]) => (
              <label key={label} className={draft.direction === d ? 'checked' : ''} title={d ? `Hint PlantUML to place ${shortName(draft.to)} ${d} of ${shortName(draft.from)}` : 'Let PlantUML decide'}>
                <input type="radio" name="direction" checked={draft.direction === d} onChange={() => update({ direction: d })} />
                {label}
              </label>
            ))}
          </div>
        </Section>
      )}
      <AddOptions options={optional} sections={sections} />
    </EditorDialog>
  );
}

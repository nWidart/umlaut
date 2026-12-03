import { useId, useMemo, useRef, useState } from 'react';
import type { Place } from './ClassDialog';
import * as core from './core';
import { CloseIcon } from './icons';
import { AddOptions, EditorDialog, Section, shortName, tail, useSections } from './EditorDialog';
import type { Model } from './model';
import { sequence, type Step } from './textEdits';
import { TextArea, TextInput } from './TextInput';

export type NoteRequest =
  | { mode: 'edit'; id: string }
  /** `attachTo`: create the note attached to this element; otherwise floating in `pkg`. `place`
   *  as for a new class. */
  | { mode: 'create'; pkg: string | null; anchor: [number, number]; attachTo?: string; place?: Place };

type Side = NonNullable<core.NoteSpec['attach']>['side'];
type Optional = 'attach' | 'alias' | 'links';
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

interface Props {
  request: NoteRequest;
  model: Model;
  getText(): string;
  /** Applies the steps as one undoable edit; false keeps the dialog open. */
  onSave(steps: Step[], selectId: string): boolean;
  onClose(): void;
}

const sameSpec = (a: core.NoteSpec, b: core.NoteSpec) =>
  a.text.trim() === b.text.trim() && (a.alias ?? '') === (b.alias ?? '') &&
  a.attach?.target === b.attach?.target && a.attach?.side === b.attach?.side &&
  a.links.join('\n') === b.links.join('\n');

/** Modal editor for a note: its text, floating or attached to an element, alias and links. */
export function NoteDialog({ request, model: liveModel, getText, onSave, onClose }: Props) {
  // The diagram as it was when the dialog opened (saving changes the live model first).
  const [model] = useState(liveModel);
  const id = useId();
  const initial = useMemo((): core.NoteSpec => {
    if (request.mode === 'edit') return core.noteSpec(getText(), request.id);
    return { text: '', alias: null, attach: request.attachTo ? { target: request.attachTo, side: 'right' } : null, links: [] };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [draft, setDraft] = useState(initial);
  const update = (patch: Partial<core.NoteSpec>) => setDraft((d) => ({ ...d, ...patch }));
  const textArea = useRef<HTMLTextAreaElement>(null);
  const sections = useSections<Optional>(
    ([['attach', initial.attach], ['alias', initial.alias], ['links', initial.links.length]] as const).filter(([, v]) => v).map(([k]) => k),
  );

  const elements = useMemo(
    () => model.elements
      .filter((e) => e.kind !== 'note')
      .sort((a, b) => shortName(a.id).localeCompare(shortName(b.id)) || a.id.localeCompare(b.id)),
    [model],
  );
  const label = (elId: string) => `${shortName(elId)} — ${tail(model.elements.find((e) => e.id === elId)?.package ?? '(root)')}`;

  // The id the note gets is only known after the core ran the edit.
  const result = useRef<string>('');
  const steps = useMemo((): Step[] => [(t) => {
    const r = request.mode === 'edit' ? core.updateNote(t, request.id, draft) : core.addNote(t, request.pkg, draft, request.anchor);
    result.current = r.id;
    return r.edits;
  }], [request, draft]);
  const dryRun = useMemo(() => {
    try {
      const { text } = sequence(getText(), steps);
      const note = core.parse(text).elements.find((e) => e.id === result.current);
      return { error: null, preview: note ? text.slice(note.range.start, note.range.end) : '' };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '' };
    }
  }, [steps, getText]);

  const dirty = request.mode === 'create' ? draft.text.trim() !== '' || !!draft.attach : !sameSpec(draft, initial);
  const attached = sections.has('attach');
  const attach = (target: string | null, side: Side = draft.attach?.side ?? 'right') =>
    update(target ? { attach: { target, side }, alias: null, links: [] } : { attach: null });

  return (
    <EditorDialog
      title={request.mode === 'edit' ? 'Edit note' : 'New note'}
      dirty={dirty}
      canSave={(dirty || request.mode === 'create') && !dryRun.error}
      error={draft.text.trim() ? dryRun.error : null}
      preview={dryRun.preview}
      saveLabel={request.mode === 'edit' ? 'Save' : 'Create'}
      onSave={() => onSave(steps, result.current)}
      onClose={onClose}
      initialFocus={textArea}
      className="note-dialog"
    >
      <div className="field">
        <label htmlFor={`${id}-text`}>Text</label>
        <TextArea
          id={`${id}-text`}
          ref={textArea}
          rows={4}
          value={draft.text}
          placeholder="What should readers know?"
          onChange={(e) => update({ text: e.target.value })}
        />
      </div>

      {attached && (
        <Section name="attach" label="Attached to" onRemove={() => { attach(null); sections.hide('attach'); }}>
          <div className="row">
            <div className="segmented" role="radiogroup" aria-label="Side">
              {SIDES.map((s) => (
                <label key={s} className={draft.attach?.side === s ? 'checked' : ''}>
                  <input type="radio" name={`${id}-side`} checked={draft.attach?.side === s} onChange={() => draft.attach && attach(draft.attach.target, s)} />
                  {s}
                </label>
              ))}
            </div>
            <span className="muted">of</span>
            <select
              className="grow"
              aria-label="Attached to"
              value={draft.attach?.target ?? ''}
              onChange={(e) => attach(e.target.value || null)}
            >
              <option value="" disabled>Choose an element…</option>
              {elements.map((e) => <option key={e.id} value={e.id}>{label(e.id)}</option>)}
            </select>
          </div>
        </Section>
      )}
      {!attached && sections.has('alias') && (
        <Section name="alias" label="Alias" htmlFor={`${id}-alias`} onRemove={() => { update({ alias: initial.attach ? null : initial.alias }); sections.hide('alias'); }}>
          <TextInput
            id={`${id}-alias`}
            className="mono"
            value={draft.alias ?? ''}
            placeholder="N1"
            spellCheck={false}
            onChange={(e) => update({ alias: e.target.value.trim() || null })}
          />
        </Section>
      )}
      {!attached && sections.has('links') && (
        <Section name="links" label="Linked to" onRemove={() => { update({ links: [] }); sections.hide('links'); }}>
          <div className="chips">
            {draft.links.map((l) => (
              <span key={l} className="chip mono">
                {shortName(l)}
                <button type="button" aria-label={`Unlink ${shortName(l)}`} onClick={() => update({ links: draft.links.filter((x) => x !== l) })}><CloseIcon size={12} /></button>
              </span>
            ))}
            <select
              aria-label="Link to"
              value=""
              onChange={(e) => e.target.value && update({ links: [...draft.links, e.target.value] })}
            >
              <option value="">Link to…</option>
              {elements.filter((e) => !draft.links.includes(e.id)).map((e) => <option key={e.id} value={e.id}>{label(e.id)}</option>)}
            </select>
          </div>
        </Section>
      )}
      <AddOptions
        options={attached ? [] : [['attach', 'Attach to element'], ['alias', 'Alias'], ['links', 'Links']]}
        sections={{
          has: sections.has,
          show: (k) => {
            if (k === 'attach') {
              const first = draft.links[0] ?? elements[0]?.id;
              sections.hide('alias');
              sections.hide('links');
              if (first) attach(first);
            }
            sections.show(k);
          },
        }}
      />
      {attached && <p className="muted small">PlantUML gives attached notes no alias or links; remove the attachment to name or link the note.</p>}
    </EditorDialog>
  );
}

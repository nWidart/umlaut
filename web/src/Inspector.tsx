import { Fragment, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MESSAGE_BARS, MESSAGE_STYLES, NOTE_PLACEMENTS, NOTE_SHAPES, actionById, fixedArrow, fixedEnds, fixedPlacement, hintOf, noteTargets, type ActionContext } from './actions';
import { ClassFields } from './ClassFields';
import * as core from './core';
import { RELATION_NAMES, RelationPreview, isClause, relationSentence, sentenceText } from './edges';
import { ActionButtons, ActionCheck, AddOptions, CommitInput, CommitTextArea, FieldApp, PackageOptions, Section, useApply, useSections, type FieldsProps } from './fields';
import { CloseIcon, FolderIcon, InspectorIcon, KIND_LABELS, KindIcon, PARTICIPANT_KINDS, PARTICIPANT_LABELS, SwapIcon } from './icons';
import { ArrowGlyph } from './MessageBar';
import {
  EDITABLE_KINDS,
  type Element, type ClassModel, type Group, type GroupKind, type Message, type Package, type Participant, type ParticipantKind, type Relation, type SeqEnd, type SeqItem, type SeqNote,
  type SequenceModel, type StatementRef,
} from './model';
import { ELSE_KINDS, GROUP_KINDS, takesElse } from './seqLayout';
import { join, parentOf, plural, shortName, splitList, tail, within } from './names';
import type { RelationRef } from './anchors';
import type { Place } from './geometry';
import { InspectorSplitter, RAIL_W, canDock, useInspectorWidth } from './Splitter';
import { withAt, withId, type Step } from './textEdits';
import type { Selection } from './interaction';
import { useStored } from './stored';
import { Checkbox } from './ui/Check';
import { Radio, RadioGroup } from './ui/RadioGroup';
import { Select } from './ui/Select';
import { Toggle, ToggleGroup } from './ui/ToggleGroup';
import { Tip } from './ui/Tooltip';

/**
 * Where the inspector is: docked beside the canvas when the window has room for it (canDock);
 * otherwise a rail on the right edge, which shows it floating over the canvas on demand. Whether
 * it is open and its width (the width in effect: layout) are remembered per browser.
 */
export function useInspector(win: number, sourceShown: boolean) {
  const [stored, setStored] = useStored('umlaut.inspector', ['open', 'closed'], 'open');
  const [width, setWidth] = useInspectorWidth();
  const [peek, setPeek] = useState(false);
  const roomy = canDock(win, sourceShown);
  const mode: 'docked' | 'floating' | 'rail' = stored === 'open' && roomy ? 'docked' : peek ? 'floating' : 'rail';
  const show = useCallback(() => (roomy ? setStored('open') : setPeek(true)), [roomy, setStored]);
  const hide = useCallback(() => (mode === 'floating' ? setPeek(false) : setStored('closed')), [mode, setStored]);
  const toggle = mode === 'rail' ? show : hide;
  return { mode, show, hide, toggle, width, setWidth };
}

/** A field to move the keyboard to (`data-inspect`) once the inspector shows `target`: `el:<id>`,
 *  `pkg:<id>` or `rel:<key>`, as selectionKey names it. */
export interface FocusRequest {
  target: string;
  field: string;
}

/** What the inspector shows, as one key: a new key starts it with fresh fields. */
export function selectionKey({ draft, participant, message, seqNote, item, relation, package: pkg, elements }: Pick<ActionContext, 'draft' | 'participant' | 'message' | 'seqNote' | 'item' | 'relation' | 'package' | 'elements'>) {
  if (draft) return 'draft';
  if (participant) return `participant:${participant.id}`;
  if (seqNote) return `seqNote:${seqNote.note.key}`;
  if (message) return `message:${message.key}`;
  if (item?.type === 'group') return `group:${item.key}`;
  if (relation) return `rel:${relation.key}`;
  if (pkg) return `pkg:${pkg.id}`;
  if (elements.length === 1) return `el:${elements[0].id}`;
  return elements.length ? 'selection' : 'diagram';
}

export interface InspectorProps {
  context: ActionContext & { model: ClassModel };
  getText(): string;
  /** How the core addresses relation `key` in the current text. */
  relationRef(key: string): RelationRef | null;
  /** How the core addresses an item of a sequence diagram (or a note on a message) in the current
   *  text. */
  statementRef(item: SeqItem | SeqNote): StatementRef;
  /** Where a type created from the class inspector goes, beside class `id`, for its size. */
  placeBeside(id: string): Place | undefined;
  focus: FocusRequest | null;
  onFocused(): void;
  /** Over the canvas, for a window too narrow to dock it. */
  floating: boolean;
  /** Its width in effect and the bounds of a resize, which `onResize` asks for. */
  size: { width: number; min: number; max: number };
  onResize(width: number): void;
  onClose(): void;
}

/** The right-hand panel: the fields of the selection (class, note, relation, package, several
 *  elements) or, with nothing selected, the diagram. Every field writes its own edit. */
export function Inspector({ context, getText, relationRef, statementRef, placeBeside, focus, onFocused, floating, size, onResize, onClose }: InspectorProps) {
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const { model, app, sequence, participant, message, seqNote, item, relation, package: pkg, elements } = context;
  const key = selectionKey(context);

  // Move the keyboard to the requested field once this selection's fields are rendered.
  useLayoutEffect(() => {
    if (focus?.target !== key) return;
    const el = panel.current?.querySelector<HTMLElement>(`[data-inspect="${focus.field}"]`);
    if (!el) return;
    el.focus();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
    onFocused();
  }, [focus, key, onFocused]);

  const props = { context, getText };
  let title: ReactNode = 'Diagram', body: ReactNode;
  if (context.draft) {
    title = 'New message';
    body = <DraftFields draft={context.draft} />;
  } else if (participant) {
    title = <><KindIcon kind={{ participant: participant.kind }} size={16} /><span title={participant.id}>{participant.label}</span></>;
    body = <ParticipantFields context={context} p={participant} />;
  } else if (seqNote && sequence) {
    title = <><KindIcon kind="note" size={16} />Note</>;
    body = <SeqNoteFields context={context} found={seqNote} participants={sequence.participants} statementRef={statementRef} />;
  } else if (sequence && context.rows.length > 1) {
    title = `${context.rows.length} rows selected`;
    body = <ActionButtons ids={['sequence.wrap', 'row.delete']} context={context} />;
  } else if (message && sequence) {
    title = 'Message';
    body = <MessageFields context={context} m={message} participants={sequence.participants} statementRef={statementRef} />;
  } else if (item?.type === 'group' && sequence) {
    title = 'Group';
    body = <GroupFields context={context} g={item} statementRef={statementRef} />;
  } else if (sequence) {
    body = <SequenceFields sequence={sequence} context={context} />;
  } else if (relation) {
    title = 'Relation';
    body = <RelationFields {...props} rel={relation} relationRef={relationRef} />;
  } else if (pkg) {
    title = <><FolderIcon size={14} /><span title={pkg.id}>{pkg.name}</span></>;
    body = <PackageFields {...props} pkg={pkg} />;
  } else if (elements.length === 1) {
    const el = elements[0];
    title = el.kind === 'note' ? <><KindIcon kind="note" size={16} />Note</> : <><KindIcon kind={el.kind} size={16} /><span className="mono" title={el.id}>{el.name}</span></>;
    body = el.kind === 'note' ? <NoteFields {...props} el={el} /> : <ClassFields {...props} el={el} placeBeside={placeBeside} />;
  } else if (elements.length > 1) {
    title = `${elements.length} selected`;
    body = <SelectionFields elements={elements} context={context} />;
  } else {
    body = <DiagramFields model={model} />;
  }

  return (
    <aside ref={panel} id={panelId} className={`inspector${floating ? ' floating' : ''}`} style={{ width: size.width, right: floating ? RAIL_W : undefined }} aria-label="Inspector">
      <InspectorSplitter {...size} controls={panelId} onResize={onResize} />
      <header className="inspector-head">
        <h2>{typeof title === 'string' ? <span>{title}</span> : title}</h2>
        <Tip label="Hide inspector" hint={hintOf('view.toggleInspector')}>
          <button className="icon-btn" onClick={onClose} aria-label="Hide inspector"><CloseIcon size={14} /></button>
        </Tip>
      </header>
      <FieldApp value={app}>
        <div className="inspector-body">{body}</div>
      </FieldApp>
    </aside>
  );
}

/** The collapsed inspector: a strip with a button that shows it. */
export function InspectorRail({ onOpen, selected }: { onOpen(): void; selected: boolean }) {
  return (
    <div className="inspector-rail" style={{ width: RAIL_W }}>
      <Tip label="Show inspector" hint={hintOf('view.toggleInspector')} side="left">
        <button className={`icon-btn${selected ? ' on' : ''}`} onClick={onOpen} aria-label="Show inspector">
          <InspectorIcon />
        </button>
      </Tip>
    </div>
  );
}

/** What a relation means, in words. */
const describe = (rel: Relation) => sentenceText(relationSentence(rel, shortName));

/** Elements a relation or note can point at, by short name. */
function useTargets(model: ClassModel) {
  return useMemo(() => model.elements
    .filter((e) => e.kind !== 'note')
    .sort((a, b) => shortName(a.id).localeCompare(shortName(b.id)) || a.id.localeCompare(b.id)), [model]);
}
/** `<option>`s of `targets`, by short name and package. */
const TargetOptions = ({ targets }: { targets: Element[] }) =>
  targets.map((e) => <option key={e.id} value={e.id}>{shortName(e.id)} — {tail(e.package ?? '(root)')}</option>);

type Direction = core.RelationPatch['direction'];
const DIRECTIONS: [Direction, string][] = [[null, 'Auto'], ['up', '↑ Up'], ['down', '↓ Down'], ['left', '← Left'], ['right', '→ Right']];

function RelationFields({ rel, context, relationRef }: FieldsProps & { rel: Relation; relationRef(key: string): RelationRef | null }) {
  const { model } = context;
  const id = useId();
  const targets = useTargets(model);
  const { app, apply, message } = useApply();
  const patch: core.RelationPatch = { from: rel.from, to: rel.to, kind: rel.kind, label: rel.label, fromCard: rel.fromCard, toCard: rel.toCard, direction: rel.direction };
  const steps = (p: Partial<core.RelationPatch>): Step[] => [(t) => {
    const ref = relationRef(rel.key);
    if (!ref) throw new Error('This relation is no longer in the diagram');
    return core.updateRelation(t, ref, { ...patch, ...p });
  }];
  const text = (v: string) => (v.trim() ? v.trim() : null);
  const sections = useSections({ label: rel.label, cards: rel.fromCard || rel.toCard, direction: rel.direction });
  const kinds = useMemo(() => EDITABLE_KINDS.map((k) => {
    const arrow = core.rewriteArrow(rel.arrow, k);
    return { value: k, label: `${RELATION_NAMES[k]} (${arrow})`, icon: <RelationPreview kind={k} arrow={arrow} /> };
  }), [rel.arrow]);

  if (!rel.editable) {
    return (
      <>
        <p className="meaning">{describe(rel)}</p>
        <p className="muted">
          {isClause(rel)
            ? <>Declared by <code>{rel.arrow}</code> on {shortName(rel.from)}: edit it there.</>
            : rel.arrow === 'of' ? 'An attached note: edit it on the note.' : 'A note link: edit it on the note.'}
        </p>
        <div className="inspector-actions">
          <button onClick={() => app.openRelationEditor(rel.key)}>Edit {isClause(rel) ? shortName(rel.from) : 'note'}</button>
        </div>
        <ActionButtons ids={['relation.showInSource', 'relation.delete']} context={context} />
      </>
    );
  }

  return (
    <>
      <p className="meaning">{describe(rel)}</p>
      <div className="field">
        <label htmlFor={`${id}-kind`}>Type</label>
        <Select id={`${id}-kind`} data-inspect="kind" value={rel.kind} options={kinds} onChange={(k) => app.setRelationKind(rel.key, k)} />
      </div>
      <div className="ends">
        <div className="field grow">
          <label htmlFor={`${id}-from`}>From</label>
          <select id={`${id}-from`} value={rel.from} onChange={(e) => apply(steps({ from: e.target.value }))}><TargetOptions targets={targets} /></select>
        </div>
        <Tip label="Swap ends">
          <button type="button" className="swap" aria-label="Swap ends" onClick={() => app.swapRelation(rel.key)}><SwapIcon /></button>
        </Tip>
        <div className="field grow">
          <label htmlFor={`${id}-to`}>To</label>
          <select id={`${id}-to`} value={rel.to} onChange={(e) => apply(steps({ to: e.target.value }))}><TargetOptions targets={targets} /></select>
        </div>
      </div>
      {message}
      {sections.has('label') && (
        <Section name="label" label="Label" htmlFor={`${id}-label`} onRemove={() => { if (!rel.label || apply(steps({ label: null }))) sections.hide('label'); }}>
          <CommitInput id={`${id}-label`} value={rel.label ?? ''} placeholder="uses >" steps={(v) => steps({ label: text(v) })} />
        </Section>
      )}
      {sections.has('cards') && (
        <Section name="cards" label="Cardinalities" onRemove={() => { if ((!rel.fromCard && !rel.toCard) || apply(steps({ fromCard: null, toCard: null }))) sections.hide('cards'); }}>
          <div className="row">
            {(['from', 'to'] as const).map((end) => {
              const field = end === 'from' ? 'fromCard' : 'toCard';
              return (
                <CommitInput
                  key={end}
                  className="mono grow"
                  aria-label={`Cardinality at ${shortName(rel[end])}`}
                  placeholder={`at ${shortName(rel[end])}, e.g. ${end === 'from' ? '1' : '0..*'}`}
                  value={rel[field] ?? ''}
                  steps={(v) => steps({ [field]: text(v) })}
                />
              );
            })}
          </div>
        </Section>
      )}
      {sections.has('direction') && (
        <Section name="direction" label="Layout direction" onRemove={() => { if (!rel.direction || apply(steps({ direction: null }))) sections.hide('direction'); }}>
          <RadioGroup className="segmented" aria-label="Layout direction" value={rel.direction} onChange={(direction) => apply(steps({ direction }))}>
            {DIRECTIONS.map(([d, label]) => (
              <Radio key={label} value={d} title={d ? `Hint PlantUML to place ${shortName(rel.to)} ${d} of ${shortName(rel.from)}` : 'Let PlantUML decide'}>{label}</Radio>
            ))}
          </RadioGroup>
        </Section>
      )}
      <AddOptions options={[['label', 'Label'], ['cards', 'Cardinalities'], ['direction', 'Layout direction']]} sections={sections} />
      <ActionButtons ids={['relation.showInSource', 'relation.delete']} context={context} />
    </>
  );
}

type Side = NonNullable<core.NoteSpec['attach']>['side'];
const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

function NoteFields({ el, getText, context }: FieldsProps & { el: Element }) {
  const { model } = context;
  const id = useId();
  const targets = useTargets(model);
  // The model changes with the text, so the spec is read again after every edit.
  const spec = useMemo(() => core.noteSpec(getText(), el.id), [model, el.id, getText]); // eslint-disable-line react-hooks/exhaustive-deps
  const { apply, message } = useApply();
  // The note's id follows its alias, and is known once the core has written the change.
  let next = el.id;
  const steps = (p: Partial<core.NoteSpec>): Step[] => [withId((t) => core.updateNote(t, el.id, { ...spec, ...p }), (made) => { next = made; })];
  const select = () => ({ element: next });
  const write = (p: Partial<core.NoteSpec>) => apply(steps(p), select);
  const sections = useSections({ alias: spec.alias, links: spec.links.length });
  const attached = !!spec.attach;
  const attach = (target: string | null, side: Side = spec.attach?.side ?? 'right') =>
    write(target ? { attach: { target, side }, alias: null, links: [] } : { attach: null });

  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-text`}>Text</label>
        <CommitTextArea
          id={`${id}-text`}
          data-inspect="text"
          rows={4}
          value={spec.text}
          placeholder="What should readers know?"
          steps={(text) => steps({ text })}
          select={select}
        />
        <span className="hint">⌘↵ or leaving the field saves</span>
      </div>
      {attached ? (
        <Section name="attach" label="Attached to" onRemove={() => attach(null)}>
          <RadioGroup className="segmented" aria-label="Side" value={spec.attach?.side} onChange={(side: Side) => attach(spec.attach!.target, side)}>
            {SIDES.map((s) => <Radio key={s} value={s}>{s}</Radio>)}
          </RadioGroup>
          <select aria-label="Attached to" value={spec.attach?.target ?? ''} onChange={(e) => attach(e.target.value)}>
            <TargetOptions targets={targets} />
          </select>
        </Section>
      ) : (
        <>
          {sections.has('alias') && (
            <Section name="alias" label="Alias" htmlFor={`${id}-alias`} onRemove={() => sections.hide('alias')}>
              <CommitInput
                id={`${id}-alias`}
                className="mono"
                value={spec.alias ?? ''}
                placeholder="N1"
                spellCheck={false}
                steps={(alias) => steps({ alias: alias.trim() || null })}
                select={select}
              />
            </Section>
          )}
          {sections.has('links') && (
            <Section name="links" label="Linked to" onRemove={() => { if (!spec.links.length || write({ links: [] })) sections.hide('links'); }}>
              <div className="chips">
                {spec.links.map((l) => (
                  <span key={l} className="chip mono" title={l}>
                    <span>{shortName(l)}</span>
                    <button type="button" aria-label={`Unlink ${shortName(l)}`} onClick={() => write({ links: spec.links.filter((x) => x !== l) })}><CloseIcon size={12} /></button>
                  </span>
                ))}
                <select aria-label="Link to" value="" onChange={(e) => e.target.value && write({ links: [...spec.links, e.target.value] })}>
                  <option value="">Link to…</option>
                  <TargetOptions targets={targets.filter((e) => !spec.links.includes(e.id))} />
                </select>
              </div>
            </Section>
          )}
        </>
      )}
      {message}
      {attached ? (
        <p className="muted">PlantUML gives attached notes no alias or links; remove the attachment to name or link the note.</p>
      ) : (
        <div className="add-options">
          <button type="button" onClick={() => { const first = spec.links[0] ?? targets[0]?.id; if (first) attach(first); }}>+ Attach to element</button>
          <AddOptions options={[['alias', 'Alias'], ['links', 'Links']]} sections={sections} />
        </div>
      )}
      <ActionButtons ids={['note.showInSource', 'note.delete']} context={context} />
    </>
  );
}

function PackageFields({ pkg, context }: FieldsProps & { pkg: Package }) {
  const { model } = context;
  const id = useId();
  const { app, allowed, message } = useApply();
  const classes = model.elements.filter((e) => e.package && within(e.package, pkg.id)).length;
  const packages = model.packages.filter((p) => p.id !== pkg.id && within(p.id, pkg.id)).length;
  const summary = classes || packages ? [classes && plural(classes, 'class', 'classes'), packages && plural(packages, 'package')].filter(Boolean).join(', ') : 'empty';
  // Not into itself or anything inside it.
  const parents = model.packages.filter((p) => !within(p.id, pkg.id));
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <CommitInput
          id={`${id}-name`}
          data-inspect="name"
          className="mono"
          value={pkg.name}
          spellCheck={false}
          steps={(name) => [(t) => core.renamePackage(t, pkg.id, name.trim())]}
          select={(name) => ({ package: join(parentOf(pkg.id), name.trim()) })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-parent`}>Parent package</label>
        <select
          id={`${id}-parent`}
          value={parentOf(pkg.id) ?? ''}
          onChange={(e) => {
            const target = e.target.value || null;
            // The app's move also shifts the contents into the new parent's frame.
            if (allowed([(t) => core.movePackage(t, pkg.id, target)])) app.movePackage(pkg.id, target);
          }}
        >
          <PackageOptions packages={parents} />
        </select>
      </div>
      {message}
      <p className="muted">Holds {summary}.</p>
      <ActionButtons ids={['diagram.new.class', 'package.create', 'package.showInSource', 'package.delete']} context={{ ...context, at: null }} />
    </>
  );
}

const PARTICIPANT_OPTIONS = PARTICIPANT_KINDS.map((k) => ({ value: k, label: PARTICIPANT_LABELS[k], icon: <KindIcon kind={{ participant: k }} size={16} /> }));

/** Colours PlantUML knows by name, offered as swatches; any other is typed. */
const SWATCHES = ['LightBlue', 'PaleGreen', 'Khaki', 'Orange', 'LightCoral', 'Pink', 'Plum', 'LightGray'];
/** The optional parts of a participant's declaration, in the order PlantUML reads them. */
const PARTICIPANT_PARTS: ['alias' | 'stereotype' | 'order' | 'color', string][] = [['alias', 'Alias'], ['stereotype', 'Stereotype'], ['order', 'Order'], ['color', 'Colour']];

/** The colour of a participant or a note: swatches of named colours, any other typed, removed
 *  with its ×. `select`: what to select once written. */
function ColorSection({ id, color, placeholder, steps, apply, select, onRemoved }: {
  id: string;
  color: string | null;
  placeholder: string;
  steps(value: string): Step[];
  apply(steps: Step[], select?: () => Selection): boolean;
  select?: () => Selection;
  onRemoved(): void;
}) {
  return (
    <Section name="color" label="Colour" htmlFor={id} onRemove={() => { if (!color || apply(steps(''), select)) onRemoved(); }}>
      <ToggleGroup className="swatches" aria-label="Colours" value={SWATCHES.find((c) => color?.toLowerCase() === `#${c.toLowerCase()}`) ?? null} onChange={(c) => apply(steps(c), select)}>
        {SWATCHES.map((c) => (
          <Tip key={c} label={c}>
            <Toggle value={c} className="swatch" style={{ background: c }} aria-label={c} />
          </Tip>
        ))}
      </ToggleGroup>
      <CommitInput id={id} className="mono" value={color ?? ''} spellCheck={false} placeholder={placeholder} steps={steps} select={select} />
    </Section>
  );
}

/** A participant of a sequence diagram: its name and kind, and the alias, stereotypes, order and
 *  colour its declaration can hold, each written as its own edit. */
function ParticipantFields({ p, context }: { p: Participant; context: ActionContext }) {
  const id = useId();
  const { apply, message } = useApply();
  /** The name messages use, when it is not the name shown. */
  const alias = p.id === p.label ? '' : p.id;
  const sections = useSections({ alias, stereotype: p.stereotypes.length, order: p.order !== null, color: p.color });
  // A rename or an alias changes the participant's id, known once the core has written it.
  let next = p.id;
  const select = () => ({ participant: next });
  const named = (command: (text: string) => core.ParticipantEdit): Step[] => [withId(command, (made) => { next = made; })];
  const rename = (name: string) => named((t) => core.renameParticipant(t, p.id, name));
  const setAlias = (value: string) => named((t) => core.setParticipantAlias(t, p.id, value));
  const setStereotypes = (value: string): Step[] => [(t) => core.setParticipantStereotypes(t, p.id, splitList(value))];
  const setOrder = (value: string): Step[] => [(t) => core.setParticipantOrder(t, p.id, value)];
  const setColor = (value: string): Step[] => [(t) => core.setParticipantColor(t, p.id, value)];
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <CommitInput
          id={`${id}-name`}
          data-inspect="name"
          value={p.label}
          spellCheck={false}
          steps={rename}
          select={select}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-kind`}>Kind</label>
        <Select id={`${id}-kind`} value={p.kind} options={PARTICIPANT_OPTIONS} onChange={(kind: ParticipantKind) => apply([(t) => core.setParticipantKind(t, p.id, kind)])} />
      </div>
      {sections.has('alias') && (
        <Section
          name="alias" label="Alias" htmlFor={`${id}-alias`}
          onRemove={() => {
            if (!alias || apply(setAlias(''), select)) sections.hide('alias');
          }}
        >
          <CommitInput
            id={`${id}-alias`}
            className="mono"
            value={alias}
            spellCheck={false}
            placeholder="The name messages use"
            steps={setAlias}
            select={select}
          />
        </Section>
      )}
      {sections.has('stereotype') && (
        <Section name="stereotype" label="Stereotype" htmlFor={`${id}-stereotype`} onRemove={() => { if (!p.stereotypes.length || apply(setStereotypes(''))) sections.hide('stereotype'); }}>
          <CommitInput id={`${id}-stereotype`} className="mono" value={p.stereotypes.join(', ')} spellCheck={false} placeholder="Service" steps={setStereotypes} />
        </Section>
      )}
      {sections.has('order') && (
        <Section name="order" label="Order" htmlFor={`${id}-order`} onRemove={() => { if (p.order === null || apply(setOrder(''))) sections.hide('order'); }}>
          <CommitInput id={`${id}-order`} className="mono" inputMode="numeric" value={p.order === null ? '' : String(p.order)} placeholder="10" steps={setOrder} />
          <span className="hint">Lower numbers come first; a participant without one counts as 0</span>
        </Section>
      )}
      {sections.has('color') && <ColorSection id={`${id}-color`} color={p.color} placeholder="#99FF99" steps={setColor} apply={apply} onRemoved={() => sections.hide('color')} />}
      {/* Only a declaration can give a participant another name for messages. */}
      <AddOptions options={PARTICIPANT_PARTS.filter(([part]) => part !== 'alias' || p.declared)} sections={sections} />
      {message}
      {!p.declared && (
        <>
          <p className="muted">Not declared: only messages name it. A kind, a stereotype, an order or a colour declares it too.</p>
          <ActionButtons ids={['participant.declare']} context={context} />
        </>
      )}
      <ActionButtons ids={['participant.move.left', 'participant.move.right', 'participant.showInSource', 'participant.delete']} context={context} />
    </>
  );
}

/** The message drafted on the sequence canvas: its ends, which change there, not here. */
function DraftFields({ draft }: { draft: { from: string; to: string } }) {
  const id = useId();
  const end = (name: 'from' | 'to', label: string) => (
    <div className="field">
      <label htmlFor={`${id}-${name}`}>{label}</label>
      <select id={`${id}-${name}`} disabled><option>{draft[name].replace(/\\n/g, ' ')}</option></select>
    </div>
  );
  return (
    <>
      {end('from', 'From')}
      {end('to', 'To')}
      <p className="muted">Drafted on the canvas: type its label there, where Enter writes it and Escape drops it.</p>
    </>
  );
}

/** A message of a sequence diagram: its ends, its label and its arrow, each written as its own
 *  edit. A `return` has its label only: the rest is the message's it answers. */
function MessageFields({ m, participants, context, statementRef }: { m: Message; participants: Participant[]; context: ActionContext; statementRef(item: SeqItem): StatementRef }) {
  const id = useId();
  const { apply, message } = useApply();
  // Where the message is once written, to keep it selected: an edit may move its line.
  let at = m.range.start;
  const select = () => ({ statement: at });
  const steps = (change: Partial<core.MessageSpec>): Step[] => {
    const ref = statementRef(m);
    return [core.messageUpdate(ref, m, change, (a) => { at = a; })];
  };
  /** Why the ends cannot change here: a `return` takes them from the message it answers. */
  const fixed = fixedArrow(context);
  const end = (name: 'from' | 'to', label: string) => {
    const now: SeqEnd = m[name];
    return (
      <div className="field">
        <label htmlFor={`${id}-${name}`}>{label}</label>
        {'id' in now ? (
          <select id={`${id}-${name}`} value={now.id} disabled={!!fixed} title={fixed ?? undefined} onChange={(e) => apply(steps({ [name]: { id: e.target.value } }), select)}>
            {participants.map((p) => <option key={p.id} value={p.id}>{p.label.replace(/\\n/g, ' ')}</option>)}
          </select>
        ) : (
          <select id={`${id}-${name}`} disabled title={fixedEnds(context) ?? undefined}><option>{`The diagram's ${now.edge} edge`}</option></select>
        )}
      </div>
    );
  };
  const style = MESSAGE_STYLES.find((s) => s.head === m.head && s.dashed === m.dashed);
  const bars = MESSAGE_BARS.map((b) => actionById(`message.${b.id}`));
  /** Why a bar cannot change here, when one cannot. */
  const fixedBars = bars.map((a) => a.blocked?.(context)).find(Boolean);
  return (
    <>
      {end('from', 'From')}
      {end('to', 'To')}
      <div className="field">
        <label htmlFor={`${id}-label`}>Label</label>
        <CommitInput
          id={`${id}-label`}
          data-inspect="label"
          value={m.label ?? ''}
          placeholder="None"
          steps={(text) => steps({ label: text })}
          select={select}
        />
      </div>
      {!m.isReturn && (
        <>
          <div className="field">
            <span className="label" id={`${id}-arrow`}>Arrow</span>
            <RadioGroup className="segmented" aria-labelledby={`${id}-arrow`} value={style} onChange={(s) => apply(steps({ head: s.head, dashed: s.dashed }), select)}>
              {MESSAGE_STYLES.map((s) => (
                <Radio key={s.id} value={s} title={`${s.label} (${s.arrow})`}>
                  <ArrowGlyph head={s.head} dashed={s.dashed} />
                  {s.label}
                </Radio>
              ))}
            </RadioGroup>
          </div>
          <div className="field">
            <span className="label" id={`${id}-line`}>Line</span>
            <RadioGroup className="segmented" aria-labelledby={`${id}-line`} value={m.dashed} onChange={(dashed: boolean) => apply(steps({ dashed }), select)}>
              {([['Solid', false], ['Dashed', true]] as const).map(([name, dashed]) => <Radio key={name} value={dashed}>{name}</Radio>)}
            </RadioGroup>
          </div>
        </>
      )}
      {!m.isReturn && (
        <div className="field">
          <span className="label" id={`${id}-bars`}>Activation</span>
          <div className="checks" role="group" aria-labelledby={`${id}-bars`}>
            {bars.map((a) => <ActionCheck key={a.id} action={a} context={context} />)}
          </div>
          {fixedBars && <p className="muted">{fixedBars}</p>}
        </div>
      )}
      {message}
      {m.isReturn && <p className="muted">A <code>return</code> goes back along the message it answers: its ends and its arrow are that message's.</p>}
      <ActionButtons ids={['message.reply', 'message.swap', 'message.showInSource', 'message.delete']} context={context} />
    </>
  );
}

/** A note of a sequence diagram: its text, where it is, the participants it is beside or over,
 *  its shape and its colour, each written as its own edit. A note on a message is left or right
 *  of it. */
function SeqNoteFields({ found, participants, context, statementRef }: {
  found: { note: SeqNote; on: Message | null };
  participants: Participant[];
  context: ActionContext;
  statementRef(item: SeqItem | SeqNote): StatementRef;
}) {
  const { note, on } = found;
  const id = useId();
  const { apply, message } = useApply();
  const sections = useSections({ color: note.color });
  // Where the note is once written, to keep it selected: an edit may move its line.
  let at = note.range.start;
  const select = () => ({ statement: at });
  const steps = (change: Partial<core.SeqNoteSpec>): Step[] => [core.noteUpdate(statementRef(note), note, change, (a) => { at = a; })];
  const write = (change: Partial<core.SeqNoteSpec>) => apply(steps(change), select);
  const setColor = (value: string) => steps({ color: value.trim() || null });
  const placements = NOTE_PLACEMENTS.filter(([p]) => !fixedPlacement(context, p));
  const name = (p: Participant) => p.label.replace(/\\n/g, ' ');
  const segmented = <T extends string>(field: string, label: string, options: readonly (readonly [T, string])[], now: T, pick: (value: T) => void) => (
    <div className="field">
      <span className="label" id={`${id}-${field}`}>{label}</span>
      <RadioGroup className="segmented" aria-labelledby={`${id}-${field}`} value={now} onChange={pick}>
        {options.map(([value, text]) => <Radio key={value} value={value}>{text}</Radio>)}
      </RadioGroup>
    </div>
  );
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-text`}>Text</label>
        <CommitTextArea id={`${id}-text`} data-inspect="text" rows={3} value={note.text} placeholder="What should readers know?" steps={(text) => steps({ text })} select={select} />
        <span className="hint">⌘↵ or leaving the field saves</span>
      </div>
      {segmented('placement', on ? 'Side of the message' : 'Placement', placements, note.placement, (placement) => write({ placement, over: noteTargets(context, placement) }))}
      {(note.placement === 'left' || note.placement === 'right') && !on && (
        <div className="field">
          <label htmlFor={`${id}-of`}>Beside</label>
          <select id={`${id}-of`} value={note.over[0]} onChange={(e) => write({ over: [e.target.value] })}>
            {participants.map((p) => <option key={p.id} value={p.id}>{name(p)}</option>)}
          </select>
        </div>
      )}
      {note.placement === 'over' && (
        <fieldset className="field note-over">
          <legend className="label">Over</legend>
          {participants.map((p) => {
            const checked = note.over.includes(p.id);
            // In the order of the participants, as PlantUML spans them.
            const toggle = () => write({ over: participants.filter((x) => (x.id === p.id ? !checked : note.over.includes(x.id))).map((x) => x.id) });
            return (
              <label key={p.id} className="check">
                <Checkbox checked={checked} disabled={checked && note.over.length === 1} onChange={toggle} />
                {name(p)}
              </label>
            );
          })}
        </fieldset>
      )}
      {segmented('shape', 'Shape', NOTE_SHAPES, note.shape, (shape) => write({ shape }))}
      {sections.has('color') && <ColorSection id={`${id}-color`} color={note.color} placeholder="#FFAAAA" steps={setColor} apply={apply} select={select} onRemoved={() => sections.hide('color')} />}
      <AddOptions options={[['color', 'Colour']]} sections={sections} />
      {message}
      {on && <p className="muted">On the message above it: it moves and goes with that message.</p>}
      <ActionButtons ids={['seqNote.showInSource', 'seqNote.delete']} context={context} />
    </>
  );
}

/** A group of a sequence diagram: its kind, its label, and its `else` sections with theirs, each
 *  written as its own edit. */
function GroupFields({ g, context, statementRef }: { g: Group; context: ActionContext; statementRef(item: SeqItem): StatementRef }) {
  const id = useId();
  const { apply, message } = useApply();
  // Where the group is once written, to keep it selected.
  let at = g.range.start;
  const select = () => ({ statement: at });
  const got = (a: number) => { at = a; };
  /** The steps of a core command on the group, which hear where it starts once written. */
  const steps = (command: (text: string, group: StatementRef) => core.ItemEdit): Step[] => [withAt((t) => command(t, statementRef(g)), got)];
  const label = (section: number) => (text: string) => steps((t, r) => core.setSectionLabel(t, r, section, text));
  const kind = (k: GroupKind) => steps((t, r) => core.setGroupKind(t, r, k));
  const removeElse = (section: number) => steps((t, r) => core.removeElse(t, r, section));
  // A kind PlantUML has but the canvas offers no button for stays listed while the group has it.
  const kinds = useMemo(() => [...new Set([...GROUP_KINDS, g.kind])].map((k) => ({ value: k, label: k })), [g.kind]);
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-kind`}>Kind</label>
        <Select id={`${id}-kind`} className="mono" value={g.kind} options={kinds} onChange={(k: GroupKind) => apply(kind(k), select)} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-label`}>Label</label>
        <CommitInput id={`${id}-label`} data-inspect="label" value={g.sections[0].label ?? ''} placeholder="None" steps={label(0)} select={select} />
      </div>
      {g.sections.length > 1 && (
        <fieldset className="field group-sections">
          <legend className="label">Else sections</legend>
          {g.sections.slice(1).map((s, i) => (
            <div key={s.headRange.start} className="group-section">
              <CommitInput aria-label={`Else ${i + 1} label`} value={s.label ?? ''} placeholder="else" steps={label(i + 1)} select={select} />
              <button type="button" className="icon-btn" aria-label={`Remove else ${i + 1}, keep its rows`} title="Remove else, keep its rows" onClick={() => apply(removeElse(i + 1), select)}>
                <CloseIcon size={12} />
              </button>
            </div>
          ))}
        </fieldset>
      )}
      {message}
      {!takesElse(g) && (
        <p className="muted">
          An <code>{g.kind}</code> has one section; {ELSE_KINDS.map((k, i) => <Fragment key={k}>{i ? (i < ELSE_KINDS.length - 1 ? ', ' : ' and ') : ''}<code>{k}</code></Fragment>)} take <code>else</code> sections.
        </p>
      )}
      <ActionButtons ids={['group.addElse', 'group.unwrap', 'row.showInSource', 'row.delete']} context={context} />
    </>
  );
}

function SequenceFields({ sequence, context }: { sequence: SequenceModel; context: ActionContext }) {
  const messages = (items: SeqItem[]): number =>
    items.reduce((n, it) => n + (it.type === 'message' ? 1 : it.type === 'group' ? it.sections.reduce((m, s) => m + messages(s.items), 0) : 0), 0);
  const numbering = actionById('sequence.autonumber');
  const custom = sequence.customAutonumber;
  const id = useId();
  return (
    <>
      <dl className="diagram-stats">
        <div><dt>Participants</dt><dd>{sequence.participants.length}</dd></div>
        <div><dt>Messages</dt><dd>{messages(sequence.items)}</dd></div>
      </dl>
      <div className="field">
        <label htmlFor={id}>Title</label>
        <CommitInput id={id} data-inspect="title" value={sequence.title?.text ?? ''} placeholder="None" steps={(v) => [(t) => core.setTitle(t, v)]} />
      </div>
      <div className="field">
        <ActionCheck action={numbering} context={context} label="Autonumber" toggle />
        {custom && (
          <>
            <p className="muted">{numbering.blocked?.(context)}</p>
            <div className="inspector-actions"><button onClick={() => context.app.showInSource(custom)}>Show in source</button></div>
          </>
        )}
      </div>
      <p className="muted">
        Select a participant, a message or a note to edit it here. Double-click a name or a label to edit it on the canvas. Drag from a lifeline to another to add a message.
      </p>
    </>
  );
}

function SelectionFields({ elements, context }: { elements: Element[]; context: ActionContext }) {
  return (
    <>
      <ul className="selection-list">
        {elements.map((e) => (
          <li key={e.id}><KindIcon kind={e.kind} size={14} /><span className="mono" title={e.id}>{e.kind === 'note' ? 'Note' : e.name}</span></li>
        ))}
      </ul>
      <ActionButtons ids={['package.wrap', 'class.delete']} context={context} />
    </>
  );
}

function DiagramFields({ model }: { model: ClassModel }) {
  const counts = new Map<string, number>();
  for (const e of model.elements) counts.set(KIND_LABELS[e.kind], (counts.get(KIND_LABELS[e.kind]) ?? 0) + 1);
  const relations = model.relations.filter((r) => !r.hidden).length;
  return (
    <>
      <dl className="diagram-stats">
        {[...counts].sort((a, b) => b[1] - a[1]).map(([kind, n]) => <div key={kind}><dt>{kind}</dt><dd>{n}</dd></div>)}
        <div><dt>Relations</dt><dd>{relations}</dd></div>
        <div><dt>Packages</dt><dd>{model.packages.length}</dd></div>
      </dl>
      <p className="muted">
        Select a class, note, relation or package to edit it here. Double-click a class name or member to edit it on the canvas.
      </p>
    </>
  );
}

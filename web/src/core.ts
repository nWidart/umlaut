// Thin typed wrapper over the wasm core. The generated package lives in ./wasm (built by scripts/build-wasm.sh).
import init, * as wasm from './wasm/umlaut_wasm.js';
import type { RelationRef } from './anchors';
import { errorMessage, withAt, type Step } from './textEdits';
import type { Cause, Completion, DiagramKind, Diff, ElementKind, GroupKind, Message, Model, ParticipantKind, RelationKind, SeqEnd, SeqHead, SeqNote, Slot, StatementRef, TextEdit } from './model';

let ready: Promise<unknown> | null = null;
export function loadCore(): Promise<unknown> {
  ready ??= init();
  return ready;
}

/** The model of `text`: a class diagram's or a sequence diagram's, as the text asks; of the type
 *  `undecided` when nothing in the text decides (an empty diagram). */
export const parse = (text: string, undecided: DiagramKind = 'class'): Model => JSON.parse(wasm.parse(text, undecided === 'sequence'));

/** `text` as Mermaid text, read as `parse` reads it. */
export const toMermaid = (text: string, undecided: DiagramKind = 'class'): string => wasm.to_mermaid(text, undecided === 'sequence');

/** The diagram type `text` asks for; null when nothing in it decides (an empty diagram). */
export const detect = (text: string): DiagramKind | null => JSON.parse(wasm.detect(text));

/** What changed from the diagram `before` describes to the one `after` describes. */
export const diff = (before: string, after: string): Diff => JSON.parse(wasm.diff(before, after));

/** The edits that format `text`: two-space indentation by nesting, no trailing whitespace, no
 *  runs of blank lines, one newline at the end. */
export const format = (text: string): TextEdit[] => JSON.parse(wasm.format(text));

export const setPositions = (text: string, positions: Record<string, [number, number]>): TextEdit[] =>
  JSON.parse(wasm.set_positions(text, JSON.stringify(positions)));

export const setRelationKind = (text: string, rel: RelationRef, kind: RelationKind): TextEdit[] =>
  JSON.parse(wasm.set_relation_kind(text, JSON.stringify(rel), kind));

export const addRelation = (text: string, from: string, to: string, kind: RelationKind): TextEdit[] =>
  JSON.parse(wasm.add_relation(text, from, to, kind));

const edits = (json: string): TextEdit[] => JSON.parse(json);

/** `pkg` null = diagram root. */
export const moveElement = (text: string, id: string, pkg: string | null) => edits(wasm.move_element(text, id, pkg ?? ''));

export const renameElement = (text: string, id: string, name: string) => edits(wasm.rename_element(text, id, name));

export const addElement = (text: string, pkg: string | null, kind: ElementKind, name: string, position?: [number, number]) =>
  edits(wasm.add_element(text, pkg ?? '', kind, name, position?.[0] ?? NaN, position?.[1] ?? NaN));

export const deleteElement = (text: string, id: string) => edits(wasm.delete_element(text, id));

export const deleteRelation = (text: string, rel: RelationRef) => edits(wasm.delete_relation(text, JSON.stringify(rel)));

/** Empty text deletes the member (the body too, when it held only that member). */
export const setMember = (text: string, id: string, index: number, member: string) => edits(wasm.set_member(text, id, index, member));

/** Inserts after member `after` (default: at the end). */
export const addMember = (text: string, id: string, member: string, after?: number) =>
  edits(wasm.add_member(text, id, member, after ?? -1));

export const setElementKind = (text: string, id: string, kind: ElementKind) => edits(wasm.set_element_kind(text, id, kind));

/** Empty text removes the type parameters. */
export const setGenerics = (text: string, id: string, generics: string) => edits(wasm.set_generics(text, id, generics));

export const setStereotypes = (text: string, id: string, stereotypes: string[]) =>
  edits(wasm.set_stereotypes(text, id, JSON.stringify(stereotypes)));

/** An empty list removes the body. */
export const setMembers = (text: string, id: string, members: string[]) => edits(wasm.set_members(text, id, JSON.stringify(members)));

export type Lookup = { status: 'found'; id: string } | { status: 'ambiguous'; ids: string[] } | { status: 'missing' };

/** Resolves names as PlantUML would inside `pkg` (null = root), against the whole diagram. */
export const lookup = (text: string, pkg: string | null, names: string[]): Lookup[] =>
  JSON.parse(wasm.lookup(text, pkg ?? '', JSON.stringify(names)));

/** Names to complete while the word at `from..to` is typed; empty unless a reference goes there. */
export const completions = (text: string, from: number, to: number): Completion[] => JSON.parse(wasm.completions(text, from, to));

export const genericRefs = (generics: string): string[] => JSON.parse(wasm.generic_refs(generics));

export const memberRefs = (member: string, generics: string): string[] => JSON.parse(wasm.member_refs(member, generics));

/** Supertypes as element ids. */
export const setSupertypes = (text: string, id: string, extendsIds: string[], implementsIds: string[]) =>
  edits(wasm.set_supertypes(text, id, JSON.stringify(extendsIds), JSON.stringify(implementsIds)));

export interface RelationPatch {
  from: string;
  to: string;
  kind: RelationKind;
  label: string | null;
  fromCard: string | null;
  toCard: string | null;
  direction: 'up' | 'down' | 'left' | 'right' | null;
}

export const updateRelation = (text: string, rel: RelationRef, patch: RelationPatch) =>
  edits(wasm.update_relation(text, JSON.stringify(rel), JSON.stringify(patch)));

/** The arrow written for `kind`, keeping the existing arrow's head side, length and hints. */
export const rewriteArrow = (arrow: string, kind: RelationKind): string => wasm.rewrite_arrow(arrow, kind);

export interface NoteSpec {
  text: string;
  /** Floating notes only; left null on a new note, one is generated. */
  alias: string | null;
  attach: { target: string; side: 'top' | 'bottom' | 'left' | 'right' } | null;
  /** Elements linked with `alias .. X` (floating notes only). */
  links: string[];
}

export interface NoteEdit {
  edits: TextEdit[];
  /** The note's id afterwards (it changes with the alias). */
  id: string;
}

export const noteSpec = (text: string, id: string): NoteSpec => JSON.parse(wasm.note_spec(text, id));

/** `pkg`: where a floating note goes (null = root). */
export const addNote = (text: string, pkg: string | null, spec: NoteSpec, position?: [number, number]): NoteEdit =>
  JSON.parse(wasm.add_note(text, pkg ?? '', JSON.stringify(spec), position?.[0] ?? NaN, position?.[1] ?? NaN));

export const updateNote = (text: string, id: string, spec: NoteSpec): NoteEdit =>
  JSON.parse(wasm.update_note(text, id, JSON.stringify(spec)));

/** Declares an empty package at the top of `parent` (null = root); `position` places its frame. */
export const addPackage = (text: string, parent: string | null, name: string, position?: [number, number]) =>
  edits(wasm.add_package(text, parent ?? '', name, position?.[0] ?? NaN, position?.[1] ?? NaN));

/** Renames the package's last segment everywhere it is written. */
export const renamePackage = (text: string, id: string, name: string) => edits(wasm.rename_package(text, id, name));

/** Moves a package with its contents into `target` (null = root). */
export const movePackage = (text: string, id: string, target: string | null) => edits(wasm.move_package(text, id, target ?? ''));

/** Only empty packages can be deleted. */
export const deletePackage = (text: string, id: string) => edits(wasm.delete_package(text, id));

export interface Duplicate {
  edits: TextEdit[];
  /** The copies' ids, in the order of the originals passed in. */
  ids: string[];
}

/** Declares a copy of each element next to its original (`Order` → `Order2`), with the relation
 *  statements between copied elements; `positions`, keyed by original id, places the copies. */
export const duplicateElements = (text: string, ids: string[], positions: Record<string, [number, number]>): Duplicate =>
  JSON.parse(wasm.duplicate_elements(text, JSON.stringify(ids), JSON.stringify(positions)));

export interface ParticipantEdit {
  edits: TextEdit[];
  /** The participant's id afterwards: the name messages use for it. */
  id: string;
}

/** Declares a participant of a sequence diagram right before participant `before` in the order,
 *  else last. A name of several words is its label, with a one-word alias for messages to use. */
export const addParticipant = (text: string, kind: ParticipantKind, name: string, before: string | null = null): ParticipantEdit =>
  JSON.parse(wasm.add_participant(text, kind, name, before));

/** Renames every mention; a participant with an alias gets a new label only. */
export const renameParticipant = (text: string, id: string, name: string): ParticipantEdit =>
  JSON.parse(wasm.rename_participant(text, id, name));

/** Sets the name messages use, keeping the label; an empty alias goes back to the label alone. */
export const setParticipantAlias = (text: string, id: string, alias: string): ParticipantEdit =>
  JSON.parse(wasm.set_participant_alias(text, id, alias));

/** A participant that only messages name is declared, with those before it. */
export const setParticipantKind = (text: string, id: string, kind: ParticipantKind) => edits(wasm.set_participant_kind(text, id, kind));

/** Declares a participant that only messages name, with those before it: the order stays. */
export const declareParticipant = (text: string, id: string) => edits(wasm.declare_participant(text, id));

/** `color`: a name or a hex code, with or without `#`; empty removes it. Like a stereotype or an
 *  order, it declares a participant that only messages name. */
export const setParticipantColor = (text: string, id: string, color: string) => edits(wasm.set_participant_color(text, id, color));

export const setParticipantStereotypes = (text: string, id: string, stereotypes: string[]) =>
  edits(wasm.set_participant_stereotypes(text, id, JSON.stringify(stereotypes)));

/** `order`: a whole number that sorts the participants, those without one counting as 0; empty
 *  removes it. */
export const setParticipantOrder = (text: string, id: string, order: string) => edits(wasm.set_participant_order(text, id, order));

/** Removes the `order` of the participants `ids`, moving declarations so every participant keeps
 *  its place. */
export const removeParticipantOrders = (text: string, ids: string[]) => edits(wasm.remove_participant_orders(text, JSON.stringify(ids)));

/** `to`: the participant's place in the order afterwards, 0 the first. */
export const moveParticipant = (text: string, id: string, to: number) => edits(wasm.move_participant(text, id, to));

/** What a deleted participant takes with it: its messages, and the notes, `ref`s and
 *  `activate` lines that are only about it. */
export interface Collateral {
  messages: number;
  others: number;
}

export const deleteParticipant = (text: string, id: string): { edits: TextEdit[]; removed: Collateral } =>
  JSON.parse(wasm.delete_participant(text, id));

/** What deleting participant `id` would take with it, counted without trying the delete. */
export const participantCollateral = (text: string, id: string): Collateral => JSON.parse(wasm.participant_collateral(text, id));

/** A refused core command: its message, and what refused it. */
export interface Refused {
  message: string;
  cause: Cause | null;
}

/** The refusal a core command threw (any other error has no cause). */
export const refusedBy = (e: unknown): Refused =>
  ({ message: errorMessage(e), cause: (e instanceof Error && (e.cause as Cause | undefined)) || null });

/** What a message says. The canvas writes the heads `filled` (`>`) and `open` (`>>`). */
export interface MessageSpec {
  from: SeqEnd;
  to: SeqEnd;
  /** The arrowhead at `to`. */
  head: SeqHead;
  dashed: boolean;
  /** As written: a literal `\n` breaks its lines; null for none. */
  label: string | null;
  /** Whether it activates its receiver (`++`) and deactivates its sender (`--`), written in the
   *  form the text uses (a suffix, or `activate` lines); left out: as it does (a new message: not). */
  activate?: boolean;
  deactivate?: boolean;
}

/** What `m` says now: the spec that changes nothing. */
export const messageSpec = (m: Message): MessageSpec => ({ from: m.from, to: m.to, head: m.head, dashed: m.dashed, label: m.label });

/** What a note of a sequence diagram says. On a message it is left or right of it (`over`
 *  empty); else beside one participant, over one or more, or across them all. A line break in
 *  `text` writes it on lines of its own up to `end note`. */
export interface SeqNoteSpec {
  placement: SeqNote['placement'];
  over: string[];
  shape: SeqNote['shape'];
  text: string;
  /** `LightBlue`, `#99FF99`; null for none. */
  color: string | null;
}


/** What a new statement of a sequence diagram's body says. */
export type ItemSpec =
  | ({ type: 'message' } & MessageSpec)
  | { type: 'divider' | 'delay'; label: string | null }
  | ({ type: 'note' } & SeqNoteSpec)
  /** An empty group: its head line and its `end`. */
  | { type: 'group'; kind: GroupKind; label: string | null };

export interface ItemEdit {
  edits: TextEdit[];
  /** Where the statement starts in the edited text. */
  at: number;
}

/** Writes a statement into a gap of the body (a message between two participants that are there),
 *  with the blanks of the statement beside it. */
export const addItem = (text: string, slot: Slot, spec: ItemSpec): ItemEdit =>
  JSON.parse(wasm.add_item(text, JSON.stringify(slot), JSON.stringify(spec)));

/** Rewrites what differs from `spec`: an end, the arrow's head or line, the label, the bars it
 *  starts and ends. The side the arrow points to and its colour stay as written. */
export const updateMessage = (text: string, message: StatementRef, spec: MessageSpec): ItemEdit =>
  JSON.parse(wasm.update_message(text, JSON.stringify(message), JSON.stringify(spec)));

/** The step that changes what message `m`, at `ref`, says by `change`; `got` hears where it starts
 *  in the edited text. */
export const messageUpdate = (ref: StatementRef, m: Message, change: Partial<MessageSpec>, got: (at: number) => void): Step =>
  withAt((t) => updateMessage(t, ref, { ...messageSpec(m), ...change }), got);

/** Writes the reply to `message` right below it: a dashed arrow back (never a `return`), which ends
 *  the bar the message opened on its receiver when nothing else ends it. */
export const addReply = (text: string, message: StatementRef, label: string | null): ItemEdit =>
  JSON.parse(wasm.add_reply(text, JSON.stringify(message), label));

/** Numbers the messages with a plain `autonumber` at the top of the body, or removes it. Any
 *  other `autonumber` (a start, a format, `stop`...) is refused: the source's to change. */
export const setAutonumber = (text: string, on: boolean) => edits(wasm.set_autonumber(text, on));

/** Gives the diagram a one-line `title` (blank: none), rewriting only its text where it has one.
 *  A `title` ... `end title` block is refused: the source's to change. */
export const setTitle = (text: string, title: string) => edits(wasm.set_title(text, title));

/** Gives a message, a divider or a delay a label (blank: none), rewriting only the label where it
 *  can, or a note its text. */
export const setItemLabel = (text: string, item: StatementRef, label: string): ItemEdit =>
  JSON.parse(wasm.set_item_label(text, JSON.stringify(item), label));

/** Writes a note on message `message`, left or right of it, after the lines of its block. */
export const addMessageNote = (text: string, message: StatementRef, spec: SeqNoteSpec): ItemEdit =>
  JSON.parse(wasm.add_message_note(text, JSON.stringify(message), JSON.stringify(spec)));

/** Rewrites what differs from `spec` in note `note`: its head (shape, place, colour) and its
 *  text, onto lines of its own and back as it gains or loses line breaks. A note on a message
 *  stays on it. */
export const updateSeqNote = (text: string, note: StatementRef, spec: SeqNoteSpec): ItemEdit =>
  JSON.parse(wasm.update_sequence_note(text, JSON.stringify(note), JSON.stringify(spec)));

/** The step that changes what note `n`, at `ref`, says by `change`; `got` hears where it starts in
 *  the edited text. */
export const noteUpdate = (ref: StatementRef, n: SeqNote, change: Partial<SeqNoteSpec>, got: (at: number) => void): Step =>
  withAt((t) => updateSeqNote(t, ref, { placement: n.placement, over: n.over, shape: n.shape, text: n.text, color: n.color, ...change }), got);

/** Deletes the statements from `first` to `last` (side by side in one section; the same one for
 *  one), with all between them and the lines that depend on them (a message's notes and
 *  `activate` lines, all a group holds, the `/ note` beside a note); or a note on a message. */
export const deleteBlocks = (text: string, first: StatementRef, last: StatementRef) => edits(wasm.delete_blocks(text, JSON.stringify(first), JSON.stringify(last)));

export interface BlockMove {
  edits: TextEdit[];
  /** Where each moved statement (every item and note on a message, in text order) starts: in the
   *  text, then in the edited text. */
  moved: [number, number][];
}

/** Moves the blocks from `first` to `last` (side by side in one section; the same one for one
 *  block) into gap `slot`, with the lines that depend on them, indented as the statements there. */
export const moveBlocks = (text: string, first: StatementRef, last: StatementRef, slot: Slot): BlockMove =>
  JSON.parse(wasm.move_blocks(text, JSON.stringify(first), JSON.stringify(last), JSON.stringify(slot)));

/** Wraps the blocks from `first` to `last` (side by side in one section) in a group of `kind`
 *  labelled `label` (blank: none), indenting their lines one level; `at` is where the group starts. */
export const wrapBlocks = (text: string, first: StatementRef, last: StatementRef, kind: GroupKind, label: string): ItemEdit =>
  JSON.parse(wasm.wrap_blocks(text, JSON.stringify(first), JSON.stringify(last), kind, label));

/** Takes the head, `else` and `end` lines of a group away: what it held stays, in order, one level
 *  less indented. */
export const unwrapGroup = (text: string, group: StatementRef) => edits(wasm.unwrap_group(text, JSON.stringify(group)));

/** Changes a group's keyword only. */
export const setGroupKind = (text: string, group: StatementRef, kind: GroupKind): ItemEdit =>
  JSON.parse(wasm.set_group_kind(text, JSON.stringify(group), kind));

/** Labels section `section` of a group (0: its head line, then one per `else`; blank: none). */
export const setSectionLabel = (text: string, group: StatementRef, section: number, label: string): ItemEdit =>
  JSON.parse(wasm.set_section_label(text, JSON.stringify(group), section, label));

/** Writes an `else` into a gap of a group: what follows it in that section goes into the new one.
 *  `at` is where the `else` starts. */
export const addElse = (text: string, slot: Slot, label: string): ItemEdit =>
  JSON.parse(wasm.add_else(text, JSON.stringify(slot), label));

/** Deletes section `section` (from 1): its `else` line and every line up to the next `else` or
 *  the `end`, comments too. */
export const deleteElse = (text: string, group: StatementRef, section: number): ItemEdit =>
  JSON.parse(wasm.delete_else(text, JSON.stringify(group), section));

/** Removes the `else` opening section `section` (from 1): what it held joins the section above. */
export const removeElse = (text: string, group: StatementRef, section: number): ItemEdit =>
  JSON.parse(wasm.remove_else(text, JSON.stringify(group), section));

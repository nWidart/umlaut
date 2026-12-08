// Contract between the Rust core (crates/umlaut-wasm) and the web canvas.
// All offsets are UTF-16 code-unit offsets into the source text (CodeMirror-compatible).

export type Range = { start: number; end: number };

export type ElementKind =
  | 'class' | 'abstract_class' | 'interface' | 'enum' | 'annotation' | 'entity'
  | 'exception' | 'struct' | 'record' | 'protocol' | 'metaclass' | 'stereotype'
  | 'circle' | 'diamond' | 'note';

export interface Member {
  text: string; // raw member line, trimmed, e.g. "+getByCriteria(): Manifest" or "--" separator
  range: Range;
}

export interface Element {
  id: string; // fully qualified name, e.g. "org.example.harbor.shipping.entity.Crate"
  name: string; // short display name
  kind: ElementKind;
  package: string | null; // FQN of owning package
  generics: string | null; // "Crate" for CrateRepository<Crate>
  stereotypes: string[];
  members: Member[];
  text: string | null; // note body (notes only)
  declared: boolean; // false = created implicitly by a reference
  range: Range; // declaration statement (or first reference)
  position: [number, number] | null; // from a "' @pos <id> x y" line
  extends: string[]; // ids, from clauses and `<|--` statements
  implements: string[];
  anonymous?: true; // a note without an alias of its own (attached): nothing can link to it
}

export interface Package {
  id: string; // FQN, e.g. "org.example.harbor.shipping"
  name: string; // last segment
  parent: string | null;
  range: Range; // first statement that declares it
  position: [number, number] | null; // from a "' @pos <id> x y" line; places the frame while the package is empty
}

export type Head =
  | 'none' | 'arrow' | 'triangle' | 'diamond_filled' | 'diamond_hollow'
  | 'square' | 'cross' | 'crowfoot' | 'plus' | 'caret';

export type RelationKind =
  | 'extension' | 'implementation' | 'composition' | 'aggregation' | 'dependency'
  | 'association' | 'directed_association' | 'link' | 'other';

// Kinds accepted by set_relation_kind / add_relation.
export const EDITABLE_KINDS: RelationKind[] = [
  'extension', 'implementation', 'composition', 'aggregation',
  'dependency', 'association', 'directed_association', 'link',
];

export interface Relation {
  index: number; // position in ClassModel.relations (shifts when relations are added or removed)
  /** Stable identity assigned by the web app (anchors.ts); survives edits elsewhere. */
  key: string;
  from: string; // element id written on the left in the source
  to: string; // element id written on the right
  kind: RelationKind;
  leftHead: Head; // decoration at `from`
  rightHead: Head; // decoration at `to`
  dashed: boolean;
  label: string | null;
  fromCard: string | null;
  toCard: string | null;
  arrow: string; // raw arrow text, e.g. "<--", "*-", "..|>"
  editable: boolean; // false for `implements` / `extends` clauses and note links (owned by the note)
  hidden: boolean; // `-[hidden]-`: layout-only, not drawn
  direction: 'up' | 'down' | 'left' | 'right' | null; // layout hint written in the arrow
  range: Range;
}

export interface Diagnostic {
  severity: 'error' | 'warning';
  message: string;
  range: Range;
}

/** What refused a core command (core `Cause`), for the canvas to name it or offer the edit that
 *  lets the command through: the `cause` of the `Error` a refused command throws, or null. */
export type Cause =
  /** The `order` of these participants (ids) fixes the places: once it is removed, the command
   *  goes through. */
  | { type: 'order'; ids: string[] }
  /** The `return` that starts at `at` would answer another message. */
  | { type: 'return'; at: number }
  /** A participant is named `id` already. */
  | { type: 'taken'; id: string }
  /** The statement that starts at `at` says something only its text can change. */
  | { type: 'source'; at: number }
  /** The statements chosen are in different groups or sections: the blocks side by side from the
   *  one that starts at `first` to the one at `last` hold them whole. */
  | { type: 'cuts'; first: number; last: number };

export interface ClassModel {
  diagram: 'class';
  elements: Element[];
  packages: Package[];
  relations: Relation[];
  diagnostics: Diagnostic[];
}

export type ParticipantKind = 'participant' | 'actor' | 'boundary' | 'control' | 'entity' | 'database' | 'collections' | 'queue';

export interface Participant {
  id: string; // the name messages use: the alias when there is one
  label: string; // the text drawn; a literal `\n` breaks its lines
  kind: ParticipantKind;
  declared: boolean; // false = only messages or notes mention it
  color: string | null; // as written, e.g. "#red"
  order: number | null; // `order N`
  box: number | null; // index into SequenceModel.boxes
  stereotypes: string[];
  range: Range; // the declaration, or the first mention
  created: string | null; // key of the item that creates it: its lifeline starts there
  destroyed: string | null; // key of the item that destroys it: its lifeline ends there
}

export interface ParticipantBox {
  title: string | null;
  color: string | null;
  range: Range;
}

/** Where a message starts or ends: a participant, or an edge of the diagram (`[`, `]`; `short`
 *  for `?`, an arrow that stops near its participant). */
export type SeqEnd = { id: string } | { edge: 'left' | 'right'; short: boolean };

/** `half_*`: only the barb above (`up`) or below the line. */
export type SeqHead = 'none' | 'filled' | 'open' | 'half_up' | 'half_down' | 'open_half_up' | 'open_half_down' | 'cross';

export interface SeqNote {
  key: string;
  range: Range;
  placement: 'left' | 'right' | 'over' | 'across';
  over: string[]; // the participants it is beside or over; none on a message or across
  shape: 'note' | 'hnote' | 'rnote';
  text: string;
  color: string | null;
  aligned: boolean; // `/ note`: on the same level as the note before it
}

export interface Message {
  type: 'message';
  key: string;
  range: Range; // the message with the lines that depend on it (its notes, `activate`...)
  from: SeqEnd; // the sender and the receiver, whichever way the arrow is written
  to: SeqEnd;
  reversed: boolean; // written receiver first: `B <- A`
  arrow: string; // as written; "return" for a `return` statement
  head: SeqHead; // at `to`
  tail: SeqHead; // at `from`
  headCircle: boolean;
  tailCircle: boolean;
  dashed: boolean;
  color: string | null;
  label: string | null; // as written: a literal `\n` breaks its lines
  number: string | null; // from `autonumber`
  isReturn: boolean;
  activate: boolean; // activates its receiver
  deactivate: boolean; // deactivates its sender
  create: boolean; // creates its receiver
  destroy: boolean; // destroys its receiver
  autoactivated: number | null; // where the `autoactivate on` in effect starts: it activates its receiver whatever it says
  notes: SeqNote[]; // bare `note left` / `note right` lines right after it
}

export type GroupKind = 'alt' | 'opt' | 'loop' | 'par' | 'break' | 'critical' | 'group' | 'partition';

export interface Section {
  label: string | null;
  headRange: Range; // the `alt ...` or `else ...` line
  items: SeqItem[];
}

export interface Group {
  type: 'group';
  key: string;
  range: Range;
  kind: GroupKind;
  sections: Section[]; // the part under the head line, then one per `else`
}

type Row<T extends string, More = object> = { type: T; key: string; range: Range } & More;

/** One statement of a sequence diagram's body. `key` is unique in the model; the web app
 *  replaces the core's with a stable one (anchors.ts), which survives edits elsewhere. */
export type SeqItem =
  | Message
  | (SeqNote & { type: 'note' })
  | Group
  | Row<'divider', { label: string | null }>
  | Row<'delay', { label: string | null }>
  | Row<'space', { px: number | null }>
  | Row<'ref', { over: string[]; text: string }>
  /** An `activate` / `deactivate` / `destroy` / `create` line that is not part of a message. */
  | Row<'lifecycle', { op: 'activate' | 'deactivate' | 'destroy' | 'create'; id: string }>
  /** A statement that is not drawn: its text, as written. */
  | Row<'raw', { text: string }>;

/** How the core addresses an item of a sequence diagram's body: the UTF-16 offset where its text
 *  starts and its type, which checks that the text there is still that item. */
export interface StatementRef {
  at: number;
  kind: SeqItem['type'];
}

/** Where a new statement goes in a sequence diagram's body: above a statement, last in a section
 *  of a group (0: the one under its head line), or last in the body. Statements are named by `R`. */
export type Slot<R = StatementRef> = { before: R } | { endOf: R; section: number } | { end: true };

/** An activation bar on a participant's lifeline, between two items (by key). */
export interface Activation {
  participant: string;
  from: string;
  to: string | null; // null: nothing deactivates it
  level: number; // how many bars of the participant it is nested in
  color: string | null;
}

export interface SequenceModel {
  diagram: 'sequence';
  participants: Participant[]; // in display order
  boxes: ParticipantBox[];
  items: SeqItem[]; // the body, in text order
  activations: Activation[];
  autonumber: boolean; // an `autonumber` numbers the messages
  /** The first `autonumber` that says more than `autonumber` (a start, a step, a format, `stop`,
   *  `resume`, `inc`): the numbering is then the source's to change. */
  customAutonumber: Range | null;
  /** The last `title` of the body when it is one line, drawn over the participants; its line is
   *  also the `raw` item `key`. Null for a `title` ... `end title` block, the source's to change. */
  title: { key: string; text: string; range: Range } | null;
  diagnostics: Diagnostic[];
}

/** A name to complete in the source (core `Completion`). */
export interface Completion {
  text: string; // what to write: the shortest name that resolves to the element or participant there, quoted when it must be
  kind: { element: ElementKind } | { participant: ParticipantKind }; // some kinds (`entity`) are both
  detail: string | null; // an element's package; a participant's label when it differs from its id
}

/** What the core reads a text as: the text alone decides the diagram type. */
export type Model = ClassModel | SequenceModel;
export type DiagramKind = Model['diagram'];

/** What changed from one text to another, as the diagrams they describe (`diff` in core.ts).
 *  Comments, blank lines, formatting and a class diagram's statement order are not changes. */
export type Diff =
  | ({ diagram: 'class' } & ClassDiff)
  | ({ diagram: 'sequence' } & SequenceDiff)
  /** The texts are diagrams of different types: nothing in them compares. */
  | { diagram: 'kind_changed'; summary: DiffSummary; before: DiagramKind; after: DiagramKind };

export type DiffStatus = 'unchanged' | 'added' | 'removed' | 'changed' | 'moved'; // moved: only its `' @pos` changed

export interface DiffSummary {
  added: number;
  removed: number;
  changed: number;
  moved: number;
}

/** One field of a changed thing, by its name in the model; null on the side without a value.
 *  `order` is a place from 1; `statement` is a sequence row's first line. */
export interface FieldChange {
  field: string;
  before: string | null;
  after: string | null;
}

/** One thing of both diagrams: how each model addresses it (an id, or an index into the list that
 *  holds it), null on the side that does not have it. */
export interface DiffEntry<R> {
  status: DiffStatus;
  before: R | null;
  after: R | null;
  changes: FieldChange[];
}

/** Only what differs. */
export interface ClassDiff {
  summary: DiffSummary;
  elements: ElementDiff[]; // by Element.id
  packages: DiffEntry<string>[]; // by Package.id: added, removed or moved
  relations: RelationDiff[]; // by Relation.index
}

export type ElementDiff = DiffEntry<string> & {
  kind: ElementKind;
  name: string; // a note's first line
  members: MemberDiff[]; // the members of both sides in one order, by index; empty when the same
};

export type MemberDiff = DiffEntry<number> & { text: string };

export type RelationDiff = DiffEntry<number> & { text: string }; // `Order *-- Line : holds`

export interface SequenceDiff {
  summary: DiffSummary;
  participants: ParticipantDiff[]; // every participant of both, in one display order, by id
  rows: RowDiff[]; // both bodies as one tree
}

export type ParticipantDiff = DiffEntry<string> & { kind: ParticipantKind; name: string };

/** A statement of the body, by index into the items of its section (of the body at the top). */
export type RowDiff = DiffEntry<number> & {
  type: SeqItem['type'];
  text: string; // its first line
  sections?: SectionDiff[]; // a group's
};

/** A group's section, by index into Group.sections; the first has its group's status. */
export type SectionDiff = DiffEntry<number> & {
  text: string; // `alt paid`, `else declined`
  rows: RowDiff[];
};

// Non-overlapping, sorted, relative to the text passed in.
export interface TextEdit {
  start: number;
  end: number;
  insert: string;
}

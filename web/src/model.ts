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
  index: number; // position in Model.relations (shifts when relations are added or removed)
  /** Stable identity assigned by the web app (relationIds.ts); survives edits elsewhere. */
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

export interface Model {
  elements: Element[];
  packages: Package[];
  relations: Relation[];
  diagnostics: Diagnostic[];
}

// Non-overlapping, sorted, relative to the text passed in.
export interface TextEdit {
  start: number;
  end: number;
  insert: string;
}

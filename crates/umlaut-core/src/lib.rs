//! PlantUML core: lossless parsing and semantic models of class and sequence diagrams, and canvas
//! edits of both as text edits.

pub mod complete;
pub mod diagram;
pub mod diff;
pub mod duplicate;
pub mod edit;
pub mod format;
pub mod mermaid;
pub mod model;
pub mod notes;
pub mod package;
pub mod parser;
pub mod refactor;
pub mod sequence;
pub mod syntax;
pub mod types;

pub use complete::{Completion, completions};
pub use diagram::{Diagram, DiagramKind, detect, read, read_as};
pub use diff::{Diff, diff};
pub use duplicate::{Duplicate, duplicate_elements};
pub use edit::{Cause, EditError, TextEdit, add_relation, apply, set_positions, set_relation_kind};
pub use format::format;
pub use mermaid::to_mermaid;
pub use model::{ElementKind, Lookup, Model, RelationKind, RelationRef, analyze};
pub use notes::{Attach, NoteEdit, NoteSpec, add_note, note_spec, update_note};
pub use package::{add_package, delete_package, move_package, rename_package};
pub use parser::parse;
pub use refactor::{
    RelationPatch, add_element, add_member, delete_element, delete_relation, move_element,
    rename_element, set_element_kind, set_generics, set_member, set_members, set_stereotypes,
    set_supertypes, update_relation,
};
pub use sequence::{ParticipantKind, SequenceModel, StatementRef};
pub use types::{generic_refs, member_refs};

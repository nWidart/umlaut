//! Sequence diagrams: their grammar (on the tree the class grammar shares), their model and the
//! canvas edits of their participants.

pub mod edit;
pub mod model;
pub mod parser;

pub use edit::{
    ParticipantDelete, ParticipantEdit, Removed, add_participant, delete_participant,
    move_participant, rename_participant, set_participant_alias, set_participant_kind, statement,
};
pub use model::{
    Activation, End, Group, GroupKind, Item, LifecycleOp, Message, Note, NoteShape, Participant,
    ParticipantBox, ParticipantKind, Placement, Section, SeqHead, SequenceModel, Side,
    StatementRef,
};

/// The model of `src` read as a sequence diagram, whatever its type (see `crate::read`).
pub fn analyze(src: &str) -> SequenceModel {
    model::build(src, &parser::parse(src))
}

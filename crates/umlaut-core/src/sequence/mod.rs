//! Sequence diagrams: their grammar (on the tree the class grammar shares) and their model.

pub mod model;
pub mod parser;

pub use model::{
    Activation, End, Group, GroupKind, Item, LifecycleOp, Message, Note, NoteShape, Participant,
    ParticipantBox, ParticipantKind, Placement, Section, SeqHead, SequenceModel, Side,
};

/// The model of `src` read as a sequence diagram, whatever its type (see `crate::read`).
pub fn analyze(src: &str) -> SequenceModel {
    model::build(src, &parser::parse(src))
}

//! Sequence diagrams: their grammar (on the tree the class grammar shares), their model and the
//! canvas edits of their participants and messages.

pub mod edit;
pub mod messages;
pub mod model;
pub mod moves;
pub mod parser;

pub use edit::{
    ParticipantDelete, ParticipantEdit, Removed, add_participant, declare_participant,
    delete_participant, move_participant, participant_collateral, remove_participant_orders,
    rename_participant, set_participant_alias, set_participant_color, set_participant_kind,
    set_participant_order, set_participant_stereotypes, statement,
};
pub use messages::{MessageEdit, MessageSpec, Slot, add_message, delete_message, update_message};
pub use model::{
    Activation, End, Group, GroupKind, Item, LifecycleOp, Message, Note, NoteShape, Participant,
    ParticipantBox, ParticipantKind, Placement, Section, SeqHead, SequenceModel, Side,
    StatementRef,
};
pub use moves::{BlockMove, move_blocks};

/// The model of `src` read as a sequence diagram, whatever its type (see `crate::read`).
pub fn analyze(src: &str) -> SequenceModel {
    model::build(src, &parser::parse(src))
}

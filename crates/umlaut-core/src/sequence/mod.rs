//! Sequence diagrams: their grammar (on the tree the class grammar shares), their model and the
//! canvas edits of their participants and messages.

pub mod edit;
pub mod groups;
pub mod items;
pub mod messages;
pub mod model;
pub mod moves;
pub mod notes;
pub mod parser;

pub use edit::{
    ParticipantDelete, ParticipantEdit, Removed, add_participant, declare_participant,
    delete_participant, move_participant, participant_collateral, remove_participant_orders,
    rename_participant, set_participant_alias, set_participant_color, set_participant_kind,
    set_participant_order, set_participant_stereotypes, statement,
};
pub use groups::{
    add_else, delete_else, remove_else, set_group_kind, set_section_label, unwrap_group,
    wrap_blocks,
};
pub use items::{
    ItemEdit, ItemSpec, Slot, add_item, delete_blocks, delete_item, set_item_label, set_title,
};
pub use messages::{MessageSpec, add_reply, set_autonumber, update_message};
pub use model::{
    Activation, End, Group, GroupKind, Item, LifecycleOp, Message, Note, NoteShape, Participant,
    ParticipantBox, ParticipantKind, Placement, Section, SeqHead, SeqTitle, SequenceModel, Side,
    StatementRef,
};
pub use moves::{BlockMove, move_blocks};
pub use notes::{NoteSpec, add_message_note, update_note};

/// The model of `src` read as a sequence diagram, whatever its type (see `crate::read`).
pub fn analyze(src: &str) -> SequenceModel {
    model::build(src, &parser::parse(src))
}

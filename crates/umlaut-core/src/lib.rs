//! PlantUML class-diagram core: lossless parsing, semantic model, and canvas edits as text edits.

pub mod edit;
pub mod model;
pub mod parser;
pub mod refactor;
pub mod syntax;

pub use edit::{EditError, TextEdit, add_relation, apply, set_positions, set_relation_kind};
pub use model::{ElementKind, Model, RelationKind, analyze};
pub use parser::parse;
pub use refactor::{
    add_element, add_member, delete_element, delete_relation, move_element, rename_element,
    set_element_kind, set_member,
};

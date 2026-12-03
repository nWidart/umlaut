//! PlantUML class-diagram core: lossless parsing, semantic model, and canvas edits as text edits.

pub mod edit;
pub mod model;
pub mod parser;
pub mod syntax;

pub use edit::{EditError, TextEdit, add_relation, apply, set_positions, set_relation_kind};
pub use model::{Model, RelationKind, analyze};
pub use parser::parse;

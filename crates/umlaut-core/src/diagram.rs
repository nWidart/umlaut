//! Which diagram a text is. Like PlantUML, the text alone decides: there is no flag.
//!
//! PlantUML tries its diagram types in order, sequence before class, and keeps the first whose
//! grammar accepts every line. So a text is a sequence diagram unless a line needs the class
//! grammar: a class keyword other than `entity`, a `{` body, `package`, a relation that is not a
//! message (`<|--`, `*--`, `o--`, `..>`, `--` without a head, cardinalities, `-left->`), a note
//! placed `top` or `bottom`. A text holding only `A --> B` is a sequence diagram.

use serde::Serialize;

use crate::model::{Model, analyze};
use crate::sequence::{self, SequenceModel};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DiagramKind {
    Class,
    Sequence,
}

/// The diagram type `src` asks for. `None` when nothing in it decides: it is empty, or holds
/// only comments and statements both types accept (`title`, `skinparam`...).
pub fn detect(src: &str) -> Option<DiagramKind> {
    sequence::parser::parse(src).kind
}

/// The model of a text, by its diagram type.
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "diagram", rename_all = "snake_case")]
pub enum Diagram {
    Class(Model),
    Sequence(SequenceModel),
}

/// Reads `src` as the diagram type it asks for; as a class diagram when it is undecided.
pub fn read(src: &str) -> Diagram {
    read_as(src, DiagramKind::Class)
}

/// Reads `src` as the diagram type it asks for; as `undecided` when nothing in it decides (an
/// editor passes the type the text had before it was emptied).
pub fn read_as(src: &str, undecided: DiagramKind) -> Diagram {
    let parse = sequence::parser::parse(src);
    match parse.kind.unwrap_or(undecided) {
        DiagramKind::Sequence => Diagram::Sequence(sequence::model::build(src, &parse)),
        DiagramKind::Class => Diagram::Class(analyze(src)),
    }
}

impl Diagram {
    /// Converts every public range from UTF-8 byte offsets to UTF-16 offsets.
    pub fn into_utf16(self, src: &str) -> Self {
        match self {
            Diagram::Class(m) => Diagram::Class(m.into_utf16(src)),
            Diagram::Sequence(m) => Diagram::Sequence(m.into_utf16(src)),
        }
    }
}

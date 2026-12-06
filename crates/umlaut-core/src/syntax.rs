//! Lossless concrete syntax tree (rowan). Every byte of the source lives in exactly one token.

#[allow(non_camel_case_types)]
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[repr(u16)]
pub enum SyntaxKind {
    // Tokens
    WHITESPACE = 0,
    NEWLINE,
    COMMENT,       // ' line comment
    BLOCK_COMMENT, // /' ... '/
    DIRECTIVE,     // @startuml, @enduml
    WORD,          // identifiers and keywords, may contain '.'
    STRING,        // "quoted"
    ARROW,         // relation link: <|--, *-, ..>, -left->, ...
    LBRACE,
    RBRACE,
    GENERICS,   // <T, List<U>>
    STEREOTYPE, // <<Entity>>
    COLOR,      // #red, #line:blue
    COLON,
    COMMA,
    TEXT,   // raw text: member line, label, note line, unknown statement
    GATE,   // sequence: the diagram's edge as a message end: `[`, `]`, `?`
    SUFFIX, // sequence: lifeline shortcut after a message's target: `++`, `--`, `**`, `!!`

    // Nodes
    ROOT,
    PACKAGE,
    CLASS,
    BODY,
    MEMBER,
    NOTE,
    RELATION,
    NAME,     // declared name
    ALIAS,    // `as X`
    NAME_REF, // reference to an element
    CLAUSE,   // extends / implements list
    CARD,     // cardinality "1"
    LABEL,    // : label text
    OTHER,    // statement preserved but not interpreted
    // Sequence diagrams (sequence/parser.rs). They share NOTE, NAME, ALIAS, NAME_REF and LABEL.
    PARTICIPANT, // participant / actor / database ... declaration
    BOX,         // box ... end box
    MESSAGE,
    RETURN,
    GROUP,     // alt / opt / loop ... end, made of sections
    SECTION,   // a group's head line (or an `else` line) and the statements under it
    DIVIDER,   // == text ==
    DELAY,     // ... or ...text...
    SPACE,     // ||| or ||45||
    REF,       // ref over A, B : text
    LIFECYCLE, // activate / deactivate / destroy / create
    AUTONUMBER,
    ERROR,
}

use SyntaxKind::*;

impl From<SyntaxKind> for rowan::SyntaxKind {
    fn from(kind: SyntaxKind) -> Self {
        Self(kind as u16)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Lang {}

impl rowan::Language for Lang {
    type Kind = SyntaxKind;

    fn kind_from_raw(raw: rowan::SyntaxKind) -> SyntaxKind {
        assert!(raw.0 <= ERROR as u16);
        // SAFETY: SyntaxKind is repr(u16) and contiguous from 0 to ERROR.
        unsafe { std::mem::transmute::<u16, SyntaxKind>(raw.0) }
    }

    fn kind_to_raw(kind: SyntaxKind) -> rowan::SyntaxKind {
        kind.into()
    }
}

pub type SyntaxNode = rowan::SyntaxNode<Lang>;
pub type SyntaxToken = rowan::SyntaxToken<Lang>;
pub type SyntaxElement = rowan::NodeOrToken<SyntaxNode, SyntaxToken>;

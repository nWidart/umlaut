//! Semantic model extracted from the syntax tree.
//!
//! Name resolution follows PlantUML (verified against the reference jar):
//! - packages are namespaces; `package "a.b"` creates `a` and `a.b`;
//! - a declaration `class X` (or `class a.X`) is relative to the current package;
//! - a reference is looked up in the current package, then each ancestor, then as a unique
//!   short name anywhere; otherwise it implicitly creates a class in the current package;
//! - a leading `.` makes a name absolute.
//!
//! Processing is sequential, like PlantUML: a reference to a class declared later in another
//! package creates a new implicit class.

use std::collections::{HashMap, HashSet};

use rowan::TextRange;
use serde::{Deserialize, Serialize};

use crate::parser::{self, LEFT_HEADS, RIGHT_HEADS};
use crate::syntax::{SyntaxKind::*, SyntaxNode, SyntaxToken};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct Range {
    pub start: u32,
    pub end: u32,
}

impl From<TextRange> for Range {
    fn from(r: TextRange) -> Self {
        Range {
            start: r.start().into(),
            end: r.end().into(),
        }
    }
}

impl Range {
    pub fn slice<'a>(&self, src: &'a str) -> &'a str {
        &src[self.start as usize..self.end as usize]
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ElementKind {
    Class,
    AbstractClass,
    Interface,
    Enum,
    Annotation,
    Entity,
    Exception,
    Struct,
    Record,
    Protocol,
    Metaclass,
    Stereotype,
    Circle,
    Diamond,
    Note,
}

impl std::str::FromStr for ElementKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        serde_json::from_value(serde_json::Value::String(s.into()))
            .map_err(|_| format!("unknown element kind `{s}`"))
    }
}

impl ElementKind {
    /// Declaration keyword(s) for this kind.
    pub fn keyword(self) -> &'static str {
        match self {
            Self::Class => "class",
            Self::AbstractClass => "abstract class",
            Self::Interface => "interface",
            Self::Enum => "enum",
            Self::Annotation => "annotation",
            Self::Entity => "entity",
            Self::Exception => "exception",
            Self::Struct => "struct",
            Self::Record => "record",
            Self::Protocol => "protocol",
            Self::Metaclass => "metaclass",
            Self::Stereotype => "stereotype",
            Self::Circle => "circle",
            Self::Diamond => "diamond",
            Self::Note => "note",
        }
    }

    /// Whether PlantUML accepts this declaration for a name already used (implicit class).
    fn redeclares_implicit(self) -> bool {
        matches!(
            self,
            Self::Class
                | Self::AbstractClass
                | Self::Interface
                | Self::Enum
                | Self::Annotation
                | Self::Record
                | Self::Note
        )
    }

    fn from_keyword(kw: &str) -> Self {
        match kw {
            "abstract" => Self::AbstractClass,
            "interface" => Self::Interface,
            "enum" => Self::Enum,
            "annotation" => Self::Annotation,
            "entity" => Self::Entity,
            "exception" => Self::Exception,
            "struct" => Self::Struct,
            "record" => Self::Record,
            "protocol" => Self::Protocol,
            "metaclass" => Self::Metaclass,
            "stereotype" => Self::Stereotype,
            "circle" => Self::Circle,
            "diamond" => Self::Diamond,
            _ => Self::Class,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Member {
    pub text: String,
    pub range: Range,
}

#[derive(Serialize, Clone, Debug)]
pub struct Element {
    pub id: String,
    pub name: String,
    pub kind: ElementKind,
    pub package: Option<String>,
    pub generics: Option<String>,
    pub stereotypes: Vec<String>,
    pub members: Vec<Member>,
    pub text: Option<String>,
    pub declared: bool,
    pub range: Range,
    pub position: Option<[f64; 2]>,
    /// Ids this element extends / implements, from clauses and from `<|--` / `<|..` statements.
    pub extends: Vec<String>,
    pub implements: Vec<String>,
    /// A note without an alias of its own (an attached note): its id is generated, so nothing can
    /// link to it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub anonymous: bool,
    /// Syntax of the first declaration; `None` for implicit elements.
    #[serde(skip)]
    pub decl: Option<DeclSyntax>,
}

/// Locations inside an element's declaration statement, used by edits.
#[derive(Clone, Debug, Default)]
pub struct DeclSyntax {
    /// Keyword(s): `class`, `abstract class`, `note`.
    pub keyword: Range,
    /// The token that defines the element's id: alias if present, else the name.
    pub code: Range,
    /// The declared name (before any alias).
    pub name: Range,
    pub alias: Option<Range>,
    pub generics: Option<Range>,
    pub stereotypes: Vec<Range>,
    /// `extends ...` / `implements ...` clauses.
    pub clauses: Vec<Range>,
    pub body_open: Option<Range>,
    pub body_close: Option<Range>,
}

/// Result of resolving a name the way PlantUML would at the end of the diagram.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum Lookup {
    Found { id: String },
    Ambiguous { ids: Vec<String> },
    Missing,
}

/// PlantUML name lookup: current package, then each ancestor, then a unique short name anywhere;
/// a leading `.` makes the name absolute.
pub(crate) fn find<'a>(
    exists: impl Fn(&str) -> bool,
    ids: impl Iterator<Item = &'a str>,
    scope: &str,
    code: &str,
) -> Lookup {
    if let Some(abs) = code.strip_prefix('.') {
        return if exists(abs) {
            Lookup::Found {
                id: abs.to_string(),
            }
        } else {
            Lookup::Missing
        };
    }
    let mut s = Some(scope);
    while let Some(sc) = s {
        let candidate = join(sc, code);
        if exists(&candidate) {
            return Lookup::Found { id: candidate };
        }
        s = if sc.is_empty() {
            None
        } else {
            Some(parent_of(sc).unwrap_or(""))
        };
    }
    if code.contains('.') {
        return Lookup::Missing;
    }
    let mut matches: Vec<String> = ids
        .filter(|id| short_name(id) == code)
        .map(str::to_string)
        .collect();
    match matches.len() {
        0 => Lookup::Missing,
        1 => Lookup::Found {
            id: matches.remove(0),
        },
        _ => Lookup::Ambiguous { ids: matches },
    }
}

/// PlantUML name lookup in an `extends` / `implements` clause: a plain name only in the current
/// package, a dotted name from the root and then from the current package; a leading `.` makes
/// the name absolute.
pub(crate) fn find_in_clause(
    exists: impl Fn(&str) -> bool,
    scope: &str,
    code: &str,
) -> Option<String> {
    match code.strip_prefix('.') {
        Some(abs) => Some(abs.to_string()),
        None if code.contains('.') => [code.to_string(), join(scope, code)]
            .into_iter()
            .find(|id| exists(id)),
        None => Some(join(scope, code)),
    }
    .filter(|id| exists(id))
}

/// Where a relation comes from in the source.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Origin {
    #[default]
    Statement,
    /// `extends` / `implements` clause of a class declaration.
    Clause,
    /// `note ... of X`.
    NoteOf,
}

/// A resolved name reference.
#[derive(Clone, Debug)]
pub struct Ref {
    pub range: Range,
    pub target: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct Package {
    pub id: String,
    pub name: String,
    pub parent: Option<String>,
    pub range: Range,
    /// `}` of the last package statement that ends in this package (insertion point).
    #[serde(skip)]
    pub close: Option<Range>,
    /// `{` of that same statement.
    #[serde(skip)]
    pub open: Option<Range>,
    /// From a `' @pos` line; places the package's frame while it holds nothing.
    pub position: Option<[f64; 2]>,
}

/// One `package <name> { ... }` statement. A dotted name declares a chain of packages.
#[derive(Clone, Debug)]
pub struct PackageStmt {
    /// Innermost package this statement declares.
    pub id: String,
    /// The written name (`"a.b"`, quotes included).
    pub name: Range,
    pub range: Range,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Head {
    None,
    Arrow,
    Triangle,
    DiamondFilled,
    DiamondHollow,
    Square,
    Cross,
    Crowfoot,
    Plus,
    Caret,
}

impl Head {
    fn from_text(s: &str) -> Self {
        match s {
            "" => Self::None,
            "<|" | "|>" => Self::Triangle,
            "<" | ">" => Self::Arrow,
            "*" => Self::DiamondFilled,
            "o" => Self::DiamondHollow,
            "#" => Self::Square,
            "x" => Self::Cross,
            "}" | "{" => Self::Crowfoot,
            "+" => Self::Plus,
            _ => Self::Caret,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RelationKind {
    Extension,
    Implementation,
    Composition,
    Aggregation,
    Dependency,
    Association,
    DirectedAssociation,
    Link,
    Other,
}

impl std::str::FromStr for RelationKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        serde_json::from_value(serde_json::Value::String(s.into()))
            .map_err(|_| format!("unknown relation kind `{s}`"))
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Relation {
    pub index: usize,
    pub from: String,
    pub to: String,
    pub kind: RelationKind,
    pub left_head: Head,
    pub right_head: Head,
    pub dashed: bool,
    pub label: Option<String>,
    pub from_card: Option<String>,
    pub to_card: Option<String>,
    pub arrow: String,
    /// False for `extends` / `implements` clauses and note links, which their element's editor owns.
    pub editable: bool,
    pub hidden: bool,
    /// Layout hint written in the arrow: `up`, `down`, `left` or `right`.
    pub direction: Option<String>,
    pub range: Range,
    #[serde(skip)]
    pub arrow_range: Range,
    #[serde(skip)]
    pub origin: Origin,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    Error,
    Warning,
}

#[derive(Serialize, Clone, Debug)]
pub struct Diagnostic {
    pub severity: Severity,
    pub message: String,
    pub range: Range,
}

/// A `' @pos <id> <x> <y>` layout line.
#[derive(Clone, Debug)]
pub struct PosLine {
    pub id: String,
    pub range: Range,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Model {
    pub elements: Vec<Element>,
    pub packages: Vec<Package>,
    pub relations: Vec<Relation>,
    pub diagnostics: Vec<Diagnostic>,
    #[serde(skip)]
    pub pos_lines: Vec<PosLine>,
    /// Start of the `@enduml` line.
    #[serde(skip)]
    pub enduml: Option<u32>,
    #[serde(skip)]
    pub refs: Vec<Ref>,
    /// Every package statement, in source order.
    #[serde(skip)]
    pub package_stmts: Vec<PackageStmt>,
    /// The name (or alias) token of every class and note declaration, with the id it declares.
    #[serde(skip)]
    pub decl_names: Vec<Ref>,
}

/// How editors address a relation across edits: where its text starts (byte offset; an editor
/// maps it through its own changes) and its two ends, which check that the text there is still
/// the same relation. Indexes into `Model::relations` shift whenever a relation is added or
/// removed before it.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
pub struct RelationRef {
    pub at: u32,
    pub from: String,
    pub to: String,
}

impl From<&Relation> for RelationRef {
    fn from(r: &Relation) -> Self {
        RelationRef {
            at: r.range.start,
            from: r.from.clone(),
            to: r.to.clone(),
        }
    }
}

impl Model {
    /// The relation `r` refers to, if the text still has it.
    pub fn relation(&self, r: &RelationRef) -> Option<&Relation> {
        self.relations
            .iter()
            .find(|x| x.range.start == r.at && x.from == r.from && x.to == r.to)
    }

    pub fn element(&self, id: &str) -> Option<&Element> {
        self.elements.iter().find(|e| e.id == id)
    }

    pub fn package(&self, id: &str) -> Option<&Package> {
        self.packages.iter().find(|p| p.id == id)
    }

    /// Resolves `name` as written inside `package` (`None` = root), against the whole diagram.
    pub fn lookup(&self, package: Option<&str>, name: &str) -> Lookup {
        find(
            |id| self.element(id).is_some(),
            self.elements.iter().map(|e| e.id.as_str()),
            package.unwrap_or(""),
            name,
        )
    }

    /// Converts every public range from UTF-8 byte offsets to UTF-16 offsets.
    pub fn into_utf16(mut self, src: &str) -> Self {
        let map = Utf16Map::new(src);
        let conv = |r: &mut Range| *r = map.range(*r);
        for e in &mut self.elements {
            conv(&mut e.range);
            e.members.iter_mut().for_each(|m| conv(&mut m.range));
        }
        self.packages.iter_mut().for_each(|p| conv(&mut p.range));
        self.relations.iter_mut().for_each(|r| conv(&mut r.range));
        self.diagnostics.iter_mut().for_each(|d| conv(&mut d.range));
        self
    }
}

pub struct Utf16Map<'a> {
    src: &'a str,
}

impl<'a> Utf16Map<'a> {
    pub fn new(src: &'a str) -> Self {
        Utf16Map { src }
    }

    pub fn offset(&self, byte: u32) -> u32 {
        let prefix = &self.src[..byte as usize];
        if prefix.is_ascii() {
            byte
        } else {
            prefix.encode_utf16().count() as u32
        }
    }

    /// Byte offset of a UTF-16 offset (clamped to the text).
    pub fn byte(&self, utf16: u32) -> u32 {
        let mut units = 0u32;
        for (i, c) in self.src.char_indices() {
            if units >= utf16 {
                return i as u32;
            }
            units += c.len_utf16() as u32;
        }
        self.src.len() as u32
    }

    pub fn range(&self, r: Range) -> Range {
        Range {
            start: self.offset(r.start),
            end: self.offset(r.end),
        }
    }
}

pub fn analyze(src: &str) -> Model {
    let parse = parser::parse(src);
    let mut b = Builder {
        src,
        model: Model::default(),
        index: HashMap::new(),
        pkgs: HashSet::new(),
        scope: Vec::new(),
        anon_notes: 0,
        positions_pending: Vec::new(),
    };
    for e in &parse.errors {
        b.diag(Severity::Error, e.message.clone(), e.range.into());
    }
    b.walk(&parse.syntax());
    b.finish()
}

struct Builder<'a> {
    src: &'a str,
    model: Model,
    index: HashMap<String, usize>,
    pkgs: HashSet<String>,
    scope: Vec<String>,
    anon_notes: usize,
    positions_pending: Vec<(String, [f64; 2], Range)>,
}

/// Number of errors among the diagnostics.
pub(crate) fn error_count(m: &Model) -> usize {
    m.diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Error)
        .count()
}

pub(crate) fn join(scope: &str, name: &str) -> String {
    if scope.is_empty() {
        name.to_string()
    } else {
        format!("{scope}.{name}")
    }
}

pub(crate) fn parent_of(id: &str) -> Option<&str> {
    id.rfind('.').map(|i| &id[..i])
}

pub(crate) fn short_name(id: &str) -> &str {
    id.rsplit('.').next().unwrap_or(id)
}

pub(crate) fn unquote(s: &str) -> &str {
    s.strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .unwrap_or(s)
}

pub(crate) fn child(node: &SyntaxNode, kind: crate::syntax::SyntaxKind) -> Option<SyntaxNode> {
    node.children().find(|n| n.kind() == kind)
}

pub(crate) fn tokens(node: &SyntaxNode) -> impl Iterator<Item = SyntaxToken> {
    node.children_with_tokens().filter_map(|e| e.into_token())
}

/// Text of the name token inside a NAME / ALIAS / NAME_REF node.
fn name_text(node: &SyntaxNode) -> String {
    tokens(node)
        .find(|t| matches!(t.kind(), WORD | STRING))
        .map(|t| unquote(t.text()).to_string())
        .unwrap_or_default()
}

/// Splits an arrow into (left head, body, right head).
pub(crate) fn split_arrow(arrow: &str) -> (&str, &str, &str) {
    let line = |c: Option<char>| matches!(c, Some('-' | '.'));
    let left = LEFT_HEADS
        .iter()
        .find(|h| arrow.starts_with(**h) && line(arrow[h.len()..].chars().next()))
        .map_or(0, |h| h.len());
    let rest = &arrow[left..];
    let right = RIGHT_HEADS
        .iter()
        .find(|h| {
            rest.len() > h.len()
                && rest.ends_with(**h)
                && line(rest[..rest.len() - h.len()].chars().last())
        })
        .map_or(0, |h| h.len());
    (
        &arrow[..left],
        &rest[..rest.len() - right],
        &rest[rest.len() - right..],
    )
}

/// Direction keyword in an arrow body (`-left->`, `.u.>`), normalized.
pub(crate) fn arrow_direction(body: &str) -> Option<String> {
    let mut plain = String::new();
    let mut in_style = false;
    for c in body.chars() {
        match c {
            '[' => in_style = true,
            ']' => in_style = false,
            _ if !in_style => plain.push(c),
            _ => {}
        }
    }
    let word: String = plain.chars().filter(char::is_ascii_alphabetic).collect();
    let dir = match word.as_str() {
        "" => return None,
        "l" | "le" | "left" => "left",
        "r" | "ri" | "right" => "right",
        "u" | "up" => "up",
        "d" | "do" | "down" => "down",
        _ => return None,
    };
    Some(dir.to_string())
}

impl Relation {
    /// `(child, parent)` for generalizations, whichever way the arrow is written.
    pub fn supertype(&self) -> Option<(&str, &str)> {
        if !matches!(
            self.kind,
            RelationKind::Extension | RelationKind::Implementation
        ) {
            return None;
        }
        if self.origin == Origin::Clause || self.right_head == Head::Triangle {
            Some((&self.from, &self.to))
        } else if self.left_head == Head::Triangle {
            Some((&self.to, &self.from))
        } else {
            None
        }
    }
}

fn body_is_dashed(body: &str) -> bool {
    let mut in_style = false;
    body.chars().any(|c| {
        match c {
            '[' => in_style = true,
            ']' => in_style = false,
            _ => {}
        }
        !in_style && c == '.'
    })
}

fn classify(left: Head, right: Head, dashed: bool) -> RelationKind {
    let has = |h| left == h || right == h;
    if has(Head::Triangle) {
        if dashed {
            RelationKind::Implementation
        } else {
            RelationKind::Extension
        }
    } else if has(Head::DiamondFilled) {
        RelationKind::Composition
    } else if has(Head::DiamondHollow) {
        RelationKind::Aggregation
    } else if has(Head::Arrow) {
        if dashed {
            RelationKind::Dependency
        } else {
            RelationKind::DirectedAssociation
        }
    } else if left == Head::None && right == Head::None {
        if dashed {
            RelationKind::Link
        } else {
            RelationKind::Association
        }
    } else {
        RelationKind::Other
    }
}

impl Builder<'_> {
    fn current(&self) -> &str {
        self.scope.last().map_or("", String::as_str)
    }

    fn diag(&mut self, severity: Severity, message: String, range: Range) {
        self.model.diagnostics.push(Diagnostic {
            severity,
            message,
            range,
        });
    }

    fn walk(&mut self, node: &SyntaxNode) {
        for el in node.children_with_tokens() {
            match el {
                rowan::NodeOrToken::Token(t) => match t.kind() {
                    COMMENT => self.pos_comment(&t),
                    DIRECTIVE if t.text().starts_with("@end") => {
                        let start = usize::from(t.text_range().start());
                        let line_start = self.src[..start].rfind('\n').map_or(0, |i| i + 1);
                        self.model.enduml = Some(line_start as u32);
                    }
                    _ => {}
                },
                rowan::NodeOrToken::Node(n) => match n.kind() {
                    PACKAGE => self.package(&n),
                    CLASS => self.class(&n),
                    NOTE => self.note(&n),
                    RELATION => self.relation(&n),
                    OTHER => {
                        let text = tokens(&n)
                            .find(|t| t.kind() == TEXT)
                            .map(|t| t.text().to_string())
                            .unwrap_or_default();
                        self.diag(
                            Severity::Warning,
                            format!("not interpreted yet: `{text}`"),
                            n.text_range().into(),
                        );
                        self.walk(&n);
                    }
                    _ => {}
                },
            }
        }
    }

    fn ensure_package(&mut self, id: &str, range: Range) {
        if id.is_empty() || self.pkgs.contains(id) {
            return;
        }
        let parent = parent_of(id);
        if let Some(p) = parent {
            self.ensure_package(p, range);
        }
        self.pkgs.insert(id.to_string());
        self.model.packages.push(Package {
            id: id.to_string(),
            name: short_name(id).to_string(),
            parent: parent.map(str::to_string),
            range,
            close: None,
            open: None,
            position: None,
        });
    }

    fn package(&mut self, node: &SyntaxNode) {
        let name = child(node, NAME).map(|n| name_text(&n)).unwrap_or_default();
        let range: Range = node.text_range().into();
        let mut id = self.current().to_string();
        for seg in name.split('.').filter(|s| !s.is_empty()) {
            id = join(&id, seg);
        }
        self.ensure_package(&id, range);
        if let Some(name) = child(node, NAME) {
            self.model.package_stmts.push(PackageStmt {
                id: id.clone(),
                name: name.text_range().into(),
                range,
            });
        }
        if let Some(close) = tokens(node).find(|t| t.kind() == RBRACE)
            && let Some(p) = self.model.packages.iter_mut().find(|p| p.id == id)
        {
            p.close = Some(close.text_range().into());
            p.open = tokens(node)
                .find(|t| t.kind() == LBRACE)
                .map(|t| t.text_range().into());
        }
        self.scope.push(id);
        self.walk(node);
        self.scope.pop();
    }

    /// Declares (or completes) an element named `code` relative to the current package.
    fn declare(&mut self, code: &str, kind: ElementKind, display: &str, range: Range) -> String {
        let id = match code.strip_prefix('.') {
            Some(abs) => abs.to_string(),
            None => join(self.current(), code),
        };
        let package = parent_of(&id).map(str::to_string);
        if let Some(p) = &package {
            self.ensure_package(p, range);
        }
        if let Some(&i) = self.index.get(&id) {
            if !self.model.elements[i].declared && !kind.redeclares_implicit() {
                let msg = format!(
                    "PlantUML rejects declaring `{}` as {} after it was used; declare it before its first use",
                    short_name(&id),
                    kind.keyword()
                );
                self.diag(Severity::Error, msg, range);
            }
            let e = &mut self.model.elements[i];
            if !e.declared {
                e.range = range;
            }
            e.kind = kind;
            e.declared = true;
            e.name = display.to_string();
        } else {
            self.index.insert(id.clone(), self.model.elements.len());
            self.model.elements.push(Element {
                id: id.clone(),
                name: display.to_string(),
                kind,
                package,
                generics: None,
                stereotypes: Vec::new(),
                members: Vec::new(),
                text: None,
                declared: true,
                range,
                position: None,
                extends: Vec::new(),
                implements: Vec::new(),
                anonymous: false,
                decl: None,
            });
        }
        id
    }

    fn resolve(&mut self, code: &str, range: Range) -> String {
        let target = self.lookup(code, range);
        self.model.refs.push(Ref {
            range,
            target: target.clone(),
        });
        target
    }

    /// Resolves a name in an `extends` / `implements` clause. PlantUML looks these up more
    /// narrowly than names in relations: a plain name only in the current package, a dotted name
    /// from the root and then from the current package. Anything else becomes a new class in the
    /// current package.
    fn resolve_clause(&mut self, code: &str, range: Range) -> String {
        let scope = self.current().to_string();
        let found = find_in_clause(|id| self.index.contains_key(id), &scope, code);
        let target = match found {
            Some(id) => id,
            None => {
                let elsewhere = self.lookup_quiet(code);
                let id = self.declare(code, ElementKind::Class, short_name(code), range);
                self.model.elements[self.index[&id]].declared = false;
                if let Some(other) = elsewhere.filter(|o| *o != id) {
                    let msg = format!(
                        "PlantUML looks up `{code}` in an extends or implements clause only in `{}`, \
                         so it creates a new class instead of using `{other}`; write `.{other}`",
                        if scope.is_empty() { "the root" } else { &scope }
                    );
                    self.diag(Severity::Warning, msg, range);
                }
                id
            }
        };
        self.model.refs.push(Ref {
            range,
            target: target.clone(),
        });
        target
    }

    /// The element `code` names from the current package by the relation rules, if one exists.
    fn lookup_quiet(&self, code: &str) -> Option<String> {
        let ids = self.model.elements.iter().map(|e| e.id.as_str());
        match find(|id| self.index.contains_key(id), ids, self.current(), code) {
            Lookup::Found { id } => Some(id),
            _ => None,
        }
    }

    fn lookup(&mut self, code: &str, range: Range) -> String {
        let index = &self.index;
        let ids = self.model.elements.iter().map(|e| e.id.as_str());
        match find(|id| index.contains_key(id), ids, self.current(), code) {
            Lookup::Found { id } => return id,
            Lookup::Ambiguous { ids } => {
                let msg = format!(
                    "`{code}` is ambiguous here ({}); PlantUML creates a new class in `{}`",
                    ids.join(", "),
                    self.current()
                );
                self.diag(Severity::Warning, msg, range);
            }
            Lookup::Missing => {}
        }
        let id = self.declare(code, ElementKind::Class, short_name(code), range);
        self.model.elements[self.index[&id]].declared = false;
        id
    }

    fn class(&mut self, node: &SyntaxNode) {
        let range: Range = node.text_range().into();
        let kw = tokens(node)
            .find(|t| t.kind() == WORD)
            .map(|t| t.text().to_string())
            .unwrap_or_default();
        let name = child(node, NAME).map(|n| name_text(&n)).unwrap_or_default();
        let alias = child(node, ALIAS).map(|n| name_text(&n));
        let code = alias.clone().unwrap_or_else(|| name.clone());
        if code.is_empty() {
            return;
        }
        let display = if alias.is_some() {
            name.clone()
        } else {
            short_name(&name).to_string()
        };
        let id = self.declare(&code, ElementKind::from_keyword(&kw), &display, range);
        if let Some(n) = child(node, ALIAS).or_else(|| child(node, NAME)) {
            self.model.decl_names.push(Ref {
                range: n.text_range().into(),
                target: id.clone(),
            });
        }
        let i = self.index[&id];
        if self.model.elements[i].decl.is_none() {
            let words: Vec<_> = tokens(node)
                .take_while(|t| matches!(t.kind(), WORD | WHITESPACE))
                .filter(|t| t.kind() == WORD)
                .collect();
            let keyword = match (words.first(), words.last()) {
                (Some(a), Some(b)) => {
                    TextRange::new(a.text_range().start(), b.text_range().end()).into()
                }
                _ => Range::default(),
            };
            let code_node = child(node, ALIAS).or_else(|| child(node, NAME));
            let body = child(node, BODY);
            let token_ranges = |kind| {
                tokens(node)
                    .filter(move |t| t.kind() == kind)
                    .map(|t| Range::from(t.text_range()))
            };
            let brace = |kind| {
                body.as_ref()
                    .and_then(|b| tokens(b).find(|t| t.kind() == kind))
                    .map(|t| t.text_range().into())
            };
            self.model.elements[i].decl = Some(DeclSyntax {
                keyword,
                code: code_node.map(|n| n.text_range().into()).unwrap_or_default(),
                name: child(node, NAME)
                    .map(|n| n.text_range().into())
                    .unwrap_or_default(),
                alias: child(node, ALIAS).map(|n| n.text_range().into()),
                generics: token_ranges(GENERICS).next(),
                stereotypes: token_ranges(STEREOTYPE).collect(),
                clauses: node
                    .children()
                    .filter(|n| n.kind() == CLAUSE)
                    .map(|n| n.text_range().into())
                    .collect(),
                body_open: brace(LBRACE),
                body_close: brace(RBRACE),
            });
        }
        for t in tokens(node) {
            let e = &mut self.model.elements[i];
            match t.kind() {
                GENERICS => e.generics = Some(t.text()[1..t.text().len() - 1].to_string()),
                STEREOTYPE => e
                    .stereotypes
                    .push(t.text()[2..t.text().len() - 2].trim().to_string()),
                _ => {}
            }
        }
        if let Some(body) = child(node, BODY) {
            let members = body
                .children()
                .filter(|m| m.kind() == MEMBER)
                .map(|m| Member {
                    text: m.text().to_string().trim().to_string(),
                    range: m.text_range().into(),
                });
            self.model.elements[i].members.extend(members);
        }
        for clause in node.children().filter(|n| n.kind() == CLAUSE) {
            let keyword = tokens(&clause)
                .next()
                .map(|t| t.text().to_string())
                .unwrap_or_default();
            let kind = if keyword == "implements" {
                RelationKind::Implementation
            } else {
                RelationKind::Extension
            };
            for r in clause.children().filter(|n| n.kind() == NAME_REF) {
                let r_range: Range = r.text_range().into();
                let target = self.resolve_clause(&name_text(&r), r_range);
                self.push_relation(Relation {
                    index: 0,
                    from: id.clone(),
                    to: target,
                    kind,
                    left_head: Head::None,
                    right_head: Head::Triangle,
                    dashed: kind == RelationKind::Implementation,
                    label: None,
                    from_card: None,
                    to_card: None,
                    arrow: keyword.clone(),
                    editable: false,
                    hidden: false,
                    direction: None,
                    range: r_range,
                    arrow_range: r_range,
                    origin: Origin::Clause,
                });
            }
        }
    }

    fn note(&mut self, node: &SyntaxNode) {
        let range: Range = node.text_range().into();
        let text = match tokens(node).find(|t| t.kind() == STRING) {
            Some(s) => unquote(s.text()).replace("\\n", "\n"),
            None => tokens(node)
                .filter(|t| t.kind() == TEXT)
                .map(|t| t.text().to_string())
                .collect::<Vec<_>>()
                .join("\n"),
        };
        let code = child(node, ALIAS)
            .map(|n| name_text(&n))
            .unwrap_or_else(|| {
                self.anon_notes += 1;
                format!("__note{}", self.anon_notes)
            });
        let id = self.declare(&code, ElementKind::Note, &code, range);
        if let Some(n) = child(node, ALIAS) {
            self.model.decl_names.push(Ref {
                range: n.text_range().into(),
                target: id.clone(),
            });
        }
        let i = self.index[&id];
        self.model.elements[i].text = Some(text);
        self.model.elements[i].anonymous = child(node, ALIAS).is_none();
        if self.model.elements[i].decl.is_none() {
            let keyword = tokens(node)
                .next()
                .map(|t| t.text_range().into())
                .unwrap_or_default();
            let code = child(node, ALIAS)
                .map(|n| n.text_range().into())
                .unwrap_or_default();
            self.model.elements[i].decl = Some(DeclSyntax {
                keyword,
                code,
                ..Default::default()
            });
        }
        if let Some(target) = child(node, NAME_REF) {
            let target = self.resolve(&name_text(&target), target.text_range().into());
            self.push_relation(Relation {
                index: 0,
                from: id,
                to: target,
                kind: RelationKind::Link,
                left_head: Head::None,
                right_head: Head::None,
                dashed: true,
                label: None,
                from_card: None,
                to_card: None,
                arrow: "of".into(),
                editable: false,
                hidden: false,
                direction: None,
                range,
                arrow_range: range,
                origin: Origin::NoteOf,
            });
        }
    }

    fn relation(&mut self, node: &SyntaxNode) {
        let mut names = Vec::new();
        let (mut from_card, mut to_card, mut arrow) = (None, None, None);
        for el in node.children_with_tokens() {
            match el {
                rowan::NodeOrToken::Token(t) if t.kind() == ARROW => arrow = Some(t),
                rowan::NodeOrToken::Node(n) if n.kind() == NAME_REF => names.push(n),
                rowan::NodeOrToken::Node(n) if n.kind() == CARD => {
                    let card = Some(unquote(&n.text().to_string()).to_string());
                    if arrow.is_none() {
                        from_card = card
                    } else {
                        to_card = card
                    }
                }
                _ => {}
            }
        }
        let (Some(arrow), [left, right]) = (arrow, names.as_slice()) else {
            return;
        };
        let from = self.resolve(&name_text(left), left.text_range().into());
        let to = self.resolve(&name_text(right), right.text_range().into());
        let (lh, body, rh) = split_arrow(arrow.text());
        let (left_head, right_head, dashed) = (
            Head::from_text(lh),
            Head::from_text(rh),
            body_is_dashed(body),
        );
        let label = child(node, LABEL)
            .and_then(|l| tokens(&l).find(|t| t.kind() == TEXT))
            .map(|t| t.text().to_string());
        self.push_relation(Relation {
            index: 0,
            from,
            to,
            kind: classify(left_head, right_head, dashed),
            left_head,
            right_head,
            dashed,
            label,
            from_card,
            to_card,
            arrow: arrow.text().to_string(),
            editable: true,
            hidden: arrow.text().contains("[hidden]"),
            direction: arrow_direction(body),
            range: node.text_range().into(),
            arrow_range: arrow.text_range().into(),
            origin: Origin::Statement,
        });
    }

    fn push_relation(&mut self, mut r: Relation) {
        r.index = self.model.relations.len();
        self.model.relations.push(r);
    }

    fn pos_comment(&mut self, t: &SyntaxToken) {
        let Some(rest) = t
            .text()
            .strip_prefix('\'')
            .map(str::trim)
            .and_then(|s| s.strip_prefix("@pos"))
        else {
            return;
        };
        let rest = rest.trim();
        let (id, coords) = match rest.strip_prefix('"').and_then(|r| r.split_once('"')) {
            Some((id, coords)) => (id, coords),
            None => rest.split_once(char::is_whitespace).unwrap_or((rest, "")),
        };
        let nums: Vec<f64> = coords
            .split_whitespace()
            .filter_map(|n| n.parse().ok())
            .collect();
        let range: Range = t.text_range().into();
        let [x, y] = nums[..] else {
            self.diag(
                Severity::Warning,
                "malformed `@pos` line; expected `' @pos <id> <x> <y>`".into(),
                range,
            );
            return;
        };
        self.model.pos_lines.push(PosLine {
            id: id.to_string(),
            range,
        });
        self.positions_pending.push((id.to_string(), [x, y], range));
    }

    fn finish(mut self) -> Model {
        // A statement linking a note (`N .. A`) belongs to the note: its editor owns it.
        let notes: HashSet<String> = self
            .model
            .elements
            .iter()
            .filter(|e| e.kind == ElementKind::Note)
            .map(|e| e.id.clone())
            .collect();
        for r in &mut self.model.relations {
            if notes.contains(&r.from) || notes.contains(&r.to) {
                r.editable = false;
            }
        }
        for r in &self.model.relations {
            let Some((child, parent)) = r.supertype() else {
                continue;
            };
            if let Some(&i) = self.index.get(child) {
                let e = &mut self.model.elements[i];
                let list = if r.kind == RelationKind::Extension {
                    &mut e.extends
                } else {
                    &mut e.implements
                };
                if !list.iter().any(|p| p == parent) {
                    list.push(parent.to_string());
                }
            }
        }
        for (id, p, range) in std::mem::take(&mut self.positions_pending) {
            let pkg = self.model.packages.iter_mut().find(|k| k.id == id);
            match (self.index.get(&id), pkg) {
                (Some(&i), _) => self.model.elements[i].position = Some(p),
                (None, Some(pkg)) => pkg.position = Some(p),
                (None, None) => self.diag(
                    Severity::Warning,
                    format!("`@pos` for unknown element `{id}`"),
                    range,
                ),
            }
        }
        self.model
    }
}

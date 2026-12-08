//! Semantic model of a sequence diagram, read from the syntax tree in text order, as PlantUML
//! does: participants appear at their first mention, numbers and activation bars follow the
//! statements above them.
//!
//! The body is a list of items, one per statement the reader can point at. Lines that depend on
//! a message (a bare `note left`, an `activate` of its target right after it) belong to that
//! message's item. Whatever is not understood is a `raw` item with its text, never a guess.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use super::parser::SeqParse;
use crate::model::{Diagnostic, Range, Severity, Utf16Map, child, tokens, unquote};
use crate::syntax::{SyntaxElement, SyntaxKind, SyntaxKind::*, SyntaxNode, SyntaxToken};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ParticipantKind {
    Participant,
    Actor,
    Boundary,
    Control,
    Entity,
    Database,
    Collections,
    Queue,
}

impl std::str::FromStr for ParticipantKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        serde_json::from_value(serde_json::Value::String(s.into()))
            .map_err(|_| format!("unknown participant kind `{s}`"))
    }
}

impl ParticipantKind {
    /// The keyword that declares a participant of this kind.
    pub fn keyword(self) -> &'static str {
        match self {
            Self::Participant => "participant",
            Self::Actor => "actor",
            Self::Boundary => "boundary",
            Self::Control => "control",
            Self::Entity => "entity",
            Self::Database => "database",
            Self::Collections => "collections",
            Self::Queue => "queue",
        }
    }

    fn from_keyword(keyword: &str) -> Self {
        let kind = keyword.to_ascii_lowercase().parse();
        kind.unwrap_or(Self::Participant)
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Participant {
    /// The name messages use: the alias when there is one.
    pub id: String,
    /// The text drawn; `\n` breaks its lines.
    pub label: String,
    pub kind: ParticipantKind,
    /// False when only messages or notes mention it.
    pub declared: bool,
    pub color: Option<String>,
    /// `order N`: participants are sorted by it, those without one counting as 0.
    pub order: Option<i32>,
    /// Index into `SequenceModel::boxes`.
    #[serde(rename = "box")]
    pub in_box: Option<usize>,
    pub stereotypes: Vec<String>,
    /// The declaration, or the first mention.
    pub range: Range,
    /// Key of the item that creates it (`create`, `**`); its lifeline starts there.
    pub created: Option<String>,
    /// Key of the item that destroys it (`destroy`, `!!`); its lifeline ends there.
    pub destroyed: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ParticipantBox {
    pub title: Option<String>,
    pub color: Option<String>,
    pub range: Range,
}

/// A one-line `title`: the title the diagram is drawn under. Its line is also a `raw` item of the
/// body, `key`.
#[derive(Serialize, Clone, Debug)]
pub struct SeqTitle {
    pub key: String,
    pub text: String,
    pub range: Range,
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Left,
    Right,
}

/// Where a message starts or ends: a participant, or the edge of the diagram (`[`, `]`; `short`
/// for `?`, an arrow that stops near its participant).
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(untagged)]
pub enum End {
    Participant { id: String },
    Edge { edge: Side, short: bool },
}

impl End {
    pub fn id(&self) -> Option<&str> {
        match self {
            End::Participant { id } => Some(id),
            End::Edge { .. } => None,
        }
    }
}

/// The arrowhead at one end of a message. `Half*`: only the barb above (`up`) or below the line.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SeqHead {
    None,
    Filled,
    Open,
    HalfUp,
    HalfDown,
    OpenHalfUp,
    OpenHalfDown,
    Cross,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub key: String,
    /// The message with the lines that depend on it.
    pub range: Range,
    /// The sender and the receiver, whichever way the arrow is written.
    pub from: End,
    pub to: End,
    /// Written receiver first: `B <- A`.
    pub reversed: bool,
    /// The arrow as written; `return` for a `return` statement.
    pub arrow: String,
    /// The arrowhead at `to` and the one at `from`.
    pub head: SeqHead,
    pub tail: SeqHead,
    /// A circle at `to` / `from` (`->o`, `o->`).
    pub head_circle: bool,
    pub tail_circle: bool,
    pub dashed: bool,
    pub color: Option<String>,
    /// As written: `\n` breaks its lines.
    pub label: Option<String>,
    /// From `autonumber`.
    pub number: Option<String>,
    pub is_return: bool,
    /// The message activates its receiver, deactivates its sender, creates or destroys its
    /// receiver: a `++` / `--` / `**` / `!!` after it, a matching line right after it, or a
    /// `create` line before it.
    pub activate: bool,
    pub deactivate: bool,
    pub create: bool,
    pub destroy: bool,
    /// Where the `autoactivate on` in effect starts: the message activates its receiver
    /// whatever it says.
    pub autoactivated: Option<u32>,
    /// Bare `note left` / `note right` lines right after it.
    pub notes: Vec<Note>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Placement {
    Left,
    Right,
    Over,
    Across,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NoteShape {
    Note,
    Hnote,
    Rnote,
}

impl NoteShape {
    /// The keyword that writes a note of this shape.
    pub fn keyword(self) -> &'static str {
        match self {
            Self::Note => "note",
            Self::Hnote => "hnote",
            Self::Rnote => "rnote",
        }
    }
}

#[derive(Serialize, Clone, Debug)]
pub struct Note {
    pub key: String,
    pub range: Range,
    pub placement: Placement,
    /// The participants it is beside or over; none for a note on a message or across.
    pub over: Vec<String>,
    pub shape: NoteShape,
    pub text: String,
    pub color: Option<String>,
    /// `/ note`: on the same level as the note before it.
    pub aligned: bool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum GroupKind {
    Alt,
    Opt,
    Loop,
    Par,
    Break,
    Critical,
    Group,
    Partition,
}

impl std::str::FromStr for GroupKind {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        serde_json::from_value(serde_json::Value::String(s.into()))
            .map_err(|_| format!("unknown group kind `{s}`"))
    }
}

impl GroupKind {
    /// The keyword that opens a group of this kind.
    pub fn keyword(self) -> &'static str {
        match self {
            Self::Alt => "alt",
            Self::Opt => "opt",
            Self::Loop => "loop",
            Self::Par => "par",
            Self::Break => "break",
            Self::Critical => "critical",
            Self::Group => "group",
            Self::Partition => "partition",
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Section {
    pub label: Option<String>,
    /// The `alt ...` or `else ...` line.
    pub head_range: Range,
    pub items: Vec<Item>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Group {
    pub key: String,
    pub range: Range,
    pub kind: GroupKind,
    /// The part under the head line, then one per `else`.
    pub sections: Vec<Section>,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LifecycleOp {
    Activate,
    Deactivate,
    Destroy,
    Create,
}

/// One statement of the body. `key` is unique in the model; editors re-key items to follow them
/// across edits.
#[derive(Serialize, Clone, Debug)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Item {
    Message(Message),
    Note(Note),
    Group(Group),
    Divider {
        key: String,
        range: Range,
        label: Option<String>,
    },
    Delay {
        key: String,
        range: Range,
        label: Option<String>,
    },
    Space {
        key: String,
        range: Range,
        px: Option<u32>,
    },
    Ref {
        key: String,
        range: Range,
        over: Vec<String>,
        text: String,
    },
    /// An `activate` / `deactivate` / `destroy` / `create` line that is not part of a message.
    Lifecycle {
        key: String,
        range: Range,
        op: LifecycleOp,
        id: String,
    },
    /// A statement that is not drawn: its text, as written.
    Raw {
        key: String,
        range: Range,
        text: String,
    },
}

impl Item {
    pub fn key(&self) -> &str {
        match self {
            Item::Message(m) => &m.key,
            Item::Note(n) => &n.key,
            Item::Group(g) => &g.key,
            Item::Divider { key, .. }
            | Item::Delay { key, .. }
            | Item::Space { key, .. }
            | Item::Ref { key, .. }
            | Item::Lifecycle { key, .. }
            | Item::Raw { key, .. } => key,
        }
    }

    pub fn range(&self) -> Range {
        match self {
            Item::Message(m) => m.range,
            Item::Note(n) => n.range,
            Item::Group(g) => g.range,
            Item::Divider { range, .. }
            | Item::Delay { range, .. }
            | Item::Space { range, .. }
            | Item::Ref { range, .. }
            | Item::Lifecycle { range, .. }
            | Item::Raw { range, .. } => *range,
        }
    }

    /// The item's type, as its JSON names it: `message`, `note`, `group`...
    pub fn kind(&self) -> &'static str {
        match self {
            Item::Message(_) => "message",
            Item::Note(_) => "note",
            Item::Group(_) => "group",
            Item::Divider { .. } => "divider",
            Item::Delay { .. } => "delay",
            Item::Space { .. } => "space",
            Item::Ref { .. } => "ref",
            Item::Lifecycle { .. } => "lifecycle",
            Item::Raw { .. } => "raw",
        }
    }

    fn convert(&mut self, conv: &impl Fn(&mut Range)) {
        match self {
            Item::Message(m) => {
                conv(&mut m.range);
                if let Some(at) = &mut m.autoactivated {
                    let mut r = Range {
                        start: *at,
                        end: *at,
                    };
                    conv(&mut r);
                    *at = r.start;
                }
                m.notes.iter_mut().for_each(|n| conv(&mut n.range));
            }
            Item::Note(n) => conv(&mut n.range),
            Item::Group(g) => {
                conv(&mut g.range);
                for s in &mut g.sections {
                    conv(&mut s.head_range);
                    s.items.iter_mut().for_each(|i| i.convert(conv));
                }
            }
            Item::Divider { range, .. }
            | Item::Delay { range, .. }
            | Item::Space { range, .. }
            | Item::Ref { range, .. }
            | Item::Lifecycle { range, .. }
            | Item::Raw { range, .. } => conv(range),
        }
    }
}

/// An activation bar on a participant's lifeline.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Activation {
    pub participant: String,
    /// Key of the item it starts at.
    pub from: String,
    /// Key of the item it ends at; `None` when nothing deactivates it.
    pub to: Option<String>,
    /// How many bars of the participant it is nested in.
    pub level: u32,
    pub color: Option<String>,
}

/// How an editor addresses a statement of the body: where its text starts (the editor keeps the
/// offset and maps it through its own changes) and the type it had, which checks that the text
/// there is still that statement. Keys shift with every edit above them.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq, Eq)]
pub struct StatementRef {
    pub at: u32,
    pub kind: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SequenceModel {
    /// In display order.
    pub participants: Vec<Participant>,
    pub boxes: Vec<ParticipantBox>,
    /// The body, in text order.
    pub items: Vec<Item>,
    pub activations: Vec<Activation>,
    /// Whether an `autonumber` statement numbers messages.
    pub autonumber: bool,
    /// The first `autonumber` that says more than `autonumber` (a start, a step, a format,
    /// `stop`, `resume`, `inc`): the numbering is then the source's to change.
    pub custom_autonumber: Option<Range>,
    /// The last `title` of the body when it is one line; none when it is a `title` ... `end
    /// title` block, which the source keeps.
    pub title: Option<SeqTitle>,
    /// The last `title` of the body when it is a `title` ... `end title` block instead.
    #[serde(skip)]
    pub title_block: Option<Range>,
    pub diagnostics: Vec<Diagnostic>,
}

impl SequenceModel {
    pub fn participant(&self, id: &str) -> Option<&Participant> {
        self.participants.iter().find(|p| p.id == id)
    }

    /// The item `r` refers to: the one of its type that starts at its offset.
    pub fn item(&self, r: &StatementRef) -> Option<&Item> {
        fn find<'m>(items: &'m [Item], r: &StatementRef) -> Option<&'m Item> {
            items.iter().find_map(|item| {
                let range = item.range();
                if range.start == r.at && item.kind() == r.kind {
                    return Some(item);
                }
                match item {
                    Item::Group(g) if range.start < r.at && r.at < range.end => {
                        g.sections.iter().find_map(|s| find(&s.items, r))
                    }
                    _ => None,
                }
            })
        }
        find(&self.items, r)
    }

    /// The note that starts at `at`: a statement of the body, or a note on a message (then with
    /// that message).
    pub fn note_at(&self, at: u32) -> Option<(&Note, Option<&Message>)> {
        fn find(items: &[Item], at: u32) -> Option<(&Note, Option<&Message>)> {
            items.iter().find_map(|item| match item {
                Item::Note(n) if n.range.start == at => Some((n, None)),
                Item::Message(m) => {
                    let on = m.notes.iter().find(|n| n.range.start == at);
                    on.map(|n| (n, Some(m)))
                }
                Item::Group(g) if g.range.start < at && at < g.range.end => {
                    g.sections.iter().find_map(|s| find(&s.items, at))
                }
                _ => None,
            })
        }
        find(&self.items, at)
    }

    /// Converts every range from UTF-8 byte offsets to UTF-16 offsets.
    pub fn into_utf16(mut self, src: &str) -> Self {
        let map = Utf16Map::new(src);
        let conv = |r: &mut Range| *r = map.range(*r);
        self.participants
            .iter_mut()
            .for_each(|p| conv(&mut p.range));
        self.boxes.iter_mut().for_each(|b| conv(&mut b.range));
        self.custom_autonumber.iter_mut().for_each(conv);
        self.title.iter_mut().for_each(|t| conv(&mut t.range));
        self.items.iter_mut().for_each(|i| i.convert(&conv));
        self.diagnostics.iter_mut().for_each(|d| conv(&mut d.range));
        self
    }
}

/// Where the text of the `title` statement `line` starts in it, and that text.
pub(super) fn title_text(line: &str) -> (usize, &str) {
    let after = line.len() - line.trim_start().len() + "title".len();
    let text = line[after..].trim_start();
    (line.len() - text.len(), text.trim_end())
}

/// The model of `parse`, the sequence reading of `src`.
pub fn build(src: &str, parse: &SeqParse) -> SequenceModel {
    let mut b = Builder {
        model: SequenceModel::default(),
        index: HashMap::new(),
        current_box: None,
        counter: None,
        paused: None,
        autoactivate: None,
        open: HashMap::new(),
        activating: Vec::new(),
        last_message: None,
        creating: Vec::new(),
    };
    for e in &parse.errors {
        b.diag(Severity::Error, e.message.clone(), e.range.into());
    }
    for r in &parse.unknown {
        let range = Range::from(*r);
        let line = range.slice(src);
        b.diag(
            Severity::Warning,
            format!("not interpreted: `{line}`"),
            range,
        );
    }
    b.model.items = b.items(&parse.syntax());
    b.model.participants.sort_by_key(|p| p.order.unwrap_or(0));
    b.model.diagnostics.sort_by_key(|d| d.range.start);
    b.model
}

/// A message's two ends and its head, kept for the `return` that answers it.
#[derive(Clone)]
struct Sent {
    from: End,
    to: End,
    head: SeqHead,
}

/// `autonumber`'s state: the next number (in levels, `1.2.1`), its step and format.
#[derive(Clone)]
struct Counter {
    levels: Vec<u64>,
    separators: Vec<char>,
    step: u64,
    format: Option<String>,
}

impl Counter {
    fn parse(start: &str) -> Option<Self> {
        let is_separator = |c: char| matches!(c, '.' | ';' | ',' | ':');
        let levels: Option<Vec<u64>> = start.split(is_separator).map(|n| n.parse().ok()).collect();
        Some(Counter {
            levels: levels?,
            separators: start.chars().filter(|c| is_separator(*c)).collect(),
            step: 1,
            format: None,
        })
    }

    /// The current number as drawn, then steps to the next.
    fn take(&mut self) -> String {
        let text = match (&self.format, self.levels.as_slice()) {
            (Some(format), [n]) => format_number(*n, format),
            _ => {
                let mut text = String::new();
                for (i, n) in self.levels.iter().enumerate() {
                    if i > 0 {
                        text.push(self.separators[i - 1]);
                    }
                    text.push_str(&n.to_string());
                }
                text
            }
        };
        *self.levels.last_mut().expect("a counter has a level") += self.step;
        text
    }
}

/// `n` in a Java `DecimalFormat` pattern as PlantUML draws it, without its HTML tags:
/// `<b>[000]` gives `[007]`.
fn format_number(n: u64, format: &str) -> String {
    let mut plain = String::new();
    let mut in_tag = false;
    for c in format.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => plain.push(c),
            _ => {}
        }
    }
    let is_digit = |c: char| c == '0' || c == '#';
    let Some(start) = plain.find(is_digit) else {
        return format!("{plain}{n}");
    };
    let len = plain[start..]
        .find(|c| !is_digit(c))
        .unwrap_or(plain.len() - start);
    let width = plain[start..start + len].matches('0').count();
    format!("{}{n:0width$}{}", &plain[..start], &plain[start + len..])
}

struct Builder {
    model: SequenceModel,
    /// Participant id to its index in `model.participants` (unsorted while building).
    index: HashMap<String, usize>,
    current_box: Option<usize>,
    counter: Option<Counter>,
    /// The counter `autonumber stop` set aside for `autonumber resume`.
    paused: Option<Counter>,
    /// Where the `autoactivate on` in effect starts.
    autoactivate: Option<u32>,
    /// Each participant's open bars, as indexes into `model.activations`.
    open: HashMap<String, Vec<usize>>,
    /// PlantUML's activation stack: the messages that activated something and were not
    /// deactivated yet. `return` answers the last one.
    activating: Vec<Sent>,
    last_message: Option<Sent>,
    /// Participants a `create` line named, created by the next message to them.
    creating: Vec<String>,
}

fn token(node: &SyntaxNode, kind: SyntaxKind) -> Option<SyntaxToken> {
    tokens(node).find(|t| t.kind() == kind)
}

fn color(node: &SyntaxNode) -> Option<String> {
    token(node, COLOR).map(|t| t.text().to_string())
}

/// The `TEXT` tokens directly in `node`, one per line.
fn text(node: &SyntaxNode) -> String {
    let lines: Vec<_> = tokens(node).filter(|t| t.kind() == TEXT).collect();
    lines
        .iter()
        .map(|t| t.text())
        .collect::<Vec<_>>()
        .join("\n")
}

/// Where the label of a divider (`== label ==`, `divider` true) or a delay (`...label...`) is in
/// its line, without the blanks around it; None when it has none.
pub(super) fn band_label(line: &str, divider: bool) -> Option<std::ops::Range<usize>> {
    let line = line.trim_end();
    let (from, to) = if divider {
        let edge = ['=', ' ', '\t'];
        let from = line.len() - line.trim_start_matches(edge).len();
        (from, line.trim_end_matches(edge).len().max(from))
    } else if line.len() > 6 {
        (3, line.len() - 3)
    } else {
        return None;
    };
    let inner = &line[from..to];
    let start = from + inner.len() - inner.trim_start().len();
    let end = from + inner.trim_end().len();
    (start < end).then_some(start..end)
}

fn non_empty(s: &str) -> Option<String> {
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn key(kind: &str, node: &SyntaxNode) -> String {
    format!("{kind}@{}", u32::from(node.text_range().start()))
}

/// The head a dressing written on one side of an arrow draws: `<`, `>>`, `/`, `\\`, `x`...
/// `left`: the dressing is written before the line, so its `/` is the barb above it.
fn head_of(dressing: &str, left: bool) -> SeqHead {
    let open = ["<<", ">>", "//", "\\\\"]
        .iter()
        .any(|d| dressing.contains(d));
    let up = dressing.contains(if left { '/' } else { '\\' });
    let down = dressing.contains(if left { '\\' } else { '/' });
    if dressing.contains('x') {
        SeqHead::Cross
    } else if up {
        if open {
            SeqHead::OpenHalfUp
        } else {
            SeqHead::HalfUp
        }
    } else if down {
        if open {
            SeqHead::OpenHalfDown
        } else {
            SeqHead::HalfDown
        }
    } else if dressing.contains(['<', '>']) {
        if open { SeqHead::Open } else { SeqHead::Filled }
    } else {
        SeqHead::None
    }
}

/// An arrow as written, split at its line: `o<`, `--`, `#red`, `>x`.
pub(super) struct ArrowParts<'a> {
    pub left: &'a str,
    /// How many `-` the line has: more than one draws it dashed.
    dashes: usize,
    /// What is written between `[` and `]` inside the line.
    pub style: &'a str,
    pub right: &'a str,
}

pub(super) fn split_arrow(arrow: &str) -> ArrowParts<'_> {
    let dashes = |at: usize| arrow[at..].bytes().take_while(|&c| c == b'-').count();
    let start = arrow.find('-').unwrap_or(arrow.len());
    let first = dashes(start);
    let mut end = start + first;
    let (mut style, mut second) = ("", 0);
    if arrow[end..].starts_with('[')
        && let Some(close) = arrow[end..].find(']')
    {
        style = &arrow[end + 1..end + close];
        second = dashes(end + close + 1);
        end += close + 1 + second;
    }
    ArrowParts {
        left: &arrow[..start],
        dashes: first + second,
        style,
        right: &arrow[end..],
    }
}

/// The id and label a name and an alias give: `"Long name" as L` or `L as "Long name"`; a name
/// alone is both.
pub(super) fn naming(name: &SyntaxToken, alias: Option<&SyntaxToken>) -> (String, String) {
    let name_text = unquote(name.text()).to_string();
    match alias {
        Some(a) if a.kind() == STRING && name.kind() == WORD => {
            (name_text, unquote(a.text()).to_string())
        }
        Some(a) => (unquote(a.text()).to_string(), name_text),
        None => (name_text.clone(), name_text),
    }
}

/// The `order` keyword of a participant declaration and the number after it.
pub(super) fn order_tokens(decl: &SyntaxNode) -> Option<(SyntaxToken, SyntaxToken)> {
    let mut words = tokens(decl)
        .filter(|t| t.kind() == WORD)
        .skip_while(|t| !t.text().eq_ignore_ascii_case("order"));
    words.next().zip(words.next())
}

impl Builder {
    fn diag(&mut self, severity: Severity, message: String, range: Range) {
        self.model.diagnostics.push(Diagnostic {
            severity,
            message,
            range,
        });
    }

    /// The items of the statements directly in `node`, which is the root, a section or a box.
    fn items(&mut self, node: &SyntaxNode) -> Vec<Item> {
        let mut out: Vec<Item> = Vec::new();
        for n in node.children() {
            let range: Range = n.text_range().into();
            match n.kind() {
                PARTICIPANT => {
                    self.declare(&n);
                }
                BOX => {
                    self.model.boxes.push(ParticipantBox {
                        title: token(&n, STRING)
                            .map(|t| unquote(t.text()).to_string())
                            .or_else(|| token(&n, TEXT).map(|t| t.text().to_string())),
                        color: color(&n),
                        range,
                    });
                    let outer = self.current_box.replace(self.model.boxes.len() - 1);
                    out.extend(self.items(&n));
                    self.current_box = outer;
                }
                MESSAGE => out.push(Item::Message(self.message(&n))),
                RETURN => out.push(self.answer(&n)),
                NOTE => {
                    let note = self.note(&n);
                    let on_message = !note.aligned
                        && note.over.is_empty()
                        && note.placement != Placement::Across;
                    match out.last_mut() {
                        Some(Item::Message(m)) if on_message => {
                            m.range.end = note.range.end;
                            m.notes.push(note);
                        }
                        _ => out.push(Item::Note(note)),
                    }
                }
                GROUP => out.push(Item::Group(self.group(&n))),
                DIVIDER | DELAY => {
                    let line = text(&n);
                    let divider = n.kind() == DIVIDER;
                    let label = band_label(&line, divider).map(|s| line[s].to_string());
                    out.push(if divider {
                        Item::Divider {
                            key: key("divider", &n),
                            range,
                            label,
                        }
                    } else {
                        Item::Delay {
                            key: key("delay", &n),
                            range,
                            label,
                        }
                    });
                }
                SPACE => out.push(Item::Space {
                    key: key("space", &n),
                    range,
                    px: text(&n).trim_matches('|').parse().ok(),
                }),
                REF => {
                    let over = self.refs(&n);
                    out.push(Item::Ref {
                        key: key("ref", &n),
                        range,
                        over,
                        text: text(&n),
                    });
                }
                LIFECYCLE => self.lifecycle(&n, &mut out),
                AUTONUMBER | OTHER | ERROR => {
                    let line = n.text().to_string();
                    let mut words = line.split_whitespace();
                    match (
                        n.kind(),
                        words.next().map(str::to_ascii_lowercase).as_deref(),
                    ) {
                        (AUTONUMBER, _) => self.autonumber(&text(&n), range),
                        (OTHER, Some("title")) if node.parent().is_none() => {
                            self.title(&n, &line, range)
                        }
                        (OTHER, Some("autoactivate")) => {
                            let on = words.next().is_some_and(|w| w.eq_ignore_ascii_case("on"));
                            self.autoactivate = on.then_some(range.start);
                        }
                        _ => {}
                    }
                    out.push(Item::Raw {
                        key: key("raw", &n),
                        range,
                        text: line.trim_end().to_string(),
                    });
                }
                _ => {}
            }
        }
        out
    }

    /// The participant `id`, added as an undeclared one at its first mention.
    fn participant(&mut self, id: &str, label: &str, range: Range) -> usize {
        if let Some(&i) = self.index.get(id) {
            return i;
        }
        self.index
            .insert(id.to_string(), self.model.participants.len());
        self.model.participants.push(Participant {
            id: id.to_string(),
            label: label.to_string(),
            kind: ParticipantKind::Participant,
            declared: false,
            color: None,
            order: None,
            in_box: None,
            stereotypes: Vec::new(),
            range,
            created: None,
            destroyed: None,
        });
        self.model.participants.len() - 1
    }

    /// A participant declaration. Returns the participant's id.
    fn declare(&mut self, node: &SyntaxNode) -> Option<String> {
        let name = child(node, NAME).and_then(|n| n.first_token())?;
        let alias = child(node, ALIAS).and_then(|n| n.first_token());
        let (id, label) = naming(&name, alias.as_ref());
        let range: Range = node.text_range().into();
        let i = self.participant(&id, &label, range);
        let keyword = token(node, WORD);
        let order = order_tokens(node).and_then(|(_, number)| number.text().parse().ok());
        let p = &mut self.model.participants[i];
        if !p.declared {
            p.range = range;
        }
        p.declared = true;
        p.label = label;
        p.kind = ParticipantKind::from_keyword(keyword.as_ref().map_or("", |t| t.text()));
        p.in_box = self.current_box.or(p.in_box);
        p.order = order.or(p.order);
        p.color = color(node).or(p.color.take());
        let stereotypes = tokens(node)
            .filter(|t| t.kind() == STEREOTYPE)
            .map(|t| t.text()[2..t.text().len() - 2].trim().to_string());
        p.stereotypes.extend(stereotypes);
        Some(id)
    }

    /// The participant a `NAME_REF` names, declared in place by `"Long name" as L`.
    fn name_ref(&mut self, node: &SyntaxNode) -> String {
        let Some(name) = node.first_token() else {
            return String::new();
        };
        let alias = child(node, ALIAS).and_then(|n| n.first_token());
        let (id, label) = naming(&name, alias.as_ref());
        let i = self.participant(&id, &label, node.text_range().into());
        if alias.is_some() {
            self.model.participants[i].label = label;
        }
        id
    }

    fn refs(&mut self, node: &SyntaxNode) -> Vec<String> {
        let names: Vec<_> = node.children().filter(|n| n.kind() == NAME_REF).collect();
        names.iter().map(|n| self.name_ref(n)).collect()
    }

    fn number(&mut self) -> Option<String> {
        self.counter.as_mut().map(Counter::take)
    }

    /// Starts a bar on `id` at item `at`.
    fn activate(&mut self, id: &str, at: &str, color: Option<String>) {
        let stack = self.open.entry(id.to_string()).or_default();
        stack.push(self.model.activations.len());
        self.model.activations.push(Activation {
            participant: id.to_string(),
            from: at.to_string(),
            to: None,
            level: stack.len() as u32 - 1,
            color,
        });
    }

    /// Ends the innermost bar of `id` at item `at`; false when it has none.
    fn deactivate(&mut self, id: &str, at: &str) -> bool {
        let Some(i) = self.open.get_mut(id).and_then(Vec::pop) else {
            return false;
        };
        self.model.activations[i].to = Some(at.to_string());
        true
    }

    fn not_active(&mut self, id: &str, range: Range) {
        let message = format!("`{id}` is not active here, so there is nothing to deactivate");
        self.diag(Severity::Warning, message, range);
    }

    fn destroy(&mut self, id: &str, at: &str) {
        self.deactivate(id, at);
        if let Some(&i) = self.index.get(id) {
            self.model.participants[i]
                .destroyed
                .get_or_insert_with(|| at.to_string());
        }
    }

    /// One end of a message: a participant or the diagram's edge on `side`.
    fn end(&mut self, el: &SyntaxElement, side: Side) -> End {
        match el {
            SyntaxElement::Node(n) => End::Participant {
                id: self.name_ref(n),
            },
            SyntaxElement::Token(t) => End::Edge {
                edge: side,
                short: t.text() == "?",
            },
        }
    }

    fn message(&mut self, node: &SyntaxNode) -> Message {
        let mut ends = node
            .children_with_tokens()
            .filter(|e| matches!(e.kind(), NAME_REF | GATE));
        let (left, right) = (ends.next(), ends.next());
        let (Some(left), Some(right)) = (left, right) else {
            unreachable!("a MESSAGE node has two ends");
        };
        let left = self.end(&left, Side::Left);
        let right = self.end(&right, Side::Right);
        let arrow = token(node, ARROW)
            .map(|t| t.text().to_string())
            .unwrap_or_default();
        let parts = split_arrow(&arrow);
        let points = |d: &str| d.contains(['<', '>', '/', '\\']);
        let reversed = points(parts.left) && !points(parts.right);
        let (left_head, right_head) = (head_of(parts.left, true), head_of(parts.right, false));
        let (left_circle, right_circle) = (parts.left.contains('o'), parts.right.contains('o'));
        let styles: Vec<&str> = parts.style.split(',').collect();
        let suffix = token(node, SUFFIX)
            .map(|t| t.text().to_string())
            .unwrap_or_default();
        let life_color = color(node);
        let (from, to) = if reversed {
            (right, left)
        } else {
            (left, right)
        };
        let mut m = Message {
            key: key("message", node),
            range: node.text_range().into(),
            from,
            to,
            reversed,
            head: if reversed { left_head } else { right_head },
            tail: if reversed { right_head } else { left_head },
            head_circle: if reversed { left_circle } else { right_circle },
            tail_circle: if reversed { right_circle } else { left_circle },
            dashed: parts.dashes > 1 || styles.iter().any(|s| matches!(*s, "dashed" | "dotted")),
            color: styles
                .iter()
                .find(|s| s.starts_with('#'))
                .map(|s| s.to_string()),
            arrow,
            label: child(node, LABEL).map(|l| text(&l)),
            number: self.number(),
            is_return: false,
            activate: suffix.contains("++"),
            deactivate: suffix.contains("--"),
            create: suffix.contains("**"),
            destroy: suffix.contains("!!"),
            autoactivated: self.autoactivate,
            notes: Vec::new(),
        };
        let sent = Sent {
            from: m.from.clone(),
            to: m.to.clone(),
            head: m.head,
        };
        if m.deactivate {
            self.activating.pop();
            if let Some(id) = m.from.id()
                && !self.deactivate(id, &m.key)
            {
                self.not_active(id, m.range);
            }
        }
        if let Some(id) = m.to.id() {
            if let Some(at) = self.creating.iter().position(|c| c == id) {
                self.creating.remove(at);
                m.create = true;
            }
            if m.create {
                let p = &mut self.model.participants[self.index[id]];
                p.created.get_or_insert_with(|| m.key.clone());
            }
            m.activate |= self.autoactivate.is_some();
            if m.activate {
                self.activate(id, &m.key, life_color);
                self.activating.push(sent.clone());
            }
            if m.destroy {
                self.destroy(id, &m.key);
            }
        }
        self.last_message = Some(sent);
        m
    }

    /// `return label`: the answer to the message that last activated something, deactivating
    /// it; with nothing active, the answer to the message before it.
    fn answer(&mut self, node: &SyntaxNode) -> Item {
        let range: Range = node.text_range().into();
        let active = self.activating.last().cloned();
        let Some(to) = active.clone().or(self.last_message.clone()) else {
            self.diag(Severity::Error, "nothing to return from here".into(), range);
            return Item::Raw {
                key: key("raw", node),
                range,
                text: node.text().to_string(),
            };
        };
        let m = Message {
            key: key("message", node),
            range,
            from: to.to.clone(),
            to: to.from.clone(),
            reversed: false,
            arrow: "return".into(),
            head: to.head,
            tail: SeqHead::None,
            head_circle: false,
            tail_circle: false,
            dashed: true,
            color: None,
            label: non_empty(&text(node)),
            number: self.number(),
            is_return: true,
            activate: false,
            deactivate: active.is_some(),
            create: false,
            destroy: false,
            autoactivated: None,
            notes: Vec::new(),
        };
        if active.is_some() {
            self.activating.pop();
            if let Some(id) = m.from.id() {
                self.deactivate(id, &m.key);
            }
        }
        self.last_message = Some(Sent {
            from: m.from.clone(),
            to: m.to.clone(),
            head: m.head,
        });
        Item::Message(m)
    }

    /// An `activate` / `deactivate` / `destroy` / `create` line. Right after a message it
    /// matches (its receiver activated or destroyed, its sender deactivated) it is part of that
    /// message; else an item of its own.
    fn lifecycle(&mut self, node: &SyntaxNode, out: &mut Vec<Item>) {
        let range: Range = node.text_range().into();
        let word = token(node, WORD).map(|t| t.text().to_ascii_lowercase());
        let op = match word.as_deref() {
            Some("activate") => LifecycleOp::Activate,
            Some("deactivate") => LifecycleOp::Deactivate,
            Some("destroy") => LifecycleOp::Destroy,
            _ => LifecycleOp::Create,
        };
        let declared = child(node, PARTICIPANT).and_then(|p| self.declare(&p));
        let Some(id) = declared.or_else(|| child(node, NAME_REF).map(|n| self.name_ref(&n))) else {
            return;
        };
        let own_key = key("lifecycle", node);
        let at = match out.last_mut() {
            Some(Item::Message(m)) => {
                let flag = match op {
                    LifecycleOp::Activate if m.to.id() == Some(&id) => Some(&mut m.activate),
                    LifecycleOp::Deactivate if m.from.id() == Some(&id) => Some(&mut m.deactivate),
                    LifecycleOp::Destroy if m.to.id() == Some(&id) => Some(&mut m.destroy),
                    _ => None,
                };
                flag.filter(|f| !**f).map(|f| {
                    *f = true;
                    m.range.end = range.end;
                    m.key.clone()
                })
            }
            _ => None,
        };
        let folded = at.is_some();
        let at = at.unwrap_or_else(|| own_key.clone());
        match op {
            LifecycleOp::Activate => {
                let color = color(node);
                self.activate(&id, &at, color);
                self.activating.extend(self.last_message.clone());
            }
            LifecycleOp::Deactivate => {
                self.activating.pop();
                if !self.deactivate(&id, &at) {
                    self.not_active(&id, range);
                }
            }
            LifecycleOp::Destroy => self.destroy(&id, &at),
            LifecycleOp::Create => {
                // `create X` declares X, with or without a kind.
                self.model.participants[self.index[&id]].declared = true;
                self.creating.push(id.clone());
            }
        }
        if !folded {
            out.push(Item::Lifecycle {
                key: own_key,
                range,
                op,
                id,
            });
        }
    }

    fn note(&mut self, node: &SyntaxNode) -> Note {
        let words: Vec<String> = tokens(node)
            .filter(|t| t.kind() == WORD)
            .map(|t| t.text().to_ascii_lowercase())
            .collect();
        let has = |w: &str| words.iter().any(|x| x == w);
        Note {
            key: key("note", node),
            range: node.text_range().into(),
            placement: if has("over") {
                Placement::Over
            } else if has("across") {
                Placement::Across
            } else if has("right") {
                Placement::Right
            } else {
                Placement::Left
            },
            over: self.refs(node),
            shape: [NoteShape::Hnote, NoteShape::Rnote]
                .into_iter()
                .find(|s| has(s.keyword()))
                .unwrap_or(NoteShape::Note),
            text: text(node),
            color: color(node),
            aligned: words.first().is_some_and(|w| w == "/"),
        }
    }

    fn group(&mut self, node: &SyntaxNode) -> Group {
        let mut kind = GroupKind::Group;
        let mut sections = Vec::new();
        for (i, s) in node.children().filter(|n| n.kind() == SECTION).enumerate() {
            let head: Vec<_> = tokens(&s).take_while(|t| t.kind() != NEWLINE).collect();
            if i == 0 {
                let keyword = head.first().map(|t| t.text().to_ascii_lowercase());
                kind = keyword
                    .and_then(|k| k.parse().ok())
                    .unwrap_or(GroupKind::Group);
            }
            let start = s.text_range().start();
            let end = head
                .iter()
                .rev()
                .find(|t| t.kind() != WHITESPACE)
                .map_or(start, |t| t.text_range().end());
            sections.push(Section {
                label: head
                    .iter()
                    .find(|t| t.kind() == TEXT)
                    .map(|t| t.text().to_string()),
                head_range: rowan::TextRange::new(start, end).into(),
                items: self.items(&s),
            });
        }
        Group {
            key: key("group", node),
            range: node.text_range().into(),
            kind,
            sections,
        }
    }

    /// The counter `autonumber resume` goes on with: the stopped one, else a new one.
    fn resumed(&mut self) -> Counter {
        let stopped = self.paused.take().or(self.counter.take());
        stopped.unwrap_or_else(|| Counter::parse("1").expect("1 is a number"))
    }

    /// The `title` statement `line` of node `n`: the diagram's title when it is one line, else
    /// a block the source keeps.
    fn title(&mut self, n: &SyntaxNode, line: &str, range: Range) {
        let (_, text) = title_text(line.trim_end());
        let block = line.trim_end().contains('\n');
        self.model.title_block = block.then_some(range);
        self.model.title = (!block && !text.is_empty()).then(|| SeqTitle {
            key: key("raw", n),
            text: text.to_string(),
            range,
        });
    }

    /// `autonumber`, `autonumber 10 5 "<b>[000]"`, `autonumber 1.1.1`, `autonumber stop`,
    /// `autonumber resume`, `autonumber inc A`.
    fn autonumber(&mut self, args: &str, range: Range) {
        if !args.trim().is_empty() {
            self.model.custom_autonumber.get_or_insert(range);
        }
        let (plain, format) = match args.split_once('"') {
            Some((before, rest)) => (before, rest.rsplit_once('"').map(|(f, _)| f.to_string())),
            None => (args, None),
        };
        let words: Vec<&str> = plain.split_whitespace().collect();
        let step = |w: &str| w.parse::<u64>().ok();
        let next = match words.as_slice() {
            ["stop"] => {
                self.paused = self.counter.take().or(self.paused.take());
                return;
            }
            ["resume"] => Some(self.resumed()),
            ["resume", by] => step(by).map(|step| Counter {
                step,
                ..self.resumed()
            }),
            ["inc", level] => {
                let letter = level.chars().next().filter(|_| level.len() == 1);
                let at = letter
                    .and_then(|c| (c.to_ascii_uppercase() as usize).checked_sub('A' as usize));
                match (at, self.counter.as_mut()) {
                    (Some(at), Some(c)) if at < c.levels.len() => {
                        c.levels[at] += 1;
                        c.levels[at + 1..].iter_mut().for_each(|n| *n = 1);
                        return;
                    }
                    _ => None,
                }
            }
            [] => Counter::parse("1"),
            [start] => Counter::parse(start),
            [start, by] => Counter::parse(start)
                .zip(step(by))
                .map(|(c, step)| Counter { step, ..c }),
            _ => None,
        };
        match next {
            Some(mut c) => {
                c.format = format.or(c.format);
                self.counter = Some(c);
                self.model.autonumber = true;
            }
            None => self.diag(
                Severity::Warning,
                format!(
                    "`autonumber {}` is not understood; the numbering stays as it was",
                    args.trim()
                ),
                range,
            ),
        }
    }
}

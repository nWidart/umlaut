//! The sequence-diagram grammar, producing the same lossless tree as the class grammar.
//!
//! Like PlantUML it reads one statement per line. A statement it does not recognise is kept
//! verbatim: nothing is guessed. While parsing it also notes what the text says about its diagram
//! type (see `DiagramKind`): PlantUML picks the first diagram type that accepts every line, trying
//! sequence before class, so a text is a sequence diagram unless a line needs the class grammar.

use rowan::{GreenNode, TextRange};

use crate::diagram::DiagramKind;
use crate::parser::{
    CLASS_KEYWORDS, ParseError, Parser, byte_range, scan_relation, scan_stereotype, scan_string,
    skip_ws,
};
use crate::syntax::{
    SyntaxKind::{self, *},
    SyntaxNode,
};

pub struct SeqParse {
    pub green: GreenNode,
    pub errors: Vec<ParseError>,
    /// Statements kept verbatim because the grammar does not know them.
    pub unknown: Vec<TextRange>,
    /// The diagram type the text asks for; `None` when nothing in it decides.
    pub kind: Option<DiagramKind>,
}

impl SeqParse {
    pub fn syntax(&self) -> SyntaxNode {
        SyntaxNode::new_root(self.green.clone())
    }
}

pub fn parse(src: &str) -> SeqParse {
    let mut p = SeqParser {
        p: Parser::new(src),
        unknown: Vec::new(),
        class_only: false,
        sequence: false,
        ended: false,
        groups: 0,
        boxes: 0,
    };
    p.p.b.start_node(ROOT.into());
    p.items();
    p.p.b.finish_node();
    let kind = if p.class_only {
        Some(DiagramKind::Class)
    } else {
        p.sequence.then_some(DiagramKind::Sequence)
    };
    SeqParse {
        green: p.p.b.finish(),
        errors: p.p.errors,
        unknown: p.unknown,
        kind,
    }
}

const PARTICIPANT_KEYWORDS: &[&str] = &[
    "participant",
    "actor",
    "boundary",
    "control",
    "entity",
    "database",
    "collections",
    "queue",
];

const GROUP_KEYWORDS: &[&str] = &[
    "alt",
    "opt",
    "loop",
    "par",
    "break",
    "critical",
    "group",
    "partition",
];

/// Statements PlantUML accepts in a sequence diagram that only change how it draws.
const PASSIVE_KEYWORDS: &[&str] = &[
    "title",
    "header",
    "footer",
    "legend",
    "caption",
    "mainframe",
    "skinparam",
    "skin",
    "hide",
    "show",
    "newpage",
    "ignore",
    "autoactivate",
    "scale",
    "sprite",
    "url",
];

/// Passive statements with a multi-line form, closed by `end <keyword>` or `end<keyword>`.
const BLOCK_KEYWORDS: &[&str] = &["title", "header", "footer", "legend"];

/// A note and its shapes: a hexagon, a rectangle.
pub(super) const NOTE_KEYWORDS: &[&str] = &["note", "hnote", "rnote"];

/// What ends a nested list of statements; the line itself is left for the caller.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Closer {
    End,
    Else,
    EndBox,
    Eof,
}

struct SeqParser<'a> {
    p: Parser<'a>,
    unknown: Vec<TextRange>,
    /// A line needs the class grammar: the text is not a sequence diagram.
    class_only: bool,
    /// A line is a sequence statement.
    sequence: bool,
    /// Past the first `@end...`: only the first diagram of a file is read.
    ended: bool,
    /// Open groups and boxes, which `end`, `else` and `end box` close.
    groups: usize,
    boxes: usize,
}

/// The keyword a line starts with, lowercased (PlantUML's keywords ignore case), when a blank,
/// the end of the line or `#` (a colour) follows it.
fn keyword_of(line: &str) -> Option<String> {
    let len = line
        .find(|c: char| !c.is_ascii_alphabetic())
        .unwrap_or(line.len());
    let after = line[len..].chars().next();
    (len > 0 && after.is_none_or(|c| c == ' ' || c == '\t' || c == '#'))
        .then(|| line[..len].to_ascii_lowercase())
}

/// Whether the line is `end <word>` or `end<word>` for one of the `words`.
pub(super) fn is_end_of(line: &str, words: &[&str]) -> bool {
    let line = line.trim().to_ascii_lowercase();
    line.strip_prefix("end")
        .is_some_and(|rest| words.contains(&rest.trim_start()))
}

impl<'a> SeqParser<'a> {
    fn line(&self) -> &'a str {
        &self.p.src[self.p.pos..self.p.line_end()]
    }

    /// Statements up to what closes the enclosing group or box, or the end of the text.
    fn items(&mut self) -> Closer {
        loop {
            self.p.ws();
            if self.p.at_eof() {
                return Closer::Eof;
            }
            if self.class_only || self.ended {
                // Not read: the class grammar takes over, or the first diagram is over.
                self.p.tok_to(TEXT, self.p.src.len());
                return Closer::Eof;
            }
            if self.p.newline() {
                continue;
            }
            let line = self.line();
            if line.starts_with("/'") {
                self.p.block_comment();
            } else if line.starts_with('\'') {
                self.p.text_to_eol(COMMENT);
            } else if line.starts_with('@') {
                self.ended = line.to_ascii_lowercase().starts_with("@end");
                self.p.text_to_eol(DIRECTIVE);
            } else {
                match keyword_of(line).as_deref() {
                    Some("end") if is_end_of(line, &["box"]) && self.boxes > 0 => {
                        return Closer::EndBox;
                    }
                    Some("end") if !is_end_of(line, BLOCK_ENDS) && self.groups > 0 => {
                        return Closer::End;
                    }
                    Some("else") if self.groups > 0 => return Closer::Else,
                    Some("end" | "else") => {
                        self.p.error_rest("nothing is open for this line to close")
                    }
                    word => self.statement(word),
                }
            }
        }
    }

    fn statement(&mut self, word: Option<&str>) {
        let line = self.line();
        let word = word.unwrap_or("");
        if PARTICIPANT_KEYWORDS.contains(&word) && self.name_follows(word.len()) {
            if word == "entity" && line.trim_end().ends_with('{') {
                self.class_only = true; // an entity with a body is a class
                return;
            }
            self.sequence = true;
            self.stmt(PARTICIPANT, Self::participant);
        } else if GROUP_KEYWORDS.contains(&word) {
            self.sequence = true;
            self.group();
        } else if word == "box" {
            self.sequence = true;
            self.participant_box();
        } else if NOTE_KEYWORDS.contains(&word) || self.aligned_note() {
            self.note(word);
        } else if word == "ref" && keyword_of(line[3..].trim_start()).as_deref() == Some("over") {
            self.sequence = true;
            self.stmt(REF, Self::reference);
        } else if matches!(word, "activate" | "deactivate" | "destroy" | "create")
            && self.name_follows(word.len())
        {
            self.sequence = true;
            self.stmt(LIFECYCLE, Self::lifecycle);
        } else if word == "return" || word == "autonumber" {
            self.sequence = true;
            let kind = if word == "return" { RETURN } else { AUTONUMBER };
            self.stmt(kind, |s| {
                s.p.keyword();
                s.p.ws();
                s.p.text_to_eol(TEXT);
                true
            });
        } else if line.starts_with("==")
            && line.trim_end().len() >= 4
            && line.trim_end().ends_with("==")
        {
            self.sequence = true;
            self.one_token(DIVIDER);
        } else if is_delay(line.trim_end()) {
            self.sequence = true;
            self.one_token(DELAY);
        } else if is_space(line.trim_end()) {
            self.sequence = true;
            self.one_token(SPACE);
        } else if PASSIVE_KEYWORDS.contains(&word)
            || line.starts_with('!')
            || line.starts_with("<style>")
        {
            self.passive(word);
        } else if let Some(shape) = scan_message(self.p.src, self.p.pos, self.p.line_end()) {
            self.sequence = true;
            self.message(shape);
        } else if self.is_class_only(word) {
            self.class_only = true;
        } else {
            let start = self.p.pos;
            self.one_token(OTHER);
            self.unknown.push(byte_range(start, self.p.pos));
        }
    }

    /// Whether a name (a word or a quoted string) follows the keyword of `len` bytes.
    fn name_follows(&self, len: usize) -> bool {
        let rest = &self.line()[len..];
        let name = rest.trim_start_matches([' ', '\t']);
        name.len() < rest.len() && name.starts_with(|c: char| is_name_char(c) || c == '"')
    }

    /// Whether the line needs the class grammar: a class-only keyword, a body, or a relation
    /// that is not a message (`A <|-- B`, `A -- B`, `A "1" --> "*" B`, `A -left-> B`).
    fn is_class_only(&self, word: &str) -> bool {
        let line = self.line().trim_end();
        self.p.at_keyword("package")
            || self.p.at_keyword("namespace")
            || (CLASS_KEYWORDS.contains(&word) && self.p.class_follows(word.len()))
            || line.ends_with('{')
            || line.ends_with("to right direction")
            || line.ends_with("to bottom direction")
            || scan_relation(self.p.src, self.p.pos, self.p.line_end()).is_some()
    }

    /// One statement on its line. When `body` fails or leaves text behind, the whole line is kept
    /// as an `ERROR` node instead: half a statement is not interpreted.
    fn stmt(&mut self, kind: SyntaxKind, body: impl FnOnce(&mut Self) -> bool) {
        let checkpoint = self.p.b.checkpoint();
        let start = self.p.pos;
        let ok = body(self);
        self.p.ws();
        let clean = ok && (self.p.at_eof() || self.p.at_newline());
        if !clean {
            self.p.text_to_eol(TEXT);
            let line = self.p.src[start..self.p.pos].trim_start_matches(['/', ' ', '\t']);
            let word = line.split_whitespace().next().unwrap_or_default();
            let message = format!("malformed `{word}` statement");
            self.p.error_at(start..self.p.pos, message);
        }
        let kind = if clean { kind } else { ERROR };
        self.p.b.start_node_at(checkpoint, kind.into());
        self.p.b.finish_node();
    }

    /// The rest of the line as the single text token of a `kind` node.
    fn one_token(&mut self, kind: SyntaxKind) {
        self.p.b.start_node(kind.into());
        self.p.text_to_eol(TEXT);
        self.p.b.finish_node();
    }

    /// A statement that only changes how PlantUML draws; a block (`title` ... `end title`,
    /// `skinparam x {` ... `}`, `<style>` ... `</style>`) is one node.
    fn passive(&mut self, word: &str) {
        let line = self.line().trim_end();
        let bare = line.len() == word.len()
            || (word == "legend" && line[word.len()..].split_whitespace().all(is_legend_place));
        self.p.b.start_node(OTHER.into());
        if BLOCK_KEYWORDS.contains(&word) && bare {
            let word = word.to_string();
            self.p
                .lines_until(|l| is_end_of(l, &[&word]), &format!("missing `end {word}`"));
        } else if line.ends_with('{') {
            self.p.lines_until(|l| l == "}", "missing `}`");
        } else if line.starts_with("<style>") && !line.contains("</style>") {
            self.p
                .lines_until(|l| l.ends_with("</style>"), "missing `</style>`");
        } else {
            self.p.text_to_eol(TEXT);
        }
        self.p.b.finish_node();
    }

    /// `#red` up to the next blank or `:`.
    fn color(&mut self) -> bool {
        let line = self.line();
        if !line.starts_with('#') {
            return false;
        }
        let len = line[1..]
            .find(|c: char| !(c.is_alphanumeric() || c == '_'))
            .map_or(line.len(), |n| n + 1);
        if len > 1 {
            self.p.tok_to(COLOR, self.p.pos + len);
        }
        len > 1
    }

    /// A participant's name or quoted label as a `kind` node.
    fn name(&mut self, kind: SyntaxKind) -> bool {
        let Some(r) = scan_ref(self.p.src, self.p.pos, self.p.line_end(), false) else {
            return false;
        };
        self.p.b.start_node(kind.into());
        self.p.tok_to(r.name.1, r.name.0);
        self.p.b.finish_node();
        true
    }

    /// `A, "B C", D`
    fn names(&mut self) -> bool {
        loop {
            if !self.name(NAME_REF) {
                return false;
            }
            self.p.ws();
            if !self.line().starts_with(',') {
                return true;
            }
            self.p.tok_to(COMMA, self.p.pos + 1);
            self.p.ws();
        }
    }

    /// `participant "Long name" as L <<stereotype>> order 10 #red`, or the alias first:
    /// `participant L as "Long name"`. A `[` opens a multi-line label, closed by `]`.
    fn participant(&mut self) -> bool {
        self.p.keyword();
        self.p.ws();
        if !self.name(NAME) {
            return false;
        }
        self.p.ws();
        if keyword_of(self.line()).as_deref() == Some("as") {
            self.p.keyword();
            self.p.ws();
            if !self.name(ALIAS) {
                return false;
            }
        }
        loop {
            self.p.ws();
            let eol = self.p.line_end();
            if let Some(end) = scan_stereotype(self.p.src, self.p.pos, eol) {
                self.p.tok_to(STEREOTYPE, end);
            } else if keyword_of(self.line()).as_deref() == Some("order") {
                self.p.keyword();
                self.p.ws();
                let line = self.line();
                let sign = usize::from(line.starts_with('-'));
                let digits = line[sign..].bytes().take_while(u8::is_ascii_digit).count();
                if digits == 0 {
                    return false;
                }
                self.p.tok_to(WORD, self.p.pos + sign + digits);
            } else if !self.color() {
                break;
            }
        }
        if self.line().trim_end() == "[" {
            self.p.lines_until(|l| l == "]", "missing `]`");
        }
        true
    }

    /// `activate A #red`, `deactivate A`, `destroy A`, `create A`, `create database A`.
    fn lifecycle(&mut self) -> bool {
        let create = keyword_of(self.line()).as_deref() == Some("create");
        self.p.keyword();
        self.p.ws();
        let kind = keyword_of(self.line()).unwrap_or_default();
        if create && PARTICIPANT_KEYWORDS.contains(&kind.as_str()) && self.name_follows(kind.len())
        {
            let checkpoint = self.p.b.checkpoint();
            let ok = self.participant();
            self.p.b.start_node_at(checkpoint, PARTICIPANT.into());
            self.p.b.finish_node();
            return ok;
        }
        if !self.name(NAME_REF) {
            return false;
        }
        self.p.ws();
        self.color();
        true
    }

    /// Whether the line is a note aligned with the one before it: `/ note over B`.
    fn aligned_note(&self) -> bool {
        self.line().strip_prefix('/').is_some_and(|rest| {
            keyword_of(rest.trim_start()).is_some_and(|w| NOTE_KEYWORDS.contains(&w.as_str()))
        })
    }

    /// `note left`, `note right of A`, `note over A, B`, `note across`, with `: text` or lines of
    /// text up to `end note`. The forms only class diagrams have end the sequence reading.
    fn note(&mut self, shape: &str) {
        let line = self.line();
        let aligned = line.starts_with('/');
        let after = line[usize::from(aligned)..].trim_start();
        let after = after[after.find([' ', '\t']).unwrap_or(after.len())..].trim_start();
        // The text can follow the place at once: `note right: text`.
        let place = keyword_of(after.split(':').next().unwrap_or_default()).unwrap_or_default();
        let on_link = keyword_of(after[place.len()..].trim_start()).as_deref() == Some("on");
        if after.starts_with('"')
            || matches!(place.as_str(), "top" | "bottom" | "as" | "on")
            || on_link
        {
            self.class_only = true;
            return;
        }
        // `note left` and `note right of A` are notes in class diagrams too.
        self.sequence |= aligned || shape != "note" || matches!(place.as_str(), "over" | "across");
        self.stmt(NOTE, |s| {
            if aligned {
                s.p.tok_to(WORD, s.p.pos + 1);
                s.p.ws();
            }
            s.p.keyword();
            s.p.ws();
            let placed = match place.as_str() {
                "left" | "right" => {
                    s.p.keyword();
                    s.p.ws();
                    if keyword_of(s.line()).as_deref() == Some("of") {
                        s.p.keyword();
                        s.p.ws();
                        s.name(NAME_REF)
                    } else {
                        true
                    }
                }
                "over" => {
                    s.p.keyword();
                    s.p.ws();
                    s.names()
                }
                "across" => {
                    s.p.keyword();
                    true
                }
                _ => false,
            };
            placed && {
                s.p.ws();
                s.color();
                s.p.ws();
                s.text_or_lines(NOTE_KEYWORDS, "missing `end note`")
            }
        });
    }

    /// `ref over A, B : text`, or lines of text up to `end ref`.
    fn reference(&mut self) -> bool {
        self.p.keyword();
        self.p.ws();
        self.p.keyword();
        self.p.ws();
        if !self.names() {
            return false;
        }
        self.p.ws();
        self.color();
        self.p.ws();
        self.text_or_lines(&["ref"], "missing `end ref`")
    }

    /// `: text` to the end of the line, or (at the end of the line) lines of text up to
    /// `end <word>`. False when something else follows.
    fn text_or_lines(&mut self, ends: &[&str], missing: &str) -> bool {
        if self.line().starts_with(':') {
            self.p.tok_to(COLON, self.p.pos + 1);
            self.p.ws();
            self.p.text_to_eol(TEXT);
        } else if self.p.at_eof() || self.p.at_newline() {
            self.p.lines_until(|l| is_end_of(l, ends), missing);
        } else {
            return false;
        }
        true
    }

    /// The keyword, colours and label of a group's head or `else` line.
    fn section_head(&mut self) {
        self.p.keyword();
        loop {
            self.p.ws();
            if !self.color() {
                break;
            }
        }
        self.p.text_to_eol(TEXT);
    }

    /// `alt label` ... `else label` ... `end`: a `GROUP` of `SECTION`s.
    fn group(&mut self) {
        let start = self.p.pos;
        self.p.b.start_node(GROUP.into());
        self.p.b.start_node(SECTION.into());
        self.section_head();
        self.groups += 1;
        loop {
            match self.items() {
                Closer::Else => {
                    self.p.b.finish_node();
                    self.p.b.start_node(SECTION.into());
                    self.section_head();
                }
                Closer::End => {
                    self.p.b.finish_node();
                    self.p.keyword();
                    self.p.ws();
                    self.p.text_to_eol(TEXT); // `end alt`
                    break;
                }
                Closer::EndBox | Closer::Eof => {
                    self.p.b.finish_node();
                    let head = start..crate::parser::line_end(self.p.src, start);
                    self.p.error_at(head, "missing `end`");
                    break;
                }
            }
        }
        self.groups -= 1;
        self.p.b.finish_node();
    }

    /// `box "Title" #colour` ... `end box`, around participant declarations.
    fn participant_box(&mut self) {
        let start = self.p.pos;
        self.p.b.start_node(BOX.into());
        self.p.keyword();
        self.p.ws();
        let eol = self.p.line_end();
        if let Some(end) = scan_string(self.p.src, self.p.pos, eol) {
            self.p.tok_to(STRING, end);
        } else {
            let title = self.line();
            let len = title.find('#').unwrap_or(title.len());
            let len = title[..len].trim_end().len();
            if len > 0 {
                self.p.tok_to(TEXT, self.p.pos + len);
            }
        }
        self.p.ws();
        self.color();
        self.p.ws();
        if !self.p.at_eof() && !self.p.at_newline() {
            self.p.error_rest("malformed `box` statement");
        }
        self.boxes += 1;
        if self.items() == Closer::EndBox {
            self.p.keyword();
            self.p.ws();
            self.p.keyword();
        } else {
            let head = start..crate::parser::line_end(self.p.src, start);
            self.p.error_at(head, "missing `end box`");
        }
        self.boxes -= 1;
        self.p.b.finish_node();
    }

    fn message(&mut self, shape: MessageShape) {
        self.p.b.start_node(MESSAGE.into());
        self.message_end(&shape.left);
        self.p.ws();
        self.p.tok_to(ARROW, shape.arrow_end);
        self.p.ws();
        self.message_end(&shape.right);
        self.p.ws();
        if let Some(end) = shape.suffix {
            self.p.tok_to(SUFFIX, end);
            self.p.ws();
        }
        if let Some(end) = shape.color {
            self.p.tok_to(COLOR, end);
            self.p.ws();
        }
        if shape.label {
            self.p.b.start_node(LABEL.into());
            self.p.tok_to(COLON, self.p.pos + 1);
            self.p.ws();
            self.p.text_to_eol(TEXT);
            self.p.b.finish_node();
        }
        self.p.b.finish_node();
    }

    fn message_end(&mut self, end: &MessageEnd) {
        match end {
            MessageEnd::Gate(end) => self.p.tok_to(GATE, *end),
            MessageEnd::Ref(r) => {
                self.p.b.start_node(NAME_REF.into());
                self.p.tok_to(r.name.1, r.name.0);
                if let Some((start, end, kind)) = r.alias {
                    self.p.ws();
                    self.p.tok_to(WORD, self.p.pos + 2); // as
                    self.p.ws();
                    debug_assert_eq!(self.p.pos, start);
                    self.p.b.start_node(ALIAS.into());
                    self.p.tok_to(kind, end);
                    self.p.b.finish_node();
                }
                self.p.b.finish_node();
            }
        }
    }
}

/// `end note`, `end ref`... close a block of text, never a group: alone, they close nothing.
const BLOCK_ENDS: &[&str] = &[
    "note", "hnote", "rnote", "ref", "box", "title", "header", "footer", "legend",
];

fn is_legend_place(word: &str) -> bool {
    matches!(word, "left" | "right" | "top" | "bottom" | "center")
}

/// `...` or `...text...`
fn is_delay(line: &str) -> bool {
    line == "..." || (line.len() > 6 && line.starts_with("...") && line.ends_with("..."))
}

/// `|||` or `||45||`
fn is_space(line: &str) -> bool {
    line == "|||"
        || line
            .strip_prefix("||")
            .and_then(|l| l.strip_suffix("||"))
            .is_some_and(|n| !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()))
}

/// Characters of a participant's name written without quotes.
pub(crate) fn is_name_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '@')
}

fn scan_name_word(s: &str, i: usize, eol: usize) -> Option<usize> {
    let len = s[i..eol]
        .find(|c: char| !is_name_char(c))
        .unwrap_or(eol - i);
    (len > 0).then_some(i + len)
}

/// A participant as a message names it: `Bob`, `"Bob Smith"`, and with a declaration in place
/// `"Bob Smith" as Bob` or `Bob as "Bob Smith"`.
struct RefShape {
    /// End and token kind of the name.
    name: (usize, SyntaxKind),
    /// Start, end and token kind of what follows `as`.
    alias: Option<(usize, usize, SyntaxKind)>,
    end: usize,
}

fn scan_ref(s: &str, i: usize, eol: usize, with_alias: bool) -> Option<RefShape> {
    let name = scan_string(s, i, eol)
        .map(|e| (e, STRING))
        .or_else(|| scan_name_word(s, i, eol).map(|e| (e, WORD)))?;
    let mut shape = RefShape {
        name,
        alias: None,
        end: name.0,
    };
    let j = skip_ws(s, name.0, eol);
    if !with_alias || j == name.0 || !s[j..eol].starts_with("as") {
        return Some(shape);
    }
    let k = skip_ws(s, j + 2, eol);
    // One side is the quoted label, the other the name messages use.
    let alias = if name.1 == STRING {
        (k > j + 2)
            .then(|| scan_name_word(s, k, eol))
            .flatten()
            .map(|e| (k, e, WORD))
    } else {
        scan_string(s, k, eol).map(|e| (k, e, STRING))
    };
    if let Some(alias) = alias {
        shape.alias = Some(alias);
        shape.end = alias.1;
    }
    Some(shape)
}

enum MessageEnd {
    /// The diagram's edge (`[`, `]`) or a short arrow's open end (`?`), ending at the offset.
    Gate(usize),
    Ref(RefShape),
}

impl MessageEnd {
    fn end(&self) -> usize {
        match self {
            MessageEnd::Gate(end) => *end,
            MessageEnd::Ref(r) => r.end,
        }
    }
}

struct MessageShape {
    left: MessageEnd,
    arrow_end: usize,
    right: MessageEnd,
    suffix: Option<usize>,
    color: Option<usize>,
    label: bool,
}

const LEFT_HEADS: &[&str] = &["<<", "<", "//", "/", "\\\\", "\\"];
pub(super) const RIGHT_HEADS: &[&str] = &[">>", ">", "//", "/", "\\\\", "\\"];
const SUFFIXES: &[&str] = &["--++", "++--", "++", "--", "**", "!!"];

/// `(10)`: how far a slanted arrow drops.
fn skip_slant(b: &[u8], j: usize) -> usize {
    if b.get(j) != Some(&b'(') {
        return j;
    }
    let digits = b[j + 1..].iter().take_while(|c| c.is_ascii_digit()).count();
    if digits > 0 && b.get(j + 1 + digits) == Some(&b')') {
        j + digits + 2
    } else {
        j
    }
}

/// Where a message arrow can end: before or after a trailing circle or cross, which is one only
/// before a blank or the diagram's edge (`A ->x B`); else it starts the target's name (`A ->x`).
struct ArrowEnds {
    plain: Option<usize>,
    decorated: Option<usize>,
}

/// A message arrow at `i`: `[o|x] [head] -+ [[style] -*] [head] [o|x]`, with at least one head
/// (a cross is one, a circle is not). `after_blank`: a blank or the diagram's edge comes before
/// it, which a leading circle or cross needs.
fn scan_arrow(s: &str, i: usize, eol: usize, after_blank: bool) -> Option<ArrowEnds> {
    let b = &s.as_bytes()[i..eol];
    let mut head = false;
    let mut j = skip_slant(b, 0);
    let line_next = |j: usize| matches!(b.get(j), Some(b'-' | b'<' | b'/' | b'\\'));
    if after_blank && matches!(b.get(j), Some(b'o' | b'x')) && line_next(j + 1) {
        head |= b[j] == b'x';
        j += 1;
    }
    if let Some(h) = LEFT_HEADS.iter().find(|h| b[j..].starts_with(h.as_bytes())) {
        head = true;
        j += h.len();
    }
    let dashes = |j: usize| b[j..].iter().take_while(|&&c| c == b'-').count();
    let body = dashes(j);
    if body == 0 {
        return None;
    }
    j += body;
    if b.get(j) == Some(&b'[') {
        j += b[j..].iter().position(|&c| c == b']')? + 1;
        j += dashes(j);
    }
    if let Some(h) = RIGHT_HEADS
        .iter()
        .find(|h| b[j..].starts_with(h.as_bytes()))
    {
        head = true;
        j += h.len();
    }
    let mark = matches!(b.get(j), Some(b'o' | b'x'))
        && matches!(b.get(j + 1), Some(b' ' | b'\t' | b']' | b'?'));
    Some(ArrowEnds {
        plain: head.then(|| i + skip_slant(b, j)),
        decorated: (mark && (head || b[j] == b'x')).then(|| i + skip_slant(b, j + 1)),
    })
}

/// `A -> B`, `A <-- B : label`, `[-> A`, `A ->]`, `A -> B ++ #red : label`. `None` unless the
/// whole line is a message.
fn scan_message(s: &str, i: usize, eol: usize) -> Option<MessageShape> {
    let gate = |at: usize, chars: &[u8]| chars.contains(s.as_bytes().get(at)?).then_some(at + 1);
    let (left, at, after_blank) = match gate(i, b"[?") {
        Some(end) => (MessageEnd::Gate(end), end, true),
        None => {
            let r = scan_ref(s, i, eol, true)?;
            let at = skip_ws(s, r.end, eol);
            let after_blank = at > r.end;
            (MessageEnd::Ref(r), at, after_blank)
        }
    };
    let ends = scan_arrow(s, at, eol, after_blank)?;
    // What follows an arrow ending at `arrow_end`: the target, then `++`, a colour and a label.
    let tail = |arrow_end: usize| {
        let j = skip_ws(s, arrow_end, eol);
        let right = match gate(j, b"]?") {
            Some(end) if j == arrow_end => MessageEnd::Gate(end),
            _ => MessageEnd::Ref(scan_ref(s, j, eol, true)?),
        };
        let mut j = skip_ws(s, right.end(), eol);
        let suffix = SUFFIXES
            .iter()
            .find(|x| s[j..eol].starts_with(**x))
            .map(|x| j + x.len());
        if let Some(end) = suffix {
            j = skip_ws(s, end, eol);
        }
        let color = s[j..eol]
            .strip_prefix('#')
            .map(|c| c.bytes().take_while(|c| c.is_ascii_alphanumeric()).count())
            .filter(|&len| len > 0)
            .map(|len| j + 1 + len);
        if let Some(end) = color {
            j = skip_ws(s, end, eol);
        }
        let label = s[j..eol].starts_with(':');
        (label || j == eol).then_some((arrow_end, right, suffix, color, label))
    };
    let (arrow_end, right, suffix, color, label) = ends
        .decorated
        .and_then(tail)
        .or_else(|| ends.plain.and_then(tail))?;
    if matches!((&left, &right), (MessageEnd::Gate(_), MessageEnd::Gate(_))) {
        return None;
    }
    Some(MessageShape {
        left,
        arrow_end,
        right,
        suffix,
        color,
        label,
    })
}

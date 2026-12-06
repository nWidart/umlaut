//! Line-oriented, error-tolerant parser producing a lossless rowan tree.
//!
//! PlantUML is defined per line (the reference implementation matches one regex per line),
//! so the parser classifies each line by its leading word and scans it with context-specific
//! rules. Anything not understood is kept verbatim in an `OTHER` or `ERROR` node.

use rowan::{GreenNode, GreenNodeBuilder, TextRange, TextSize};

use crate::syntax::{
    SyntaxKind::{self, *},
    SyntaxNode,
};

pub struct Parse {
    pub green: GreenNode,
    pub errors: Vec<ParseError>,
}

impl Parse {
    pub fn syntax(&self) -> SyntaxNode {
        SyntaxNode::new_root(self.green.clone())
    }
}

#[derive(Debug, Clone)]
pub struct ParseError {
    pub message: String,
    pub range: TextRange,
}

pub fn parse(src: &str) -> Parse {
    let mut p = Parser::new(src);
    p.b.start_node(ROOT.into());
    p.items(false);
    p.b.finish_node();
    Parse {
        green: p.b.finish(),
        errors: p.errors,
    }
}

pub(crate) const CLASS_KEYWORDS: &[&str] = &[
    "abstract",
    "class",
    "interface",
    "enum",
    "annotation",
    "entity",
    "exception",
    "struct",
    "record",
    "protocol",
    "metaclass",
    "stereotype",
    "circle",
    "diamond",
];

/// Arrow heads, longest first. A left head must be followed by a line character.
pub(crate) const LEFT_HEADS: &[&str] = &["<|", "<", "*", "o", "#", "x", "}", "+", "^"];
pub(crate) const RIGHT_HEADS: &[&str] = &["|>", ">", "*", "o", "#", "x", "{", "+", "^"];
const DIRECTIONS: &[&str] = &[
    "left", "right", "down", "up", "le", "ri", "do", "l", "r", "u", "d",
];

/// Token-level state and helpers, shared by the class grammar below and the sequence grammar
/// (sequence/parser.rs).
pub(crate) struct Parser<'a> {
    pub(crate) src: &'a str,
    pub(crate) pos: usize,
    pub(crate) b: GreenNodeBuilder<'static>,
    pub(crate) errors: Vec<ParseError>,
}

impl<'a> Parser<'a> {
    pub(crate) fn new(src: &'a str) -> Self {
        Parser {
            src,
            pos: 0,
            b: GreenNodeBuilder::new(),
            errors: Vec::new(),
        }
    }

    fn rest(&self) -> &'a str {
        &self.src[self.pos..]
    }

    pub(crate) fn at_eof(&self) -> bool {
        self.pos >= self.src.len()
    }

    pub(crate) fn at_newline(&self) -> bool {
        self.rest().starts_with('\n') || self.rest().starts_with("\r\n")
    }

    pub(crate) fn line_end(&self) -> usize {
        line_end(self.src, self.pos)
    }

    pub(crate) fn tok_to(&mut self, kind: SyntaxKind, end: usize) {
        debug_assert!(end > self.pos, "empty token {kind:?}");
        self.b.token(kind.into(), &self.src[self.pos..end]);
        self.pos = end;
    }

    pub(crate) fn ws(&mut self) {
        let end = skip_ws(self.src, self.pos, self.src.len());
        if end > self.pos {
            self.tok_to(WHITESPACE, end);
        }
    }

    pub(crate) fn newline(&mut self) -> bool {
        let len = if self.rest().starts_with("\r\n") {
            2
        } else if self.rest().starts_with('\n') {
            1
        } else {
            return false;
        };
        self.tok_to(NEWLINE, self.pos + len);
        true
    }

    /// Rest of the line as one token of `kind`, trailing blanks as whitespace.
    pub(crate) fn text_to_eol(&mut self, kind: SyntaxKind) {
        let eol = self.line_end();
        let end = self.pos + self.src[self.pos..eol].trim_end_matches([' ', '\t']).len();
        if end > self.pos {
            self.tok_to(kind, end);
        }
        self.ws();
    }

    fn error_here(&mut self, message: impl Into<String>) {
        let at = TextSize::from(self.pos as u32);
        self.errors.push(ParseError {
            message: message.into(),
            range: TextRange::empty(at),
        });
    }

    /// The rest of the line as an `ERROR` node, with `message`.
    pub(crate) fn error_rest(&mut self, message: &str) {
        let start = self.pos;
        self.b.start_node(ERROR.into());
        self.text_to_eol(TEXT);
        self.b.finish_node();
        self.error_at(start..self.pos, message);
    }

    pub(crate) fn error_at(&mut self, at: std::ops::Range<usize>, message: impl Into<String>) {
        self.errors.push(ParseError {
            message: message.into(),
            range: byte_range(at.start, at.end),
        });
    }

    fn leading_word(&self) -> &'a str {
        let rest = self.rest();
        let len = rest
            .find(|c: char| !c.is_ascii_alphabetic())
            .unwrap_or(rest.len());
        &rest[..len]
    }

    /// True when the leading word is `word` followed by a blank.
    pub(crate) fn at_keyword(&self, word: &str) -> bool {
        self.leading_word() == word && self.rest()[word.len()..].starts_with([' ', '\t'])
    }

    pub(crate) fn keyword(&mut self) {
        let len = self.leading_word().len();
        self.tok_to(WORD, self.pos + len);
    }

    fn items(&mut self, nested: bool) {
        loop {
            self.ws();
            if self.at_eof() {
                if nested {
                    self.error_here("missing `}`");
                }
                return;
            }
            if self.newline() {
                continue;
            }
            let rest = self.rest();
            if rest.starts_with('}') {
                if nested {
                    return;
                }
                self.error_rest("unexpected `}`");
            } else if rest.starts_with("/'") {
                self.block_comment();
            } else if rest.starts_with('\'') {
                self.text_to_eol(COMMENT);
            } else if rest.starts_with('@') {
                self.text_to_eol(DIRECTIVE);
            } else {
                self.statement();
            }
            self.ws();
            if !self.at_eof() && !self.at_newline() {
                self.error_rest("unexpected text");
            }
        }
    }

    pub(crate) fn block_comment(&mut self) {
        match self.src[self.pos + 2..].find("'/") {
            Some(i) => self.tok_to(BLOCK_COMMENT, self.pos + 2 + i + 2),
            None => {
                self.error_here("unterminated block comment");
                self.tok_to(BLOCK_COMMENT, self.src.len());
            }
        }
    }

    fn statement(&mut self) {
        let word = self.leading_word();
        if self.at_keyword("package") || self.at_keyword("namespace") {
            self.package();
        } else if self.at_keyword("note") {
            self.note();
        } else if CLASS_KEYWORDS.contains(&word) && self.class_follows(word.len()) {
            self.class_decl();
        } else {
            self.relation_or_other();
        }
    }

    pub(crate) fn class_follows(&self, kw_len: usize) -> bool {
        let after = self.pos + kw_len;
        let j = skip_ws(self.src, after, self.src.len());
        j > after && self.src[j..].starts_with(|c: char| is_word_char(c) || c == '"')
    }

    fn name(&mut self, kind: SyntaxKind) -> bool {
        let Some((end, tk)) = scan_name(self.src, self.pos, self.line_end()) else {
            return false;
        };
        self.b.start_node(kind.into());
        self.tok_to(tk, end);
        self.b.finish_node();
        true
    }

    fn name_ref(&mut self) -> bool {
        let Some((end, tk)) = scan_name(self.src, self.pos, self.line_end()) else {
            return false;
        };
        self.b.start_node(NAME_REF.into());
        self.tok_to(tk, end);
        self.b.finish_node();
        true
    }

    /// Stereotypes and colors after a declaration name. Returns false when nothing matched.
    fn decoration(&mut self) -> bool {
        let eol = self.line_end();
        if let Some(end) = scan_stereotype(self.src, self.pos, eol) {
            self.tok_to(STEREOTYPE, end);
        } else if self.rest().starts_with('#') {
            let len = self.src[self.pos..eol]
                .find([' ', '\t', '{'])
                .unwrap_or(eol - self.pos);
            self.tok_to(COLOR, self.pos + len);
        } else {
            return false;
        }
        true
    }

    fn package(&mut self) {
        self.b.start_node(PACKAGE.into());
        self.keyword();
        self.ws();
        if !self.name(NAME) {
            self.error_here("expected package name");
        }
        loop {
            self.ws();
            if !self.decoration() {
                break;
            }
        }
        if self.rest().starts_with('{') {
            self.tok_to(LBRACE, self.pos + 1);
            self.items(true);
            if self.rest().starts_with('}') {
                self.tok_to(RBRACE, self.pos + 1);
            }
        } else {
            self.error_here("expected `{`");
        }
        self.b.finish_node();
    }

    fn class_decl(&mut self) {
        self.b.start_node(CLASS.into());
        let abstract_kw = self.leading_word() == "abstract";
        self.keyword();
        self.ws();
        if abstract_kw && self.at_keyword("class") {
            self.keyword();
            self.ws();
        }
        if !self.name(NAME) {
            self.error_here("expected class name");
        }
        loop {
            let eol = self.line_end();
            if let Some(end) = scan_generics(self.src, self.pos, eol) {
                self.tok_to(GENERICS, end);
                continue;
            }
            self.ws();
            if self.decoration() {
                continue;
            }
            if self.at_keyword("as") {
                self.keyword();
                self.ws();
                if !self.name(ALIAS) {
                    self.error_here("expected alias");
                }
            } else if self.at_keyword("extends") || self.at_keyword("implements") {
                self.clause();
            } else if self.rest().starts_with('{') {
                self.body();
                break;
            } else {
                break;
            }
        }
        self.b.finish_node();
    }

    fn clause(&mut self) {
        self.b.start_node(CLAUSE.into());
        self.keyword();
        self.ws();
        while self.name_ref() {
            self.ws();
            if !self.rest().starts_with(',') {
                break;
            }
            self.tok_to(COMMA, self.pos + 1);
            self.ws();
        }
        self.b.finish_node();
    }

    fn body(&mut self) {
        self.b.start_node(BODY.into());
        self.tok_to(LBRACE, self.pos + 1);
        // Single-line body: `{ RED }`
        self.ws();
        let line = &self.src[self.pos..self.line_end()];
        if let Some(close) = line
            .rfind('}')
            .filter(|&k| k > 0 && line[k + 1..].trim().is_empty())
        {
            let text_end = self.pos + line[..close].trim_end_matches([' ', '\t']).len();
            let range = byte_range(self.pos, text_end);
            let message =
                "PlantUML rejects members on the `{` line; put each member on its own line";
            self.errors.push(ParseError {
                message: message.into(),
                range,
            });
            self.b.start_node(MEMBER.into());
            self.tok_to(TEXT, text_end);
            self.b.finish_node();
            self.ws();
            self.tok_to(RBRACE, self.pos + 1);
            self.b.finish_node();
            return;
        }
        loop {
            self.ws();
            if self.at_eof() {
                self.error_here("missing `}`");
                break;
            }
            if self.newline() {
                continue;
            }
            if self.rest().starts_with('}') {
                self.tok_to(RBRACE, self.pos + 1);
                break;
            }
            self.b.start_node(MEMBER.into());
            self.text_to_eol(TEXT);
            self.b.finish_node();
        }
        self.b.finish_node();
    }

    fn note(&mut self) {
        self.b.start_node(NOTE.into());
        self.keyword();
        self.ws();
        let eol = self.line_end();
        if let Some(end) = scan_string(self.src, self.pos, eol) {
            // note "text" as N
            self.tok_to(STRING, end);
            self.ws();
            if self.at_keyword("as") {
                self.keyword();
                self.ws();
                self.name(ALIAS);
            }
        } else if ["top", "bottom", "left", "right"]
            .iter()
            .any(|w| self.at_keyword(w))
        {
            self.keyword();
            self.ws();
            if self.at_keyword("of") {
                self.keyword();
                self.ws();
                if !self.name_ref() {
                    self.error_here("expected element name");
                }
            } else if self.at_keyword("on") {
                self.keyword();
                self.ws();
                if self.leading_word() == "link" {
                    self.keyword();
                }
            }
            self.ws();
            while self.decoration() {
                self.ws();
            }
            if self.rest().starts_with(':') {
                self.tok_to(COLON, self.pos + 1);
                self.ws();
                self.text_to_eol(TEXT);
            } else {
                self.note_lines();
            }
        } else if self.at_keyword("as") {
            self.keyword();
            self.ws();
            self.name(ALIAS);
            self.ws();
            while self.decoration() {
                self.ws();
            }
            self.note_lines();
        } else {
            self.error_here("expected note text, position or alias");
        }
        self.b.finish_node();
    }

    /// Multi-line note body up to and including `end note`.
    fn note_lines(&mut self) {
        self.lines_until(
            |line| line.eq_ignore_ascii_case("end note") || line.eq_ignore_ascii_case("endnote"),
            "missing `end note`",
        );
    }

    /// The rest of this line and the lines after it as text, up to and including the first
    /// line `is_end` accepts (given trimmed), which becomes a `WORD`.
    pub(crate) fn lines_until(&mut self, is_end: impl Fn(&str) -> bool, missing: &str) {
        loop {
            self.ws();
            if self.at_eof() {
                self.error_here(missing);
                return;
            }
            if self.newline() {
                if is_end(self.src[self.pos..self.line_end()].trim()) {
                    self.ws();
                    self.text_to_eol(WORD);
                    return;
                }
                continue;
            }
            self.text_to_eol(TEXT);
        }
    }

    fn relation_or_other(&mut self) {
        let Some(shape) = scan_relation(self.src, self.pos, self.line_end()) else {
            self.other();
            return;
        };
        self.b.start_node(RELATION.into());
        self.b.start_node(NAME_REF.into());
        self.tok_to(shape.left.1, shape.left.0);
        self.b.finish_node();
        self.ws();
        if let Some(end) = shape.left_card {
            self.card(end);
        }
        self.tok_to(ARROW, shape.arrow_end);
        self.ws();
        if let Some(end) = shape.right_card {
            self.card(end);
        }
        self.b.start_node(NAME_REF.into());
        self.tok_to(shape.right.1, shape.right.0);
        self.b.finish_node();
        self.ws();
        if shape.label {
            self.b.start_node(LABEL.into());
            self.tok_to(COLON, self.pos + 1);
            self.ws();
            self.text_to_eol(TEXT);
            self.b.finish_node();
        }
        self.b.finish_node();
    }

    fn card(&mut self, end: usize) {
        self.b.start_node(CARD.into());
        self.tok_to(STRING, end);
        self.b.finish_node();
        self.ws();
    }

    /// A statement kept verbatim. A trailing `{` opens a block (`together {`, `skinparam x {`).
    fn other(&mut self) {
        self.b.start_node(OTHER.into());
        self.text_to_eol(TEXT);
        if self.src[..self.pos].trim_end().ends_with('{') {
            self.items(true);
            if self.rest().starts_with('}') {
                self.tok_to(RBRACE, self.pos + 1);
            }
        }
        self.b.finish_node();
    }
}

pub(crate) struct RelationShape {
    left: (usize, SyntaxKind),
    left_card: Option<usize>,
    arrow_end: usize,
    right_card: Option<usize>,
    right: (usize, SyntaxKind),
    label: bool,
}

pub(crate) fn scan_relation(s: &str, i: usize, eol: usize) -> Option<RelationShape> {
    let left = scan_name(s, i, eol)?;
    let mut j = skip_ws(s, left.0, eol);
    let left_card = match scan_string(s, j, eol) {
        Some(end) => {
            j = skip_ws(s, end, eol);
            Some(end)
        }
        None => None,
    };
    let arrow_end = scan_arrow(s, j, eol)?;
    j = skip_ws(s, arrow_end, eol);
    let mut right_card = None;
    if let Some(end) = scan_string(s, j, eol) {
        let k = skip_ws(s, end, eol);
        if k > end && scan_name(s, k, eol).is_some() {
            right_card = Some(end);
            j = k;
        }
    }
    let right = scan_name(s, j, eol)?;
    j = skip_ws(s, right.0, eol);
    let label = s[j..eol].starts_with(':');
    (label || j == eol).then_some(RelationShape {
        left,
        left_card,
        arrow_end,
        right_card,
        right,
        label,
    })
}

pub(crate) fn byte_range(start: usize, end: usize) -> TextRange {
    TextRange::new((start as u32).into(), (end as u32).into())
}

pub(crate) fn line_end(s: &str, i: usize) -> usize {
    match s[i..].find('\n') {
        Some(n) if n > 0 && s.as_bytes()[i + n - 1] == b'\r' => i + n - 1,
        Some(n) => i + n,
        None => s.len(),
    }
}

pub(crate) fn skip_ws(s: &str, i: usize, eol: usize) -> usize {
    i + s[i..eol].len() - s[i..eol].trim_start_matches([' ', '\t']).len()
}

pub(crate) fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$'
}

/// Identifier, possibly qualified (`a.b.C`, `.a.B`). A dot only belongs to the word when a
/// word character follows, so `A..B` lexes as `A`, `..`, `B`.
fn scan_word(s: &str, i: usize, eol: usize) -> Option<usize> {
    let text = &s[i..eol];
    let mut end = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((at, c)) = chars.next() {
        let dot_joins = c == '.' && chars.peek().is_some_and(|&(_, n)| is_word_char(n));
        if !(is_word_char(c) || dot_joins) {
            break;
        }
        end = at + c.len_utf8();
    }
    (end > 0).then_some(i + end)
}

pub(crate) fn scan_string(s: &str, i: usize, eol: usize) -> Option<usize> {
    let text = &s[i..eol];
    if !text.starts_with('"') {
        return None;
    }
    text[1..].find('"').map(|n| i + n + 2)
}

fn scan_name(s: &str, i: usize, eol: usize) -> Option<(usize, SyntaxKind)> {
    scan_string(s, i, eol)
        .map(|e| (e, STRING))
        .or_else(|| scan_word(s, i, eol).map(|e| (e, WORD)))
}

pub(crate) fn scan_stereotype(s: &str, i: usize, eol: usize) -> Option<usize> {
    let text = &s[i..eol];
    if !text.starts_with("<<") {
        return None;
    }
    text.find(">>").map(|n| i + n + 2)
}

/// `<T, List<U>>` directly at `i` (not a stereotype).
fn scan_generics(s: &str, i: usize, eol: usize) -> Option<usize> {
    let text = &s[i..eol];
    if !text.starts_with('<') || text.starts_with("<<") || text[1..].starts_with(['-', '.', '|']) {
        return None;
    }
    let mut depth = 0;
    for (at, c) in text.char_indices() {
        match c {
            '<' => depth += 1,
            '>' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + at + 1);
                }
            }
            _ => {}
        }
    }
    None
}

fn is_line(c: u8) -> bool {
    c == b'-' || c == b'.'
}

/// A relation arrow: `[head] line+ ([style] | direction)* line* [head]`.
fn scan_arrow(s: &str, i: usize, eol: usize) -> Option<usize> {
    let b = &s.as_bytes()[i..eol];
    let mut j = LEFT_HEADS
        .iter()
        .find(|h| b.starts_with(h.as_bytes()) && b.get(h.len()).copied().is_some_and(is_line))
        .map_or(0, |h| h.len());
    let body = j;
    while b.get(j).copied().is_some_and(is_line) {
        j += 1;
    }
    if j == body {
        return None;
    }
    loop {
        if b.get(j) == Some(&b'[') {
            j += b[j..].iter().position(|&c| c == b']')? + 1;
        } else if let Some(d) = DIRECTIONS.iter().find(|d| {
            b[j..].starts_with(d.as_bytes())
                && b.get(j + d.len()).is_some_and(|&c| is_line(c) || c == b'[')
        }) {
            j += d.len();
        } else {
            break;
        }
        while b.get(j).copied().is_some_and(is_line) {
            j += 1;
        }
    }
    for h in RIGHT_HEADS {
        if b[j..].starts_with(h.as_bytes()) {
            let after = b.get(j + h.len());
            let letter = matches!(*h, "o" | "x");
            if letter && !after.is_none_or(|c| c.is_ascii_whitespace() || *c == b'"') {
                continue;
            }
            j += h.len();
            break;
        }
    }
    Some(i + j)
}

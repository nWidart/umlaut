//! Canvas commands expressed as minimal text edits on the source.
//!
//! Every command re-analyzes the source, computes the smallest edit, and where placement is
//! ambiguous (name resolution) verifies the result by re-analyzing the edited text.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::model::{
    Element, ElementKind, Model, Relation, RelationKind, RelationRef, Utf16Map, analyze,
    split_arrow,
};
use crate::parser::{is_word_char, line_end};

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct TextEdit {
    pub start: u32,
    pub end: u32,
    pub insert: String,
}

impl TextEdit {
    pub(crate) fn insert(at: usize, text: String) -> Self {
        TextEdit {
            start: at as u32,
            end: at as u32,
            insert: text,
        }
    }

    pub fn into_utf16(self, map: &Utf16Map) -> Self {
        TextEdit {
            start: map.offset(self.start),
            end: map.offset(self.end),
            ..self
        }
    }
}

/// A refused command: why, in words that can follow a colon, and what refused it when the canvas
/// can name it or offer a way past it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EditError {
    pub message: String,
    pub cause: Option<Cause>,
}

impl EditError {
    pub fn new(message: impl Into<String>) -> Self {
        EditError {
            message: message.into(),
            cause: None,
        }
    }

    pub fn because(message: impl Into<String>, cause: Cause) -> Self {
        EditError {
            message: message.into(),
            cause: Some(cause),
        }
    }
}

impl std::fmt::Display for EditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for EditError {}

/// What refused a command, for the canvas to name it or offer the edit that lets it through.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Cause {
    /// The `order` of these participants (ids) fixes the places: once it is removed (see
    /// `sequence::remove_participant_orders`), the command goes through.
    Order { ids: Vec<String> },
    /// The `return` that starts at `at` would answer another message.
    Return { at: u32 },
    /// A participant is named `id` already.
    Taken { id: String },
    /// The statement that starts at `at` says something only its text can change: a `return`
    /// takes its ends from the message it answers; the canvas does not write the diagram's edge.
    Source { at: u32 },
    /// The statements chosen are in different groups or sections: the blocks side by side from
    /// the one that starts at `first` to the one at `last` hold them whole.
    Cuts { first: u32, last: u32 },
}

impl Cause {
    pub fn into_utf16(self, map: &Utf16Map) -> Self {
        match self {
            Cause::Return { at } => Cause::Return { at: map.offset(at) },
            Cause::Source { at } => Cause::Source { at: map.offset(at) },
            Cause::Cuts { first, last } => Cause::Cuts {
                first: map.offset(first),
                last: map.offset(last),
            },
            other => other,
        }
    }
}

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError::new(msg))
}

/// Applies sorted, non-overlapping edits (byte offsets).
pub fn apply(src: &str, edits: &[TextEdit]) -> String {
    let mut out = String::with_capacity(src.len());
    let mut at = 0;
    for e in edits {
        out.push_str(&src[at..e.start as usize]);
        out.push_str(&e.insert);
        at = e.end as usize;
    }
    out.push_str(&src[at..]);
    out
}

pub(crate) fn line_start(src: &str, i: usize) -> usize {
    src[..i].rfind('\n').map_or(0, |n| n + 1)
}

/// Offset just past the line containing `i`, including its newline.
pub(crate) fn next_line(src: &str, i: usize) -> usize {
    let eol = line_end(src, i);
    if src[eol..].starts_with("\r\n") {
        eol + 2
    } else if src[eol..].starts_with('\n') {
        eol + 1
    } else {
        eol
    }
}

pub(crate) fn quote_if_needed(id: &str) -> String {
    if id.chars().all(|c| is_word_char(c) || c == '.') {
        id.to_string()
    } else {
        format!("\"{id}\"")
    }
}

pub(crate) fn format_pos(id: &str, [x, y]: [f64; 2]) -> String {
    format!(
        "' @pos {} {} {}",
        quote_if_needed(id),
        x.round() as i64,
        y.round() as i64
    )
}

/// Writes positions as `' @pos` lines: updates existing lines in place, appends new ones after
/// the last layout line, or before `@enduml`.
pub fn set_positions(src: &str, positions: &BTreeMap<String, [f64; 2]>) -> Vec<TextEdit> {
    let model = analyze(src);
    let mut edits = Vec::new();
    let mut appended = String::new();
    for (id, &p) in positions {
        let line = format_pos(id, p);
        match model.pos_lines.iter().rev().find(|l| &l.id == id) {
            Some(l) if l.range.slice(src) != line => {
                edits.push(TextEdit {
                    start: l.range.start,
                    end: l.range.end,
                    insert: line,
                });
            }
            Some(_) => {}
            None => {
                appended.push_str(&line);
                appended.push('\n');
            }
        }
    }
    if !appended.is_empty() {
        let at = match (
            model.pos_lines.iter().map(|l| l.range.end).max(),
            model.enduml,
        ) {
            (Some(last), _) => next_line(src, last as usize),
            (None, Some(end)) => end as usize,
            (None, None) => src.len(),
        };
        if at > 0 && !src[..at].ends_with('\n') {
            appended.insert(0, '\n');
        }
        edits.push(TextEdit::insert(at, appended));
    }
    edits.sort_by_key(|e| e.start);
    edits
}

fn heads(kind: RelationKind) -> Result<(&'static str, &'static str), EditError> {
    Ok(match kind {
        RelationKind::Extension | RelationKind::Implementation => ("<|", "|>"),
        RelationKind::Composition => ("*", "*"),
        RelationKind::Aggregation => ("o", "o"),
        RelationKind::Dependency | RelationKind::DirectedAssociation => ("<", ">"),
        RelationKind::Association | RelationKind::Link => ("", ""),
        RelationKind::Other => return err("cannot set relation kind `other`"),
    })
}

fn dashed(kind: RelationKind) -> bool {
    matches!(
        kind,
        RelationKind::Implementation | RelationKind::Dependency | RelationKind::Link
    )
}

/// Diamonds sit on the whole (left by convention), arrows point right.
fn head_on_left_by_default(kind: RelationKind) -> bool {
    matches!(kind, RelationKind::Composition | RelationKind::Aggregation)
}

/// Rewrites an arrow for `kind`, keeping its length, direction hint, style and head side.
pub fn rewrite_arrow(arrow: &str, kind: RelationKind) -> Result<String, EditError> {
    let (lh, body, rh) = split_arrow(arrow);
    let (l, r) = heads(kind)?;
    let line = if dashed(kind) { '.' } else { '-' };
    let mut in_style = false;
    let body: String = body
        .chars()
        .map(|c| {
            match c {
                '[' => in_style = true,
                ']' => in_style = false,
                '-' | '.' if !in_style => return line,
                _ => {}
            }
            c
        })
        .collect();
    let left = if !lh.is_empty() {
        true
    } else if !rh.is_empty() {
        false
    } else {
        head_on_left_by_default(kind)
    };
    Ok(if left {
        format!("{l}{body}")
    } else {
        format!("{body}{r}")
    })
}

pub fn set_relation_kind(
    src: &str,
    rel: &RelationRef,
    kind: RelationKind,
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let rel = relation(&model, rel)?;
    if !rel.editable {
        return err(format!(
            "relation is declared by `{}`; edit it in the text",
            rel.arrow
        ));
    }
    let new = rewrite_arrow(&rel.arrow, kind)?;
    Ok(if new == rel.arrow {
        Vec::new()
    } else {
        vec![TextEdit {
            start: rel.arrow_range.start,
            end: rel.arrow_range.end,
            insert: new,
        }]
    })
}

/// The relation `r` refers to, or an error saying it is gone.
pub(crate) fn relation<'m>(model: &'m Model, r: &RelationRef) -> Result<&'m Relation, EditError> {
    model.relation(r).ok_or_else(|| {
        EditError::new(format!(
            "the relation between `{}` and `{}` is no longer there",
            crate::model::short_name(&r.from),
            crate::model::short_name(&r.to)
        ))
    })
}

fn canonical_arrow(kind: RelationKind) -> Result<String, EditError> {
    rewrite_arrow("--", kind)
}

/// Where a new statement goes in `package` (or at the diagram root), with its indentation:
/// after the last non-blank line before the package's `}` (which must be on its own line), or
/// before the layout lines / `@enduml` at the root.
pub(crate) fn insert_point(
    src: &str,
    model: &Model,
    package: Option<&str>,
) -> Option<(usize, String)> {
    let Some(package) = package else {
        let at = model
            .pos_lines
            .iter()
            .map(|l| l.range.start)
            .min()
            .or(model.enduml)
            .map_or(src.len(), |o| line_start(src, o as usize));
        return Some((at, String::new()));
    };
    let brace = model.package(package)?.close?.start as usize;
    let ls = line_start(src, brace);
    if !src[ls..brace].trim().is_empty() {
        return None;
    }
    let mut at = ls;
    while at > 0 {
        let prev = line_start(src, at - 1);
        if !src[prev..at].trim().is_empty() {
            break;
        }
        at = prev;
    }
    Some((at, format!("{}    ", &src[ls..brace])))
}

/// Adds `from <arrow> to`, preferring the package of `from` and short names. Each candidate is
/// verified by re-analysis: it must resolve to exactly these two elements and create nothing.
/// A link to a note is always a plain `..` link, whatever `kind` asks; an attached note has no
/// name to link to, so linking one is refused.
pub fn add_relation(
    src: &str,
    from: &str,
    to: &str,
    kind: RelationKind,
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let (Some(f), Some(t)) = (model.element(from), model.element(to)) else {
        return err("unknown element");
    };
    let is_note = |e: &Element| e.kind == ElementKind::Note;
    if f.anonymous || t.anonymous {
        return err(
            "can't link to an attached note, which has no name: make it a floating note first",
        );
    }
    let kind = if is_note(f) || is_note(t) {
        RelationKind::Link
    } else {
        kind
    };
    let arrow = canonical_arrow(kind)?;

    let mut points: Vec<(usize, String)> = Vec::new();
    if let Some(p) = f
        .package
        .as_deref()
        .and_then(|p| insert_point(src, &model, Some(p)))
    {
        points.push(p);
    }
    points.extend(insert_point(src, &model, None));

    let short = |id: &str| id.rsplit('.').next().unwrap_or(id).to_string();
    let mut names = vec![
        (short(from), short(to)),
        (short(from), to.to_string()),
        (from.to_string(), short(to)),
        (from.to_string(), to.to_string()),
    ];
    names.dedup();

    for (at, indent) in &points {
        for (fname, tname) in &names {
            let newline = if *at > 0 && !src[..*at].ends_with('\n') {
                "\n"
            } else {
                ""
            };
            let line = format!(
                "{newline}{indent}{} {arrow} {}\n",
                quote_if_needed(fname),
                quote_if_needed(tname)
            );
            let edit = TextEdit::insert(*at, line);
            let after = analyze(&apply(src, std::slice::from_ref(&edit)));
            let stmt = (*at + newline.len() + indent.len()) as u32;
            let ok = after.elements.len() == model.elements.len()
                && after
                    .relations
                    .iter()
                    .any(|r| r.range.start == stmt && r.from == from && r.to == to);
            if ok {
                return Ok(vec![edit]);
            }
        }
    }
    err(format!(
        "no placement resolves `{from}` and `{to}` unambiguously"
    ))
}

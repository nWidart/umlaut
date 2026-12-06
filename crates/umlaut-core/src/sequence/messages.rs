//! Canvas commands on a sequence diagram's messages, as minimal text edits.
//!
//! A message is a block: its line with the lines that depend on it (a bare `note left`, an
//! `activate` of its receiver). A new one goes into a slot, a gap between two blocks, never
//! inside one. What the statements around a message say depends on it (a `return` answers the
//! message above it, a bare note attaches to it), so every command reads the edited text again
//! and refuses an edit that would change a statement it does not mean to change.

use serde::{Deserialize, Serialize};

use super::edit::{
    Ctx, Entry, end, err, joined, keeps, listed, message_entry, read, replace, same, shape, start,
    statement, texts, written,
};
use super::model::{End, Item, Message, Participant, SeqHead, StatementRef, split_arrow};
use super::parser::RIGHT_HEADS;
use crate::edit::{EditError, TextEdit, line_start, next_line};
use crate::model::{Range, child, tokens};
use crate::refactor::{removal_edits, whole_lines};
use crate::syntax::{SyntaxKind::*, SyntaxNode};

/// Where a new statement goes: a gap between two blocks of the body.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(untagged)]
pub enum Slot {
    /// Above a statement, in the group section (or the body) that holds it.
    Before { before: StatementRef },
    /// Last in a section of a group: 0 is the one under its head line, then one per `else`.
    EndOf {
        #[serde(rename = "endOf")]
        end_of: StatementRef,
        section: usize,
    },
    /// Last in the body.
    End { end: bool },
}

/// What a message says: its ends, its arrow's head and line, its label.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct MessageSpec {
    pub from: End,
    pub to: End,
    /// The arrowhead at `to`.
    pub head: SeqHead,
    pub dashed: bool,
    /// As written: `\n` breaks its lines. None or blank for no label.
    pub label: Option<String>,
}

/// An edit of a message, and where the message starts in the edited text.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct MessageEdit {
    pub edits: Vec<TextEdit>,
    pub at: u32,
}

const NOT_AN_EDGE: &str = "a message from or to the diagram's edge is written in the source";

fn label_of(spec: &MessageSpec) -> Result<Option<&str>, EditError> {
    let label = spec.label.as_deref().map(str::trim);
    if label.is_some_and(|l| l.contains(['\n', '\r'])) {
        return err("a label is one line: write `\\n` where it breaks");
    }
    Ok(label.filter(|l| !l.is_empty()))
}

/// A head as written on the `left` or the right of an arrow's line.
fn head_text(head: SeqHead, left: bool) -> Result<&'static str, EditError> {
    Ok(match (head, left) {
        (SeqHead::Filled, false) => ">",
        (SeqHead::Filled, true) => "<",
        (SeqHead::Open, false) => ">>",
        (SeqHead::Open, true) => "<<",
        _ => return err("the canvas writes the heads `>` and `>>` only"),
    })
}

/// The arrow of message `m` with `head` where it points and a `dashed` or a solid line. The rest
/// stays as written: the side its head is on, a colour, a circle, the tail.
fn restyled(m: &Message, head: SeqHead, dashed: bool) -> Result<String, EditError> {
    let parts = split_arrow(&m.arrow);
    let line = &m.arrow[parts.left.len()..m.arrow.len() - parts.right.len()];
    let line = if dashed == m.dashed {
        line.to_string()
    } else {
        let is_line = |s: &&str| matches!(*s, "dashed" | "dotted");
        let styles: Vec<&str> = parts.style.split(',').filter(|s| !s.is_empty()).collect();
        let kept: Vec<&str> = styles.into_iter().filter(|s| !is_line(s)).collect();
        match (kept.is_empty(), dashed) {
            (true, true) => "--".to_string(),
            (true, false) => "-".to_string(),
            (false, _) => format!("-[{}]{}", kept.join(","), if dashed { "-" } else { "" }),
        }
    };
    let (mut left, mut right) = (parts.left.to_string(), parts.right.to_string());
    if head != m.head {
        // Around the head: how far a slanted arrow drops (`(10)`), and a circle, which stay.
        let slant = |s: &str| s.find('(').map_or(String::new(), |at| s[at..].to_string());
        let circle = |s: &str| if s.contains('o') { "o" } else { "" };
        if m.reversed {
            let drop = parts.left.find(')').map_or("", |at| &parts.left[..=at]);
            let mark = circle(&parts.left[drop.len()..]);
            left = format!("{drop}{mark}{}", head_text(head, true)?);
        } else {
            let written = RIGHT_HEADS.iter().find(|h| parts.right.starts_with(**h));
            let rest = &parts.right[written.map_or(0, |h| h.len())..];
            right = format!("{}{}{}", head_text(head, false)?, circle(rest), slant(rest));
        }
    }
    Ok(format!("{left}{line}{right}"))
}

/// The edit that makes `label` the label of the message (or the `return`) `node`; none when it
/// is that already. A label that is there keeps the colon and the blanks before it.
fn relabel(node: &SyntaxNode, m: &Message, label: Option<&str>) -> Option<TextEdit> {
    let current = m.label.as_deref().map(str::trim).filter(|l| !l.is_empty());
    if current == label {
        return None;
    }
    let is_return = node.kind() == RETURN;
    let holder = child(node, LABEL);
    let text = tokens(holder.as_ref().unwrap_or(node)).find(|t| t.kind() == TEXT);
    if let (Some(text), Some(label)) = (&text, label) {
        return replace(text, label.to_string());
    }
    // What the label is written after: the last thing before the colon, or `return`.
    let before = node
        .children_with_tokens()
        .take_while(|e| e.kind() != LABEL && !(is_return && e.kind() == TEXT))
        .filter(|e| e.kind() != WHITESPACE)
        .last()?;
    let from: usize = before.text_range().end().into();
    let to = match (&text, &holder) {
        (Some(t), _) => t.text_range().end().into(),
        (None, Some(colon)) => start(colon) + 1,
        (None, None) => from,
    };
    let lead = if is_return { " " } else { " : " };
    Some(TextEdit {
        start: from as u32,
        end: to as u32,
        insert: label.map_or(String::new(), |l| format!("{lead}{l}")),
    })
}

/// The message `r` refers to and its node: a `MESSAGE` or a `RETURN`.
fn message<'c>(ctx: &'c Ctx, r: &StatementRef) -> Result<(&'c Message, SyntaxNode), EditError> {
    let Item::Message(m) = statement(&ctx.model, r)? else {
        return err(format!("a {} is not a message", r.kind));
    };
    let at = m.range.start as usize;
    let mut nodes = ctx.root.descendants();
    let node = nodes.find(|n| matches!(n.kind(), MESSAGE | RETURN) && start(n) == at);
    node.map(|n| (m, n))
        .ok_or_else(|| EditError("the message is no longer there".into()))
}

/// The blanks one level of nesting adds: what the first statement in a group has more than the
/// group.
fn unit(ctx: &Ctx, items: &[Item]) -> Option<String> {
    items.iter().find_map(|item| {
        let Item::Group(g) = item else { return None };
        let outer = ctx.indent(g.range.start as usize);
        let first = g.sections.iter().find_map(|s| s.items.first());
        let inner = first.map(|i| ctx.indent(i.range().start as usize));
        let more = inner.and_then(|i| i.strip_prefix(outer));
        more.filter(|u| !u.is_empty())
            .map(str::to_string)
            .or_else(|| g.sections.iter().find_map(|s| unit(ctx, &s.items)))
    })
}

/// A slot in the text: where its line starts, the blanks a statement there starts with, and its
/// place in the outline (see `shape`).
struct Place {
    at: usize,
    indent: String,
    entry: usize,
    /// A blank line sets the body's first statement apart from the declarations.
    apart: bool,
}

fn place(ctx: &Ctx, outline: &[Entry], slot: &Slot) -> Result<Place, EditError> {
    let src = ctx.src;
    // After the statement `last` of a list, with its blanks.
    let after = |last: &Item| {
        let at = next_line(src, last.range().end as usize);
        (at, ctx.indent(last.range().start as usize).to_string())
    };
    let entry = |at: u32, texts: &[&str]| {
        let found = |e: &Entry| e.at == at && (texts.is_empty() || texts.contains(&&*e.text));
        outline
            .iter()
            .position(found)
            .ok_or_else(|| EditError("the place for the message is no longer there".into()))
    };
    let mut apart = false;
    let (at, indent, entry) = match slot {
        Slot::Before { before } => {
            let from = statement(&ctx.model, before)?.range().start;
            let line = line_start(src, from as usize);
            (line, ctx.indent(line).to_string(), entry(from, &[])?)
        }
        Slot::EndOf { end_of, section } => {
            let Item::Group(g) = statement(&ctx.model, end_of)? else {
                return err(format!("a {} holds no statements", end_of.kind));
            };
            let Some(s) = g.sections.get(*section) else {
                return err("the group has no such part");
            };
            let (at, indent) = s.items.last().map_or_else(
                || {
                    let outer = ctx.indent(g.range.start as usize);
                    let unit = unit(ctx, &ctx.model.items).unwrap_or_else(|| "    ".into());
                    let under = next_line(src, s.head_range.end as usize);
                    (under, format!("{outer}{unit}"))
                },
                after,
            );
            // What closes the section: the next `else`, or the group's `end`.
            let closer = g.sections.get(section + 1);
            let closer = closer.map_or(g.range.end, |next| next.head_range.start);
            (at, indent, entry(closer, &["else", "end"])?)
        }
        Slot::End { .. } => {
            let (at, indent) = ctx.model.items.last().map_or_else(
                || {
                    let top = ctx.top();
                    apart = ctx.model.participants.iter().any(|p| p.declared)
                        && !src[..top].ends_with("\n\n");
                    (top, ctx.indent(top).to_string())
                },
                after,
            );
            (at, indent, outline.len())
        }
    };
    Ok(Place {
        at,
        indent,
        entry,
        apart,
    })
}

/// The place in `outline` of the statement that starts at `at`.
fn entry_at(outline: &[Entry], at: u32) -> usize {
    let found = outline.iter().position(|e| e.at == at);
    found.expect("the outline has every statement")
}

/// `edits` with the declarations that keep every participant in its place, once the diagram they
/// leave is read again: it has the same participants and its outline is `expect`. Returns that
/// outline too, with where each statement is now.
fn checked(
    ctx: &Ctx,
    edits: Vec<TextEdit>,
    expect: &[String],
) -> Result<(Vec<TextEdit>, Vec<Entry>), EditError> {
    let keep: Vec<&Participant> = ctx.model.participants.iter().collect();
    let (edits, after) = ctx.pinned(edits, &keep)?;
    let outline = shape(&after, &same, None);
    let mut pairs = expect.iter().zip(&outline);
    let reason = match pairs.find(|(want, got)| **want != got.text) {
        Some((want, _)) if want.starts_with("return ") => {
            "a `return` below would answer another message: write it as an arrow in the source first"
        }
        _ if expect.len() != outline.len() => {
            "a line that depends on a message (a note, an `activate`) would go to another one: move it in the source first"
        }
        Some(_) => "another statement would read differently: edit it in the source",
        None => {
            let participants: Vec<_> = keep.into_iter().map(listed).collect();
            if keeps(ctx, &after, &participants) {
                return Ok((edits, outline));
            }
            "the participants would not stay as they are: edit it in the source"
        }
    };
    err(reason)
}

/// Writes a message into `slot`, with the blanks of the statement beside it (in a group that
/// holds nothing yet: one level more than the group).
pub fn add_message(src: &str, slot: &Slot, spec: &MessageSpec) -> Result<MessageEdit, EditError> {
    let ctx = read(src)?;
    let (End::Participant { id: from }, End::Participant { id: to }) = (&spec.from, &spec.to)
    else {
        return err(NOT_AN_EDGE);
    };
    ctx.participant(from)?;
    ctx.participant(to)?;
    let label = label_of(spec)?;
    let line = if spec.dashed { "--" } else { "-" };
    let arrow = format!("{line}{}", head_text(spec.head, false)?);
    let outline = shape(&ctx.model, &same, None);
    let place = place(&ctx, &outline, slot)?;

    let mut text = String::new();
    if place.apart || (place.at > 0 && !src[..place.at].ends_with('\n')) {
        text.push('\n');
    }
    text.push_str(&format!(
        "{}{} {arrow} {}",
        place.indent,
        written(from),
        written(to)
    ));
    if let Some(label) = label {
        text.push_str(&format!(" : {label}"));
    }
    text.push('\n');

    let new = Message {
        key: String::new(),
        range: Range { start: 0, end: 0 },
        from: spec.from.clone(),
        to: spec.to.clone(),
        reversed: false,
        arrow,
        head: spec.head,
        tail: SeqHead::None,
        head_circle: false,
        tail_circle: false,
        dashed: spec.dashed,
        color: None,
        label: label.map(str::to_string),
        number: None,
        is_return: false,
        activate: false,
        deactivate: false,
        create: false,
        destroy: false,
        notes: Vec::new(),
    };
    let mut expect = texts(&outline);
    expect.insert(place.entry, message_entry(&new, &same));
    let (edits, outline) = checked(&ctx, vec![TextEdit::insert(place.at, text)], &expect)?;
    Ok(MessageEdit {
        edits,
        at: outline[place.entry].at,
    })
}

/// Makes the message say `spec`, rewriting only what differs: an end's name, the arrow's head or
/// line, the label. What is written stays: the side the arrow points to (`A <- B`), its colour,
/// a `++` after it. A `return` only takes a label.
pub fn update_message(
    src: &str,
    r: &StatementRef,
    spec: &MessageSpec,
) -> Result<MessageEdit, EditError> {
    let ctx = read(src)?;
    let (m, node) = message(&ctx, r)?;
    let label = label_of(spec)?;
    let mut edits: Vec<TextEdit> = Vec::new();
    if m.is_return {
        if (&spec.from, &spec.to, spec.head, spec.dashed) != (&m.from, &m.to, m.head, m.dashed) {
            return err(
                "a `return` takes its ends and its arrow from the message it answers: only its label changes here",
            );
        }
    } else {
        // The ends as written, left then right.
        let ends = node
            .children_with_tokens()
            .filter(|e| matches!(e.kind(), NAME_REF | GATE));
        let sides = if m.reversed {
            [(&m.to, &spec.to), (&m.from, &spec.from)]
        } else {
            [(&m.from, &spec.from), (&m.to, &spec.to)]
        };
        for (written_end, (have, want)) in ends.zip(sides) {
            if have == want {
                continue;
            }
            let (Some(name), End::Participant { id }) = (written_end.as_node(), want) else {
                return err(NOT_AN_EDGE);
            };
            ctx.participant(id)?;
            edits.push(TextEdit {
                start: start(name) as u32,
                end: end(name) as u32,
                insert: written(id),
            });
        }
        if (spec.head, spec.dashed) != (m.head, m.dashed) {
            let arrow = tokens(&node).find(|t| t.kind() == ARROW);
            let arrow = arrow.expect("a message has an arrow");
            edits.extend(replace(&arrow, restyled(m, spec.head, spec.dashed)?));
        }
    }
    edits.extend(relabel(&node, m, label));
    let edits = joined(edits);

    let want = Message {
        from: spec.from.clone(),
        to: spec.to.clone(),
        head: spec.head,
        dashed: spec.dashed,
        label: label.map(str::to_string),
        ..m.clone()
    };
    let outline = shape(&ctx.model, &same, None);
    let entry = entry_at(&outline, m.range.start);
    let mut expect = texts(&outline);
    expect[entry] = message_entry(&want, &same);
    let (edits, outline) = checked(&ctx, edits, &expect)?;
    Ok(MessageEdit {
        edits,
        at: outline[entry].at,
    })
}

/// Deletes a message with the lines that depend on it: its bare notes, the `activate`,
/// `deactivate` and `destroy` lines right after it. A participant only it named is declared.
pub fn delete_message(src: &str, r: &StatementRef) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let (m, _) = message(&ctx, r)?;
    let outline = shape(&ctx.model, &same, None);
    let mut expect = texts(&outline);
    expect.remove(entry_at(&outline, m.range.start));
    let edits = removal_edits(vec![whole_lines(src, m.range)]);
    Ok(checked(&ctx, edits, &expect)?.0)
}

//! Canvas commands on a sequence diagram's messages, as minimal text edits: what a new one says
//! (`items.rs` writes it into a slot and deletes it, as any statement), and changes to one.
//!
//! What the statements around a message say depends on it (a `return` answers the message above
//! it, a bare note attaches to it), so every command reads the edited text again and refuses an
//! edit that would change a statement it does not mean to change.

use serde::Deserialize;

use super::edit::{
    Ctx, end, err, joined, message_entry, node_of, read, replace, same, shape, start, statement,
    written,
};
use super::items::{ItemEdit, checked, entry_at};
use super::model::{End, Item, Message, SeqHead, StatementRef, split_arrow};
use super::parser::RIGHT_HEADS;
use crate::edit::{Cause, EditError, TextEdit};
use crate::model::{Range, child, tokens};
use crate::syntax::{SyntaxKind::*, SyntaxNode};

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

const NOT_AN_EDGE: &str = "a message from or to the diagram's edge is written in the source";

fn label_of(spec: &MessageSpec) -> Result<Option<&str>, EditError> {
    let label = spec.label.as_deref().map(str::trim);
    if label.is_some_and(|l| l.contains(['\n', '\r'])) {
        return err("a label is one line: write `\\n` where it breaks");
    }
    Ok(label.filter(|l| !l.is_empty()))
}

/// A head as written on the `left` or the right of an arrow's line.
pub(super) fn head_text(head: SeqHead, left: bool) -> Result<&'static str, EditError> {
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
pub(super) fn message<'c>(
    ctx: &'c Ctx,
    r: &StatementRef,
) -> Result<(&'c Message, SyntaxNode), EditError> {
    let Item::Message(m) = statement(&ctx.model, r)? else {
        return err(format!("a {} is not a message", r.kind));
    };
    Ok((m, node_of(ctx, r, m.range.start, &[MESSAGE, RETURN])?))
}

/// The line of a new message saying `spec` (no blanks before it) and its line in the outline.
pub(super) fn message_line(ctx: &Ctx, spec: &MessageSpec) -> Result<(String, String), EditError> {
    let (End::Participant { id: from }, End::Participant { id: to }) = (&spec.from, &spec.to)
    else {
        return err(NOT_AN_EDGE);
    };
    ctx.participant(from)?;
    ctx.participant(to)?;
    let label = label_of(spec)?;
    let line = if spec.dashed { "--" } else { "-" };
    let arrow = format!("{line}{}", head_text(spec.head, false)?);
    let mut text = format!("{} {arrow} {}", written(from), written(to));
    if let Some(label) = label {
        text.push_str(&format!(" : {label}"));
    }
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
    Ok((text, message_entry(&new, &same)))
}

/// Makes the message say `spec`, rewriting only what differs: an end's name, the arrow's head or
/// line, the label. What is written stays: the side the arrow points to (`A <- B`), its colour,
/// a `++` after it. A `return` only takes a label.
pub fn update_message(
    src: &str,
    r: &StatementRef,
    spec: &MessageSpec,
) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let (m, node) = message(&ctx, r)?;
    let label = label_of(spec)?;
    // What only the message's text can change.
    let source = |message: &str| {
        let at = m.range.start;
        Err(EditError::because(message, Cause::Source { at }))
    };
    let mut edits: Vec<TextEdit> = Vec::new();
    if m.is_return {
        if (&spec.from, &spec.to, spec.head, spec.dashed) != (&m.from, &m.to, m.head, m.dashed) {
            return source(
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
                return source(NOT_AN_EDGE);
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
    let mut expect = outline;
    expect[entry].text = message_entry(&want, &same);
    let (edits, outline) = checked(&ctx, edits, &expect)?;
    Ok(ItemEdit {
        edits,
        at: outline[entry].at,
    })
}

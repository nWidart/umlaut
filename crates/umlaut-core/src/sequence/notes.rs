//! Canvas commands on a sequence diagram's notes, as minimal text edits: what a new one says
//! (`items.rs` writes one beside or over participants into a slot, as any statement), a note on a
//! message, and changes to one.
//!
//! A note on a message is a bare `note left` / `note right` right after the message's lines: it
//! is part of the message's block and stays beside it. Any other note names the participants it
//! is beside or over (`note left of A`, `note over A, B`), or spans them all (`note across`).
//! One line of text is written after a colon; more go on lines of their own up to `end note`.

use serde::Deserialize;

use super::edit::{
    Ctx, color_of, err, message_entry, node_of, note_entry, read, same, shape, written,
};
use super::items::{ItemEdit, checked, entry_at};
use super::model::{Item, Message, Note, NoteShape, Placement, StatementRef};
use crate::edit::{EditError, TextEdit, line_start, next_line};
use crate::model::{Range, tokens};
use crate::parser::line_end;
use crate::refactor::{diff, removal_edits, whole_lines};
use crate::syntax::{SyntaxKind::*, SyntaxToken};

/// What a note says: where it is, its shape, its text and its colour.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct NoteSpec {
    pub placement: Placement,
    /// The participants (ids) it is beside (one) or over (one or more); none on a message or
    /// across.
    pub over: Vec<String>,
    pub shape: NoteShape,
    /// Its lines; a line break writes the note on lines of its own up to `end note`.
    pub text: String,
    /// `LightBlue`, `#99FF99`; None or blank for none.
    pub color: Option<String>,
}

fn keyword(shape: NoteShape) -> &'static str {
    match shape {
        NoteShape::Note => "note",
        NoteShape::Hnote => "hnote",
        NoteShape::Rnote => "rnote",
    }
}

/// A note's spec checked against the diagram, as it is written.
struct Written {
    /// `note left of A #pink`: up to the text.
    head: String,
    /// Its lines, trimmed, the blank ones left out (PlantUML's reading of them).
    lines: Vec<String>,
    /// The note the diagram would have, for its line in the outline.
    note: Note,
}

impl Written {
    /// `head: text` on one line, or the lines up to `end note`, each line after the first
    /// starting with `indent`.
    fn text(&self, indent: &str) -> String {
        match self.lines.as_slice() {
            [line] => format!("{}: {line}", self.head),
            lines => format!(
                "{}\n{}{indent}end {}",
                self.head,
                self.body(lines, indent),
                keyword(self.note.shape)
            ),
        }
    }

    /// The lines of a note of several, each with `indent` and a line break.
    fn body(&self, lines: &[String], indent: &str) -> String {
        lines.iter().map(|l| format!("{indent}{l}\n")).collect()
    }
}

/// `spec` checked: on a message (`on_message`) a note is left or right of it; else it names the
/// participants of the diagram it is beside or over, or is across them all.
fn written_note(ctx: &Ctx, spec: &NoteSpec, on_message: bool) -> Result<Written, EditError> {
    let lines: Vec<String> = spec
        .text
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return err("a note needs some text");
    }
    if lines
        .iter()
        .skip(1)
        .any(|l| l.to_ascii_lowercase().starts_with("end"))
    {
        return err("a line of a note cannot start with `end`, which would close it");
    }
    let n = spec.over.len();
    let fits = match spec.placement {
        _ if on_message => n == 0 && matches!(spec.placement, Placement::Left | Placement::Right),
        Placement::Left | Placement::Right => n == 1,
        Placement::Over => n > 0,
        Placement::Across => n == 0,
    };
    if !fits {
        return err(if on_message {
            "a note on a message is left or right of it"
        } else {
            match spec.placement {
                Placement::Left | Placement::Right => "a note is beside one participant",
                Placement::Over => "a note goes over one participant or more",
                Placement::Across => "a note across the diagram names no participant",
            }
        });
    }
    for id in &spec.over {
        ctx.participant(id)?;
    }
    let color = color_of(spec.color.as_deref().unwrap_or_default())?;
    let names: Vec<String> = spec.over.iter().map(|id| written(id)).collect();
    let place = match spec.placement {
        Placement::Left if on_message => "left".to_string(),
        Placement::Right if on_message => "right".to_string(),
        Placement::Left => format!("left of {}", names[0]),
        Placement::Right => format!("right of {}", names[0]),
        Placement::Over => format!("over {}", names.join(", ")),
        Placement::Across => "across".to_string(),
    };
    let mut head = format!("{} {place}", keyword(spec.shape));
    if let Some(c) = &color {
        head.push_str(&format!(" {c}"));
    }
    let note = Note {
        key: String::new(),
        range: Range { start: 0, end: 0 },
        placement: spec.placement,
        over: spec.over.clone(),
        shape: spec.shape,
        text: lines.join("\n"),
        color,
        aligned: false,
    };
    Ok(Written { head, lines, note })
}

/// The lines of a new note beside or over participants (no blanks before them), and its line in
/// the outline.
pub(super) fn note_lines(ctx: &Ctx, spec: &NoteSpec) -> Result<(String, String), EditError> {
    let w = written_note(ctx, spec, false)?;
    Ok((w.text(""), note_entry(&w.note, &spec.over.join(","))))
}

/// `m` with its notes as `notes` leave them, as its line in the outline.
fn message_with(m: &Message, notes: impl FnOnce(&mut Vec<Note>)) -> String {
    let mut m = m.clone();
    notes(&mut m.notes);
    message_entry(&m, &same)
}

/// Writes a note on message `message` (left or right of it), after the lines of its block.
/// Returns where the note starts in the edited text.
pub fn add_message_note(
    src: &str,
    message: &StatementRef,
    spec: &NoteSpec,
) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let Some(Item::Message(m)) = ctx.model.item(message) else {
        return err(format!("the {} is no longer there", message.kind));
    };
    let w = written_note(&ctx, spec, true)?;
    let indent = ctx.indent(m.range.start as usize);
    let at = next_line(src, m.range.end as usize);
    let mut text = String::new();
    if !src[..at].ends_with('\n') {
        text.push('\n');
    }
    // The note starts after the line break and the blanks.
    let from = at + text.len() + indent.len();
    text.push_str(&format!("{indent}{}\n", w.text(indent)));
    let mut expect = shape(&ctx.model, &same, None);
    let entry = entry_at(&expect, m.range.start);
    expect[entry].text = message_with(m, |notes| notes.push(w.note));
    let (edits, outline) = checked(&ctx, vec![TextEdit::insert(at, text)], &expect)?;
    // What is between the message's start and the note stays as it was.
    let moved = outline[entry].at as usize;
    Ok(ItemEdit {
        edits,
        at: (moved + from - m.range.start as usize) as u32,
    })
}

fn span(t: &SyntaxToken) -> std::ops::Range<usize> {
    t.text_range().start().into()..t.text_range().end().into()
}

/// Makes note `r` say `spec`, rewriting only what differs: its head (shape, place, colour) and
/// its text, which goes onto lines of its own up to `end note` once it has several, and back
/// after a colon once it has one. A note on a message stays on it, left or right of it.
pub fn update_note(src: &str, r: &StatementRef, spec: &NoteSpec) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let Some((old, on)) = ctx.model.note_at(r.at) else {
        return err("the note is no longer there");
    };
    let w = written_note(&ctx, spec, on.is_some())?;
    let node = node_of(&ctx, r, r.at, &[NOTE])?;
    let all: Vec<SyntaxToken> = tokens(&node).collect();
    let is_shape = |t: &SyntaxToken| {
        t.kind() == WORD && ["note", "hnote", "rnote"].contains(&&*t.text().to_ascii_lowercase())
    };
    let Some(kw) = all.iter().find(|t| is_shape(t)) else {
        return err("the note is no longer there");
    };
    let kw_at = span(kw).start;
    let colon = all.iter().find(|t| t.kind() == COLON);
    let eol = line_end(src, kw_at);
    // The head ends before the colon, or with the note's first line.
    let lead = colon.map_or(eol, |c| span(c).start);
    let lead = kw_at + src[kw_at..lead].trim_end().len();
    let indent = ctx.indent(kw_at);

    let mut edits = Vec::new();
    let same_head = (old.placement, &old.over, old.shape, &old.color)
        == (w.note.placement, &w.note.over, w.note.shape, &w.note.color);
    if !same_head {
        edits.push(TextEdit {
            start: kw_at as u32,
            end: lead as u32,
            insert: w.head.clone(),
        });
    }
    let texts: Vec<&SyntaxToken> = all.iter().filter(|t| t.kind() == TEXT).collect();
    // `end note`: the last word, on a line of its own.
    let closer = all
        .iter()
        .rev()
        .find(|t| t.kind() == WORD && line_start(src, span(t).start) > kw_at);
    let one = w.lines.len() == 1;
    match (colon, closer) {
        (Some(_), _) if one => {
            let line = &w.lines[0];
            match texts.first() {
                Some(t) if t.text() != line => edits.push(TextEdit {
                    start: span(t).start as u32,
                    end: span(t).end as u32,
                    insert: line.clone(),
                }),
                Some(_) => {}
                None => edits.push(TextEdit::insert(eol, format!(" {line}"))),
            }
        }
        (Some(_), _) => edits.push(TextEdit {
            start: lead as u32,
            end: eol as u32,
            insert: w.text(indent)[w.head.len()..].to_string(),
        }),
        (None, Some(end)) if one => edits.push(TextEdit {
            start: lead as u32,
            end: span(end).end as u32,
            insert: format!(": {}", w.lines[0]),
        }),
        (None, Some(end)) => {
            // The lines between the head and `end note`, with the blanks of the first one.
            let from = next_line(src, kw_at);
            let to = line_start(src, span(end).start);
            let blanks = texts.first().map_or(indent, |t| ctx.indent(span(t).start));
            let body = w.body(&w.lines, blanks);
            edits.extend(diff(&src[from..to], &body).into_iter().map(|e| TextEdit {
                start: e.start + from as u32,
                end: e.end + from as u32,
                insert: e.insert,
            }));
            // `end hnote` names the shape: it follows the note's.
            let closing = end.text().to_ascii_lowercase();
            if !same_head && closing != "end note" && closing != "endnote" {
                edits.push(TextEdit {
                    start: span(end).start as u32,
                    end: span(end).end as u32,
                    insert: format!("end {}", keyword(w.note.shape)),
                });
            }
        }
        (None, None) => return err("the note has no `end note`: edit it in the source"),
    }
    if edits.is_empty() {
        return Ok(ItemEdit { edits, at: r.at });
    }

    let mut expect = shape(&ctx.model, &same, None);
    let mut note = w.note;
    note.aligned = old.aligned;
    let entry = match on {
        Some(m) => {
            let entry = entry_at(&expect, m.range.start);
            let at = old.range.start;
            expect[entry].text = message_with(m, |notes| {
                notes
                    .iter_mut()
                    .filter(|n| n.range.start == at)
                    .for_each(|n| *n = note.clone());
            });
            entry
        }
        None => {
            let entry = entry_at(&expect, r.at);
            expect[entry].text = note_entry(&note, &spec.over.join(","));
            entry
        }
    };
    let (edits, outline) = checked(&ctx, edits, &expect)?;
    let at = match on {
        // Where the message is now, and the note as far after it as before.
        Some(m) => outline[entry].at + (r.at - m.range.start),
        None => outline[entry].at,
    };
    Ok(ItemEdit { edits, at })
}

/// Deletes note `r` of message `m` (the lines of the note only).
pub(super) fn delete_message_note(
    ctx: &Ctx,
    m: &Message,
    r: &StatementRef,
) -> Result<Vec<TextEdit>, EditError> {
    let Some(note) = m.notes.iter().find(|n| n.range.start == r.at) else {
        return err("the note is no longer there");
    };
    let mut expect = shape(&ctx.model, &same, None);
    let entry = entry_at(&expect, m.range.start);
    expect[entry].text = message_with(m, |notes| notes.retain(|n| n.range.start != r.at));
    let edits = removal_edits(vec![whole_lines(ctx.src, note.range)]);
    Ok(checked(ctx, edits, &expect)?.0)
}

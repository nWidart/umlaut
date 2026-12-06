//! Canvas commands on any statement of a sequence diagram's body, as minimal text edits: write one
//! into a slot, delete one, change the label of a divider or a delay.
//!
//! A statement is a block: its lines with the lines that depend on it (a message's bare notes and
//! `activate` lines, a group with all it holds). A new one goes into a slot, a gap between two
//! blocks, never inside one, with the blanks of the statement beside it. What the statements
//! around it say depends on where it is (a `return` answers the message above it, a bare note
//! attaches to it), so every command reads the edited text again and refuses an edit that would
//! change a statement it does not mean to change.

use std::ops::Range as Span;

use serde::{Deserialize, Serialize};

use super::edit::{
    Broken, Ctx, Entry, err, labelled_entry, lead, listed, node_of, read, same, shape, statement,
    verdict,
};
use super::messages::{self, MessageSpec};
use super::model::{Item, Participant, StatementRef, band_label};
use super::notes::{self, NoteSpec};
use crate::edit::{EditError, TextEdit, line_start, next_line};
use crate::model::{Range, tokens};
use crate::refactor::{removal_edits, whole_lines};
use crate::syntax::SyntaxKind::*;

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

/// What a new statement says.
#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ItemSpec {
    Message(MessageSpec),
    /// `== label ==`; None or blank for none.
    Divider {
        label: Option<String>,
    },
    /// `...label...`, or `...` for none.
    Delay {
        label: Option<String>,
    },
    /// A note beside or over participants, or across them all.
    Note(NoteSpec),
}

/// An edit of a statement, and where the statement starts in the edited text.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct ItemEdit {
    pub edits: Vec<TextEdit>,
    pub at: u32,
}

/// A statement that is one line across the diagram, with an optional label.
#[derive(Clone, Copy)]
enum Band {
    Divider,
    Delay,
}

impl Band {
    fn of(item: &Item) -> Option<(Band, Option<&str>)> {
        match item {
            Item::Divider { label, .. } => Some((Band::Divider, label.as_deref())),
            Item::Delay { label, .. } => Some((Band::Delay, label.as_deref())),
            _ => None,
        }
    }

    fn kind(self) -> &'static str {
        match self {
            Band::Divider => "divider",
            Band::Delay => "delay",
        }
    }

    /// `label` trimmed, None when blank; refused when PlantUML would read it otherwise.
    fn label(self, label: Option<&str>) -> Result<Option<&str>, EditError> {
        let label = label.map(str::trim).filter(|l| !l.is_empty());
        if label.is_some_and(|l| l.contains(['\n', '\r'])) {
            return err(format!("a {}'s label is one line", self.kind()));
        }
        if matches!(self, Band::Divider)
            && label.is_some_and(|l| l.starts_with('=') || l.ends_with('='))
        {
            return err("a divider's label cannot start or end with `=`");
        }
        Ok(label)
    }

    /// The statement with `label`.
    fn text(self, label: Option<&str>) -> String {
        match (self, label) {
            (Band::Divider, Some(l)) => format!("== {l} =="),
            (Band::Divider, None) => "== ==".into(),
            (Band::Delay, Some(l)) => format!("...{l}..."),
            (Band::Delay, None) => "...".into(),
        }
    }

    /// The line of a new one with `label`, refused when PlantUML would read it otherwise, and
    /// its line in the outline.
    fn written(self, label: Option<&str>) -> Result<(String, Vec<String>), EditError> {
        let label = self.label(label)?;
        Ok((self.text(label), vec![labelled_entry(self.kind(), label)]))
    }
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

/// The place of the statement `r` in `items`.
pub(super) fn index(items: &[Item], r: &StatementRef) -> Option<usize> {
    items
        .iter()
        .position(|it| it.range().start == r.at && it.kind() == r.kind)
}

/// The list of statements (the body, or a section of a group) that holds the statement `r`, and
/// its place in it.
pub(super) fn holder<'m>(items: &'m [Item], r: &StatementRef) -> Option<(&'m [Item], usize)> {
    if let Some(i) = index(items, r) {
        return Some((items, i));
    }
    items.iter().find_map(|it| match it {
        Item::Group(g) => g.sections.iter().find_map(|s| holder(&s.items, r)),
        _ => None,
    })
}

/// How an editor addresses `item`.
pub(super) fn reference(item: &Item) -> StatementRef {
    StatementRef {
        at: item.range().start,
        kind: item.kind().into(),
    }
}

/// The slot right below the block of the statement `r`, in the list that holds it.
pub(super) fn slot_below(items: &[Item], r: &StatementRef) -> Option<Slot> {
    fn find(items: &[Item], r: &StatementRef, last: Slot) -> Option<Slot> {
        if let Some(i) = index(items, r) {
            let next = items.get(block_end(items, i) + 1);
            return Some(next.map_or(last, |n| Slot::Before {
                before: reference(n),
            }));
        }
        items.iter().find_map(|it| {
            let Item::Group(g) = it else { return None };
            let end_of = reference(it);
            g.sections.iter().enumerate().find_map(|(section, s)| {
                let end_of = end_of.clone();
                find(&s.items, r, Slot::EndOf { end_of, section })
            })
        })
    }
    find(items, r, Slot::End { end: true })
}

/// Whether `item` is a `/ note`, beside the note above it.
pub(super) fn aligned(item: Option<&Item>) -> bool {
    matches!(item, Some(Item::Note(n)) if n.aligned)
}

/// The last of the statements from `i` on in `list` that go together: a note with the `/ note`s
/// beside it.
pub(super) fn block_end(list: &[Item], i: usize) -> usize {
    let mut j = i;
    while aligned(list.get(j + 1)) {
        j += 1;
    }
    j
}

/// A slot in the text: where its line starts, the blanks a statement there starts with, and its
/// place in the outline (see `shape`).
pub(super) struct Place {
    pub at: usize,
    pub indent: String,
    pub entry: usize,
    /// A blank line sets the body's first statement apart from the declarations.
    apart: bool,
}

pub(super) fn place(ctx: &Ctx, outline: &[Entry], slot: &Slot) -> Result<Place, EditError> {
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
            .ok_or_else(|| EditError::new("the place for the statement is no longer there"))
    };
    let mut apart = false;
    let (at, indent, entry) = match slot {
        Slot::Before { before } => {
            let item = statement(&ctx.model, before)?;
            if aligned(Some(item)) {
                return err("nothing goes between a note and the `/ note` beside it");
            }
            let from = item.range().start;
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
pub(super) fn entry_at(outline: &[Entry], at: u32) -> usize {
    let found = outline.iter().position(|e| e.at == at);
    found.expect("the outline has every statement")
}

/// The lines of `outline` that the blocks from `first` to `last` (side by side in one list) are.
pub(super) fn entries(outline: &[Entry], first: &Item, last: &Item) -> Span<usize> {
    let from = entry_at(outline, first.range().start);
    let end = last.range().end;
    let to = (from + 1..outline.len()).find(|&k| outline[k].at > end);
    from..to.unwrap_or(outline.len())
}

/// `edits` with the declarations that keep every participant in its place, once the diagram they
/// leave is read again: it has the same participants and its outline is `expect`. Returns that
/// outline too, with where each statement is now.
pub(super) fn checked(
    ctx: &Ctx,
    edits: Vec<TextEdit>,
    expect: &[Entry],
) -> Result<(Vec<TextEdit>, Vec<Entry>), EditError> {
    let keep: Vec<&Participant> = ctx.model.participants.iter().collect();
    let (edits, after) = ctx.pinned(edits, &keep)?;
    let participants: Vec<_> = keep.into_iter().map(listed).collect();
    let outline = verdict(ctx, &after, &participants, expect).map_err(Broken::alone)?;
    Ok((edits, outline))
}

/// Writes the statement `spec` into `slot`, with the blanks of the statement beside it (in a
/// group that holds nothing yet: one level more than the group).
pub fn add_item(src: &str, slot: &Slot, spec: &ItemSpec) -> Result<ItemEdit, EditError> {
    write_item(&read(src)?, slot, spec)
}

/// `add_item` on the diagram `ctx` read.
pub(super) fn write_item(ctx: &Ctx, slot: &Slot, spec: &ItemSpec) -> Result<ItemEdit, EditError> {
    // Its lines (no blanks before them), and its lines in the outline.
    let (lines, new) = match spec {
        ItemSpec::Message(spec) => {
            let (line, entry) = messages::message_line(ctx, spec)?;
            (line, vec![entry])
        }
        ItemSpec::Divider { label } => Band::Divider.written(label.as_deref())?,
        ItemSpec::Delay { label } => Band::Delay.written(label.as_deref())?,
        ItemSpec::Note(spec) => {
            let (lines, entry) = notes::note_lines(ctx, spec)?;
            (lines, vec![entry])
        }
    };
    write_lines(ctx, slot, &lines, new)
}

/// Writes `lines` (no blanks before them), which the outline reads as `new`, into `slot`.
pub(super) fn write_lines(
    ctx: &Ctx,
    slot: &Slot,
    lines: &str,
    new: Vec<String>,
) -> Result<ItemEdit, EditError> {
    let outline = shape(&ctx.model, &same, None);
    let place = place(ctx, &outline, slot)?;

    let mut text = String::from(if place.apart {
        "\n"
    } else {
        lead(ctx.src, place.at)
    });
    for line in lines.lines() {
        text.push_str(&format!("{}{line}\n", place.indent));
    }
    let mut expect = outline;
    let added = new.into_iter().map(|text| Entry { at: u32::MAX, text });
    expect.splice(place.entry..place.entry, added);
    let (edits, outline) = checked(ctx, vec![TextEdit::insert(place.at, text)], &expect)?;
    Ok(ItemEdit {
        edits,
        at: outline[place.entry].at,
    })
}

/// Deletes the statement `r` with the lines that depend on it: a message's bare notes and the
/// `activate`... lines right after it, all a group holds, the `/ note` beside a note. A
/// participant only it named is declared.
pub fn delete_item(src: &str, r: &StatementRef) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let Some((list, i)) = holder(&ctx.model.items, r) else {
        // A note on a message is no statement of its own.
        if let Some((note, Some(m))) = ctx.model.note_at(r.at).filter(|_| r.kind == "note") {
            return notes::delete_message_note(&ctx, m, note);
        }
        return err(format!("the {} is no longer there", r.kind));
    };
    let j = block_end(list, i);
    let mut expect = shape(&ctx.model, &same, None);
    expect.drain(entries(&expect, &list[i], &list[j]));
    let range = Range {
        start: list[i].range().start,
        end: list[j].range().end,
    };
    let edits = removal_edits(vec![whole_lines(src, range)]);
    Ok(checked(&ctx, edits, &expect)?.0)
}

/// Gives the message, the divider or the delay `r` the label `label` (blank: none), rewriting
/// only the label when it has one before and after; gives note `r` the text `label`.
pub fn set_item_label(src: &str, r: &StatementRef, label: &str) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    // A note's label is its text (a note on a message is no statement of its own).
    if let Some((note, _)) = ctx.model.note_at(r.at).filter(|_| r.kind == "note") {
        let spec = NoteSpec {
            text: label.to_string(),
            ..note.into()
        };
        return notes::update_note(src, r, &spec);
    }
    let item = statement(&ctx.model, r)?;
    if let Item::Message(m) = item {
        let spec = MessageSpec {
            from: m.from.clone(),
            to: m.to.clone(),
            head: m.head,
            dashed: m.dashed,
            label: Some(label.to_string()),
            activate: None,
            deactivate: None,
        };
        return messages::update_message(src, r, &spec);
    }
    let Some((band, current)) = Band::of(item) else {
        return err(format!("a {} has no label of its own", r.kind));
    };
    let label = band.label(Some(label))?;
    if current == label {
        return Ok(ItemEdit {
            edits: Vec::new(),
            at: r.at,
        });
    }
    let node = node_of(&ctx, r, r.at, &[DIVIDER, DELAY])?;
    let Some(text) = tokens(&node).find(|t| t.kind() == TEXT) else {
        return err(format!("the {} is no longer there", r.kind));
    };
    let at: usize = text.text_range().start().into();
    let line = text.text();
    let divider = matches!(band, Band::Divider);
    let (span, insert) = match (band_label(line, divider), label) {
        (Some(span), Some(label)) => (span, label.to_string()),
        _ => (0..line.trim_end().len(), band.text(label)),
    };
    let edit = TextEdit {
        start: (at + span.start) as u32,
        end: (at + span.end) as u32,
        insert,
    };
    let mut expect = shape(&ctx.model, &same, None);
    let entry = entry_at(&expect, r.at);
    expect[entry].text = labelled_entry(item.kind(), label);
    let (edits, outline) = checked(&ctx, vec![edit], &expect)?;
    Ok(ItemEdit {
        edits,
        at: outline[entry].at,
    })
}

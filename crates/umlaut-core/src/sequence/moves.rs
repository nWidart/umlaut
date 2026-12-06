//! Moving blocks of a sequence diagram's body to another slot, as minimal text edits.
//!
//! A block is a statement with the lines that depend on it: a message with its bare notes and the
//! `activate`... lines right after it, a group with all it holds, a note with the `/ note` beside
//! it. A move takes one block, or several side by side in one section, out of the text and writes
//! the same lines into the slot, with the blanks of the statements there. What the statements
//! around them say must stay as it was, as for every other edit, but for two things a move
//! changes by nature: a `return` it would make answer another message is written as the arrow it
//! was, and an activation it leaves open or closes twice is only a warning.

use serde::Serialize;

use super::edit::{end, err, keeps, listed, message_entry, read, same, shape, start, written};
use super::messages::{Slot, entry_at, head_text, message, place};
use super::model::{End, Item, Message, Participant, SeqHead, StatementRef};
use crate::edit::{Cause, EditError, TextEdit};
use crate::model::Range;
use crate::refactor::whole_lines;

/// The edit that moves blocks, and where each moved statement (every item they are or hold,
/// and every note on a message, in text order) starts: in the text, then in the edited text.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct BlockMove {
    pub edits: Vec<TextEdit>,
    pub moved: Vec<(u32, u32)>,
}

/// Where each statement in `items` starts, those they hold and the notes on messages included,
/// in text order.
fn starts(items: &[Item]) -> Vec<u32> {
    let mut out = Vec::new();
    for item in items {
        out.push(item.range().start);
        match item {
            Item::Message(m) => out.extend(m.notes.iter().map(|n| n.range.start)),
            Item::Group(g) => g.sections.iter().for_each(|s| out.extend(starts(&s.items))),
            _ => {}
        }
    }
    out
}

/// The place of the statement `r` in `items`.
fn index(items: &[Item], r: &StatementRef) -> Option<usize> {
    items
        .iter()
        .position(|it| it.range().start == r.at && it.kind() == r.kind)
}

/// The list of statements (the body, or a section of a group) that holds the statement `r`, and
/// its place in it.
fn holder<'m>(items: &'m [Item], r: &StatementRef) -> Option<(&'m [Item], usize)> {
    if let Some(i) = index(items, r) {
        return Some((items, i));
    }
    items.iter().find_map(|it| match it {
        Item::Group(g) => g.sections.iter().find_map(|s| holder(&s.items, r)),
        _ => None,
    })
}

fn aligned(item: Option<&Item>) -> bool {
    matches!(item, Some(Item::Note(n)) if n.aligned)
}

/// Each line of `text` that starts with the blanks `from` starts with `to` instead.
fn reindented(text: &str, from: &str, to: &str) -> String {
    if from == to {
        return text.to_string();
    }
    let line = |l: &str| match l.strip_prefix(from) {
        Some(rest) if !l.trim().is_empty() => format!("{to}{rest}"),
        _ => l.to_string(),
    };
    text.split_inclusive('\n').map(line).collect()
}

/// A `return` written as the arrow it stands for: its range in the text, and the arrow.
struct Answer {
    range: Range,
    text: String,
}

/// `m`, a `return`, as an explicit arrow from its sender to its receiver, dashed, with its label;
/// one that deactivates its sender keeps doing so (`--`). The arrow and its line in the outline.
fn answer(m: &Message) -> Result<(String, String), EditError> {
    let (End::Participant { id: from }, End::Participant { id: to }) = (&m.from, &m.to) else {
        return Err(EditError::because(
            "a `return` below would answer another message: write it as an arrow in the source first",
            Cause::Return { at: m.range.start },
        ));
    };
    // A head the canvas does not write is drawn filled.
    let (head, arrow) = head_text(m.head, false).map_or((SeqHead::Filled, ">"), |h| (m.head, h));
    let mut text = format!("{} --{arrow} {}", written(from), written(to));
    if m.deactivate {
        text.push_str(" --");
    }
    if let Some(label) = m.label.as_deref().filter(|l| !l.trim().is_empty()) {
        text.push_str(&format!(" : {}", label.trim()));
    }
    let arrow = Message {
        is_return: false,
        reversed: false,
        head,
        tail: SeqHead::None,
        dashed: true,
        color: None,
        create: false,
        destroy: false,
        ..m.clone()
    };
    Ok((text, message_entry(&arrow, &same)))
}

/// The edits that take the lines `range` (of statements indented with `from`) out of the text
/// and write them at `at` indented with `to`, with each of `answers` written in place.
fn edits(
    src: &str,
    range: Range,
    (from, to): (&str, &str),
    at: usize,
    answers: &[Answer],
) -> Vec<TextEdit> {
    let (a, b) = (range.start as usize, range.end as usize);
    let inside = |r: &Range| range.start <= r.start && r.end <= range.end;
    let mut moved = src[a..b].to_string();
    let mut within: Vec<&Answer> = answers.iter().filter(|x| inside(&x.range)).collect();
    within.sort_by_key(|x| std::cmp::Reverse(x.range.start));
    for x in within {
        let r = (x.range.start as usize - a)..(x.range.end as usize - a);
        moved.replace_range(r, &x.text);
    }
    let mut text = reindented(&moved, from, to);
    if !text.ends_with('\n') {
        text.push('\n');
    }
    if at > 0 && !src[..at].ends_with('\n') {
        text.insert(0, '\n');
    }
    let mut out = vec![
        TextEdit {
            start: range.start,
            end: range.end,
            insert: String::new(),
        },
        TextEdit::insert(at, text),
    ];
    out.extend(
        answers
            .iter()
            .filter(|x| !inside(&x.range))
            .map(|x| TextEdit {
                start: x.range.start,
                end: x.range.end,
                insert: x.text.clone(),
            }),
    );
    super::edit::joined(out)
}

/// Moves the blocks from `first` to `last` (one block when they are the same; any blocks side by
/// side in one section of the body) into `slot`: their lines are taken out and written there,
/// indented as the statements there are. A `/ note` goes with the note it is beside. Participants
/// keep their places: those the move would reorder are declared.
pub fn move_blocks(
    src: &str,
    first: &StatementRef,
    last: &StatementRef,
    slot: &Slot,
) -> Result<BlockMove, EditError> {
    let ctx = read(src)?;
    let Some((list, i)) = holder(&ctx.model.items, first) else {
        return err(format!("the {} is no longer there", first.kind));
    };
    super::edit::statement(&ctx.model, last)?;
    let Some(j) = index(list, last) else {
        return err(
            "the rows to move are in different groups: select rows of one section, or the group around them",
        );
    };
    let (i, mut j) = (i.min(j), i.max(j));
    if aligned(list.get(i)) {
        return err("a `/ note` stays beside the note above it: move that note");
    }
    while aligned(list.get(j + 1)) {
        j += 1;
    }
    if let Slot::Before { before } = slot
        && aligned(Some(super::edit::statement(&ctx.model, before)?))
    {
        return err("nothing goes between a note and the `/ note` beside it");
    }
    let (head, tail) = (&list[i], &list[j]);
    let lines = Range {
        start: head.range().start,
        end: tail.range().end,
    };
    let range = whole_lines(src, lines);
    if range == lines {
        return err("the rows share a line with another statement: move them in the source");
    }

    let outline = shape(&ctx.model, &same, None);
    let e0 = entry_at(&outline, head.range().start);
    let tail_end = tail.range().end;
    let e1 = (e0 + 1..outline.len())
        .find(|&k| outline[k].at > tail_end)
        .unwrap_or(outline.len());
    let to = place(&ctx, &outline, slot)?;
    let before = starts(&list[i..=j]);
    if to.entry == e0 || to.entry == e1 {
        let moved = before.iter().map(|&at| (at, at)).collect();
        return Ok(BlockMove {
            edits: Vec::new(),
            moved,
        });
    }
    if e0 < to.entry && to.entry < e1 {
        return err("a group cannot go inside itself");
    }

    // The outline as the move leaves it: by the place of each line in the outline now.
    let count = e1 - e0;
    let at = if to.entry > e0 {
        to.entry - count
    } else {
        to.entry
    };
    let mut order: Vec<usize> = (0..e0).chain(e1..outline.len()).collect();
    order.splice(at..at, e0..e1);
    let mut expect: Vec<String> = order.iter().map(|&k| outline[k].text.clone()).collect();

    let indents = (ctx.indent(head.range().start as usize), to.indent.as_str());
    let keep: Vec<&Participant> = ctx.model.participants.iter().collect();
    let mut answers: Vec<Answer> = Vec::new();
    loop {
        let moved = edits(src, range, indents, to.at, &answers);
        let (moved, after) = ctx.pinned(moved, &keep)?;
        let got = shape(&after, &same, None);
        if got.len() != expect.len() {
            return err(
                "a line that depends on a message (a note, an `activate`) would go to another one: move it in the source first",
            );
        }
        let Some(k) = (0..got.len()).find(|&k| got[k].text != expect[k]) else {
            let participants: Vec<_> = keep.into_iter().map(listed).collect();
            if !keeps(&ctx, &after, &participants) {
                return err("the participants would not stay as they are: move it in the source");
            }
            // The same statements, side by side where they went.
            let r = StatementRef {
                at: got[at].at,
                kind: head.kind().into(),
            };
            let (list, k) = holder(&after.items, &r).expect("the moved statement is there");
            let now = starts(&list[k..=k + j - i]);
            return Ok(BlockMove {
                edits: moved,
                moved: before.into_iter().zip(now).collect(),
            });
        };
        // A `return` that would answer another message is written as the arrow it was.
        let was = &outline[order[k]];
        let r = StatementRef {
            at: was.at,
            kind: "message".into(),
        };
        let returned = message(&ctx, &r).ok().filter(|(m, _)| m.is_return);
        let Some((m, node)) = returned.filter(|_| was.text.starts_with("return ")) else {
            return err("another statement would read differently: edit it in the source");
        };
        let (text, entry) = answer(m)?;
        let written = node.text().to_string();
        let range = Range {
            start: start(&node) as u32,
            end: (start(&node) + written.trim_end().len()) as u32,
        };
        if answers.iter().any(|x| x.range == range) || range.end as usize > end(&node) {
            return err("another statement would read differently: edit it in the source");
        }
        answers.push(Answer { range, text });
        expect[k] = entry;
    }
}

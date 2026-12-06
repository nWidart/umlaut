//! Canvas commands on a sequence diagram's messages, as minimal text edits: what a new one says
//! (`items.rs` writes it into a slot and deletes it, as any statement), changes to one (its ends,
//! arrow, label and the bars it starts and ends), its reply, and the diagram's numbering.
//!
//! What the statements around a message say depends on it (a `return` answers the message above
//! it, a bare note attaches to it), so every command reads the edited text again and refuses an
//! edit that would change a statement it does not mean to change.

use serde::Deserialize;

use super::edit::{
    Ctx, Entry, end, err, joined, message_entry, node_of, read, replace, same, shape, start,
    statement, written,
};
use super::items::{ItemEdit, ItemSpec, add_item, checked, entry_at, slot_below};
use super::model::{End, Item, Message, SeqHead, StatementRef, split_arrow};
use super::parser::RIGHT_HEADS;
use crate::edit::{Cause, EditError, TextEdit, next_line};
use crate::model::{Range, child, tokens};
use crate::refactor::{removal_edits, whole_lines};
use crate::syntax::{SyntaxKind::*, SyntaxNode, SyntaxToken};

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
    /// Whether it activates its receiver (`++`) and deactivates its sender (`--`); None leaves
    /// that as it is (a new message: does not).
    #[serde(default)]
    pub activate: Option<bool>,
    #[serde(default)]
    pub deactivate: Option<bool>,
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
    let (activate, deactivate) = (spec.activate == Some(true), spec.deactivate == Some(true));
    let mut text = format!("{} {arrow} {}", written(from), written(to));
    if let Some(suffix) = suffix(activate, deactivate) {
        text.push_str(&format!(" {suffix}"));
    }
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
        activate,
        deactivate,
        create: false,
        destroy: false,
        autoactivated: false,
        notes: Vec::new(),
    };
    Ok((text, message_entry(&new, &same)))
}

/// The suffix that activates the receiver and deactivates the sender as asked: `--++` for both.
fn suffix(activate: bool, deactivate: bool) -> Option<&'static str> {
    match (deactivate, activate) {
        (true, true) => Some("--++"),
        (true, false) => Some("--"),
        (false, true) => Some("++"),
        (false, false) => None,
    }
}

/// The `autoactivate` statement above `before` that is in effect there: the last one.
fn autoactivation(items: &[Item], before: u32) -> Option<u32> {
    let mut last = None;
    for item in items {
        if item.range().start >= before {
            break;
        }
        match item {
            Item::Raw { text, range, .. }
                if text.to_ascii_lowercase().starts_with("autoactivate") =>
            {
                last = Some(range.start);
            }
            Item::Group(g) => {
                let inner = g.sections.iter().map(|s| autoactivation(&s.items, before));
                last = inner.flatten().last().or(last);
            }
            _ => {}
        }
    }
    last
}

/// The edits that make message `m` (its node `node`) activate its receiver and deactivate its
/// sender as `spec` asks, in the form its text uses: the `++` / `--` after it, or the `activate`
/// / `deactivate` lines right after it when it has one (or a `**` / `!!`, which takes no other
/// suffix). A new line goes right below the message: a `deactivate` above an `activate`, as
/// `--++` reads.
fn activation(
    ctx: &Ctx,
    m: &Message,
    node: &SyntaxNode,
    spec: &MessageSpec,
) -> Result<Vec<TextEdit>, EditError> {
    let activate = spec.activate.unwrap_or(m.activate);
    let deactivate = spec.deactivate.unwrap_or(m.deactivate);
    if (activate, deactivate) == (m.activate, m.deactivate) {
        return Ok(Vec::new());
    }
    let source = |message: &str, at: u32| Err(EditError::because(message, Cause::Source { at }));
    if m.is_return {
        return source(
            "a `return` ends the bar of the message it answers on its own: edit it in the source",
            m.range.start,
        );
    }
    let (Some(from), Some(to)) = (m.from.id(), m.to.id()) else {
        return err("a message from or to the diagram's edge starts and ends no bar here");
    };
    if activate != m.activate && m.autoactivated {
        let at = autoactivation(&ctx.model.items, m.range.start).unwrap_or(m.range.start);
        return source(
            "`autoactivate on` activates the receiver of every message: change it in the source",
            at,
        );
    }
    let src = ctx.src;
    // The `activate` / `deactivate` lines that are part of the message.
    let lines: Vec<SyntaxNode> = node
        .siblings(rowan::Direction::Next)
        .skip(1)
        .take_while(|n| start(n) < m.range.end as usize)
        .filter(|n| n.kind() == LIFECYCLE)
        .collect();
    let line = |word: &str| {
        let word_of = |n: &SyntaxNode| tokens(n).find(|t| t.kind() == WORD);
        let is = |n: &&SyntaxNode| word_of(n).is_some_and(|w| w.text().eq_ignore_ascii_case(word));
        lines.iter().find(is).cloned()
    };
    let written_suffix: Option<SyntaxToken> = tokens(node).find(|t| t.kind() == SUFFIX);
    let has = |s: &str| {
        written_suffix
            .as_ref()
            .is_some_and(|t| t.text().contains(s))
    };
    let by_line = !lines.is_empty() || has("**") || has("!!");
    let indent = ctx.indent(m.range.start as usize);
    let mut edits = Vec::new();
    // Right below the message, and below its lines.
    let below = next_line(src, end(node));
    let below_lines = lines.last().map_or(below, |l| next_line(src, end(l)));
    let mut flags = (has("++"), has("--"));
    // The sender's bar first: its line goes right below the message, above an `activate`.
    let changes = [
        (deactivate, m.deactivate, "deactivate", from, &mut flags.1),
        (activate, m.activate, "activate", to, &mut flags.0),
    ];
    for (want, now, word, id, in_suffix) in changes {
        if want == now {
            continue;
        }
        if let Some(written) = line(word).filter(|_| !want) {
            let range = Range::from(written.text_range());
            edits.extend(removal_edits(vec![whole_lines(src, range)]));
        } else if want && by_line {
            let after = if word == "activate" {
                below_lines
            } else {
                below
            };
            let lead = if src[..after].ends_with('\n') {
                ""
            } else {
                "\n"
            };
            let text = format!("{lead}{indent}{word} {}\n", written(id));
            edits.push(TextEdit::insert(after, text));
        } else {
            *in_suffix = want;
        }
    }
    let now = (has("++"), has("--"));
    if flags != now {
        let text = suffix(flags.0, flags.1);
        edits.push(match (&written_suffix, text) {
            (Some(t), Some(text)) => replace(t, text.to_string()).expect("the suffix changes"),
            (Some(t), None) => {
                let blank = t.prev_token().filter(|p| p.kind() == WHITESPACE);
                let from = blank.as_ref().unwrap_or(t).text_range().start();
                TextEdit {
                    start: from.into(),
                    end: t.text_range().end().into(),
                    insert: String::new(),
                }
            }
            (None, text) => {
                // After the receiver, as written: the last end.
                let ends = node
                    .children_with_tokens()
                    .filter(|e| matches!(e.kind(), NAME_REF | GATE));
                let last = ends.last().expect("a message has two ends");
                let at: usize = last.text_range().end().into();
                TextEdit::insert(at, format!(" {}", text.expect("the suffix changes")))
            }
        });
    }
    Ok(edits)
}

/// Makes the message say `spec`, rewriting only what differs: an end's name, the arrow's head or
/// line, the label, whether it activates its receiver or deactivates its sender (see
/// `activation`). What is written stays: the side the arrow points to (`A <- B`), its colour.
/// A `return` only takes a label. While `autoactivate on` is in effect, every message activates
/// its receiver: that stays the source's to change.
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
    // Before the label, which a new `++` goes in front of.
    edits.extend(activation(&ctx, m, &node, spec)?);
    edits.extend(relabel(&node, m, label));
    let edits = joined(edits);

    let want = Message {
        from: spec.from.clone(),
        to: spec.to.clone(),
        head: spec.head,
        dashed: spec.dashed,
        label: label.map(str::to_string),
        deactivate: spec.deactivate.unwrap_or(m.deactivate),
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

/// Writes the reply to message `r` right below its block, with `label`: an explicit dashed arrow
/// from its receiver back to its sender, never a `return`. When the message opened a bar on its
/// receiver (with `++` or an `activate` line, not `autoactivate`) that nothing below ends, the
/// reply ends it (`--`); a bar something else ends stays as it is.
pub fn add_reply(src: &str, r: &StatementRef, label: Option<&str>) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let (m, _) = message(&ctx, r)?;
    let (Some(from), Some(to)) = (m.from.id(), m.to.id()) else {
        return Err(EditError::because(
            "a message from or to the diagram's edge has no reply here: write it in the source",
            Cause::Source { at: m.range.start },
        ));
    };
    let open = |a: &&super::model::Activation| a.from == m.key && a.participant == to;
    let ends_bar = !m.autoactivated
        && ctx
            .model
            .activations
            .iter()
            .any(|a| open(&a) && a.to.is_none());
    let spec = MessageSpec {
        from: End::Participant { id: to.to_string() },
        to: End::Participant {
            id: from.to_string(),
        },
        head: SeqHead::Filled,
        dashed: true,
        label: label.map(str::to_string),
        activate: None,
        deactivate: Some(ends_bar),
    };
    let slot = slot_below(&ctx.model.items, r).expect("the message is in the body");
    add_item(src, &slot, &ItemSpec::Message(spec))
}

/// Numbers the messages with a plain `autonumber` at the top of the body (`on`), or removes every
/// plain `autonumber`. An `autonumber` that says more (a start, a step, a format, `stop`...)
/// stays as written: the numbering is then the source's to change.
pub fn set_autonumber(src: &str, on: bool) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    if let Some(custom) = ctx.model.custom_autonumber {
        let line = custom.slice(src).trim();
        return Err(EditError::because(
            format!("`{line}` numbers the messages its own way: change it in the source"),
            Cause::Source { at: custom.start },
        ));
    }
    if on == ctx.model.autonumber {
        return Ok(Vec::new());
    }
    let mut expect = shape(&ctx.model, &same, None);
    let edits = if on {
        let at = ctx.top();
        let lead = if at == 0 || src[..at].ends_with('\n') {
            ""
        } else {
            "\n"
        };
        let text = format!("{lead}{}autonumber\n", ctx.indent(at));
        let entry = expect.iter().position(|e| e.at as usize >= at);
        let raw = Entry {
            at: u32::MAX,
            text: "raw".into(),
        };
        expect.insert(entry.unwrap_or(expect.len()), raw);
        vec![TextEdit::insert(at, text)]
    } else {
        let lines: Vec<Range> = ctx
            .root
            .descendants()
            .filter(|n| n.kind() == AUTONUMBER)
            .map(|n| Range::from(n.text_range()))
            .collect();
        expect.retain(|e| !lines.iter().any(|r| r.start == e.at));
        removal_edits(lines.into_iter().map(|r| whole_lines(src, r)).collect())
    };
    Ok(checked(&ctx, edits, &expect)?.0)
}

//! Canvas commands on the groups of a sequence diagram (`alt`, `loop`... with their `else`s and
//! their `end`), as minimal text edits: wrap blocks in a group, unwrap one, change its kind, the
//! label of a section, add and remove an `else`.
//!
//! Only the head, `else` and `end` lines are written or cut; the statements a group holds keep
//! their lines, but for one level of blanks in front of them. Every command reads the edited text
//! again and refuses an edit that would change a statement it does not mean to change.

use super::edit::{
    Ctx, Entry, err, joined, node_of, read, replace, same, section_entry, shape, statement,
};
use super::items::{
    ItemEdit, Slot, aligned, block_end, blocks, checked, entries, entry_at, filled_lines,
    group_unit, index, item_edit, one_line, own_commented_lines, own_lines, place, unit,
};
use super::model::{Group, GroupKind, Item, Section, StatementRef};
use crate::edit::{EditError, TextEdit};
use crate::model::{Range, tokens};
use crate::refactor::removal_edits;
use crate::syntax::{SyntaxKind::*, SyntaxNode};

/// A section's label trimmed, None when blank; refused when PlantUML would read it otherwise.
pub(super) fn section_label(label: Option<&str>) -> Result<Option<&str>, EditError> {
    let label = one_line(label, "group")?;
    if label.is_some_and(|l| l.starts_with('#')) {
        return err("a group's label cannot start with `#`, which PlantUML reads as a colour");
    }
    Ok(label)
}

/// The head line of a section opened by `keyword` with `label`: `alt label`, `loop`, `else`.
pub(super) fn head_line(keyword: &str, label: Option<&str>) -> String {
    match label {
        Some(l) => format!("{keyword} {l}"),
        None => keyword.into(),
    }
}

/// An edit that changes nothing, of the statement at `at`.
fn unchanged(at: u32) -> ItemEdit {
    ItemEdit {
        edits: Vec::new(),
        at,
    }
}

/// The group `r` refers to.
fn group<'m>(ctx: &'m Ctx, r: &StatementRef) -> Result<&'m Group, EditError> {
    match statement(&ctx.model, r)? {
        Item::Group(g) => Ok(g),
        _ => err(format!("a {} is no group", r.kind)),
    }
}

/// The group whose section holds the statement `r` itself (not in a group of its own).
fn parent<'m>(items: &'m [Item], r: &StatementRef) -> Option<&'m Group> {
    items.iter().find_map(|it| {
        let Item::Group(g) = it else { return None };
        let holds = |s: &Section| index(&s.items, r).is_some();
        if g.sections.iter().any(holds) {
            return Some(g);
        }
        g.sections.iter().find_map(|s| parent(&s.items, r))
    })
}

/// The `SECTION` nodes of the group `r`.
fn sections(ctx: &Ctx, r: &StatementRef) -> Result<Vec<SyntaxNode>, EditError> {
    let node = node_of(ctx, r, r.at, &[GROUP])?;
    Ok(node.children().filter(|n| n.kind() == SECTION).collect())
}

/// Wraps the blocks from `first` to `last` (side by side in one section; the same one for one
/// block) in a group of `kind` with `label`: a head line above them and an `end` under them, with
/// the blanks of the first one, and one level more blanks in front of each of their lines.
/// Statements of different sections are refused (`Cause::Cuts`).
pub fn wrap_blocks(
    src: &str,
    first: &StatementRef,
    last: &StatementRef,
    kind: GroupKind,
    label: Option<&str>,
) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let label = section_label(label)?;
    let (list, i, j) = blocks(
        &ctx.model,
        first,
        last,
        "the rows are in different groups: select rows of one section, or the group around them",
    )?;
    if aligned(list.get(i)) {
        return err("a `/ note` stays beside the note above it: wrap that note");
    }
    let (head, tail) = (&list[i], &list[block_end(list, j)]);
    let lines = Range {
        start: head.range().start,
        end: tail.range().end,
    };
    let Some(range) = own_lines(src, lines) else {
        return err("the rows share a line with another statement: wrap them in the source");
    };
    let (from, to) = (range.start as usize, range.end as usize);
    let outer = ctx.indent(from);
    let unit = unit(&ctx);

    let mut edits = vec![TextEdit::insert(
        from,
        format!("{outer}{}\n", head_line(kind.keyword(), label)),
    )];
    let lines = filled_lines(src, from, to);
    edits.extend(
        lines
            .into_iter()
            .map(|at| TextEdit::insert(at, unit.clone())),
    );
    let gap = if src[..to].ends_with('\n') { "" } else { "\n" };
    edits.push(TextEdit::insert(to, format!("{gap}{outer}end\n")));

    let mut expect = shape(&ctx.model, &same, None);
    let span = entries(&expect, head, tail);
    let new = |text: String| Entry { at: u32::MAX, text };
    expect.insert(span.end, new("end".into()));
    expect.insert(span.start, new(section_entry(0, kind, label)));
    item_edit(&ctx, joined(edits), &expect, span.start)
}

/// The `end` line of the group `g` that `r` refers to.
fn end_line(ctx: &Ctx, r: &StatementRef, g: &Group) -> Result<Range, EditError> {
    let node = node_of(ctx, r, r.at, &[GROUP])?;
    let own = node.children_with_tokens().filter_map(|e| e.into_token());
    let Some(end) = own.into_iter().find(|t| t.kind() == WORD) else {
        return err("the group has no `end`: add it in the source");
    };
    Ok(Range {
        start: usize::from(end.text_range().start()) as u32,
        end: g.range.end,
    })
}

/// Unwraps the group `r`: its head line, its `else` lines and its `end` go, and what it holds
/// stays where it is, in text order, with one level of blanks less. The labels of its `else`s go
/// with their lines.
pub fn unwrap_group(src: &str, r: &StatementRef) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let g = group(&ctx, r)?;
    let end = end_line(&ctx, r, g)?;
    let lines: Vec<Range> = g
        .sections
        .iter()
        .map(|s| s.head_range)
        .chain([end])
        .collect();
    let cut: Option<Vec<Range>> = lines.iter().map(|&l| own_lines(src, l)).collect();
    let Some(mut cut) = cut else {
        return err("the group shares a line with another statement: unwrap it in the source");
    };

    // One level of blanks less in front of each line it holds: what its first statement has more
    // than the group.
    let outer = ctx.indent(g.range.start as usize);
    let unit = group_unit(&ctx, g).map_or_else(|| unit(&ctx), str::to_string);
    let (from, to) = (cut[0].end as usize, cut[cut.len() - 1].start as usize);
    for at in filled_lines(src, from, to) {
        if let Some(more) = ctx.indent(at).strip_prefix(outer) {
            let s = (at + outer.len()) as u32;
            cut.push(Range {
                start: s,
                end: s + more.len().min(unit.len()) as u32,
            });
        }
    }

    let own_line = |e: &Entry| {
        e.at == g.range.end && e.text == "end"
            || g.sections.iter().enumerate().any(|(k, s)| {
                e.at == s.head_range.start && e.text == section_entry(k, g.kind, s.label.as_deref())
            })
    };
    let mut expect = shape(&ctx.model, &same, None);
    expect.retain(|e| !own_line(e));
    Ok(checked(&ctx, removal_edits(cut), &expect)?.0)
}

/// Makes the group `r` one of `kind`: only its keyword changes.
pub fn set_group_kind(src: &str, r: &StatementRef, kind: GroupKind) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let g = group(&ctx, r)?;
    if g.kind == kind {
        return Ok(unchanged(r.at));
    }
    let sections = sections(&ctx, r)?;
    let keyword = sections.first().and_then(|s| s.first_token());
    let Some(edit) = keyword.and_then(|k| replace(&k, kind.keyword().into())) else {
        return err("the group is no longer there");
    };
    let mut expect = shape(&ctx.model, &same, None);
    let entry = entry_at(&expect, g.range.start);
    expect[entry].text = section_entry(0, kind, g.sections[0].label.as_deref());
    item_edit(&ctx, vec![edit], &expect, entry)
}

/// Gives section `section` of the group `r` (0: its head line, then one per `else`) the label
/// `label` (blank: none), rewriting only the label when it has one before and after. Returns where
/// the section's line starts: the group's head line, or its `else` line.
pub fn set_section_label(
    src: &str,
    r: &StatementRef,
    section: usize,
    label: &str,
) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    relabel_section(&ctx, r, group(&ctx, r)?, section, label)
}

/// `set_section_label` on the text `ctx` read, of the group `g` that `r` refers to.
pub(super) fn relabel_section(
    ctx: &Ctx,
    r: &StatementRef,
    g: &Group,
    section: usize,
    label: &str,
) -> Result<ItemEdit, EditError> {
    let label = section_label(Some(label))?;
    let Some(s) = g.sections.get(section) else {
        return err("the group has no such part");
    };
    if s.label.as_deref() == label {
        return Ok(unchanged(s.head_range.start));
    }
    let Some(node) = sections(ctx, r)?.get(section).cloned() else {
        return err("the group has no such part");
    };
    let head: Vec<_> = tokens(&node).take_while(|t| t.kind() != NEWLINE).collect();
    let text = head.iter().find(|t| t.kind() == TEXT);
    // Where the label goes: after the keyword and the colours.
    let lead = head
        .iter()
        .rev()
        .find(|t| !matches!(t.kind(), TEXT | WHITESPACE));
    let Some(lead) = lead.map(|t| usize::from(t.text_range().end()) as u32) else {
        return err("the group is no longer there");
    };
    let edit = match (text, label) {
        (Some(t), Some(l)) => replace(t, l.to_string()),
        (Some(t), None) => Some(TextEdit {
            start: lead,
            end: usize::from(t.text_range().end()) as u32,
            insert: String::new(),
        }),
        (None, Some(l)) => Some(TextEdit::insert(lead as usize, format!(" {l}"))),
        (None, None) => None,
    };
    let mut expect = shape(&ctx.model, &same, None);
    let entry = entry_at(&expect, s.head_range.start);
    expect[entry].text = section_entry(section, g.kind, label);
    item_edit(ctx, edit.into_iter().collect(), &expect, entry)
}

/// Writes an `else` with `label` into `slot`, a gap in a section of a group: what follows it in
/// that section goes into the new section. Returns where the `else` starts.
pub fn add_else(src: &str, slot: &Slot, label: Option<&str>) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let label = section_label(label)?;
    let g = match slot {
        Slot::EndOf { end_of, .. } => group(&ctx, end_of)?,
        Slot::Before { before } => {
            statement(&ctx.model, before)?;
            let Some(g) = parent(&ctx.model.items, before) else {
                return err("an `else` goes inside a group");
            };
            g
        }
        Slot::End { .. } => return err("an `else` goes inside a group"),
    };
    let outline = shape(&ctx.model, &same, None);
    let place = place(&ctx, &outline, slot)?;
    let outer = ctx.indent(g.range.start as usize);
    let line = format!("{outer}{}\n", head_line("else", label));
    let mut expect = outline;
    let text = section_entry(1, g.kind, label);
    expect.insert(place.entry, Entry { at: u32::MAX, text });
    item_edit(
        &ctx,
        vec![TextEdit::insert(place.at, line)],
        &expect,
        place.entry,
    )
}

/// The group `r` and its section `section`, one an `else` opens (from 1).
fn else_of<'m>(
    ctx: &'m Ctx,
    r: &StatementRef,
    section: usize,
) -> Result<(&'m Group, &'m Section), EditError> {
    let g = group(ctx, r)?;
    match g.sections.get(section).filter(|_| section > 0) {
        Some(s) => Ok((g, s)),
        None => err("the group has no such `else`"),
    }
}

/// Removes the `else` that opens section `section` (from 1) of the group `r`: what that section
/// holds joins the one above it.
pub fn remove_else(src: &str, r: &StatementRef, section: usize) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let (g, s) = else_of(&ctx, r, section)?;
    let Some(line) = own_lines(src, s.head_range) else {
        return err("the `else` shares a line with another statement: remove it in the source");
    };
    let mut expect = shape(&ctx.model, &same, None);
    expect.remove(entry_at(&expect, s.head_range.start));
    let entry = entry_at(&expect, g.range.start);
    item_edit(&ctx, removal_edits(vec![line]), &expect, entry)
}

/// Deletes section `section` (from 1) of the group `r`: its `else` line with the comments right
/// above it, and every line up to the next `else` (and the comments right above that) or the
/// `end`, comments and blank lines too. A participant only it named is declared. Returns where
/// the group starts.
pub fn delete_else(src: &str, r: &StatementRef, section: usize) -> Result<ItemEdit, EditError> {
    let ctx = read(src)?;
    let (g, s) = else_of(&ctx, r, section)?;
    // The comments right above the `end` are the section's.
    let next = match g.sections.get(section + 1) {
        Some(n) => own_commented_lines(&ctx, n.head_range),
        None => own_lines(src, end_line(&ctx, r, g)?),
    };
    let (Some(head), Some(next)) = (own_commented_lines(&ctx, s.head_range), next) else {
        return err("the `else` shares a line with another statement: delete it in the source");
    };
    let cut = Range {
        start: head.start,
        end: next.start,
    };
    let mut expect = shape(&ctx.model, &same, None);
    expect.retain(|e| !(cut.start..cut.end).contains(&e.at));
    let entry = entry_at(&expect, g.range.start);
    item_edit(&ctx, removal_edits(vec![cut]), &expect, entry)
}

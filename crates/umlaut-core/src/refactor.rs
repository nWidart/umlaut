//! Structural commands: rename, move into a package, add and delete elements and relations,
//! edit members and kinds.
//!
//! Commands that can change name resolution rebuild the text, re-analyze it, re-qualify any
//! reference that no longer resolves to its intended element, verify that the diagram means the
//! same thing (modulo the intended change), and return a line diff against the original.

use std::collections::BTreeSet;

use rowan::{TextRange, TextSize};
use similar::TextDiff;

use crate::edit::{
    EditError, TextEdit, apply, format_pos, insert_point, line_start, next_line, quote_if_needed,
    rewrite_arrow,
};
use crate::model::{
    ElementKind, Model, Origin, Range, RelationKind, RelationRef, Severity, analyze, error_count,
    join, parent_of, short_name, split_arrow,
};
use crate::parser::{is_word_char, line_end};
use crate::syntax::SyntaxKind::{CLAUSE, COMMA, NAME_REF, WHITESPACE};

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError(msg.into()))
}

/// Builds a new text from pieces of the old one, remembering where old offsets ended up.
pub(crate) struct Rebuilder<'a> {
    src: &'a str,
    /// Sorted, non-overlapping replacements applied while copying.
    replacements: Vec<(Range, String)>,
    out: String,
    /// (old start, old end, new start, copied verbatim)
    segments: Vec<(usize, usize, usize, bool)>,
}

impl<'a> Rebuilder<'a> {
    pub(crate) fn new(src: &'a str, mut replacements: Vec<(Range, String)>) -> Self {
        replacements.sort_by_key(|(r, _)| (r.start, r.end));
        replacements.dedup_by_key(|(r, _)| r.start);
        Rebuilder {
            src,
            replacements,
            out: String::new(),
            segments: Vec::new(),
        }
    }

    pub(crate) fn copy(&mut self, from: usize, to: usize) {
        let mut at = from;
        let inside: Vec<(Range, String)> = self
            .replacements
            .iter()
            .filter(|(r, _)| r.start as usize >= from && r.end as usize <= to)
            .cloned()
            .collect();
        for (r, text) in inside {
            self.copy_raw(at, r.start as usize);
            self.segments
                .push((r.start as usize, r.end as usize, self.out.len(), false));
            self.out.push_str(&text);
            at = r.end as usize;
        }
        self.copy_raw(at, to);
    }

    fn copy_raw(&mut self, from: usize, to: usize) {
        if to > from {
            self.segments.push((from, to, self.out.len(), true));
            self.out.push_str(&self.src[from..to]);
        }
    }

    pub(crate) fn push(&mut self, text: &str) {
        self.out.push_str(text);
    }

    pub(crate) fn into_text(self) -> String {
        self.out
    }

    /// New offset of an old offset, `None` when it was dropped.
    fn map(&self, old: usize) -> Option<usize> {
        self.segments.iter().find_map(|&(start, end, new, copied)| {
            if copied && (start..end).contains(&old) {
                Some(new + old - start)
            } else if !copied && start == old {
                Some(new)
            } else {
                None
            }
        })
    }
}

/// Line-level diff as text edits (byte offsets into `old`).
pub(crate) fn diff(old: &str, new: &str) -> Vec<TextEdit> {
    let d = TextDiff::from_lines(old, new);
    let mut old_at = vec![0usize];
    for line in d.iter_old_slices() {
        old_at.push(old_at.last().unwrap() + line.len());
    }
    let new_slices: Vec<&str> = d.iter_new_slices().collect();
    let mut edits: Vec<TextEdit> = Vec::new();
    for op in d.ops() {
        let (o, n) = (op.old_range(), op.new_range());
        let insert: String = new_slices[n.clone()].concat();
        let (start, end) = (old_at[o.start] as u32, old_at[o.end] as u32);
        if end > start && old[start as usize..end as usize] == insert {
            continue;
        }
        match edits.last_mut() {
            Some(last) if last.end == start => {
                last.end = end;
                last.insert.push_str(&insert);
            }
            _ => edits.push(TextEdit { start, end, insert }),
        }
    }
    edits.retain(|e| e.start != e.end || !e.insert.is_empty());
    edits
}

/// Range of the last name segment inside a name token (`"a.B"` -> `B`).
pub(crate) fn last_segment(src: &str, r: Range) -> Range {
    let text = r.slice(src);
    let (mut start, mut end) = (r.start, r.end);
    if text.len() >= 2 && text.starts_with('"') && text.ends_with('"') {
        start += 1;
        end -= 1;
    }
    let inner = &src[start as usize..end as usize];
    if let Some(dot) = inner.rfind('.') {
        start += dot as u32 + 1;
    }
    Range { start, end }
}

/// The statement's full lines when it is alone on them, else just its range.
pub(crate) fn whole_lines(src: &str, r: Range) -> Range {
    let (start, end) = (r.start as usize, r.end as usize);
    let ls = line_start(src, start);
    let le = line_end(src, end);
    if src[ls..start].trim().is_empty() && src[end..le].trim().is_empty() {
        Range {
            start: ls as u32,
            end: next_line(src, end) as u32,
        }
    } else {
        r
    }
}

pub(crate) fn ref_candidates(id: &str) -> Vec<String> {
    let mut v = vec![
        quote_if_needed(short_name(id)),
        quote_if_needed(id),
        format!(".{id}"),
    ];
    v.dedup();
    v
}

/// Re-qualifies references in the rebuilt text that no longer resolve to their intended target.
pub(crate) fn fix_refs(old: &Model, rb: &Rebuilder, id_map: &dyn Fn(&str) -> String) -> String {
    let text = rb.out.clone();
    let new = analyze(&text);
    let mut fixes: Vec<TextEdit> = Vec::new();
    for r in &old.refs {
        let expected = id_map(&r.target);
        let Some(start) = rb.map(r.range.start as usize) else {
            continue;
        };
        let Some(nr) = new.refs.iter().find(|n| n.range.start as usize == start) else {
            continue;
        };
        if nr.target == expected {
            continue;
        }
        let current = nr.range.slice(&text);
        for candidate in ref_candidates(&expected)
            .into_iter()
            .filter(|c| c != current)
        {
            let edit = TextEdit {
                start: nr.range.start,
                end: nr.range.end,
                insert: candidate,
            };
            let trial = analyze(&apply(&text, std::slice::from_ref(&edit)));
            if trial
                .refs
                .iter()
                .any(|x| x.range.start == nr.range.start && x.target == expected)
            {
                fixes.push(edit);
                break;
            }
        }
    }
    fixes.sort_by_key(|e| e.start);
    fixes.dedup_by_key(|e| e.start);
    apply(&text, &fixes)
}

/// Anonymous notes are numbered in document order; compare them by kind only.
fn normalize(id: &str) -> String {
    if crate::notes::is_anonymous(id) {
        "__note".into()
    } else {
        id.to_string()
    }
}

/// What an edit adds to the diagram's meaning: element ids, and relations as `(from, to, kind)`.
#[derive(Default)]
pub(crate) struct Added {
    pub elements: Vec<String>,
    pub relations: Vec<(String, String, RelationKind)>,
}

/// Checks that `text` means what `old` meant after mapping ids and dropping `removed` ids.
pub(crate) fn verify(
    old: &Model,
    text: &str,
    id_map: &dyn Fn(&str) -> String,
    removed: &dyn Fn(&str) -> bool,
) -> Result<Model, EditError> {
    verify_adding(old, text, id_map, removed, &Added::default())
}

/// `verify`, for an edit that also adds `added`.
pub(crate) fn verify_adding(
    old: &Model,
    text: &str,
    id_map: &dyn Fn(&str) -> String,
    removed: &dyn Fn(&str) -> bool,
    added: &Added,
) -> Result<Model, EditError> {
    let new = analyze(text);
    if error_count(&new) > error_count(old) {
        // Report the first error the old text did not have.
        let known: BTreeSet<&str> = old.diagnostics.iter().map(|d| d.message.as_str()).collect();
        let fresh = new
            .diagnostics
            .iter()
            .find(|d| d.severity == Severity::Error && !known.contains(d.message.as_str()));
        return err(match fresh {
            Some(d) => format!("not possible: {}", d.message),
            None => "the edit would introduce a syntax error".to_string(),
        });
    }
    let expected: BTreeSet<String> = old
        .elements
        .iter()
        .filter(|e| !removed(&e.id))
        .map(|e| normalize(&id_map(&e.id)))
        .chain(added.elements.iter().map(|id| normalize(id)))
        .collect();
    let actual: BTreeSet<String> = new.elements.iter().map(|e| normalize(&e.id)).collect();
    if expected != actual {
        let added: Vec<_> = actual.difference(&expected).cloned().collect();
        let lost: Vec<_> = expected.difference(&actual).cloned().collect();
        return err(format!(
            "the edit would change elements (added {added:?}, lost {lost:?})"
        ));
    }
    let rels = |m: &Model, map: &dyn Fn(&str) -> String, keep: &dyn Fn(&str) -> bool| {
        let mut v: Vec<_> = m
            .relations
            .iter()
            .filter(|r| keep(&r.from) && keep(&r.to))
            .map(|r| {
                (
                    normalize(&map(&r.from)),
                    normalize(&map(&r.to)),
                    r.kind as u8,
                )
            })
            .collect();
        v.sort();
        v
    };
    let mut expected = rels(old, id_map, &|id| !removed(id));
    expected.extend(
        added
            .relations
            .iter()
            .map(|(from, to, kind)| (normalize(from), normalize(to), *kind as u8)),
    );
    expected.sort();
    if expected != rels(&new, &|id| id.to_string(), &|_| true) {
        return err("the edit would change what some relations point to");
    }
    Ok(new)
}

pub(crate) fn element<'m>(
    model: &'m Model,
    id: &str,
) -> Result<&'m crate::model::Element, EditError> {
    model
        .element(id)
        .ok_or_else(|| EditError(format!("unknown element `{id}`")))
}

pub(crate) fn check_name(name: &str) -> Result<(), EditError> {
    if name.is_empty() || !name.chars().all(is_word_char) {
        return err(format!(
            "`{name}` is not a valid name (letters, digits, `_`, `$`)"
        ));
    }
    Ok(())
}

/// Renames an element (its alias when it has one) and every reference to it.
pub fn rename_element(src: &str, id: &str, new_name: &str) -> Result<Vec<TextEdit>, EditError> {
    check_name(new_name)?;
    let model = analyze(src);
    let el = element(&model, id)?;
    let new_id = join(parent_of(id).unwrap_or(""), new_name);
    if new_id == id {
        return Ok(Vec::new());
    }
    if model.element(&new_id).is_some() {
        return err(format!("`{new_id}` already exists"));
    }
    let mut reps: Vec<(Range, String)> = model
        .refs
        .iter()
        .filter(|r| r.target == id)
        .map(|r| (last_segment(src, r.range), new_name.to_string()))
        .collect();
    if let Some(d) = &el.decl {
        reps.push((last_segment(src, d.code), new_name.to_string()));
    }
    if let (Some(line), Some(p)) = (model.pos_lines.iter().find(|l| l.id == id), el.position) {
        reps.push((line.range, format_pos(&new_id, p)));
    }
    let mut rb = Rebuilder::new(src, reps);
    rb.copy(0, src.len());
    let id_map = |x: &str| {
        if x == id {
            new_id.clone()
        } else {
            x.to_string()
        }
    };
    let text = fix_refs(&model, &rb, &id_map);
    verify(&model, &text, &id_map, &|_| false)?;
    Ok(diff(src, &text))
}

/// Moves an element's declaration into `package` (`None` = diagram root), re-qualifying
/// references as needed.
pub fn move_element(
    src: &str,
    id: &str,
    package: Option<&str>,
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let el = element(&model, id)?;
    let Some(decl) = &el.decl else {
        return err(format!(
            "`{id}` is not declared; declare it before moving it"
        ));
    };
    if el.package.as_deref() == package {
        return Ok(Vec::new());
    }
    let Some((at, indent)) = top_of(src, &model, package) else {
        return err("that package has no block of its own to move into");
    };
    let stmt = whole_lines(src, el.range);
    if stmt == el.range {
        return err("the declaration shares its line with other statements");
    }
    let (start, end) = (stmt.start as usize, stmt.end as usize);
    let code = last_segment(src, decl.code).slice(src);
    let code_full = decl.code.slice(src).trim_matches('"');
    if code_full.starts_with('.') {
        return err("absolute declarations cannot be moved");
    }
    let new_id = join(
        package.unwrap_or(""),
        &code_full[..code_full.len() - code.len()],
    ) + code;
    if model.element(&new_id).is_some() {
        return err(format!("`{new_id}` already exists"));
    }
    let old_indent = &src[start..el.range.start as usize];
    let reps: Vec<(Range, String)> =
        match (model.pos_lines.iter().find(|l| l.id == id), el.position) {
            (Some(line), Some(p)) => vec![(line.range, format_pos(&new_id, p))],
            _ => Vec::new(),
        };
    let mut rb = Rebuilder::new(src, reps);
    let block = |rb: &mut Rebuilder| {
        let mut line_at = start;
        let mut lead = if at > 0 && !src[..at].ends_with('\n') {
            "\n"
        } else {
            ""
        };
        for line in src[start..end].split_inclusive('\n') {
            rb.push(lead);
            lead = "";
            if line.trim().is_empty() {
                rb.copy(line_at, line_at + line.len());
            } else {
                let strip = if line.starts_with(old_indent) {
                    old_indent.len()
                } else {
                    line.len() - line.trim_start_matches([' ', '\t']).len()
                };
                rb.push(&indent);
                rb.copy(line_at + strip, line_at + line.len());
            }
            line_at += line.len();
        }
        if !src[..end].ends_with('\n') {
            rb.push("\n");
        }
    };
    if at <= start {
        rb.copy(0, at);
        block(&mut rb);
        rb.copy(at, start);
        rb.copy(end, src.len());
    } else {
        rb.copy(0, start);
        rb.copy(end, at);
        block(&mut rb);
        rb.copy(at, src.len());
    }
    let id_map = |x: &str| {
        if x == id {
            new_id.clone()
        } else {
            x.to_string()
        }
    };
    let text = fix_refs(&model, &rb, &id_map);
    verify(&model, &text, &id_map, &|_| false)?;
    Ok(diff(src, &text))
}

/// First line inside `package` (declarations go before the statements that use them), or the
/// root insertion point.
pub(crate) fn top_of(src: &str, model: &Model, package: Option<&str>) -> Option<(usize, String)> {
    let Some(id) = package else {
        let start = src.split_inclusive('\n').scan(0, |at, l| {
            let here = *at;
            *at += l.len();
            Some((here, l))
        });
        let at = start
            .filter(|(_, l)| l.trim_start().starts_with("@start"))
            .map(|(o, _)| next_line(src, o))
            .next();
        return Some((at.unwrap_or(0), String::new()));
    };
    let p = model.package(id)?;
    let (open, close) = (p.open?.end as usize, p.close?.start as usize);
    let at = next_line(src, open);
    if at > close || !src[line_start(src, close)..close].trim().is_empty() {
        return None;
    }
    let first = src[at..line_start(src, close)]
        .lines()
        .find(|l| !l.trim().is_empty());
    let indent = match first {
        Some(l) => l[..l.len() - l.trim_start().len()].to_string(),
        None => format!("{}    ", &src[line_start(src, close)..close]),
    };
    Some((at, indent))
}

/// Declares a new element in `package` (or declares one so far only used by relations) (`None` = root), optionally with a layout position.
pub fn add_element(
    src: &str,
    package: Option<&str>,
    kind: ElementKind,
    name: &str,
    position: Option<[f64; 2]>,
) -> Result<Vec<TextEdit>, EditError> {
    check_name(name)?;
    if kind == ElementKind::Note {
        return err("notes are not supported yet");
    }
    let model = analyze(src);
    let id = join(package.unwrap_or(""), name);
    let existing = model.element(&id);
    if existing.is_some_and(|e| e.declared) {
        return err(format!("`{id}` already exists"));
    }
    // An element only known through relations gets declared before its first use.
    let implicit = existing.is_some();
    let place = |pkg| {
        if implicit {
            top_of(src, &model, pkg)
        } else {
            insert_point(src, &model, pkg)
        }
    };
    // A package that only exists as part of a dotted name (`package "a.b"` creates `a`) has no
    // block: declare the element at the root with its qualified name instead.
    let (at, indent, code) = match place(package) {
        Some((at, indent)) => (at, indent, name.to_string()),
        None => match place(None) {
            Some((at, indent)) => (at, indent, id.clone()),
            None => return err("no place to declare the element"),
        },
    };
    let lead = if at > 0 && !src[..at].ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let line = format!("{lead}{indent}{} {code}\n", kind.keyword());
    let mut text = apply(
        src,
        &[TextEdit {
            start: at as u32,
            end: at as u32,
            insert: line,
        }],
    );
    if let Some(p) = position {
        let positions = [(id.clone(), p)].into_iter().collect();
        text = apply(&text, &crate::edit::set_positions(&text, &positions));
    }
    let new = analyze(&text);
    if !new.element(&id).is_some_and(|e| e.declared)
        || new.elements.len() != model.elements.len() + usize::from(!implicit)
    {
        return err(format!("could not declare `{id}` unambiguously"));
    }
    Ok(diff(src, &text))
}

/// Range to delete for one reference inside an `extends`/`implements` clause.
fn clause_ref_removal(src: &str, r: Range) -> Option<Range> {
    let root = crate::parser::parse(src).syntax();
    let range = TextRange::new(TextSize::from(r.start), TextSize::from(r.end));
    let name_ref = root
        .covering_element(range)
        .ancestors()
        .find(|n| n.kind() == NAME_REF)?;
    let clause = name_ref.parent().filter(|p| p.kind() == CLAUSE)?;
    let refs: Vec<_> = clause.children().filter(|n| n.kind() == NAME_REF).collect();
    if refs.len() == 1 {
        // The clause owns its trailing blanks; at the end of the line drop the blanks before it.
        let end: usize = clause.text_range().end().into();
        let at_eol = src[end..line_end(src, end)].trim().is_empty();
        let start = clause
            .prev_sibling_or_token()
            .filter(|t| at_eol && t.kind() == WHITESPACE)
            .map_or(clause.text_range().start(), |t| t.text_range().start());
        return Some(Range {
            start: start.into(),
            end: end as u32,
        });
    }
    let i = refs.iter().position(|n| *n == name_ref)?;
    let range = if i + 1 < refs.len() {
        TextRange::new(
            name_ref.text_range().start(),
            refs[i + 1].text_range().start(),
        )
    } else {
        let comma = refs[i - 1]
            .siblings_with_tokens(rowan::Direction::Next)
            .find(|t| t.kind() == COMMA)?;
        TextRange::new(comma.text_range().start(), name_ref.text_range().end())
    };
    Some(range.into())
}

pub(crate) fn removal_edits(mut ranges: Vec<Range>) -> Vec<TextEdit> {
    ranges.sort_by_key(|r| (r.start, r.end));
    let mut merged: Vec<Range> = Vec::new();
    for r in ranges {
        match merged.last_mut() {
            Some(last) if r.start <= last.end => last.end = last.end.max(r.end),
            _ => merged.push(r),
        }
    }
    merged
        .into_iter()
        .map(|r| TextEdit {
            start: r.start,
            end: r.end,
            insert: String::new(),
        })
        .collect()
}

/// Deletes an element: its declaration, every relation and note attached to it, references in
/// `extends`/`implements` clauses, and its layout line.
pub fn delete_element(src: &str, id: &str) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let el = element(&model, id)?;
    let mut removed: BTreeSet<String> = [id.to_string()].into();
    let mut ranges = Vec::new();
    if el.decl.is_some() {
        ranges.push(whole_lines(src, el.range));
    }
    for r in model
        .relations
        .iter()
        .filter(|r| r.from == id || r.to == id)
    {
        match r.origin {
            Origin::Statement => ranges.push(whole_lines(src, r.range)),
            Origin::NoteOf => {
                ranges.push(whole_lines(src, r.range));
                removed.insert(r.from.clone());
            }
            Origin::Clause if r.to == id => {
                ranges.push(
                    clause_ref_removal(src, r.range)
                        .ok_or_else(|| EditError("unsupported clause".into()))?,
                );
            }
            Origin::Clause => {} // inside the declaration being removed
        }
    }
    ranges.extend(
        model
            .pos_lines
            .iter()
            .filter(|l| removed.contains(&l.id))
            .map(|l| whole_lines(src, l.range)),
    );
    let text = apply(src, &removal_edits(ranges));
    // Anonymous notes after a removed one are numbered one lower now; so are their layout lines.
    let text = crate::notes::renumber(&model, text, &[], None, &|x| removed.contains(x));
    let new = analyze(&text);
    let old_ids: BTreeSet<String> = model.elements.iter().map(|e| normalize(&e.id)).collect();
    // (An anonymous note's id passes to the next one; only its count matters, checked below.)
    if (new.element(id).is_some() && !crate::notes::is_anonymous(id))
        || new
            .elements
            .iter()
            .any(|e| !old_ids.contains(&normalize(&e.id)))
    {
        return err(format!(
            "`{id}` is still referenced in a way that cannot be removed"
        ));
    }
    Ok(diff(src, &text))
}

/// Deletes a relation statement or one reference of an `extends`/`implements` clause.
pub fn delete_relation(src: &str, rel: &RelationRef) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let rel = crate::edit::relation(&model, rel)?;
    let range = match rel.origin {
        Origin::Statement => whole_lines(src, rel.range),
        Origin::Clause => clause_ref_removal(src, rel.range)
            .ok_or_else(|| EditError("unsupported clause".into()))?,
        Origin::NoteOf => return err("this link is part of the note; delete the note instead"),
    };
    let text = apply(src, &removal_edits(vec![range]));
    verify_relation_removed(&model, &text)?;
    Ok(diff(src, &text))
}

fn verify_relation_removed(old: &Model, text: &str) -> Result<(), EditError> {
    let new = analyze(text);
    // Implicit elements that only existed through this relation disappear with it.
    let kept_declared = old
        .elements
        .iter()
        .filter(|e| e.declared)
        .all(|e| new.element(&e.id).is_some());
    let nothing_new = new.elements.iter().all(|e| old.element(&e.id).is_some());
    if new.relations.len() + 1 != old.relations.len() || !kept_declared || !nothing_new {
        return err("deleting this relation would change other elements");
    }
    Ok(())
}

/// Replaces member `index` of an element; empty text deletes the member line, and the body with
/// it when that member was all the body held (so adding then deleting a member round-trips).
pub fn set_member(
    src: &str,
    id: &str,
    index: usize,
    text: &str,
) -> Result<Vec<TextEdit>, EditError> {
    if text.contains('\n') || text.trim_start().starts_with('}') {
        return err("a member is a single line and cannot start with `}`");
    }
    let model = analyze(src);
    let el = element(&model, id)?;
    let Some(member) = el.members.get(index) else {
        return err(format!("`{id}` has no member #{index}"));
    };
    let current = member.range.slice(src);
    let r = Range {
        start: member.range.start,
        end: member.range.start + current.trim_end().len() as u32,
    };
    let text = text.trim();
    if text.is_empty() {
        // The body goes too when that member was all it held.
        let whole_body = el.members.len() == 1
            && el
                .decl
                .as_ref()
                .is_some_and(|d| match (d.body_open, d.body_close) {
                    (Some(open), Some(close)) => {
                        src[open.end as usize..close.start as usize].trim() == current.trim()
                    }
                    _ => false,
                });
        if whole_body {
            return set_members(src, id, &[]);
        }
    }
    Ok(if text.is_empty() {
        removal_edits(vec![whole_lines(src, r)])
    } else {
        vec![TextEdit {
            start: r.start,
            end: r.end,
            insert: text.to_string(),
        }]
    })
}

/// Inserts a member after member `after` (or at the end), creating the body when needed.
pub fn add_member(
    src: &str,
    id: &str,
    text: &str,
    after: Option<usize>,
) -> Result<Vec<TextEdit>, EditError> {
    let text = text.trim();
    if text.is_empty() || text.contains('\n') || text.starts_with('}') {
        return err("a member is a single, non-empty line and cannot start with `}`");
    }
    let model = analyze(src);
    let el = element(&model, id)?;
    let Some(decl) = &el.decl else {
        return err(format!("`{id}` is not declared"));
    };
    if el.kind == ElementKind::Note {
        return err("notes have no members");
    }
    let decl_indent = {
        let ls = line_start(src, el.range.start as usize);
        &src[ls..ls + src[ls..].len() - src[ls..].trim_start_matches([' ', '\t']).len()]
    };
    let member_indent = format!("{decl_indent}    ");
    let edit = match (decl.body_open, decl.body_close) {
        (Some(open), Some(close))
            if src[open.end as usize..close.start as usize]
                .trim()
                .is_empty() =>
        {
            // `{}` (possibly with blank lines): rebuild the body
            TextEdit {
                start: open.start,
                end: close.end,
                insert: format!("{{\n{member_indent}{text}\n{decl_indent}}}"),
            }
        }
        (Some(_), Some(close)) => {
            let anchor = after.and_then(|i| el.members.get(i)).or(el.members.last());
            let (at, indent) = match anchor {
                Some(m)
                    if line_start(src, close.start as usize)
                        != line_start(src, m.range.start as usize) =>
                {
                    let ls = line_start(src, m.range.start as usize);
                    (
                        next_line(src, m.range.start as usize),
                        src[ls..m.range.start as usize].to_string(),
                    )
                }
                _ => {
                    let ls = line_start(src, close.start as usize);
                    if !src[ls..close.start as usize].trim().is_empty() {
                        return err("the body's `}` shares its line with members");
                    }
                    (ls, member_indent)
                }
            };
            TextEdit {
                start: at as u32,
                end: at as u32,
                insert: format!("{indent}{text}\n"),
            }
        }
        (Some(_), None) => return err("the body has no closing `}`"),
        (None, _) => {
            let decl_text = el.range.slice(src);
            let at = el.range.start + decl_text.trim_end().len() as u32;
            TextEdit {
                start: at,
                end: at,
                insert: format!(" {{\n{member_indent}{text}\n{decl_indent}}}"),
            }
        }
    };
    Ok(vec![edit])
}

/// Changes the declaration keyword (`class` -> `interface`, ...).
pub fn set_element_kind(
    src: &str,
    id: &str,
    kind: ElementKind,
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let el = element(&model, id)?;
    let Some(decl) = &el.decl else {
        return err(format!("`{id}` is not declared"));
    };
    if el.kind == ElementKind::Note || kind == ElementKind::Note {
        return err("notes cannot change kind");
    }
    if el.kind == kind {
        return Ok(Vec::new());
    }
    Ok(vec![TextEdit {
        start: decl.keyword.start,
        end: decl.keyword.end,
        insert: kind.keyword().into(),
    }])
}

fn declared<'m>(
    model: &'m Model,
    id: &str,
) -> Result<(&'m crate::model::Element, &'m crate::model::DeclSyntax), EditError> {
    let el = element(model, id)?;
    match &el.decl {
        Some(d) if el.kind != ElementKind::Note => Ok((el, d)),
        Some(_) => err("notes have no type parameters, stereotypes or members"),
        None => err(format!("`{id}` is not declared")),
    }
}

/// Sets the type parameters (`Foo<...>`); empty text removes them.
pub fn set_generics(src: &str, id: &str, generics: &str) -> Result<Vec<TextEdit>, EditError> {
    let generics = generics.trim();
    let depth = generics.chars().try_fold(0i32, |d, c| match c {
        '<' => Some(d + 1),
        '>' if d == 0 => None,
        '>' => Some(d - 1),
        '\n' => None,
        _ => Some(d),
    });
    if depth != Some(0) {
        return err("type parameters must be on one line with balanced `<` and `>`");
    }
    let model = analyze(src);
    let (_, d) = declared(&model, id)?;
    let text = if generics.is_empty() {
        String::new()
    } else {
        format!("<{generics}>")
    };
    let range = d.generics.unwrap_or(Range {
        start: d.name.end,
        end: d.name.end,
    });
    if range.slice(src) == text {
        return Ok(Vec::new());
    }
    Ok(vec![TextEdit {
        start: range.start,
        end: range.end,
        insert: text,
    }])
}

/// The names to write as stereotypes: trimmed, without the empty ones.
pub(crate) fn stereotype_names(stereotypes: &[String]) -> Result<Vec<&str>, EditError> {
    let names: Vec<&str> = stereotypes
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if names.iter().any(|s| s.contains(['<', '>', '\n', '\r'])) {
        return err("a stereotype cannot contain `<`, `>` or line breaks");
    }
    Ok(names)
}

/// Replaces the stereotypes (`<<Entity>>`) of a declaration.
pub fn set_stereotypes(
    src: &str,
    id: &str,
    stereotypes: &[String],
) -> Result<Vec<TextEdit>, EditError> {
    let names = stereotype_names(stereotypes)?;
    let model = analyze(src);
    let (el, d) = declared(&model, id)?;
    if el
        .stereotypes
        .iter()
        .map(String::as_str)
        .eq(names.iter().copied())
    {
        return Ok(Vec::new());
    }
    let anchor = [Some(d.name), d.generics, d.alias]
        .into_iter()
        .flatten()
        .map(|r| r.end)
        .max()
        .unwrap_or(d.name.end);
    let mut ranges = Vec::new();
    for r in &d.stereotypes {
        // take the blanks before each stereotype with it
        let before = src[..r.start as usize].trim_end_matches([' ', '\t']).len() as u32;
        ranges.push(Range {
            start: before.max(anchor),
            end: r.end,
        });
    }
    let mut edits = removal_edits(ranges);
    let insert: String = names.iter().map(|s| format!(" <<{s}>>")).collect();
    if !insert.is_empty() {
        edits.push(TextEdit {
            start: anchor,
            end: anchor,
            insert,
        });
    }
    edits.sort_by_key(|e| (e.start, e.end));
    Ok(edits)
}

/// Replaces all members of a class, keeping the body's indentation. An empty list removes the
/// body.
pub fn set_members(src: &str, id: &str, members: &[String]) -> Result<Vec<TextEdit>, EditError> {
    let members: Vec<&str> = members
        .iter()
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .collect();
    if members
        .iter()
        .any(|m| m.contains('\n') || m.starts_with('}'))
    {
        return err("each member is a single line and cannot start with `}`");
    }
    let model = analyze(src);
    let (el, d) = declared(&model, id)?;
    if el
        .members
        .iter()
        .map(|m| m.text.as_str())
        .eq(members.iter().copied())
    {
        return Ok(Vec::new());
    }
    let ls = line_start(src, el.range.start as usize);
    let decl_indent = &src[ls..el.range.start as usize];
    let decl_indent =
        &decl_indent[..decl_indent.len() - decl_indent.trim_start_matches([' ', '\t']).len()];
    let member_indent = match el.members.first() {
        Some(m) if line_start(src, m.range.start as usize) != ls => {
            let mls = line_start(src, m.range.start as usize);
            src[mls..m.range.start as usize].to_string()
        }
        _ => format!("{decl_indent}    "),
    };
    let body = if members.is_empty() {
        String::new()
    } else {
        let lines: String = members
            .iter()
            .map(|m| format!("{member_indent}{m}\n"))
            .collect();
        format!(" {{\n{lines}{decl_indent}}}")
    };
    let (start, end) = match (d.body_open, d.body_close) {
        (Some(open), Some(close)) => {
            // replace from the end of the header (blanks before `{` included) to `}`
            let header_end = src[..open.start as usize]
                .trim_end_matches([' ', '\t'])
                .len();
            (header_end, close.end as usize)
        }
        (Some(_), None) => return err("the body has no closing `}`"),
        (None, _) => {
            let at = el.range.start as usize + el.range.slice(src).trim_end().len();
            (at, at)
        }
    };
    let text = format!("{}{body}{}", &src[..start], &src[end..]);
    Ok(diff(src, &text))
}

/// Sets what a class extends and implements (element ids). Generalizations written as relation
/// statements stay while still wanted; new ones go into the declaration's `extends` /
/// `implements` clauses, using the shortest name that resolves correctly.
pub fn set_supertypes(
    src: &str,
    id: &str,
    extends: &[String],
    implements: &[String],
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let (el, d) = declared(&model, id)?;
    for parent in extends.iter().chain(implements) {
        element(&model, parent)?;
        if parent == id {
            return err("a class cannot extend or implement itself");
        }
    }
    let wanted = |kind: RelationKind, parent: &str| {
        let list = if kind == RelationKind::Extension {
            extends
        } else {
            implements
        };
        list.iter().any(|p| p == parent)
    };
    let mut removals = Vec::new();
    let mut stated: Vec<(RelationKind, String)> = Vec::new();
    let mut clause_text: Vec<(RelationKind, String, String)> = Vec::new();
    for r in &model.relations {
        let Some((child, parent)) = r.supertype() else {
            continue;
        };
        if child != id {
            continue;
        }
        match r.origin {
            Origin::Statement if wanted(r.kind, parent) => {
                stated.push((r.kind, parent.to_string()))
            }
            Origin::Statement => removals.push(whole_lines(src, r.range)),
            Origin::Clause => {
                clause_text.push((r.kind, parent.to_string(), r.range.slice(src).to_string()))
            }
            Origin::NoteOf => {}
        }
    }
    if el.extends == extends && el.implements == implements {
        return Ok(Vec::new());
    }
    // Clause entries in the requested order; existing references keep their spelling.
    struct Entry {
        kind: RelationKind,
        parent: String,
        written: Option<String>,
        attempt: usize,
    }
    let mut entries: Vec<Entry> = [
        (RelationKind::Extension, extends),
        (RelationKind::Implementation, implements),
    ]
    .into_iter()
    .flat_map(|(kind, list)| list.iter().map(move |p| (kind, p)))
    .filter(|(kind, p)| !stated.iter().any(|(k, s)| k == kind && s == *p))
    .map(|(kind, p)| Entry {
        kind,
        parent: p.clone(),
        written: clause_text
            .iter()
            .find(|(k, s, _)| *k == kind && s == p)
            .map(|(_, _, t)| t.clone()),
        attempt: 0,
    })
    .collect();

    // The clauses are rewritten as one region of the declaration header.
    let header_floor = [Some(d.name), d.generics, d.alias]
        .into_iter()
        .flatten()
        .chain(d.stereotypes.iter().copied())
        .map(|r| r.end)
        .max()
        .unwrap_or(d.name.end);
    let region = match (d.clauses.first(), d.clauses.last()) {
        (Some(first), Some(last)) => {
            let start = (src[..first.start as usize]
                .trim_end_matches([' ', '\t'])
                .len() as u32)
                .max(header_floor);
            Range {
                start,
                end: last.start + last.slice(src).trim_end().len() as u32,
            }
        }
        _ => {
            let at = match d.body_open {
                Some(open) => src[..open.start as usize]
                    .trim_end_matches([' ', '\t'])
                    .len() as u32,
                None => el.range.start + el.range.slice(src).trim_end().len() as u32,
            };
            Range { start: at, end: at }
        }
    };
    let shift: i64 = removals
        .iter()
        .filter(|r| r.end <= region.start)
        .map(|r| -i64::from(r.end - r.start))
        .sum();

    for _ in 0..3 {
        let mut text = String::new();
        let mut offsets = Vec::new();
        for kind in [RelationKind::Extension, RelationKind::Implementation] {
            let group: Vec<usize> = (0..entries.len())
                .filter(|&i| entries[i].kind == kind)
                .collect();
            if group.is_empty() {
                continue;
            }
            text.push_str(if kind == RelationKind::Extension {
                " extends "
            } else {
                " implements "
            });
            for (n, &i) in group.iter().enumerate() {
                if n > 0 {
                    text.push_str(", ");
                }
                let e = &entries[i];
                let name = match (&e.written, e.attempt) {
                    (Some(w), 0) => w.clone(),
                    (Some(_), a) => ref_candidates(&e.parent)[(a - 1).min(2)].clone(),
                    (None, a) => ref_candidates(&e.parent)[a.min(2)].clone(),
                };
                offsets.push((i, text.len()));
                text.push_str(&name);
            }
        }
        let mut edits = removal_edits(removals.clone());
        edits.push(TextEdit {
            start: region.start,
            end: region.end,
            insert: text,
        });
        edits.sort_by_key(|e| (e.start, e.end));
        let out = apply(src, &edits);
        let after = analyze(&out);
        let base = (i64::from(region.start) + shift) as u32;
        let mut retry = false;
        for (i, off) in offsets {
            let at = base + off as u32;
            let ok = after
                .refs
                .iter()
                .any(|r| r.range.start == at && r.target == entries[i].parent);
            if !ok {
                entries[i].attempt += 1;
                retry = true;
            }
        }
        let new_el = after.element(id);
        if !retry
            && new_el.is_some_and(|e| e.extends == extends && e.implements == implements)
            && after.elements.len() == model.elements.len()
        {
            return Ok(diff(src, &out));
        }
        if entries.iter().any(|e| e.attempt > 3) {
            break;
        }
    }
    err("could not write the supertypes so that every name resolves to the chosen class")
}

/// New content for a relation statement (`update_relation`).
#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RelationPatch {
    pub from: String,
    pub to: String,
    pub kind: RelationKind,
    pub label: Option<String>,
    pub from_card: Option<String>,
    pub to_card: Option<String>,
    /// `up`, `down`, `left`, `right`, or `None` for no layout hint.
    pub direction: Option<String>,
}

/// Replaces the direction keyword of an arrow body (`--` -> `-up-`).
fn with_direction(body: &str, direction: Option<&str>) -> String {
    let mut out = String::new();
    let mut in_style = false;
    for c in body.chars() {
        match c {
            '[' => in_style = true,
            ']' => in_style = false,
            _ => {}
        }
        if in_style || !c.is_ascii_alphabetic() || c == ']' {
            out.push(c);
        }
    }
    let Some(dir) = direction else { return out };
    let line = out.chars().next().unwrap_or('-');
    let rest = &out[line.len_utf8()..];
    let tail = if rest.is_empty() {
        line.to_string()
    } else {
        rest.to_string()
    };
    format!("{line}{dir}{tail}")
}

/// Rewrites a relation statement: endpoints, kind, label, cardinalities and direction hint.
/// The arrow keeps its length, style and head side; unchanged endpoints keep their spelling.
pub fn update_relation(
    src: &str,
    rel: &RelationRef,
    patch: &RelationPatch,
) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    let rel = crate::edit::relation(&model, rel)?;
    let index = rel.index;
    if rel.origin != Origin::Statement {
        return err(
            "this relation is declared by a clause or a note; edit the class or note instead",
        );
    }
    element(&model, &patch.from)?;
    element(&model, &patch.to)?;
    let texts = [&patch.label, &patch.from_card, &patch.to_card];
    if texts
        .iter()
        .any(|t| t.as_deref().is_some_and(|t| t.contains('\n')))
    {
        return err("labels and cardinalities are single lines");
    }
    if [&patch.from_card, &patch.to_card]
        .iter()
        .any(|t| t.as_deref().is_some_and(|t| t.contains('"')))
    {
        return err("a cardinality cannot contain `\"`");
    }
    let direction = patch.direction.as_deref().filter(|d| !d.is_empty());
    if direction.is_some_and(|d| !["up", "down", "left", "right"].contains(&d)) {
        return err("direction must be up, down, left or right");
    }
    let arrow = rewrite_arrow(&rel.arrow, patch.kind)?;
    let (lh, body, rh) = split_arrow(&arrow);
    let arrow = format!("{lh}{}{rh}", with_direction(body, direction));

    let stmt = Range {
        start: rel.range.start,
        end: rel.range.start + rel.range.slice(src).trim_end().len() as u32,
    };
    let refs: Vec<&crate::model::Ref> = model
        .refs
        .iter()
        .filter(|r| r.range.start >= stmt.start && r.range.end <= stmt.end)
        .collect();
    let written = |i: usize, target: &str, current: &str| {
        refs.get(i)
            .filter(|_| current == target)
            .map(|r| r.range.slice(src).to_string())
    };
    let mut ends = [
        (
            patch.from.clone(),
            written(0, &patch.from, &rel.from),
            0usize,
        ),
        (
            patch.to.clone(),
            written(refs.len().max(1) - 1, &patch.to, &rel.to),
            0usize,
        ),
    ];
    let card = |c: &Option<String>| {
        c.as_deref()
            .map(str::trim)
            .filter(|c| !c.is_empty())
            .map(|c| format!(" \"{c}\""))
    };
    let label = patch
        .label
        .as_deref()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|l| format!(" : {l}"));
    for _ in 0..4 {
        let name = |(id, w, attempt): &(String, Option<String>, usize)| match (w, attempt) {
            (Some(w), 0) => w.clone(),
            (Some(_), a) => ref_candidates(id)[(a - 1).min(2)].clone(),
            (None, a) => ref_candidates(id)[(*a).min(2)].clone(),
        };
        let left = name(&ends[0]);
        let text = format!(
            "{left}{} {arrow}{} {}{}",
            card(&patch.from_card).unwrap_or_default(),
            card(&patch.to_card).unwrap_or_default(),
            name(&ends[1]),
            label.clone().unwrap_or_default()
        );
        let right_at = stmt.start
            + (text.len() - name(&ends[1]).len() - label.as_ref().map_or(0, String::len)) as u32;
        let out = apply(
            src,
            &[TextEdit {
                start: stmt.start,
                end: stmt.end,
                insert: text,
            }],
        );
        let after = analyze(&out);
        let resolves = |at: u32, id: &str| {
            after
                .refs
                .iter()
                .any(|r| r.range.start == at && r.target == id)
        };
        let (ok_left, ok_right) = (
            resolves(stmt.start, &patch.from),
            resolves(right_at, &patch.to),
        );
        if ok_left && ok_right && after.elements.len() == model.elements.len() {
            let r = &after.relations[index];
            if r.kind != patch.kind {
                return err("the arrow does not express that relation kind");
            }
            return Ok(diff(src, &out));
        }
        if !ok_left {
            ends[0].2 += 1;
        }
        if !ok_right {
            ends[1].2 += 1;
        }
    }
    err("could not write the endpoints so that both names resolve to the chosen classes")
}

//! Notes: read a note as an editable spec, create one, and rewrite one, as minimal text edits.
//!
//! A note is either floating (`note "text" as N1`, or a `note as N1 … end note` block), possibly
//! linked to elements with `N1 .. X` statements, or attached to an element
//! (`note top of X : text`, or a `note top of X … end note` block). PlantUML gives attached notes
//! no alias, so they are anonymous; our model numbers anonymous notes in document order
//! (`__note1`, …), and layout lines keyed by those numbers are renumbered when an edit shifts them.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use crate::edit::{EditError, TextEdit, apply, insert_point, line_start, next_line, set_positions};
use crate::model::{ElementKind, Model, Origin, Range, analyze, join, parent_of, short_name};
use crate::refactor::{
    check_name, diff, element, ref_candidates, removal_edits, rename_element, whole_lines,
};

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError(msg.into()))
}

pub const SIDES: [&str; 4] = ["top", "bottom", "left", "right"];

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct NoteSpec {
    /// Lines separated by `\n`.
    pub text: String,
    /// Floating notes only. Left out on a new floating note, one is generated (`N1`, …).
    pub alias: Option<String>,
    pub attach: Option<Attach>,
    /// Elements linked with `alias .. X` (floating notes only).
    #[serde(default)]
    pub links: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Attach {
    pub target: String,
    /// `top`, `bottom`, `left` or `right`.
    pub side: String,
}

/// Result of a note command: the edits and the note's id afterwards.
#[derive(Serialize, Debug)]
pub struct NoteEdit {
    pub edits: Vec<TextEdit>,
    pub id: String,
}

/// Whether `id` is an attached note's generated id (`__note1`, …), not an alias of its own, which
/// may also start with `__note`.
pub(crate) fn is_anonymous(id: &str) -> bool {
    short_name(id)
        .strip_prefix("__note")
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

fn note<'m>(model: &'m Model, id: &str) -> Result<&'m crate::model::Element, EditError> {
    let el = element(model, id)?;
    if el.kind != ElementKind::Note {
        return err(format!("`{id}` is not a note"));
    }
    Ok(el)
}

/// Statement relations (not `of` attachments) between the note and other elements.
fn link_relations<'m>(model: &'m Model, id: &str) -> Vec<&'m crate::model::Relation> {
    model
        .relations
        .iter()
        .filter(|r| r.origin == Origin::Statement && (r.from == id) != (r.to == id))
        .collect()
}

fn other_end<'r>(r: &'r crate::model::Relation, id: &str) -> &'r str {
    if r.from == id { &r.to } else { &r.from }
}

/// The note as the dialog edits it.
pub fn note_spec(src: &str, id: &str) -> Result<NoteSpec, EditError> {
    let model = analyze(src);
    let el = note(&model, id)?;
    let attach = model
        .relations
        .iter()
        .find(|r| r.origin == Origin::NoteOf && r.from == id)
        .map(|r| {
            let stmt = el.range.slice(src);
            let side = stmt
                .split_whitespace()
                .nth(1)
                .map(str::to_ascii_lowercase)
                .filter(|s| SIDES.contains(&s.as_str()))
                .unwrap_or_else(|| "top".into());
            Attach {
                target: r.to.clone(),
                side,
            }
        });
    let mut links: Vec<String> = link_relations(&model, id)
        .into_iter()
        .map(|r| other_end(r, id).to_string())
        .collect();
    links.dedup();
    Ok(NoteSpec {
        text: el.text.clone().unwrap_or_default(),
        alias: (!is_anonymous(id)).then(|| el.name.clone()),
        attach,
        links,
    })
}

fn lines(text: &str) -> Vec<&str> {
    let mut v: Vec<&str> = text.lines().map(str::trim).collect();
    while v.last().is_some_and(|l| l.is_empty()) {
        v.pop();
    }
    while v.first().is_some_and(|l| l.is_empty()) {
        v.remove(0);
    }
    v
}

fn validate(model: &Model, spec: &NoteSpec, this: Option<&str>) -> Result<(), EditError> {
    let body = lines(&spec.text);
    if body.is_empty() {
        return err("a note needs some text");
    }
    if body
        .iter()
        .any(|l| l.eq_ignore_ascii_case("end note") || l.eq_ignore_ascii_case("endnote"))
    {
        return err("a note line cannot be `end note`");
    }
    if let Some(a) = &spec.alias {
        check_name(a)?;
    }
    if let Some(at) = &spec.attach {
        if spec.alias.is_some() {
            return err(
                "PlantUML gives no alias to a note attached with `of`; keep it floating to name or link it",
            );
        }
        if !SIDES.contains(&at.side.as_str()) {
            return err(format!(
                "`{}` is not a side (top, bottom, left, right)",
                at.side
            ));
        }
        let target = element(model, &at.target)?;
        if target.kind == ElementKind::Note {
            return err("a note cannot be attached to another note");
        }
    }
    if !spec.links.is_empty() && spec.attach.is_some() {
        return err("an attached note cannot also be linked; make it floating");
    }
    for l in &spec.links {
        element(model, l)?;
        if Some(l.as_str()) == this {
            return err("a note cannot be linked to itself");
        }
    }
    Ok(())
}

/// `N<k>` with the smallest k no element uses as a name.
fn fresh_alias(model: &Model) -> String {
    let used: BTreeSet<&str> = model.elements.iter().map(|e| short_name(&e.id)).collect();
    (1..)
        .map(|k| format!("N{k}"))
        .find(|a| !used.contains(a.as_str()))
        .unwrap()
}

/// The note statement (no trailing newline); lines after the first start with `indent`.
fn render(spec: &NoteSpec, alias: Option<&str>, target_ref: Option<&str>, indent: &str) -> String {
    let body = lines(&spec.text);
    let block = |head: String| {
        let mut s = head;
        for l in &body {
            s.push('\n');
            if !l.is_empty() {
                s.push_str(indent);
                s.push_str("  ");
                s.push_str(l);
            }
        }
        s.push('\n');
        s.push_str(indent);
        s.push_str("end note");
        s
    };
    match (&spec.attach, target_ref) {
        (Some(at), Some(target)) => {
            let head = format!("note {} of {target}", at.side);
            if body.len() == 1 {
                format!("{head} : {}", body[0])
            } else {
                block(head)
            }
        }
        _ => {
            let alias = alias.expect("floating notes have an alias");
            if body.len() == 1 && !body[0].contains('"') {
                format!("note \"{}\" as {alias}", body[0])
            } else {
                block(format!("note as {alias}"))
            }
        }
    }
}

fn indent_at(src: &str, at: usize) -> String {
    let ls = line_start(src, at);
    src[ls..at]
        .chars()
        .take_while(|c| c.is_whitespace())
        .collect()
}

/// The note whose statement starts at `start`.
fn note_at(model: &Model, start: usize) -> Option<&crate::model::Element> {
    model
        .elements
        .iter()
        .find(|e| e.kind == ElementKind::Note && e.range.start as usize == start)
}

/// Replaces `range` of `src` with a statement built for each candidate reference to `target`,
/// keeping the first text in which `ok` holds.
fn with_reference(
    src: &str,
    range: Range,
    target: &str,
    build: &dyn Fn(&str) -> String,
    ok: &dyn Fn(&Model) -> bool,
) -> Result<String, EditError> {
    for candidate in ref_candidates(target) {
        let edit = TextEdit {
            start: range.start,
            end: range.end,
            insert: build(&candidate),
        };
        let text = apply(src, std::slice::from_ref(&edit));
        if ok(&analyze(&text)) {
            return Ok(text);
        }
    }
    err(format!(
        "cannot refer to `{target}` from here unambiguously"
    ))
}

/// Adds `alias .. X` lines after the note statement starting at `start`, in order; a link to an
/// element declared further down goes after that declaration (PlantUML would otherwise create
/// the element early, as a class).
fn add_links(mut text: String, start: usize, links: &[String]) -> Result<String, EditError> {
    let mut after_note = None;
    for target in links {
        let model = analyze(&text);
        let el = note_at(&model, start).ok_or_else(|| EditError("lost the note".into()))?;
        let id = el.id.clone();
        if link_relations(&model, &id)
            .iter()
            .any(|r| other_end(r, &id) == target)
        {
            continue;
        }
        let later = element(&model, target)?
            .decl
            .is_some()
            .then(|| model.element(target).unwrap().range)
            .filter(|r| r.start > el.range.end);
        let (here, indent) = match later {
            Some(r) => (
                next_line(&text, r.end as usize),
                indent_at(&text, r.start as usize),
            ),
            None => (
                after_note.unwrap_or_else(|| next_line(&text, el.range.end as usize)),
                indent_at(&text, start),
            ),
        };
        let lead = if text[..here].ends_with('\n') {
            ""
        } else {
            "\n"
        };
        let count = link_relations(&model, &id).len();
        let ok = |m: &Model| {
            link_relations(m, &id)
                .iter()
                .filter(|r| other_end(r, &id) == target)
                .count()
                == 1
                && link_relations(m, &id).len() == count + 1
                && m.elements.len() == model.elements.len()
                && errors(m) == errors(&model)
        };
        let before = text.len();
        let found = ref_candidates(&id).into_iter().find_map(|note_ref| {
            with_reference(
                &text,
                Range {
                    start: here as u32,
                    end: here as u32,
                },
                target,
                &|r| format!("{lead}{indent}{note_ref} .. {r}\n"),
                &ok,
            )
            .ok()
        });
        text = found.ok_or_else(|| {
            EditError(format!("cannot link the note to `{target}` unambiguously"))
        })?;
        if later.is_none() {
            after_note = Some(here + text.len() - before);
        }
    }
    Ok(text)
}

fn errors(m: &Model) -> usize {
    m.diagnostics
        .iter()
        .filter(|d| d.severity == crate::model::Severity::Error)
        .count()
}

/// Inserts an attached note right after its target's declaration (PlantUML only attaches to an
/// element declared before), returning the text and where the statement starts.
fn insert_attached(src: &str, spec: &NoteSpec, att: &Attach) -> Result<(String, usize), EditError> {
    let model = analyze(src);
    let target = element(&model, &att.target)?;
    let (at, indent) = match &target.decl {
        Some(_) => (
            next_line(src, target.range.end as usize),
            indent_at(src, target.range.start as usize),
        ),
        None => insert_point(src, &model, target.package.as_deref())
            .or_else(|| insert_point(src, &model, None))
            .ok_or_else(|| EditError("no place for the note".into()))?,
    };
    let lead = if at > 0 && !src[..at].ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let start = at + lead.len() + indent.len();
    let text = with_reference(
        src,
        Range {
            start: at as u32,
            end: at as u32,
        },
        &att.target,
        &|r| format!("{lead}{indent}{}\n", render(spec, None, Some(r), &indent)),
        &|m| {
            m.elements.len() == model.elements.len() + 1
                && note_at(m, start).is_some_and(|n| {
                    m.relations
                        .iter()
                        .any(|r| r.origin == Origin::NoteOf && r.from == n.id && r.to == att.target)
                })
        },
    )?;
    Ok((text, start))
}

/// Creates a note: floating in `package` (`None` = root), or attached next to its target's
/// declaration; with links and an optional layout position.
pub fn add_note(
    src: &str,
    package: Option<&str>,
    spec: &NoteSpec,
    position: Option<[f64; 2]>,
) -> Result<NoteEdit, EditError> {
    let model = analyze(src);
    validate(&model, spec, None)?;
    if let Some(a) = &spec.alias
        && model.elements.iter().any(|e| short_name(&e.id) == a)
    {
        return err(format!("`{a}` is already used"));
    }
    let (text, start) = match &spec.attach {
        Some(att) => insert_attached(src, spec, att)?,
        None => {
            let (at, indent) = insert_point(src, &model, package)
                .or_else(|| insert_point(src, &model, None))
                .ok_or_else(|| EditError("no place for the note".into()))?;
            let lead = if at > 0 && !src[..at].ends_with('\n') {
                "\n"
            } else {
                ""
            };
            let alias = spec.alias.clone().unwrap_or_else(|| fresh_alias(&model));
            let stmt = render(spec, Some(&alias), None, &indent);
            let text = apply(
                src,
                &[TextEdit {
                    start: at as u32,
                    end: at as u32,
                    insert: format!("{lead}{indent}{stmt}\n"),
                }],
            );
            let new = analyze(&text);
            if new.elements.len() != model.elements.len() + 1 {
                return err(format!(
                    "could not declare the note `{alias}` unambiguously"
                ));
            }
            let start = at + lead.len() + indent.len();
            (add_links(text, start, &spec.links)?, start)
        }
    };
    let new = analyze(&text);
    let id = note_at(&new, start)
        .map(|n| n.id.clone())
        .ok_or_else(|| EditError("lost the note".into()))?;
    let mut text = renumber(&model, text, &[], Some(&id), &|_| false);
    if let Some(p) = position {
        text = apply(&text, &set_positions(&text, &[(id.clone(), p)].into()));
    }
    check(&model, &analyze(&text), &id, spec)?;
    Ok(NoteEdit {
        edits: diff(src, &text),
        id,
    })
}

/// Rewrites a note to match `spec`: its statement in place, its alias (and every reference to
/// it), and its links.
pub fn update_note(src: &str, id: &str, spec: &NoteSpec) -> Result<NoteEdit, EditError> {
    let model = analyze(src);
    let el = note(&model, id)?;
    validate(&model, spec, Some(id))?;
    let old_alias = (!is_anonymous(id)).then(|| el.name.clone());
    // Floating notes keep (or get) an alias; attached ones have none.
    let alias = match (&spec.attach, &spec.alias, &old_alias) {
        (Some(_), _, _) => None,
        (None, Some(a), _) => Some(a.clone()),
        (None, None, Some(a)) => Some(a.clone()),
        (None, None, None) => Some(fresh_alias(&model)),
    };
    if let Some(a) = &alias
        && Some(a) != old_alias.as_ref()
        && model.elements.iter().any(|e| short_name(&e.id) == a)
    {
        return err(format!("`{a}` is already used"));
    }
    // 1. Links that go away, and a check that nothing else still refers to a vanishing alias.
    let dropped: Vec<Range> = link_relations(&model, id)
        .into_iter()
        .filter(|r| !spec.links.iter().any(|l| l == other_end(r, id)))
        .map(|r| whole_lines(src, r.range))
        .collect();
    if alias.is_none() && old_alias.is_some() {
        let inside = |r: Range| dropped.iter().any(|d| d.start <= r.start && r.end <= d.end);
        if model
            .refs
            .iter()
            .any(|r| r.target == id && !inside(r.range))
        {
            return err(
                "the note is still referenced by name; remove those references before attaching it",
            );
        }
    }
    // 2. The statement itself, with its new form; dropped links removed in the same pass.
    let start = el.range.start as usize;
    let removed_before: usize = dropped
        .iter()
        .filter(|d| (d.end as usize) <= start)
        .map(|d| (d.end - d.start) as usize)
        .sum();
    let indent = indent_at(src, start);
    let text = apply(src, &removal_edits(dropped.clone()));
    let new_start = start - removed_before;
    let range = Range {
        start: new_start as u32,
        end: (el.range.end as usize - removed_before) as u32,
    };
    let after = |target: &str| {
        model
            .element(target)
            .is_none_or(|t| t.decl.is_none() || t.range.start >= el.range.start)
    };
    let (text, new_start) = match &spec.attach {
        // The target comes later: the note moves after it.
        Some(att) if after(&att.target) => {
            let without = apply(&text, &removal_edits(vec![whole_lines(&text, range)]));
            insert_attached(&without, spec, att)?
        }
        Some(att) => (
            with_reference(
                &text,
                range,
                &att.target,
                &|r| render(spec, None, Some(r), &indent),
                &|m| {
                    note_at(m, new_start).is_some_and(|n| {
                        m.relations.iter().any(|r| {
                            r.origin == Origin::NoteOf && r.from == n.id && r.to == att.target
                        })
                    })
                },
            )?,
            new_start,
        ),
        None => {
            // Keep the old alias in the statement; a new one is applied as a rename below.
            let keep = old_alias.clone().or(alias.clone());
            (
                apply(
                    &text,
                    &[TextEdit {
                        start: range.start,
                        end: range.end,
                        insert: render(spec, keep.as_deref(), None, &indent),
                    }],
                ),
                new_start,
            )
        }
    };
    let mid = analyze(&text);
    let mid_id = note_at(&mid, new_start)
        .map(|n| n.id.clone())
        .ok_or_else(|| EditError("lost the note".into()))?;
    // 3. A new alias for a named note renames it everywhere.
    let mut text = text;
    let mut new_id = mid_id.clone();
    if let (Some(a), Some(old)) = (&alias, &old_alias)
        && a != old
    {
        text = apply(&text, &rename_element(&text, &mid_id, a)?);
        new_id = join(parent_of(&mid_id).unwrap_or(""), a);
    }
    // 4. New links, then layout lines: the note's own, and shifted anonymous notes.
    let text = add_links(text, new_start, &spec.links)?;
    let text = renumber(
        &model,
        text,
        &[(id.to_string(), new_id.clone())],
        Some(&new_id),
        &|_| false,
    );
    let new = analyze(&text);
    check(&model, &new, &new_id, spec)?;
    let lost: Vec<&str> = model
        .elements
        .iter()
        .filter(|e| e.id != id && !is_anonymous(&e.id) && new.element(&e.id).is_none())
        .map(|e| e.id.as_str())
        .collect();
    if !lost.is_empty() || new.elements.len() != model.elements.len() {
        return err(format!("the edit would change other elements {lost:?}"));
    }
    Ok(NoteEdit {
        edits: diff(src, &text),
        id: new_id,
    })
}

/// The edited text holds the note `id` as `spec` describes it, with no new syntax errors.
fn check(old: &Model, model: &Model, id: &str, spec: &NoteSpec) -> Result<(), EditError> {
    if errors(model) > errors(old) {
        return err("PlantUML would reject the edited note");
    }
    let el = note(model, id)?;
    let want = lines(&spec.text).join("\n");
    if lines(el.text.as_deref().unwrap_or("")).join("\n") != want {
        return err("the note text would not read back the same");
    }
    let attached = model
        .relations
        .iter()
        .find(|r| r.origin == Origin::NoteOf && r.from == id)
        .map(|r| r.to.as_str());
    if attached != spec.attach.as_ref().map(|a| a.target.as_str()) {
        return err("the note would not be attached as asked");
    }
    let links: BTreeSet<&str> = link_relations(model, id)
        .into_iter()
        .map(|r| other_end(r, id))
        .collect();
    if links != spec.links.iter().map(String::as_str).collect() {
        return err("the note links would not come out as asked");
    }
    Ok(())
}

/// Keeps layout lines on the right anonymous notes after an edit. Anonymous notes are paired
/// in document order, except the `explicit` (old id, new id) pairs, a `fresh` new note and the
/// `removed` old ones. Lines are rewritten for the new numbering.
pub(crate) fn renumber(
    old: &Model,
    text: String,
    explicit: &[(String, String)],
    fresh: Option<&str>,
    removed: &dyn Fn(&str) -> bool,
) -> String {
    let new = analyze(&text);
    let anon = |m: &Model, skip: &dyn Fn(&str) -> bool| -> Vec<String> {
        let mut v: Vec<_> = m
            .elements
            .iter()
            .filter(|e| e.kind == ElementKind::Note && is_anonymous(&e.id) && !skip(&e.id))
            .map(|e| (e.range.start, e.id.clone()))
            .collect();
        v.sort();
        v.into_iter().map(|(_, id)| id).collect()
    };
    let old_list = anon(old, &|id| {
        removed(id) || explicit.iter().any(|(o, _)| o == id)
    });
    let new_list = anon(&new, &|id| {
        Some(id) == fresh || explicit.iter().any(|(_, n)| n == id)
    });
    let mut pairs: Vec<(String, String)> = explicit.to_vec();
    if old_list.len() == new_list.len() {
        pairs.extend(old_list.into_iter().zip(new_list));
    }
    if pairs.iter().all(|(o, n)| o == n) {
        return text;
    }
    let desired: BTreeMap<String, [f64; 2]> = pairs
        .iter()
        .filter_map(|(o, n)| Some((n.clone(), old.element(o)?.position?)))
        .collect();
    let stale: Vec<Range> = new
        .pos_lines
        .iter()
        .filter(|l| pairs.iter().any(|(o, _)| *o == l.id) && !desired.contains_key(&l.id))
        .map(|l| whole_lines(&text, l.range))
        .collect();
    let text = apply(&text, &removal_edits(stale));
    let edits = set_positions(&text, &desired);
    apply(&text, &edits)
}

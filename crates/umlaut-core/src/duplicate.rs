//! Duplicating elements: each copy is declared right after its original, and relation
//! statements between two copied elements are copied right after theirs.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;

use crate::edit::{EditError, TextEdit, apply, line_start, next_line, set_positions};
use crate::model::{Element, ElementKind, Origin, Range, analyze, join, parent_of, short_name};
use crate::refactor::{Added, Rebuilder, diff, element, last_segment, verify_adding, whole_lines};

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError(msg.into()))
}

/// Result of `duplicate_elements`: the edits and the copies' ids, in the order asked for.
#[derive(Serialize, Debug)]
pub struct Duplicate {
    pub edits: Vec<TextEdit>,
    pub ids: Vec<String>,
}

/// First name `<base>2`, `<base>3`… (`base`: `name` without trailing digits) that no element
/// anywhere has as its short name, so the copy's short name resolves wherever it is written.
fn fresh_name(name: &str, taken: &BTreeSet<String>) -> String {
    let base = match name.trim_end_matches(|c: char| c.is_ascii_digit()) {
        "" => name,
        b => b,
    };
    (2..)
        .map(|n| format!("{base}{n}"))
        .find(|n| !taken.contains(n))
        .expect("some number is free")
}

/// Copy of the statement at `r` to insert after it: its whole lines when it is alone on them,
/// else the statement alone on a new line, with the `renames` inside it applied.
fn copy_statement(src: &str, r: Range, renames: &[(Range, String)]) -> (usize, String) {
    let lines = whole_lines(src, r);
    let mut rb = Rebuilder::new(src, renames.to_vec());
    let at = if lines == r {
        let line = &src[line_start(src, r.start as usize)..];
        rb.push(&line[..line.len() - line.trim_start_matches([' ', '\t']).len()]);
        next_line(src, r.end as usize)
    } else {
        lines.end as usize
    };
    rb.copy(lines.start as usize, lines.end as usize);
    let mut text = rb.into_text();
    if !text.ends_with('\n') {
        text.push('\n');
    }
    if at > 0 && !src[..at].ends_with('\n') {
        text.insert(0, '\n');
    }
    (at, text)
}

/// Declares a copy of each element of `ids` (stereotypes, clauses and members included) right
/// after its declaration, named `<Name>2`, `<Name>3`… Relation statements between two copied
/// elements are copied too and point at the copies. `positions`, keyed by an original's id,
/// places its copy.
pub fn duplicate_elements(
    src: &str,
    ids: &[String],
    positions: &BTreeMap<String, [f64; 2]>,
) -> Result<Duplicate, EditError> {
    let model = analyze(src);
    let mut taken: BTreeSet<String> = model
        .elements
        .iter()
        .map(|e| short_name(&e.id).to_string())
        .collect();
    // Original id -> (original, copy's id, copy's last name segment).
    let mut copies: BTreeMap<&str, (&Element, String, String)> = BTreeMap::new();
    let mut order = Vec::new();
    for id in ids {
        let el = element(&model, id)?;
        let Some(decl) = &el.decl else {
            return err(format!(
                "`{id}` is not declared; declare it before duplicating it"
            ));
        };
        if el.kind == ElementKind::Note {
            return err("notes cannot be duplicated");
        }
        if copies.contains_key(id.as_str()) {
            continue;
        }
        let name = fresh_name(last_segment(src, decl.code).slice(src), &taken);
        taken.insert(name.clone());
        let new_id = join(parent_of(id).unwrap_or(""), &name);
        order.push(new_id.clone());
        copies.insert(id, (el, new_id, name));
    }

    // Every name written for a copied element (and its declared name), renamed to its copy's.
    let renames: Vec<(Range, String)> = model
        .refs
        .iter()
        .filter_map(|r| {
            let (_, _, name) = copies.get(r.target.as_str())?;
            Some((last_segment(src, r.range), name.clone()))
        })
        .chain(copies.values().filter_map(|(el, _, name)| {
            Some((last_segment(src, el.decl.as_ref()?.code), name.clone()))
        }))
        .collect();

    let copy_of = |id: &str| copies.get(id).map(|(_, new_id, _)| new_id.clone());
    let copied: Vec<_> = model
        .relations
        .iter()
        .filter(|r| {
            r.origin == Origin::Statement
                && copies.contains_key(r.from.as_str())
                && copies.contains_key(r.to.as_str())
        })
        .collect();
    let mut inserts: Vec<(usize, String)> = copies
        .values()
        .map(|(el, _, _)| el.range)
        .chain(copied.iter().map(|r| r.range))
        .map(|r| copy_statement(src, r, &renames))
        .collect();
    // Several copies after the same line go in the order they were made.
    inserts.sort_by_key(|(at, _)| *at);
    let edits: Vec<TextEdit> = inserts
        .chunk_by(|a, b| a.0 == b.0)
        .map(|group| TextEdit {
            start: group[0].0 as u32,
            end: group[0].0 as u32,
            insert: group.iter().map(|(_, t)| t.as_str()).collect(),
        })
        .collect();
    let mut text = apply(src, &edits);
    let placed: BTreeMap<String, [f64; 2]> = positions
        .iter()
        .filter_map(|(id, &p)| Some((copy_of(id)?, p)))
        .collect();
    text = apply(&text, &set_positions(&text, &placed));

    // The copies' relations: the copied statements, and the clauses inside copied declarations
    // (which name the copy of a copied supertype).
    let mut added = Added {
        elements: order.clone(),
        relations: Vec::new(),
    };
    for r in &model.relations {
        let Some(from) = copy_of(&r.from) else {
            continue;
        };
        let to = copy_of(&r.to);
        if r.origin == Origin::Clause || (r.origin == Origin::Statement && to.is_some()) {
            added
                .relations
                .push((from, to.unwrap_or_else(|| r.to.clone()), r.kind));
        }
    }
    verify_adding(&model, &text, &|id| id.to_string(), &|_| false, &added)?;
    Ok(Duplicate {
        edits: diff(src, &text),
        ids: order,
    })
}

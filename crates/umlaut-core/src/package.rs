//! Package commands: add, rename, move and delete packages.
//!
//! A package statement may declare a chain of packages (`package "a.b.c"` declares `a`, `a.b`
//! and `a.b.c`), and qualified names elsewhere may spell out any part of a package's id. Renaming
//! or moving a package rewrites exactly the name segments that denote it, re-qualifies whatever no
//! longer resolves, and verifies the result like the element refactorings do.

use std::collections::BTreeSet;

use crate::edit::{EditError, TextEdit, apply, quote_if_needed, set_positions};
use crate::model::{Model, PackageStmt, Range, analyze, join, parent_of, short_name};
use crate::parser;
use crate::refactor::{
    Rebuilder, check_name, diff, fix_refs, removal_edits, top_of, verify, whole_lines,
};
use crate::syntax::SyntaxKind::{NAME, PACKAGE};

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError(msg.into()))
}

/// `id` is `pkg` itself or something inside it.
fn within(id: &str, pkg: &str) -> bool {
    id.strip_prefix(pkg)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('.'))
}

fn depth(id: &str) -> usize {
    if id.is_empty() {
        0
    } else {
        id.split('.').count()
    }
}

/// A name as written in the source.
struct Written<'a> {
    quoted: bool,
    absolute: bool,
    name: &'a str,
}

fn written(src: &str, r: Range) -> Written<'_> {
    let text = r.slice(src);
    let quoted = text.len() >= 2 && text.starts_with('"') && text.ends_with('"');
    let inner = if quoted {
        &text[1..text.len() - 1]
    } else {
        text
    };
    match inner.strip_prefix('.') {
        Some(name) => Written {
            quoted,
            absolute: true,
            name,
        },
        None => Written {
            quoted,
            absolute: false,
            name: inner,
        },
    }
}

/// Writes `name` the way `w` was written (quotes kept).
fn spell(quoted: bool, absolute: bool, name: &str) -> String {
    let text = format!("{}{name}", if absolute { "." } else { "" });
    if quoted {
        format!("\"{text}\"")
    } else {
        quote_if_needed(&text)
    }
}

/// The scope a written name was resolved from: `target` minus the written suffix.
fn anchor<'a>(target: &'a str, name: &str) -> Option<&'a str> {
    if target == name {
        Some("")
    } else {
        target.strip_suffix(name).and_then(|t| t.strip_suffix('.'))
    }
}

/// New spelling of a name that denoted `old` and must now denote `new`, keeping the scope it
/// was written relative to. `None` when the spelling does not need to change: the scope itself
/// follows (`follows`), or the name cannot stay relative (unless `absolute` allows a leading `.`).
fn requalify(
    src: &str,
    r: Range,
    old: &str,
    new: &str,
    absolute: bool,
    follows: &dyn Fn(&str) -> bool,
) -> Option<String> {
    let w = written(src, r);
    let anc = if w.absolute {
        (w.name == old).then_some("")?
    } else {
        anchor(old, w.name)?
    };
    if !anc.is_empty() && follows(anc) {
        return None;
    }
    let name = if anc.is_empty() {
        new.to_string()
    } else if let Some(rest) = new.strip_prefix(anc).and_then(|r| r.strip_prefix('.')) {
        rest.to_string()
    } else if absolute {
        return Some(spell(w.quoted, true, new));
    } else {
        return None;
    };
    (name != w.name).then(|| spell(w.quoted, w.absolute, &name))
}

/// Statements whose written name includes the segment naming `pkg` (they create it).
fn creating<'m>(src: &str, model: &'m Model, pkg: &str) -> Vec<&'m PackageStmt> {
    model
        .package_stmts
        .iter()
        .filter(|s| {
            within(&s.id, pkg)
                && anchor(&s.id, written(src, s.name).name).is_some_and(|a| depth(a) < depth(pkg))
        })
        .collect()
}

fn pos_line_with_id(line: &str, id: &str) -> String {
    let rest = line
        .trim_start_matches('\'')
        .trim_start()
        .strip_prefix("@pos")
        .unwrap_or("")
        .trim_start();
    let coords = match rest.strip_prefix('"') {
        Some(r) => r.split_once('"').map_or("", |(_, c)| c),
        None => rest.find(char::is_whitespace).map_or("", |i| &rest[i..]),
    };
    format!("' @pos {}{coords}", quote_if_needed(id))
}

/// Replacements that make every name, declaration and layout line follow `map`. Package
/// statements for which `skip` holds are left alone.
fn renamed_occurrences(
    src: &str,
    model: &Model,
    map: &dyn Fn(&str) -> Option<String>,
    skip: &dyn Fn(&PackageStmt) -> bool,
) -> Vec<(Range, String)> {
    let mut reps = Vec::new();
    let mut add = |r: Range, old: &str, absolute: bool| {
        if let Some(new) = map(old)
            && let Some(text) = requalify(src, r, old, &new, absolute, &|a| map(a).is_some())
        {
            reps.push((r, text));
        }
    };
    for r in &model.refs {
        add(r.range, &r.target, false);
    }
    // Declarations define ids, so they must follow even when that needs an absolute name.
    for d in &model.decl_names {
        add(d.range, &d.target, true);
    }
    for s in model.package_stmts.iter().filter(|s| !skip(s)) {
        add(s.name, &s.id, false);
    }
    for l in &model.pos_lines {
        if let Some(new) = map(&l.id) {
            reps.push((l.range, pos_line_with_id(l.range.slice(src), &new)));
        }
    }
    reps
}

/// Checks elements and relations like [`verify`], and that packages follow `id_map`: those for
/// which `gone` holds must disappear, those for which `may_vanish` holds may.
fn verify_packages(
    old: &Model,
    text: &str,
    id_map: &dyn Fn(&str) -> String,
    gone: &dyn Fn(&str) -> bool,
    may_vanish: &dyn Fn(&str) -> bool,
) -> Result<Model, EditError> {
    let new = verify(old, text, id_map, &|_| false)?;
    let actual: BTreeSet<String> = new.packages.iter().map(|p| p.id.clone()).collect();
    let mut allowed = BTreeSet::new();
    let mut required = BTreeSet::new();
    for p in &old.packages {
        let id = id_map(&p.id);
        if gone(&p.id) {
            if actual.contains(&id) {
                return err(format!("`{id}` would still exist"));
            }
            continue;
        }
        if !may_vanish(&p.id) {
            required.insert(id.clone());
        }
        allowed.insert(id);
    }
    if let Some(lost) = required.difference(&actual).next() {
        return err(format!("the edit would lose package `{lost}`"));
    }
    if let Some(extra) = actual.difference(&allowed).next() {
        return err(format!("the edit would create package `{extra}`"));
    }
    Ok(new)
}

fn package_exists(model: &Model, id: &str) -> Result<(), EditError> {
    match model.package(id) {
        Some(_) => Ok(()),
        None => err(format!("unknown package `{id}`")),
    }
}

fn taken(model: &Model, id: &str) -> Result<(), EditError> {
    if model.package(id).is_some() || model.element(id).is_some() {
        return err(format!("`{id}` already exists"));
    }
    Ok(())
}

/// Declares an empty package `name` at the top of `parent` (`None` = root), optionally with a
/// layout position for its frame. Inside a package that has no block of its own the package is
/// declared at the root with its qualified name.
pub fn add_package(
    src: &str,
    parent: Option<&str>,
    name: &str,
    position: Option<[f64; 2]>,
) -> Result<Vec<TextEdit>, EditError> {
    check_name(name)?;
    let model = analyze(src);
    if let Some(p) = parent {
        package_exists(&model, p)?;
    }
    let id = join(parent.unwrap_or(""), name);
    taken(&model, &id)?;
    // Follow the file's habit of quoting package names.
    let quoted = model
        .package_stmts
        .first()
        .is_some_and(|s| s.name.slice(src).starts_with('"'));
    // At the top of the parent, so classes moved into it stay declared before their uses.
    let (at, indent, code) = match top_of(src, &model, parent) {
        Some((at, indent)) => (at, indent, name.to_string()),
        None => match top_of(src, &model, None) {
            Some((at, indent)) => (at, indent, id.clone()),
            None => return err("no place to declare the package"),
        },
    };
    let lead = if at > 0 && !src[..at].ends_with('\n') {
        "\n"
    } else {
        ""
    };
    let line = format!(
        "{lead}{indent}package {} {{\n{indent}}}\n",
        spell(quoted, false, &code)
    );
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
        text = apply(&text, &set_positions(&text, &positions));
    }
    let new = verify(&model, &text, &|x| x.to_string(), &|_| false)?;
    if new.package(&id).is_none() || new.packages.len() <= model.packages.len() {
        return err(format!("could not declare package `{id}`"));
    }
    Ok(diff(src, &text))
}

fn prefix_map<'a>(old: &'a str, new: &'a str) -> impl Fn(&str) -> Option<String> + 'a {
    move |id: &str| within(id, old).then(|| format!("{new}{}", &id[old.len()..]))
}

/// Renames a package (its last segment), everywhere it is named: package statements, qualified
/// references and declarations, and layout lines of everything inside it.
pub fn rename_package(src: &str, id: &str, new_name: &str) -> Result<Vec<TextEdit>, EditError> {
    check_name(new_name)?;
    let model = analyze(src);
    package_exists(&model, id)?;
    let new_id = join(parent_of(id).unwrap_or(""), new_name);
    if new_id == id {
        return Ok(Vec::new());
    }
    taken(&model, &new_id)?;
    let map = prefix_map(id, &new_id);
    let reps = renamed_occurrences(src, &model, &map, &|_| false);
    let mut rb = Rebuilder::new(src, reps);
    rb.copy(0, src.len());
    let id_map = |x: &str| map(x).unwrap_or_else(|| x.to_string());
    let text = fix_refs(&model, &rb, &id_map);
    verify_packages(&model, &text, &id_map, &|_| false, &|_| false)?;
    Ok(diff(src, &text))
}

/// Moves a package, with everything in it, into `target` (`None` = diagram root). The
/// statements that create it are moved to the top of the target's block, keeping only the part
/// of a dotted name from this package down (`package "a.b.c"` moving `a.b` writes `"b.c"`).
pub fn move_package(src: &str, id: &str, target: Option<&str>) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    package_exists(&model, id)?;
    if let Some(t) = target {
        package_exists(&model, t)?;
        if within(t, id) {
            return err("a package cannot move into itself");
        }
    }
    if parent_of(id) == target {
        return Ok(Vec::new());
    }
    let new_id = join(target.unwrap_or(""), short_name(id));
    taken(&model, &new_id)?;
    // Inside a target without a block, the package is written at the root, qualified.
    let (at, indent, prefix) = match target.and_then(|t| top_of(src, &model, Some(t))) {
        Some((at, indent)) => (at, indent, String::new()),
        None => {
            let (at, indent) = top_of(src, &model, None).expect("root always has a place");
            (
                at,
                indent,
                target.map(|t| format!("{t}.")).unwrap_or_default(),
            )
        }
    };
    let moved = creating(src, &model, id);
    let parent_len = parent_of(id).map_or(0, |p| p.len() + 1);
    let mut cuts = Vec::new();
    let mut reps = Vec::new();
    for s in &moved {
        let lines = whole_lines(src, s.range);
        if lines == s.range {
            return err("the package statement shares its line with other statements");
        }
        let w = written(src, s.name);
        reps.push((
            s.name,
            spell(w.quoted, false, &format!("{prefix}{}", &s.id[parent_len..])),
        ));
        cuts.push((
            lines.start as usize,
            lines.end as usize,
            s.range.start as usize,
        ));
    }
    let map = prefix_map(id, &new_id);
    let is_moved = |s: &PackageStmt| moved.iter().any(|m| m.range == s.range);
    reps.extend(renamed_occurrences(src, &model, &map, &is_moved));
    let mut rb = Rebuilder::new(src, reps);

    let blocks = |rb: &mut Rebuilder| {
        if at > 0 && !src[..at].ends_with('\n') {
            rb.push("\n");
        }
        for &(start, end, stmt) in &cuts {
            let old_indent = &src[start..stmt];
            let mut line_at = start;
            for line in src[start..end].split_inclusive('\n') {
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
        }
    };
    // Copy everything but the moved statements, inserting them at `at`.
    let mut from = 0;
    let mut inserted = false;
    for &(start, end, _) in cuts.iter().chain([&(src.len(), src.len(), 0)]) {
        if !inserted && at <= start {
            rb.copy(from, at);
            blocks(&mut rb);
            rb.copy(at, start);
            inserted = true;
        } else {
            rb.copy(from, start);
        }
        from = end;
    }

    let id_map = |x: &str| map(x).unwrap_or_else(|| x.to_string());
    let text = fix_refs(&model, &rb, &id_map);
    // Packages only spelled out in front of this one (`a` in `package "a.b"`) may disappear.
    let ancestor = |p: &str| p != id && within(id, p);
    verify_packages(&model, &text, &id_map, &|_| false, &ancestor)?;
    Ok(diff(src, &text))
}

/// Deletes a package that holds no classes (only, possibly, empty subpackages), with its layout
/// line.
pub fn delete_package(src: &str, id: &str) -> Result<Vec<TextEdit>, EditError> {
    let model = analyze(src);
    package_exists(&model, id)?;
    let inside = model.elements.iter().filter(|e| within(&e.id, id)).count();
    if inside > 0 {
        return err(format!(
            "`{}` is not empty ({inside} element{}); move or delete its contents first",
            short_name(id),
            if inside == 1 { "" } else { "s" }
        ));
    }
    let root = parser::parse(src).syntax();
    let mut ranges = Vec::new();
    for s in creating(src, &model, id) {
        let node = root
            .descendants()
            .find(|n| n.kind() == PACKAGE && Range::from(n.text_range()) == s.range);
        // Only nested packages, comments and blank lines may go with it.
        let busy =
            node.is_some_and(|n| n.descendants().any(|d| !matches!(d.kind(), PACKAGE | NAME)));
        if busy {
            return err(format!(
                "`{}` still contains statements; remove them first",
                short_name(id)
            ));
        }
        ranges.push(whole_lines(src, s.range));
    }
    ranges.extend(
        model
            .pos_lines
            .iter()
            .filter(|l| within(&l.id, id))
            .map(|l| whole_lines(src, l.range)),
    );
    let text = apply(src, &removal_edits(ranges));
    let ancestor = |p: &str| p != id && within(id, p);
    verify_packages(
        &model,
        &text,
        &|x| x.to_string(),
        &|p| within(p, id),
        &ancestor,
    )?;
    Ok(diff(src, &text))
}

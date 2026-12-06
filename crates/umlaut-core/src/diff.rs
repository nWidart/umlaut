//! What changed between two texts, as the diagrams they describe: the semantic diff a version
//! comparison draws. Comments, blank lines, formatting and (in a class diagram) statement order
//! are not changes.
//!
//! Every changed thing is an [`Entry`]: its status, how the before model and the after model
//! address it, and for a changed thing the fields that differ. A canvas draws the union of both
//! models from these.

use std::collections::{HashMap, HashSet};

use serde::Serialize;

use crate::diagram::DiagramKind;
use crate::model::{Element, ElementKind, Member, Model, Origin, Relation, analyze, short_name};
use crate::sequence::{
    self, End, Item, Message, Participant, ParticipantKind, Section, SequenceModel, Side,
};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Unchanged,
    Added,
    Removed,
    Changed,
    /// Only its saved position (`' @pos`) changed.
    Moved,
}

/// How many things have each status.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Summary {
    pub added: usize,
    pub removed: usize,
    pub changed: usize,
    pub moved: usize,
}

impl Summary {
    fn count(&mut self, status: Status) {
        match status {
            Status::Unchanged => {}
            Status::Added => self.added += 1,
            Status::Removed => self.removed += 1,
            Status::Changed => self.changed += 1,
            Status::Moved => self.moved += 1,
        }
    }
}

/// One field of a changed thing: its value on each side, `None` where it has none.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Change {
    pub field: &'static str,
    pub before: Option<String>,
    pub after: Option<String>,
}

/// One thing of the diagram. `before` and `after` find it in each model, by what that model
/// addresses it with (`R`: an id, or an index into the list that holds it); `None` on the side
/// that does not have it.
#[derive(Serialize, Clone, Debug)]
pub struct Entry<R> {
    pub status: Status,
    pub before: Option<R>,
    pub after: Option<R>,
    pub changes: Vec<Change>,
}

impl<R> Entry<R> {
    fn new(before: Option<R>, after: Option<R>, changes: Vec<Change>) -> Self {
        let status = match (&before, &after) {
            (Some(_), None) => Status::Removed,
            (None, _) => Status::Added,
            _ if changes.is_empty() => Status::Unchanged,
            _ => Status::Changed,
        };
        Entry {
            status,
            before,
            after,
            changes,
        }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(tag = "diagram", rename_all = "snake_case")]
pub enum Diff {
    Class(ClassDiff),
    Sequence(SequenceDiff),
    /// The two texts are diagrams of different types: nothing in them compares.
    KindChanged {
        summary: Summary,
        before: DiagramKind,
        after: DiagramKind,
    },
}

impl Diff {
    pub fn summary(&self) -> Summary {
        match self {
            Diff::Class(d) => d.summary,
            Diff::Sequence(d) => d.summary,
            Diff::KindChanged { summary, .. } => *summary,
        }
    }
}

/// Only what differs: an element, package or relation that is the same on both sides is left
/// out.
#[derive(Serialize, Clone, Debug)]
pub struct ClassDiff {
    pub summary: Summary,
    /// By element id.
    pub elements: Vec<ElementDiff>,
    /// By package id; a package is added, removed or moved.
    pub packages: Vec<Entry<String>>,
    /// By index into `Model::relations`.
    pub relations: Vec<RelationDiff>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ElementDiff {
    #[serde(flatten)]
    pub entry: Entry<String>,
    pub kind: ElementKind,
    /// The name it is shown with; the first line of a note.
    pub name: String,
    /// Every member of both sides in one order, by index into `Element::members`; empty when the
    /// members are the same.
    pub members: Vec<MemberDiff>,
}

#[derive(Serialize, Clone, Debug)]
pub struct MemberDiff {
    #[serde(flatten)]
    pub entry: Entry<usize>,
    pub text: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct RelationDiff {
    #[serde(flatten)]
    pub entry: Entry<usize>,
    /// The relation in short: `Crate implements Shipment`, `Order *-- Line : holds`.
    pub text: String,
}

#[derive(Serialize, Clone, Debug)]
pub struct SequenceDiff {
    pub summary: Summary,
    /// Every participant of both sides in one display order, by id.
    pub participants: Vec<ParticipantDiff>,
    /// The body of both sides as one tree.
    pub rows: Vec<RowDiff>,
}

#[derive(Serialize, Clone, Debug)]
pub struct ParticipantDiff {
    #[serde(flatten)]
    pub entry: Entry<String>,
    pub kind: ParticipantKind,
    /// Its label.
    pub name: String,
}

/// One statement of the body, by index into the items of its section (of the body, at the top).
#[derive(Serialize, Clone, Debug)]
pub struct RowDiff {
    #[serde(flatten)]
    pub entry: Entry<usize>,
    /// The item's type, as the model names it.
    #[serde(rename = "type")]
    pub kind: &'static str,
    /// The statement in short: its first line.
    pub text: String,
    /// A group's sections.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub sections: Vec<SectionDiff>,
}

/// One section of a group, by index into `Group::sections`. The first has the status of its
/// group, which carries its label.
#[derive(Serialize, Clone, Debug)]
pub struct SectionDiff {
    #[serde(flatten)]
    pub entry: Entry<usize>,
    /// Its head line: `alt paid`, `else declined`.
    pub text: String,
    pub rows: Vec<RowDiff>,
}

/// What changed from `before` to `after`. A text that does not decide its diagram type (an empty
/// one) is read as the type of the other.
pub fn diff(before: &str, after: &str) -> Diff {
    let (b, a) = (
        sequence::parser::parse(before),
        sequence::parser::parse(after),
    );
    match (b.kind, a.kind) {
        (Some(before), Some(after)) if before != after => Diff::KindChanged {
            summary: Summary {
                changed: 1,
                ..Summary::default()
            },
            before,
            after,
        },
        (Some(DiagramKind::Sequence), _) | (_, Some(DiagramKind::Sequence)) => {
            Diff::Sequence(sequence_diff(
                before,
                &sequence::model::build(before, &b),
                after,
                &sequence::model::build(after, &a),
            ))
        }
        _ => Diff::Class(class_diff(&analyze(before), &analyze(after))),
    }
}

/// The name a value has in the models' JSON (`abstract_class`).
fn json_name<T: Serialize>(value: T) -> String {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(s)) => s,
        _ => String::new(),
    }
}

#[derive(Default)]
struct Changes(Vec<Change>);

impl Changes {
    fn field(&mut self, field: &'static str, before: Option<&str>, after: Option<&str>) {
        if before != after {
            self.0.push(Change {
                field,
                before: before.map(str::to_string),
                after: after.map(str::to_string),
            });
        }
    }
}

/// A thing that is not where the order of the others puts it: its place on each side, from 1.
/// The places can be equal, when what moved is what is around it.
fn order_change(before: usize, after: usize) -> Change {
    Change {
        field: "order",
        before: Some((before + 1).to_string()),
        after: Some((after + 1).to_string()),
    }
}

/// `list` as one value; `None` when empty.
fn joined(list: &[String]) -> Option<String> {
    (!list.is_empty()).then(|| list.join(", "))
}

fn first_line(text: &str) -> &str {
    text.trim().lines().next().unwrap_or("").trim_end()
}

/// The longest common subsequence of `a` and `b` as one merged order: a pair of indexes where
/// they agree, one index where only `a` (first) or only `b` has an item. Equal items pair first
/// to first.
fn align<T: PartialEq>(a: &[T], b: &[T]) -> Vec<(Option<usize>, Option<usize>)> {
    // Most of two versions is the same: only the middle needs the table.
    let head = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let (a_mid, b_mid) = (&a[head..], &b[head..]);
    let tail = a_mid
        .iter()
        .rev()
        .zip(b_mid.iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    let (a_mid, b_mid) = (&a_mid[..a_mid.len() - tail], &b_mid[..b_mid.len() - tail]);
    let (n, m) = (a_mid.len(), b_mid.len());
    // len[at(i, j)]: the length of the longest common subsequence of a_mid[i..] and b_mid[j..].
    let at = |i: usize, j: usize| i * (m + 1) + j;
    let mut len = vec![0u32; (n + 1) * (m + 1)];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            len[at(i, j)] = if a_mid[i] == b_mid[j] {
                len[at(i + 1, j + 1)] + 1
            } else {
                len[at(i + 1, j)].max(len[at(i, j + 1)])
            };
        }
    }
    let mut out: Vec<_> = (0..head).map(|i| (Some(i), Some(i))).collect();
    let (mut i, mut j) = (0, 0);
    while i < n || j < m {
        if i < n && j < m && a_mid[i] == b_mid[j] {
            out.push((Some(head + i), Some(head + j)));
            (i, j) = (i + 1, j + 1);
        } else if j == m || (i < n && len[at(i + 1, j)] >= len[at(i, j + 1)]) {
            out.push((Some(head + i), None));
            i += 1;
        } else {
            out.push((None, Some(head + j)));
            j += 1;
        }
    }
    out.extend((0..tail).map(|k| (Some(head + n + k), Some(head + m + k))));
    out
}

// Class diagrams

fn class_diff(b: &Model, a: &Model) -> ClassDiff {
    let mut summary = Summary::default();
    let pairs = match_elements(b, a);
    let elements: Vec<ElementDiff> = pairs
        .iter()
        .filter_map(|&(before, after)| element_diff(before, after))
        .collect();
    let mut packages = Vec::new();
    for p in &a.packages {
        match b.package(&p.id) {
            None => packages.push(Entry::new(None, Some(p.id.clone()), Vec::new())),
            Some(q) if moved(q.position, p.position) => packages.push(Entry {
                status: Status::Moved,
                ..Entry::new(Some(q.id.clone()), Some(p.id.clone()), Vec::new())
            }),
            Some(_) => {}
        }
    }
    let gone = b.packages.iter().filter(|q| a.package(&q.id).is_none());
    packages.extend(gone.map(|q| Entry::new(Some(q.id.clone()), None, Vec::new())));
    let renames: HashMap<&str, &str> = pairs
        .iter()
        .filter_map(|&(before, after)| Some((before?.id.as_str(), after?.id.as_str())))
        .collect();
    let relations = relation_diffs(b, a, &renames);

    let statuses = elements.iter().map(|e| e.entry.status);
    let statuses = statuses.chain(packages.iter().map(|p| p.status));
    let statuses = statuses.chain(relations.iter().map(|r| r.entry.status));
    statuses.for_each(|s| summary.count(s));
    ClassDiff {
        summary,
        elements,
        packages,
        relations,
    }
}

/// A saved position changed. An element without a saved position on one side is laid out
/// automatically there: that is not a move.
fn moved(before: Option<[f64; 2]>, after: Option<[f64; 2]>) -> bool {
    matches!((before, after), (Some(b), Some(a)) if b != a)
}

/// Whether `b`, which only the before text has, and `a`, which only the after text has, are one
/// element that was renamed or moved to another package. The rule, tuned on the fixtures: they
/// have the same kind, and
/// - the same saved position (`' @pos`), or
/// - more than half of their member lines (a note's text lines) in common, counted on the side
///   that has more, or
/// - the same short name, with at least half of those lines in common (two bare `class Order`
///   in different packages are one element).
///
/// `match_elements` pairs two elements only when each is the other's only candidate. Anything
/// weaker is reported as one element removed and one added.
fn same_element(b: &Element, a: &Element) -> bool {
    if b.kind != a.kind {
        return false;
    }
    if b.position.is_some() && b.position == a.position {
        return true;
    }
    let (b_lines, a_lines) = (evidence(b), evidence(a));
    let larger = b_lines.len().max(a_lines.len());
    let mut left: HashMap<&str, usize> = HashMap::new();
    for line in b_lines {
        *left.entry(line).or_default() += 1;
    }
    let mut shared = 0;
    for line in a_lines {
        if let Some(n) = left.get_mut(line).filter(|n| **n > 0) {
            *n -= 1;
            shared += 1;
        }
    }
    if short_name(&b.id) == short_name(&a.id) {
        shared * 2 >= larger
    } else {
        shared * 2 > larger
    }
}

fn evidence(e: &Element) -> Vec<&str> {
    let members = e.members.iter().map(|m| m.text.as_str());
    members
        .chain(e.text.iter().flat_map(|t| t.lines()))
        .collect()
}

/// Every element of both sides: the after text's in its order, each with the before element it
/// is, then those only the before text has.
fn match_elements<'m>(
    b: &'m Model,
    a: &'m Model,
) -> Vec<(Option<&'m Element>, Option<&'m Element>)> {
    // The before element each after element (by id) is.
    let mut found: HashMap<&str, &Element> = HashMap::new();

    let named = |m: &'m Model| m.elements.iter().filter(|e| !e.anonymous);
    let ids = |m: &'m Model| named(m).map(|e| e.id.as_str()).collect::<HashSet<_>>();
    let (b_ids, a_ids) = (ids(b), ids(a));
    let (mut only_b, mut only_a) = (Vec::new(), Vec::new());
    for x in named(b) {
        match a_ids.contains(x.id.as_str()) {
            true => _ = found.insert(&x.id, x),
            false => only_b.push(x),
        }
    }
    only_a.extend(named(a).filter(|y| !b_ids.contains(y.id.as_str())));
    for &x in &only_b {
        let mut candidates = only_a.iter().filter(|y| same_element(x, y));
        if let (Some(&y), None) = (candidates.next(), candidates.next())
            && only_b.iter().filter(|o| same_element(o, y)).count() == 1
        {
            found.insert(&y.id, x);
        }
    }

    // An attached note has a generated id that counts the notes above it: it is the note on the
    // same element with the same text, else the next one on that element (its text changed).
    let attached = |m: &'m Model, renames: &HashMap<&str, &'m str>| {
        let notes = m.elements.iter().filter(|e| e.anonymous);
        let target = |e: &Element| {
            let link = m
                .relations
                .iter()
                .find(|r| r.origin == Origin::NoteOf && r.from == e.id)?;
            Some(renames.get(link.to.as_str()).copied().unwrap_or(&link.to))
        };
        notes.map(|e| (e, target(e))).collect::<Vec<_>>()
    };
    let renames: HashMap<&str, &str> = found.iter().map(|(&y, x)| (x.id.as_str(), y)).collect();
    let (b_notes, a_notes) = (attached(b, &renames), attached(a, &HashMap::new()));
    let mut b_used = vec![false; b_notes.len()];
    let mut a_used = vec![false; a_notes.len()];
    for same_text in [true, false] {
        for (&(x, on), x_used) in b_notes.iter().zip(&mut b_used) {
            let free = a_notes
                .iter()
                .zip(&mut a_used)
                .find(|&(&(y, y_on), ref used)| {
                    !**used && !*x_used && y_on == on && (!same_text || y.text == x.text)
                });
            if let Some((&(y, _), used)) = free {
                (*used, *x_used) = (true, true);
                found.insert(&y.id, x);
            }
        }
    }

    let taken: HashSet<&str> = found.values().map(|x| x.id.as_str()).collect();
    let after = a.elements.iter();
    let after = after.map(|y| (found.get(y.id.as_str()).copied(), Some(y)));
    let before = b.elements.iter();
    let before = before.filter(|x| !taken.contains(x.id.as_str()));
    after.chain(before.map(|x| (Some(x), None))).collect()
}

/// `None` when the element is the same on both sides.
fn element_diff(b: Option<&Element>, a: Option<&Element>) -> Option<ElementDiff> {
    let shown = a.or(b)?;
    let mut changes = Changes::default();
    let mut members = Vec::new();
    let mut only_moved = false;
    if let (Some(b), Some(a)) = (b, a) {
        if !a.anonymous {
            changes.field("name", Some(&b.name), Some(&a.name));
        }
        changes.field("kind", Some(&json_name(b.kind)), Some(&json_name(a.kind)));
        changes.field("package", b.package.as_deref(), a.package.as_deref());
        changes.field("generics", b.generics.as_deref(), a.generics.as_deref());
        changes.field(
            "stereotypes",
            joined(&b.stereotypes).as_deref(),
            joined(&a.stereotypes).as_deref(),
        );
        changes.field("text", b.text.as_deref(), a.text.as_deref());
        members = member_diffs(&b.members, &a.members);
        only_moved = moved(b.position, a.position);
    }
    let id = |e: &Element| e.id.clone();
    let mut entry = Entry::new(b.map(id), a.map(id), changes.0);
    if entry.status == Status::Unchanged {
        entry.status = match (members.is_empty(), only_moved) {
            (false, _) => Status::Changed,
            (true, true) => Status::Moved,
            (true, false) => return None,
        };
    }
    let name = match &shown.text {
        Some(text) => first_line(text),
        None => &shown.name,
    };
    Some(ElementDiff {
        entry,
        kind: shown.kind,
        name: name.to_string(),
        members,
    })
}

/// The name a member line declares: the word before its parameters or its type, without the
/// visibility. Empty for a separator.
fn member_name(text: &str) -> &str {
    let head = text.split(['(', ':']).next().unwrap_or(text);
    let word = head.split_whitespace().last().unwrap_or("");
    let name = word.trim_start_matches(['+', '-', '#', '~']);
    match name.starts_with(|c: char| c.is_alphanumeric() || c == '_') {
        true => name,
        false => "",
    }
}

/// The members of both sides in one order; empty when they are the same. A removed and an added
/// member of the same name are one changed member, where the added one is: its text changed,
/// or (same text) its place did.
fn member_diffs(b: &[Member], a: &[Member]) -> Vec<MemberDiff> {
    let texts = |ms: &'_ [Member]| ms.iter().map(|m| m.text.clone()).collect::<Vec<_>>();
    let (b, a) = (texts(b), texts(a));
    if b == a {
        return Vec::new();
    }
    let ops = align(&b, &a);
    // The removed member each added member (by index) replaces.
    let mut replaces: HashMap<usize, usize> = HashMap::new();
    let mut replaced: HashSet<usize> = HashSet::new();
    for &(_, added) in ops.iter().filter(|op| op.0.is_none()) {
        let j = added.expect("an op has one side at least");
        let name = member_name(&a[j]);
        let removed = ops.iter().filter(|op| op.1.is_none()).filter_map(|op| op.0);
        let same = removed
            .filter(|i| !replaced.contains(i))
            .find(|&i| !name.is_empty() && member_name(&b[i]) == name);
        if let Some(i) = same {
            replaces.insert(j, i);
            replaced.insert(i);
        }
    }
    let mut out = Vec::new();
    for (i, j) in ops {
        let mut changes = Changes::default();
        let i = match (i, j) {
            (Some(i), None) if replaced.contains(&i) => continue,
            (None, Some(j)) => replaces.get(&j).copied(),
            _ => i,
        };
        if let (Some(i), Some(j)) = (i, j) {
            changes.field("text", Some(&b[i]), Some(&a[j]));
            if changes.0.is_empty() && replaces.contains_key(&j) {
                changes.0.push(order_change(i, j));
            }
        }
        let text = j.map(|j| &a[j]).or(i.map(|i| &b[i])).cloned();
        out.push(MemberDiff {
            entry: Entry::new(i, j, changes.0),
            text: text.unwrap_or_default(),
        });
    }
    out
}

/// A relation whichever way it is written: its ends in id order (the before text's as the after
/// text names them), and what it is between them.
struct Link<'m> {
    relation: &'m Relation,
    ends: (&'m str, &'m str),
    /// The ends are swapped: the relation is written from the second to the first.
    swapped: bool,
}

impl<'m> Link<'m> {
    fn new(relation: &'m Relation, renames: &HashMap<&str, &'m str>) -> Self {
        let id = |id: &'m str| renames.get(id).copied().unwrap_or(id);
        let (from, to) = (id(&relation.from), id(&relation.to));
        let swapped = from > to;
        Link {
            relation,
            ends: if swapped { (to, from) } else { (from, to) },
            swapped,
        }
    }

    /// The cardinality at each of `ends`.
    fn cards(&self) -> (Option<&'m str>, Option<&'m str>) {
        let r = self.relation;
        let (from, to) = (r.from_card.as_deref(), r.to_card.as_deref());
        if self.swapped { (to, from) } else { (from, to) }
    }

    /// Everything a relation says but its ends. Arrow length and direction hints are layout.
    fn meaning(&self) -> impl PartialEq + use<'m> {
        let r = self.relation;
        let heads = match self.swapped {
            true => (r.right_head, r.left_head),
            false => (r.left_head, r.right_head),
        };
        (r.kind, heads, r.dashed, r.label.as_deref(), self.cards())
    }

    fn text(&self) -> String {
        let r = self.relation;
        let label = r.label.iter().map(|l| format!(" : {l}"));
        let (from, to) = (short_name(&r.from), short_name(&r.to));
        format!("{from} {} {to}{}", r.arrow, label.collect::<String>())
    }
}

fn links<'m>(m: &'m Model, renames: &HashMap<&str, &'m str>) -> Vec<Link<'m>> {
    let drawn = m.relations.iter();
    let drawn = drawn.filter(|r| !r.hidden && r.origin != Origin::NoteOf);
    drawn.map(|r| Link::new(r, renames)).collect()
}

/// Relations match by their ends, the before text's mapped through the renames: first those that
/// are the same, then, between the same ends, one that changed. `hidden` relations are layout;
/// the link of an attached note is part of its note.
fn relation_diffs<'m>(
    b: &'m Model,
    a: &'m Model,
    renames: &HashMap<&str, &'m str>,
) -> Vec<RelationDiff> {
    let (b, a) = (links(b, renames), links(a, &HashMap::new()));
    let mut b_used = vec![false; b.len()];
    let mut a_pair: Vec<Option<usize>> = vec![None; a.len()];
    for same in [true, false] {
        for (y, pair) in a.iter().zip(&mut a_pair).filter(|(_, pair)| pair.is_none()) {
            let free = b.iter().enumerate().find(|&(k, x)| {
                !b_used[k] && x.ends == y.ends && (!same || x.meaning() == y.meaning())
            });
            if let Some((k, _)) = free {
                b_used[k] = true;
                *pair = Some(k);
            }
        }
    }
    let mut out = Vec::new();
    for (y, pair) in a.iter().zip(a_pair) {
        let x = pair.map(|k| &b[k]);
        let mut changes = Changes::default();
        if let Some(x) = x.filter(|x| x.meaning() != y.meaning()) {
            let (xr, yr) = (x.relation, y.relation);
            changes.field("kind", Some(&json_name(xr.kind)), Some(&json_name(yr.kind)));
            changes.field("label", xr.label.as_deref(), yr.label.as_deref());
            // As the after text writes its ends.
            let written = |cards: (Option<&'m str>, Option<&'m str>)| match y.swapped {
                true => (cards.1, cards.0),
                false => cards,
            };
            let (x_cards, y_cards) = (written(x.cards()), written(y.cards()));
            changes.field("fromCard", x_cards.0, y_cards.0);
            changes.field("toCard", x_cards.1, y_cards.1);
            if changes.0.is_empty() {
                // The same kind the other way round, or other arrowheads of one kind.
                changes.field("arrow", Some(&x.text()), Some(&y.text()));
            }
        }
        let entry = Entry::new(
            x.map(|x| x.relation.index),
            Some(y.relation.index),
            changes.0,
        );
        if entry.status != Status::Unchanged {
            out.push(RelationDiff {
                entry,
                text: y.text(),
            });
        }
    }
    let gone = b.iter().zip(b_used).filter(|(_, used)| !used);
    out.extend(gone.map(|(x, _)| RelationDiff {
        entry: Entry::new(Some(x.relation.index), None, Vec::new()),
        text: x.text(),
    }));
    out
}

// Sequence diagrams

fn sequence_diff(before: &str, b: &SequenceModel, after: &str, a: &SequenceModel) -> SequenceDiff {
    let (participants, renames) = participant_diffs(b, a);
    let mut summary = Summary::default();
    participants
        .iter()
        .for_each(|p| summary.count(p.entry.status));
    let mut body = Body {
        before,
        after,
        renames,
        summary,
    };
    let rows = body.rows(&b.items, &a.items);
    SequenceDiff {
        summary: body.summary,
        participants,
        rows,
    }
}

/// The participants of both sides in one display order, and the before ids that changed, with
/// the id each has in the after text. Participants match by id; one whose alias changed keeps
/// its label, when no other unmatched participant has that label. A participant that is not
/// where the order of the others puts it has a changed `order`.
fn participant_diffs<'m>(
    b: &'m SequenceModel,
    a: &'m SequenceModel,
) -> (Vec<ParticipantDiff>, HashMap<&'m str, &'m str>) {
    let only = |m: &'m SequenceModel, other: &SequenceModel| {
        let all = m.participants.iter();
        all.filter(|p| other.participant(&p.id).is_none())
            .collect::<Vec<_>>()
    };
    let (only_b, only_a) = (only(b, a), only(a, b));
    let mut renames = HashMap::new();
    for x in &only_b {
        let labelled = |ps: &[&'m Participant]| {
            let mut same = ps.iter().filter(|p| p.label == x.label);
            same.next().copied().filter(|_| same.next().is_none())
        };
        if let (Some(_), Some(y)) = (labelled(&only_b), labelled(&only_a)) {
            renames.insert(x.id.as_str(), y.id.as_str());
        }
    }

    let now = |p: &'m Participant| renames.get(p.id.as_str()).copied().unwrap_or(&p.id);
    let b_ids: Vec<&str> = b.participants.iter().map(now).collect();
    let a_ids: Vec<&str> = a.participants.iter().map(|p| p.id.as_str()).collect();
    let place = |ids: &[&'m str]| -> HashMap<&str, usize> {
        ids.iter().enumerate().map(|(k, &id)| (id, k)).collect()
    };
    let (b_place, a_place) = (place(&b_ids), place(&a_ids));
    let mut out = Vec::new();
    for (i, j) in align(&b_ids, &a_ids) {
        // Out of order: reported once, where it is now.
        let reordered = i.is_none() && j.is_some_and(|j| b_place.contains_key(a_ids[j]));
        let i = match (i, j) {
            (Some(i), None) if a_place.contains_key(b_ids[i]) => continue,
            (None, Some(j)) => b_place.get(a_ids[j]).copied(),
            _ => i,
        };
        let (x, y) = (i.map(|i| &b.participants[i]), j.map(|j| &a.participants[j]));
        let mut changes = Changes::default();
        if let (Some(x), Some(y)) = (x, y) {
            let boxed = |m: &SequenceModel, p: &Participant| {
                let held = p.in_box.and_then(|k| m.boxes.get(k));
                held.map(|b| b.title.clone().unwrap_or_default())
            };
            changes.field("id", Some(&x.id), Some(&y.id));
            changes.field("label", Some(&x.label), Some(&y.label));
            changes.field("kind", Some(&json_name(x.kind)), Some(&json_name(y.kind)));
            changes.field("color", x.color.as_deref(), y.color.as_deref());
            changes.field(
                "stereotypes",
                joined(&x.stereotypes).as_deref(),
                joined(&y.stereotypes).as_deref(),
            );
            changes.field("box", boxed(b, x).as_deref(), boxed(a, y).as_deref());
            if let (true, Some(i), Some(j)) = (reordered, i, j) {
                changes.0.push(order_change(i, j));
            }
        }
        let shown = y.or(x).expect("an op has one side at least");
        let id = |p: &Participant| p.id.clone();
        out.push(ParticipantDiff {
            entry: Entry::new(x.map(id), y.map(id), changes.0),
            kind: shown.kind,
            name: shown.label.clone(),
        });
    }
    (out, renames)
}

/// What a row means, for matching: `number` (one inserted message renumbers those below) and
/// `key` (per parse) take no part.
struct Meaning {
    /// Equal for two rows that are the same statement. A group's is its head line only: its
    /// sections are compared row by row.
    same: String,
    /// What the row is between or on: a message's ends, a note's place, a group's kind.
    ends: Option<String>,
    label: Option<String>,
}

fn meaning(item: &Item, renames: &HashMap<&str, &str>) -> Meaning {
    let id = |id: &str| renames.get(id).copied().unwrap_or(id).to_string();
    let ids = |list: &[String]| list.iter().map(|i| id(i)).collect::<Vec<_>>().join(",");
    let (ends, label, rest) = match item {
        Item::Message(m) => {
            let end = |e: &End| match e {
                End::Participant { id: p } => id(p),
                End::Edge { edge, short } => format!("[{edge:?}{short}"),
            };
            let notes: Vec<&str> = m.notes.iter().map(|n| n.text.as_str()).collect();
            let rest = format!(
                "{:?}{:?}{}{}{}{:?}{}{notes:?}",
                m.head,
                m.tail,
                m.head_circle,
                m.tail_circle,
                m.dashed,
                m.color,
                lifecycle(m).unwrap_or_default(),
            );
            let ends = format!("{}>{}", end(&m.from), end(&m.to));
            (Some(ends), m.label.clone(), rest)
        }
        Item::Note(n) => (
            Some(format!("{:?} {}", n.placement, ids(&n.over))),
            Some(n.text.clone()),
            format!("{:?}{:?}{}", n.shape, n.color, n.aligned),
        ),
        Item::Group(g) => (
            Some(format!("{:?}", g.kind)),
            g.sections.first().and_then(|s| s.label.clone()),
            String::new(),
        ),
        Item::Divider { label, .. } | Item::Delay { label, .. } => {
            (None, label.clone(), String::new())
        }
        Item::Space { px, .. } => (None, px.map(|px| px.to_string()), String::new()),
        Item::Ref { over, text, .. } => (Some(ids(over)), Some(text.clone()), String::new()),
        Item::Lifecycle { op, id: p, .. } => (Some(id(p)), Some(json_name(op)), String::new()),
        Item::Raw { text, .. } => (None, Some(text.clone()), String::new()),
    };
    Meaning {
        same: format!("{}|{ends:?}|{label:?}|{rest}", item.kind()),
        ends,
        label,
    }
}

/// What a message does to its ends' lifelines, as the text writes it: `++ --`.
fn lifecycle(m: &Message) -> Option<String> {
    let marks = [
        (m.activate, "++"),
        (m.deactivate, "--"),
        (m.create, "**"),
        (m.destroy, "!!"),
    ];
    let on: Vec<&str> = marks.iter().filter(|(on, _)| *on).map(|m| m.1).collect();
    (!on.is_empty()).then(|| on.join(" "))
}

/// A message's end as the text writes it.
fn end_text(end: &End) -> &str {
    match end {
        End::Participant { id } => id,
        End::Edge { short: true, .. } => "?",
        End::Edge {
            edge: Side::Left, ..
        } => "[",
        End::Edge { .. } => "]",
    }
}

struct Body<'m> {
    before: &'m str,
    after: &'m str,
    /// Before ids of the participants whose id changed, with their after id.
    renames: HashMap<&'m str, &'m str>,
    summary: Summary,
}

/// One side of a row: its index, its item, what it means and the text it is in.
type Row<'r> = (usize, &'r Item, &'r Meaning, &'r str);

impl Body<'_> {
    /// The rows of both sides in one order: the longest common subsequence of what they mean is
    /// unchanged; between two unchanged rows, a removed and an added row of the same type that
    /// share their ends or their label are one changed row, as long as the pairs keep both
    /// orders.
    fn rows(&mut self, b: &[Item], a: &[Item]) -> Vec<RowDiff> {
        let meanings = |items: &[Item], renames| -> Vec<Meaning> {
            items.iter().map(|i| meaning(i, renames)).collect()
        };
        let (mb, ma) = (meanings(b, &self.renames), meanings(a, &HashMap::new()));
        let same = |ms: &[Meaning]| ms.iter().map(|m| m.same.clone()).collect::<Vec<_>>();
        let ops = align(&same(&mb), &same(&ma));
        let (before, after) = (self.before, self.after);
        let old = |i: usize| -> Row { (i, &b[i], &mb[i], before) };
        let new = |j: usize| -> Row { (j, &a[j], &ma[j], after) };

        let mut out = Vec::new();
        let mut at = 0;
        while at < ops.len() {
            if let (Some(i), Some(j)) = ops[at] {
                out.push(self.row(Some(old(i)), Some(new(j))));
                at += 1;
                continue;
            }
            let run = ops[at..]
                .iter()
                .take_while(|op| op.0.is_none() || op.1.is_none());
            let run = &ops[at..at + run.count()];
            let removed: Vec<usize> = run.iter().filter_map(|op| op.0).collect();
            let mut next = 0;
            for j in run.iter().filter_map(|op| op.1) {
                let pair = removed[next..].iter().position(|&i| {
                    b[i].kind() == a[j].kind()
                        && (mb[i].ends.is_some() && mb[i].ends == ma[j].ends
                            || mb[i].label.is_some() && mb[i].label == ma[j].label)
                });
                let Some(k) = pair else {
                    out.push(self.row(None, Some(new(j))));
                    continue;
                };
                for &i in &removed[next..next + k] {
                    out.push(self.row(Some(old(i)), None));
                }
                out.push(self.row(Some(old(removed[next + k])), Some(new(j))));
                next += k + 1;
            }
            for &i in &removed[next..] {
                out.push(self.row(Some(old(i)), None));
            }
            at += run.len();
        }
        out
    }

    fn row(&mut self, b: Option<Row>, a: Option<Row>) -> RowDiff {
        let mut changes = Changes::default();
        if let (Some((_, x, mx, _)), Some((_, y, my, _))) = (b, a)
            && mx.same != my.same
        {
            if let (Item::Message(x), Item::Message(y)) = (x, y) {
                let ends = |m: &Meaning| m.ends.clone().unwrap_or_default();
                let (x_ends, y_ends) = (ends(mx), ends(my));
                let (x_ends, y_ends) = (x_ends.split_once('>'), y_ends.split_once('>'));
                if x_ends.map(|e| e.0) != y_ends.map(|e| e.0) {
                    changes.field("from", Some(end_text(&x.from)), Some(end_text(&y.from)));
                }
                if x_ends.map(|e| e.1) != y_ends.map(|e| e.1) {
                    changes.field("to", Some(end_text(&x.to)), Some(end_text(&y.to)));
                }
                let arrow = |m: &Message| (m.head, m.tail, m.head_circle, m.tail_circle, m.dashed);
                if arrow(x) != arrow(y) || x.color != y.color {
                    changes.field("arrow", Some(&x.arrow), Some(&y.arrow));
                }
                changes.field(
                    "lifecycle",
                    lifecycle(x).as_deref(),
                    lifecycle(y).as_deref(),
                );
                let notes = |m: &Message| {
                    let texts: Vec<&str> = m.notes.iter().map(|n| n.text.as_str()).collect();
                    (!texts.is_empty()).then(|| texts.join("\n"))
                };
                changes.field("notes", notes(x).as_deref(), notes(y).as_deref());
            }
            changes.field("label", mx.label.as_deref(), my.label.as_deref());
            if changes.0.is_empty() {
                // Something this list does not name: a note's place, a colour, a shape.
                let (before, after) = (self.text(b), self.text(a));
                changes.0.push(Change {
                    field: "statement",
                    before: Some(before),
                    after: Some(after),
                });
            }
        }
        let entry = Entry::new(b.map(|r| r.0), a.map(|r| r.0), changes.0);
        self.summary.count(entry.status);
        fn sections<'r>(row: Option<Row<'r>>) -> &'r [Section] {
            match row {
                Some((_, Item::Group(g), ..)) => &g.sections,
                _ => &[],
            }
        }
        let shown = a.or(b).expect("a row has one side at least").1;
        RowDiff {
            entry,
            kind: shown.kind(),
            text: self.text(a.or(b)),
            sections: self.sections(sections(b), sections(a)),
        }
    }

    /// A group's sections pair in order: its `else` branches have nothing else to match by.
    fn sections(&mut self, b: &[Section], a: &[Section]) -> Vec<SectionDiff> {
        let mut out = Vec::new();
        for k in 0..b.len().max(a.len()) {
            let (x, y) = (b.get(k), a.get(k));
            let mut changes = Changes::default();
            // The first section's label is its group's.
            if let (true, Some(x), Some(y)) = (k > 0, x, y) {
                changes.field("label", x.label.as_deref(), y.label.as_deref());
            }
            let entry = Entry::new(x.map(|_| k), y.map(|_| k), changes.0);
            if k > 0 {
                self.summary.count(entry.status);
            }
            let (src, shown) = match (x, y) {
                (_, Some(y)) => (self.after, y),
                (Some(x), None) => (self.before, x),
                (None, None) => unreachable!("k is below the longer length"),
            };
            fn items(s: Option<&Section>) -> &[Item] {
                s.map_or(&[], |s| &s.items)
            }
            out.push(SectionDiff {
                entry,
                text: first_line(shown.head_range.slice(src)).to_string(),
                rows: self.rows(items(x), items(y)),
            });
        }
        out
    }

    /// The statement in short. A message is rebuilt from its model: its range can start at the
    /// `create` line above it.
    fn text(&self, row: Option<Row>) -> String {
        let Some((_, item, _, src)) = row else {
            return String::new();
        };
        let Item::Message(m) = item else {
            return first_line(item.range().slice(src)).to_string();
        };
        let label = m
            .label
            .iter()
            .map(|l| format!(" : {l}"))
            .collect::<String>();
        if m.is_return {
            return format!("return{}", label.replacen(" :", "", 1));
        }
        let (left, right) = match m.reversed {
            true => (&m.to, &m.from),
            false => (&m.from, &m.to),
        };
        // `[<- A`: an edge takes no space.
        let gap = |end: &End| match end {
            End::Participant { .. } => " ",
            End::Edge { .. } => "",
        };
        let (from, to) = (end_text(left), end_text(right));
        format!("{from}{}{}{}{to}{label}", gap(left), m.arrow, gap(right))
    }
}

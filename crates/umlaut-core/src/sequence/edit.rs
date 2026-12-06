//! Canvas commands on a sequence diagram's participants, as minimal text edits.
//!
//! PlantUML orders participants by where the text first names them, so an edit that adds, moves
//! or removes such a place can reorder the others. Every command here keeps the order it does
//! not mean to change: it declares ("pins") the participants that only messages named, and
//! checks its result by reading the edited text again.

use std::collections::HashMap;

use serde::Serialize;

use super::model::{self, End, Item, Participant, ParticipantKind, SequenceModel, naming};
use super::parser::{self, is_name_char};
use crate::diagram::DiagramKind;
use crate::edit::{EditError, TextEdit, apply, line_start, next_line};
use crate::model::{Range, Severity, child};
use crate::parser::skip_ws;
use crate::refactor::{diff, removal_edits, whole_lines};
use crate::syntax::{SyntaxKind::*, SyntaxNode, SyntaxToken};

fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError(msg.into()))
}

/// An edit that gives a participant its id: the name messages use for it.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct ParticipantEdit {
    pub edits: Vec<TextEdit>,
    pub id: String,
}

/// What went with a deleted participant.
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Removed {
    pub messages: usize,
    /// Notes, `ref`s and `activate`... lines that were only about it.
    pub others: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct ParticipantDelete {
    pub edits: Vec<TextEdit>,
    pub removed: Removed,
}

/// One place where the text names a participant: a declaration, or a reference in a message, a
/// note, a `ref` or an `activate`... line.
struct Mention {
    /// A `PARTICIPANT` or a `NAME_REF`.
    node: SyntaxNode,
    name: SyntaxToken,
    /// What follows `as`.
    alias: Option<SyntaxToken>,
    id: String,
}

impl Mention {
    /// Whether the alias is the label: `L as "Long name"`.
    fn label_last(&self) -> bool {
        self.name.kind() == WORD && self.alias.as_ref().is_some_and(|a| a.kind() == STRING)
    }

    fn id_token(&self) -> &SyntaxToken {
        match &self.alias {
            Some(a) if !self.label_last() => a,
            _ => &self.name,
        }
    }

    fn label_token(&self) -> &SyntaxToken {
        match &self.alias {
            Some(a) if self.label_last() => a,
            _ => &self.name,
        }
    }
}

/// A participant declaration that is a statement of its own: directly in the diagram or in a box.
struct Decl {
    id: String,
    node: SyntaxNode,
    boxed: Option<SyntaxNode>,
}

impl Decl {
    /// The statement to stay outside of: the box around it, else itself.
    fn outer(&self) -> &SyntaxNode {
        self.boxed.as_ref().unwrap_or(&self.node)
    }
}

struct Ctx<'a> {
    src: &'a str,
    root: SyntaxNode,
    model: SequenceModel,
    mentions: Vec<Mention>,
}

fn read(src: &str) -> Result<Ctx<'_>, EditError> {
    let parse = parser::parse(src);
    if parse.kind == Some(DiagramKind::Class) {
        return err("this is a class diagram, which has no participants");
    }
    let root = parse.syntax();
    // What an `ERROR` statement holds is not read: its names are no mentions.
    let mentions = root
        .descendants()
        .filter(|node| !node.ancestors().any(|a| a.kind() == ERROR))
        .filter_map(|node| {
            let name = match node.kind() {
                PARTICIPANT => child(&node, NAME)?.first_token()?,
                NAME_REF => node.first_token()?,
                _ => return None,
            };
            let alias = child(&node, ALIAS).and_then(|a| a.first_token());
            let (id, _) = naming(&name, alias.as_ref());
            Some(Mention {
                node,
                name,
                alias,
                id,
            })
        })
        .collect();
    Ok(Ctx {
        src,
        model: model::build(src, &parse),
        root,
        mentions,
    })
}

fn start(node: &SyntaxNode) -> usize {
    node.text_range().start().into()
}

fn end(node: &SyntaxNode) -> usize {
    node.text_range().end().into()
}

fn replace(token: &SyntaxToken, text: String) -> Option<TextEdit> {
    let r: Range = token.text_range().into();
    (token.text() != text).then_some(TextEdit {
        start: r.start,
        end: r.end,
        insert: text,
    })
}

/// Whether a name can be written without quotes.
fn is_bare(name: &str) -> bool {
    !name.is_empty() && name.chars().all(is_name_char)
}

fn written(name: &str) -> String {
    if is_bare(name) {
        name.to_string()
    } else {
        format!("\"{name}\"")
    }
}

/// A participant's name in a declaration: `Bob`, `"Bob Smith"`, `"Bob Smith" as Bob`.
fn declared_name(label: &str, id: &str) -> String {
    if label == id {
        written(id)
    } else {
        format!("{} as {id}", written(label))
    }
}

/// The line that declares a participant.
fn declaration(kind: ParticipantKind, label: &str, id: &str) -> String {
    format!("{} {}", kind.keyword(), declared_name(label, id))
}

fn checked(name: &str) -> Result<&str, EditError> {
    let name = name.trim();
    if name.is_empty() {
        return err("a participant needs a name");
    }
    if name.contains(['"', '\n', '\r']) {
        return err("a name cannot hold a quote or a line break");
    }
    Ok(name)
}

/// The edits sorted, with those that touch joined into one.
fn joined(mut edits: Vec<TextEdit>) -> Vec<TextEdit> {
    edits.sort_by_key(|e| (e.start, e.end));
    let mut out: Vec<TextEdit> = Vec::new();
    for e in edits {
        match out.last_mut() {
            Some(last) if e.start <= last.end => {
                last.end = last.end.max(e.end);
                last.insert.push_str(&e.insert);
            }
            _ => out.push(e),
        }
    }
    out
}

type Listed = (String, String, ParticipantKind);

fn listed(p: &Participant) -> Listed {
    (p.id.clone(), p.label.clone(), p.kind)
}

/// What the body says, statement by statement, with participants named through `rename` and
/// without what only concerns `drop`: an edit of participants must leave it as it was.
fn shape(
    model: &SequenceModel,
    rename: &dyn Fn(&str) -> String,
    drop: Option<&str>,
) -> Vec<String> {
    fn walk(
        items: &[Item],
        out: &mut Vec<String>,
        rename: &dyn Fn(&str) -> String,
        drop: Option<&str>,
    ) {
        let dropped = |id: Option<&str>| drop.is_some() && id == drop;
        let names = |ids: &[String]| {
            let kept = ids.iter().filter(|i| !dropped(Some(i)));
            kept.map(|i| rename(i)).collect::<Vec<_>>().join(",")
        };
        let only_dropped = |ids: &[String]| ids.len() == 1 && dropped(Some(&ids[0]));
        for item in items {
            match item {
                Item::Message(m) => {
                    if dropped(m.from.id()) || dropped(m.to.id()) {
                        continue;
                    }
                    let end = |e: &End| e.id().map_or("|".to_string(), rename);
                    let (from, to) = (end(&m.from), end(&m.to));
                    out.push(format!(
                        "message {from}>{to} {:?} {}",
                        m.label,
                        m.notes.len()
                    ));
                }
                Item::Note(n) if !only_dropped(&n.over) => {
                    out.push(format!("note {} {}", names(&n.over), n.text));
                }
                Item::Ref { over, text, .. } if !only_dropped(over) => {
                    out.push(format!("ref {} {text}", names(over)));
                }
                Item::Lifecycle { op, id, .. } if !dropped(Some(id)) => {
                    out.push(format!("lifecycle {op:?} {}", rename(id)));
                }
                Item::Note(_) | Item::Ref { .. } | Item::Lifecycle { .. } => {}
                Item::Group(g) => {
                    out.push(format!("group {:?} {}", g.kind, g.sections.len()));
                    for s in &g.sections {
                        walk(&s.items, out, rename, drop);
                    }
                    out.push("end".into());
                }
                other => out.push(other.kind().into()),
            }
        }
    }
    let mut out = Vec::new();
    walk(&model.items, &mut out, rename, drop);
    out
}

/// Whether the edited diagram `after` has exactly the participants `expect`, in that order, and
/// the same body (see `shape`), and no error more.
fn holds(
    ctx: &Ctx,
    after: &SequenceModel,
    expect: &[Listed],
    rename: &dyn Fn(&str) -> String,
    drop: Option<&str>,
) -> bool {
    let errors = |m: &SequenceModel| {
        let all = m.diagnostics.iter();
        all.filter(|d| d.severity == Severity::Error).count()
    };
    after
        .participants
        .iter()
        .map(listed)
        .eq(expect.iter().cloned())
        && shape(&ctx.model, rename, drop) == shape(after, &same, None)
        && errors(after) <= errors(&ctx.model)
}

fn same(id: &str) -> String {
    id.to_string()
}

impl<'a> Ctx<'a> {
    fn participant(&self, id: &str) -> Result<&Participant, EditError> {
        let found = self.model.participant(id);
        found.ok_or_else(|| EditError(format!("the participant `{id}` is no longer there")))
    }

    /// The diagram as `edits` leave it.
    fn edited(&self, edits: &[TextEdit]) -> SequenceModel {
        super::analyze(&apply(self.src, edits))
    }

    /// The participants as they are, but `id` as `entry`.
    fn listed_with(&self, id: &str, entry: Listed) -> Vec<Listed> {
        let all = self.model.participants.iter();
        all.map(|p| if p.id == id { entry.clone() } else { listed(p) })
            .collect()
    }

    /// The participants in the order they show in.
    fn ids(&self) -> Vec<String> {
        self.model
            .participants
            .iter()
            .map(|p| p.id.clone())
            .collect()
    }

    /// The participants in the order the text first names them, which is the order they show in
    /// but for those an `order` places.
    fn order(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for m in &self.mentions {
            if !out.contains(&m.id) {
                out.push(m.id.clone());
            }
        }
        out
    }

    fn mentions_of<'s>(&'s self, id: &'s str) -> impl Iterator<Item = &'s Mention> {
        self.mentions.iter().filter(move |m| m.id == id)
    }

    /// The blanks the line of `at` starts with.
    fn indent(&self, at: usize) -> &'a str {
        let from = line_start(self.src, at);
        &self.src[from..skip_ws(self.src, from, self.src.len())]
    }

    /// The declarations that are statements of their own, in text order.
    fn decls(&self) -> Vec<Decl> {
        let declared = self.mentions.iter().filter_map(|m| {
            let parent = m.node.parent().filter(|_| m.node.kind() == PARTICIPANT)?;
            let boxed = (parent.kind() == BOX).then_some(parent);
            let outer = boxed
                .as_ref()
                .map_or(Some(self.root.clone()), |b| b.parent());
            (outer.as_ref() == Some(&self.root)).then(|| Decl {
                id: m.id.clone(),
                node: m.node.clone(),
                boxed,
            })
        });
        declared.collect()
    }

    /// The first statement of the body: what comes after the declarations.
    fn body(&self) -> Option<SyntaxNode> {
        self.root.children().find(|n| {
            matches!(
                n.kind(),
                MESSAGE | RETURN | NOTE | GROUP | REF | LIFECYCLE | DIVIDER | DELAY | SPACE
            )
        })
    }

    /// Where declarations go when there is none to go after: above the body, else at the end of
    /// the diagram.
    fn top(&self) -> usize {
        let end = self.root.children_with_tokens().find(|e| {
            e.kind() == DIRECTIVE && e.to_string().to_ascii_lowercase().starts_with("@end")
        });
        let at = self.body().map(|n| start(&n)).or_else(|| {
            let directive = end?;
            Some(directive.text_range().start().into())
        });
        at.map_or(self.src.len(), |at| line_start(self.src, at))
    }

    /// Declares participants so that the text first names them in the order `desired`: those
    /// that only messages name are pinned with a declaration under the last one (or above the
    /// body), as far down the order as needed. `moved` is taken out of its place and put where
    /// `desired` has it; `through` is pinned whatever the order; `lines` gives the declaration to
    /// write for a participant instead of a plain one.
    fn arrange(
        &self,
        desired: &[String],
        moved: Option<&str>,
        through: Option<&str>,
        lines: &HashMap<String, String>,
    ) -> Result<Vec<TextEdit>, EditError> {
        let src = self.src;
        let body = self.body().map(|n| start(&n));
        let decls = self.decls();
        let above_body = |d: &Decl| body.is_none_or(|b| start(&d.node) < b);
        // The declarations that place their participant: the first of each, above the body.
        let mut zone: Vec<&Decl> = Vec::new();
        for d in decls.iter().filter(|d| above_body(d)) {
            if !zone.iter().any(|z| z.id == d.id) {
                zone.push(d);
            }
        }
        let placed = |id: &str| zone.iter().find(|d| d.id == id).copied();
        // Those that stay where they are: all but the moved one.
        let staying: Vec<&Decl> = zone
            .iter()
            .copied()
            .filter(|d| Some(d.id.as_str()) != moved)
            .collect();
        let stays = |id: &str| staying.iter().find(|d| d.id == id).copied();

        // The shortest head of the order to declare: the rest shows in that order by itself.
        let current = self.order();
        let least = through.and_then(|t| desired.iter().position(|d| d == t));
        let count = (least.map_or(0, |i| i + 1)..=desired.len())
            .find(|&k| {
                let (head, tail) = desired.split_at(k);
                let rest = current.iter().filter(|id| !head.contains(id));
                tail.iter().all(|id| placed(id).is_none()) && rest.eq(tail.iter())
            })
            .unwrap_or(desired.len());
        let head = &desired[..count];
        let kept = head.iter().filter(|id| stays(id).is_some());
        if !kept.eq(staying.iter().map(|d| &d.id)) {
            return err("the declarations are not in the order the participants show in");
        }

        let before = |n: &SyntaxNode| (line_start(src, start(n)), self.indent(start(n)));
        let after = |n: &SyntaxNode| (next_line(src, end(n)), self.indent(start(n)));
        let top = self.top();
        let mut removed: Vec<Range> = Vec::new();
        let mut inserted: Vec<(usize, String)> = Vec::new();
        for (i, id) in head.iter().enumerate() {
            if stays(id).is_some() {
                continue;
            }
            let is_moved = Some(id.as_str()) == moved;
            // Its own declaration moves: the one that places it, or one below the body.
            let own = decls
                .iter()
                .find(|d| d.id == *id && (above_body(d) || d.boxed.is_none()));
            let text = match (lines.get(id), own) {
                (Some(line), _) => line.clone(),
                (None, Some(d)) => {
                    removed.push(whole_lines(src, d.node.text_range().into()));
                    d.node.text().to_string().trim_end().to_string()
                }
                (None, None) => {
                    let p = self.participant(id)?;
                    declaration(ParticipantKind::Participant, &p.label, &p.id)
                }
            };
            let beside = |j: Option<usize>| stays(head.get(j?)?);
            let (prev, next) = (beside(i.checked_sub(1)), beside(Some(i + 1)));
            let in_box = |d: Option<&Decl>| d.and_then(|d| d.boxed.clone());
            let own_box = in_box(own).filter(|_| is_moved);
            // A moved participant stays in its box beside a neighbour of that box, and joins a
            // box between two of its members.
            let (at, indent) = match (prev, next) {
                (Some(p), _) if own_box.is_some() && in_box(Some(p)) == own_box => after(&p.node),
                (_, Some(n)) if own_box.is_some() && in_box(Some(n)) == own_box => before(&n.node),
                (Some(p), Some(n))
                    if is_moved
                        && in_box(Some(p)).is_some()
                        && in_box(Some(p)) == in_box(Some(n)) =>
                {
                    before(&n.node)
                }
                _ => {
                    let mut below = head[i + 1..].iter();
                    match (below.find_map(|n| stays(n)), staying.last()) {
                        (Some(n), _) => before(n.outer()),
                        (None, Some(l)) => after(l.outer()),
                        (None, None) => (top, self.indent(top)),
                    }
                }
            };
            inserted.push((at, format!("{indent}{text}\n")));
        }

        let mut edits = removal_edits(removed);
        // A blank line sets declarations written above the body apart from it.
        let apart = zone.is_empty() && body.is_some();
        for (at, text) in &inserted {
            let mut text = text.clone();
            if *at > 0 && !src[..*at].ends_with('\n') {
                text.insert(0, '\n');
            }
            edits.push(TextEdit::insert(*at, text));
        }
        if apart && inserted.iter().any(|(at, _)| *at == top) {
            edits.push(TextEdit::insert(top, "\n".into()));
        }
        Ok(joined(edits))
    }
}

/// A name for messages to use, made of the letters of `label`: `Order service` gives
/// `OrderService`; with a number when a participant has it already.
fn fresh_alias(model: &SequenceModel, label: &str, own: Option<&str>) -> String {
    let mut base = String::new();
    let mut upper = false;
    for c in label.chars() {
        if c.is_alphanumeric() || c == '_' {
            if upper {
                base.extend(c.to_uppercase());
            } else {
                base.push(c);
            }
            upper = false;
        } else {
            upper = !base.is_empty();
        }
    }
    if base.is_empty() {
        base.push('P');
    }
    let used = |a: &str| Some(a) != own && model.participant(a).is_some();
    let numbered = (2..).map(|n| format!("{base}{n}"));
    let mut candidates = std::iter::once(base.clone()).chain(numbered);
    candidates.find(|a| !used(a)).expect("a number is free")
}

fn taken(id: &str) -> EditError {
    EditError(format!("a participant named `{id}` is already there"))
}

/// Declares a participant of `kind` named `name`, last in the order: under the last declaration,
/// else above the body. A name of several words is its label, with a one-word name for messages
/// to use: `participant "Order service" as OrderService`.
pub fn add_participant(
    src: &str,
    kind: ParticipantKind,
    name: &str,
) -> Result<ParticipantEdit, EditError> {
    let ctx = read(src)?;
    let name = checked(name)?;
    let id = if is_bare(name) {
        name.to_string()
    } else {
        fresh_alias(&ctx.model, name, None)
    };
    if ctx.model.participant(&id).is_some() {
        return Err(taken(&id));
    }
    let mut desired = ctx.order();
    desired.push(id.clone());
    let lines = HashMap::from([(id.clone(), declaration(kind, name, &id))]);
    let edits = ctx.arrange(&desired, None, None, &lines)?;
    // It is the last of those without an `order`: before the ones a positive `order` puts after.
    let all = &ctx.model.participants;
    let at = all.iter().position(|p| p.order.unwrap_or(0) > 0);
    let mut expect: Vec<Listed> = all.iter().map(listed).collect();
    expect.insert(
        at.unwrap_or(all.len()),
        (id.clone(), name.to_string(), kind),
    );
    if !holds(&ctx, &ctx.edited(&edits), &expect, &same, None) {
        return err(format!("`{name}` cannot be a participant's name here"));
    }
    Ok(ParticipantEdit { edits, id })
}

/// Writes participant `id` as `label`, named `new_id` in messages: its declarations carry both
/// (`"Label" as Id`) when they differ, and every other mention the id.
fn rename(ctx: &Ctx, id: &str, label: &str, new_id: &str) -> Result<ParticipantEdit, EditError> {
    let p = ctx.participant(id)?;
    if new_id != id && ctx.model.participant(new_id).is_some() {
        return Err(taken(new_id));
    }
    let aliased = new_id != label;
    let carries = |m: &Mention| m.node.kind() == PARTICIPANT || m.alias.is_some();
    if aliased && !ctx.mentions_of(id).any(carries) {
        return err(format!(
            "`{id}` is not declared: only a declaration can give it another name for messages"
        ));
    }
    let mut edits = Vec::new();
    for m in ctx.mentions_of(id) {
        match &m.alias {
            Some(_) if aliased => {
                // A quoted label stays quoted: `L as Label` would swap the two.
                let label_token = m.label_token();
                let quoted = label_token.kind() == STRING || !is_bare(label);
                let text = if quoted {
                    format!("\"{label}\"")
                } else {
                    label.to_string()
                };
                edits.extend(replace(label_token, text));
                edits.extend(replace(m.id_token(), new_id.to_string()));
            }
            Some(alias) => {
                let (from, to) = (m.name.text_range().start(), alias.text_range().end());
                edits.push(TextEdit {
                    start: from.into(),
                    end: to.into(),
                    insert: written(new_id),
                });
            }
            None if aliased && m.node.kind() == PARTICIPANT => {
                edits.extend(replace(&m.name, declared_name(label, new_id)));
            }
            None => edits.extend(replace(&m.name, written(new_id))),
        }
    }
    let edits = joined(edits);
    let renamed = |x: &str| {
        if x == id {
            new_id.to_string()
        } else {
            x.to_string()
        }
    };
    let expect = ctx.listed_with(id, (new_id.to_string(), label.to_string(), p.kind));
    if !holds(ctx, &ctx.edited(&edits), &expect, &renamed, None) {
        let name = if aliased { new_id } else { label };
        return err(format!("`{name}` cannot be a participant's name here"));
    }
    Ok(ParticipantEdit {
        edits,
        id: new_id.to_string(),
    })
}

/// Renames a participant. One that has an alias gets a new label only. Without one, every
/// mention is renamed; a name of several words becomes the label of a declared participant,
/// with a one-word name for messages to use, and is quoted everywhere on an undeclared one.
pub fn rename_participant(src: &str, id: &str, name: &str) -> Result<ParticipantEdit, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let name = checked(name)?;
    let declared = ctx.mentions_of(id).any(|m| m.node.kind() == PARTICIPANT);
    let new_id = if p.id != p.label {
        id.to_string()
    } else if is_bare(name) || !declared {
        name.to_string()
    } else {
        fresh_alias(&ctx.model, name, Some(id))
    };
    rename(&ctx, id, name, &new_id)
}

/// Sets the name messages use for a participant, keeping its label; an empty `alias` goes back
/// to the label alone.
pub fn set_participant_alias(
    src: &str,
    id: &str,
    alias: &str,
) -> Result<ParticipantEdit, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let alias = alias.trim();
    if !alias.is_empty() && !is_bare(alias) {
        return err("an alias is one word of letters, digits, `_`, `.` and `@`");
    }
    let new_id = if alias.is_empty() { &p.label } else { alias };
    rename(&ctx, id, &p.label, new_id)
}

/// Changes a participant's kind: the keyword of its declaration. One that only messages name is
/// declared, with those before it, so the order stays.
pub fn set_participant_kind(
    src: &str,
    id: &str,
    kind: ParticipantKind,
) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let keywords = ctx
        .mentions_of(id)
        .filter(|m| m.node.kind() == PARTICIPANT)
        .filter_map(|m| m.node.first_token());
    let mut edits: Vec<TextEdit> = Vec::new();
    let mut declared = false;
    for keyword in keywords {
        declared = true;
        edits.extend(replace(&keyword, kind.keyword().to_string()));
    }
    if !declared {
        let lines = HashMap::from([(id.to_string(), declaration(kind, &p.label, id))]);
        edits = ctx.arrange(&ctx.order(), None, Some(id), &lines)?;
    }
    let expect = ctx.listed_with(id, (id.to_string(), p.label.clone(), kind));
    if !holds(&ctx, &ctx.edited(&edits), &expect, &same, None) {
        return err(format!(
            "the kind of `{id}` cannot be changed here: edit it in the source"
        ));
    }
    Ok(edits)
}

/// Moves a participant to place `to` of the order (0 is the first) by moving its declaration;
/// participants that only messages name are declared where the order needs it.
pub fn move_participant(src: &str, id: &str, to: usize) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let current = ctx.ids();
    let mut desired: Vec<String> = current.iter().filter(|x| *x != id).cloned().collect();
    let to = to.min(desired.len());
    desired.insert(to, id.to_string());
    if desired == current {
        return Ok(Vec::new());
    }
    let fixed = || {
        EditError(format!(
            "the text fixes the place of `{id}` (an `order`, or a declaration under a message): move it in the source"
        ))
    };
    // Where the text must first name it: beside the nearest participant of the new order that
    // no `order` sets apart from it.
    let by_id: HashMap<&str, &Participant> = ctx
        .model
        .participants
        .iter()
        .map(|p| (p.id.as_str(), p))
        .collect();
    let peer = |x: &&String| by_id[x.as_str()].order.unwrap_or(0) == p.order.unwrap_or(0);
    let mut named: Vec<String> = ctx.order().into_iter().filter(|x| x != id).collect();
    let place = |x: &String| named.iter().position(|n| n == x);
    let at = match (
        desired[..to].iter().rev().find(peer),
        desired[to + 1..].iter().find(peer),
    ) {
        (Some(before), _) => place(before).map(|i| i + 1),
        (None, Some(after)) => place(after),
        (None, None) => None,
    };
    named.insert(at.ok_or_else(fixed)?, id.to_string());
    let edits = ctx
        .arrange(&named, Some(id), None, &HashMap::new())
        .map_err(|_| fixed())?;
    let expect: Vec<Listed> = desired.iter().map(|x| listed(by_id[x.as_str()])).collect();
    if !holds(&ctx, &ctx.edited(&edits), &expect, &same, None) {
        return Err(fixed());
    }
    Ok(edits)
}

/// Deletes a participant: its declarations and every statement that is only about it (its
/// messages with the lines that depend on them, its notes, its `activate`... lines). A note or a
/// `ref` over several participants only loses its name. The others keep their place: one that
/// the deleted statements named first is declared.
pub fn delete_participant(src: &str, id: &str) -> Result<ParticipantDelete, EditError> {
    let ctx = read(src)?;
    ctx.participant(id)?;
    let mut ranges: Vec<Range> = Vec::new();
    let mut removed = Removed::default();
    for d in ctx.decls().iter().filter(|d| d.id == id) {
        ranges.push(whole_lines(src, d.node.text_range().into()));
    }
    /// The part to cut from a list of names (`note over A, B`) for the name `name`, with its
    /// comma.
    fn in_list(name: &SyntaxNode) -> Option<Range> {
        let list = name.parent()?.children();
        let refs: Vec<SyntaxNode> = list.filter(|n| n.kind() == NAME_REF).collect();
        let at = refs.iter().position(|n| n == name)?;
        let (from, to) = match refs.get(at + 1) {
            Some(next) => (start(name), start(next)),
            None => (end(refs.get(at.checked_sub(1)?)?), end(name)),
        };
        Some(Range {
            start: from as u32,
            end: to as u32,
        })
    }
    fn walk(ctx: &Ctx, items: &[Item], id: &str, ranges: &mut Vec<Range>, removed: &mut Removed) {
        for item in items {
            let lines = || whole_lines(ctx.src, item.range());
            match item {
                Item::Message(m) if m.from.id() == Some(id) || m.to.id() == Some(id) => {
                    removed.messages += 1;
                    ranges.push(lines());
                }
                Item::Lifecycle { id: of, .. } if of == id => {
                    removed.others += 1;
                    ranges.push(lines());
                }
                Item::Note(model::Note { over, .. }) | Item::Ref { over, .. }
                    if over.iter().any(|o| o == id) =>
                {
                    if over.len() == 1 {
                        removed.others += 1;
                        ranges.push(lines());
                    } else {
                        // Its name in this statement's list.
                        let within = |m: &&Mention| {
                            let at = item.range().start as usize;
                            m.node.parent().is_some_and(|p| start(&p) == at)
                        };
                        ranges.extend(
                            ctx.mentions_of(id)
                                .find(within)
                                .and_then(|m| in_list(&m.node)),
                        );
                    }
                }
                Item::Group(g) => {
                    for s in &g.sections {
                        walk(ctx, &s.items, id, ranges, removed);
                    }
                }
                _ => {}
            }
        }
    }
    walk(&ctx, &ctx.model.items, id, &mut ranges, &mut removed);
    let mut edits = removal_edits(ranges);

    // The others stay, in their order: those the deleted statements named first are declared.
    let rest: Vec<&Participant> = ctx
        .model
        .participants
        .iter()
        .filter(|p| p.id != id)
        .collect();
    let text = apply(src, &edits);
    let after = read(&text)?;
    let mut result = after.model.clone();
    if !after.ids().iter().eq(rest.iter().map(|p| &p.id)) {
        let desired: Vec<String> = ctx.order().into_iter().filter(|x| x != id).collect();
        let gone = rest
            .iter()
            .filter(|p| after.model.participant(&p.id).is_none());
        let plain = |p: &&Participant| {
            let line = declaration(ParticipantKind::Participant, &p.label, &p.id);
            (p.id.clone(), line)
        };
        let pins = after.arrange(&desired, None, None, &gone.map(plain).collect())?;
        edits = diff(src, &apply(&text, &pins));
        result = ctx.edited(&edits);
    }
    let expect: Vec<Listed> = rest.into_iter().map(listed).collect();
    if !holds(&ctx, &result, &expect, &same, Some(id)) {
        return err(format!(
            "without `{id}` another statement would read differently (a `return`, an `order`): delete it in the source"
        ));
    }
    Ok(ParticipantDelete { edits, removed })
}

/// The statement `r` refers to, or an error saying it is gone.
pub fn statement<'m>(
    model: &'m SequenceModel,
    r: &model::StatementRef,
) -> Result<&'m Item, EditError> {
    let found = model.item(r);
    found.ok_or_else(|| EditError(format!("the {} is no longer there", r.kind)))
}

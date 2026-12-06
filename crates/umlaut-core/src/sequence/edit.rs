//! Canvas commands on a sequence diagram's participants, as minimal text edits, and what the
//! commands on its messages (`messages.rs`) share with them.
//!
//! PlantUML orders participants by where the text first names them, so an edit that adds, moves
//! or removes such a place can reorder the others. Every command here keeps the order it does
//! not mean to change: it declares ("pins") the participants that only messages named, and
//! checks its result by reading the edited text again.

use std::collections::HashMap;

use serde::Serialize;

use super::model::{
    self, End, GroupKind, Item, Message, Note, Participant, ParticipantKind, SequenceModel,
    StatementRef, naming, order_tokens,
};
use super::parser::{self, is_name_char};
use crate::diagram::DiagramKind;
use crate::edit::{Cause, EditError, TextEdit, apply, line_start, next_line};
use crate::model::{Range, Severity, child, tokens};
use crate::parser::{line_end, skip_ws};
use crate::refactor::{diff, removal_edits, stereotype_names, whole_lines};
use crate::syntax::{SyntaxElement, SyntaxKind, SyntaxKind::*, SyntaxNode, SyntaxToken};

pub(super) fn err<T>(msg: impl Into<String>) -> Result<T, EditError> {
    Err(EditError::new(msg))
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

/// What a declaration says after the participant's name. PlantUML reads these parts in one order
/// only: stereotypes, `order N`, a colour (`participant "Long" as L <<Service>> order 10 #red`).
struct Head {
    /// Where the name ends, with its alias.
    name_end: usize,
    stereotypes: Vec<SyntaxToken>,
    /// The `order` keyword and its number.
    order: Option<(SyntaxToken, SyntaxToken)>,
    color: Option<SyntaxToken>,
}

impl Head {
    fn of(decl: &SyntaxNode) -> Option<Head> {
        let name = child(decl, ALIAS).or_else(|| child(decl, NAME))?;
        let of_kind = |kind| tokens(decl).filter(move |t| t.kind() == kind);
        Some(Head {
            name_end: end(&name),
            stereotypes: of_kind(STEREOTYPE).collect(),
            order: order_tokens(decl),
            color: of_kind(COLOR).next(),
        })
    }

    /// Where an `order` goes: after the stereotypes.
    fn stereotypes_end(&self) -> usize {
        self.stereotypes.last().map_or(self.name_end, token_end)
    }

    /// Where a colour goes: after every other part.
    fn end(&self) -> usize {
        let order = self.order.as_ref().map(|(_, number)| token_end(number));
        order.unwrap_or(self.stereotypes_end())
    }
}

pub(super) struct Ctx<'a> {
    pub src: &'a str,
    pub root: SyntaxNode,
    pub model: SequenceModel,
    mentions: Vec<Mention>,
}

pub(super) fn read(src: &str) -> Result<Ctx<'_>, EditError> {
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

/// A line break to write before text inserted at `at`, unless a line starts there.
pub(super) fn lead(src: &str, at: usize) -> &'static str {
    if at == 0 || src[..at].ends_with('\n') {
        ""
    } else {
        "\n"
    }
}

/// The ends of message `node` as written, left then right: names or the diagram's edge.
pub(super) fn written_ends(node: &SyntaxNode) -> impl Iterator<Item = SyntaxElement> {
    let end = |e: &SyntaxElement| matches!(e.kind(), NAME_REF | GATE);
    node.children_with_tokens().filter(end)
}

pub(super) fn start(node: &SyntaxNode) -> usize {
    node.text_range().start().into()
}

pub(super) fn end(node: &SyntaxNode) -> usize {
    node.text_range().end().into()
}

/// The node of one of `kinds` that starts at `at`: the statement `r` refers to.
pub(super) fn node_of(
    ctx: &Ctx,
    r: &StatementRef,
    at: u32,
    kinds: &[SyntaxKind],
) -> Result<SyntaxNode, EditError> {
    let mut nodes = ctx.root.descendants();
    let node = nodes.find(|n| kinds.contains(&n.kind()) && start(n) == at as usize);
    node.ok_or_else(|| EditError::new(format!("the {} is no longer there", r.kind)))
}

fn token_end(token: &SyntaxToken) -> usize {
    token.text_range().end().into()
}

pub(super) fn replace(token: &SyntaxToken, text: String) -> Option<TextEdit> {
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

pub(super) fn written(name: &str) -> String {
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
pub(super) fn joined(mut edits: Vec<TextEdit>) -> Vec<TextEdit> {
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

pub(super) type Listed = (String, String, ParticipantKind);

pub(super) fn listed(p: &Participant) -> Listed {
    (p.id.clone(), p.label.clone(), p.kind)
}

/// One line of a diagram's outline (see `shape`), and where its statement is in the text.
pub(super) struct Entry {
    pub at: u32,
    pub text: String,
}

/// A message's line in the outline: its ends, its label, how it is drawn and the bars it starts
/// and ends, but not what the statements around it decide (its number, an `autoactivate`).
pub(super) fn message_entry(m: &Message, rename: &dyn Fn(&str) -> String) -> String {
    let end = |e: &End| e.id().map_or_else(|| format!("{e:?}"), rename);
    let drawn = (m.head, m.tail, m.dashed, &m.color, m.reversed);
    let activates = m.activate && m.autoactivated.is_none();
    let does = (activates, m.deactivate, m.create, m.destroy);
    let (from, to) = (end(&m.from), end(&m.to));
    let notes: Vec<_> = m.notes.iter().map(|n| note_entry(n, "")).collect();
    let kind = if m.is_return { "return" } else { "message" };
    format!(
        "{kind} {from}>{to} {:?} {notes:?} {drawn:?} {does:?}",
        m.label
    )
}

/// A note's line in the outline, `over` naming the participants it is beside or over.
pub(super) fn note_entry(n: &Note, over: &str) -> String {
    let drawn = (n.placement, n.shape, &n.color, n.aligned);
    format!("note {over} {drawn:?} {:?}", n.text)
}

/// A divider's or a delay's line in the outline.
pub(super) fn labelled_entry(kind: &str, label: Option<&str>) -> String {
    format!("{kind} {label:?}")
}

/// The line in the outline of the head of a group's section `i`: the group's own (`alt label`),
/// then an `else`.
pub(super) fn section_entry(i: usize, kind: GroupKind, label: Option<&str>) -> String {
    match i {
        0 => format!("group {kind:?} {label:?}"),
        _ => format!("else {label:?}"),
    }
}

/// What the body says, statement by statement, with participants named through `rename` and
/// without what only concerns `drop`: an edit must leave it as it was, but for what it means to
/// change.
pub(super) fn shape(
    model: &SequenceModel,
    rename: &dyn Fn(&str) -> String,
    drop: Option<&str>,
) -> Vec<Entry> {
    fn walk(
        items: &[Item],
        out: &mut Vec<Entry>,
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
            let at = item.range().start;
            let mut push = |text: String| out.push(Entry { at, text });
            match item {
                Item::Message(m) => {
                    if !dropped(m.from.id()) && !dropped(m.to.id()) {
                        push(message_entry(m, rename));
                    }
                }
                Item::Note(n) if !only_dropped(&n.over) => {
                    push(note_entry(n, &names(&n.over)));
                }
                Item::Ref { over, text, .. } if !only_dropped(over) => {
                    push(format!("ref {} {text}", names(over)));
                }
                Item::Lifecycle { op, id, .. } if !dropped(Some(id)) => {
                    push(format!("lifecycle {op:?} {}", rename(id)));
                }
                Item::Note(_) | Item::Ref { .. } | Item::Lifecycle { .. } => {}
                Item::Group(g) => {
                    for (i, s) in g.sections.iter().enumerate() {
                        out.push(Entry {
                            at: s.head_range.start,
                            text: section_entry(i, g.kind, s.label.as_deref()),
                        });
                        walk(&s.items, out, rename, drop);
                    }
                    out.push(Entry {
                        at: g.range.end,
                        text: "end".into(),
                    });
                }
                Item::Divider { label, .. } | Item::Delay { label, .. } => {
                    push(labelled_entry(item.kind(), label.as_deref()));
                }
                other => push(other.kind().into()),
            }
        }
    }
    let mut out = Vec::new();
    walk(&model.items, &mut out, rename, drop);
    out
}

/// Whether the edited diagram `after` has exactly the participants `expect`, in that order, and
/// no error more.
pub(super) fn keeps(ctx: &Ctx, after: &SequenceModel, expect: &[Listed]) -> bool {
    let errors = |m: &SequenceModel| {
        let all = m.diagnostics.iter();
        all.filter(|d| d.severity == Severity::Error).count()
    };
    let listed = after.participants.iter().map(listed);
    listed.eq(expect.iter().cloned()) && errors(after) <= errors(&ctx.model)
}

/// What an edit would change that it does not mean to: why, what to do about it, and the cause
/// the canvas can act on.
pub(super) struct Broken {
    why: String,
    fix: &'static str,
    cause: Option<Cause>,
}

impl Broken {
    /// The refusal on its own: "why: fix".
    pub(super) fn alone(self) -> EditError {
        let message = format!("{}: {}", self.why, self.fix);
        EditError {
            message,
            cause: self.cause,
        }
    }

    /// The refusal of `what` ("the kind of `Bob` cannot be changed"), saying why.
    fn of(self, what: &str) -> EditError {
        let message = format!("{what}, as {}: {}", self.why, self.fix);
        EditError {
            message,
            cause: self.cause,
        }
    }
}

/// Whether the edited diagram `after` has the participants `expect` (see `keeps`) and the body
/// `outline` (see `shape`, `at` where each statement is before the edit): its outline then; else
/// what it changes.
pub(super) fn verdict(
    ctx: &Ctx,
    after: &SequenceModel,
    expect: &[Listed],
    outline: &[Entry],
) -> Result<Vec<Entry>, Broken> {
    let now = shape(after, &same, None);
    // A `return` of the diagram before the edit, at `at`.
    let is_return = |at: u32| {
        let r = StatementRef {
            at,
            kind: "message".into(),
        };
        matches!(ctx.model.item(&r), Some(Item::Message(m)) if m.is_return)
    };
    let mut pairs = outline.iter().zip(&now);
    let (why, fix, cause) = match pairs.find(|(want, got)| want.text != got.text) {
        Some((want, _)) if is_return(want.at) => {
            let at = want.at as usize;
            let line = ctx.src[at..line_end(ctx.src, at)].trim();
            (
                format!("`{line}` would answer another message"),
                "write it as an arrow in the source first",
                Some(Cause::Return { at: want.at }),
            )
        }
        _ if outline.len() != now.len() => (
            "a line that depends on a message (a note, an `activate`) would go to another one"
                .to_string(),
            "move it in the source first",
            None,
        ),
        Some(_) => (
            "another statement would read differently".to_string(),
            "edit it in the source",
            None,
        ),
        None if !keeps(ctx, after, expect) => (
            "the participants would not stay as they are".to_string(),
            "edit it in the source",
            None,
        ),
        None => return Ok(now),
    };
    Err(Broken { why, fix, cause })
}

/// Whether `after` keeps the participants `expect` and the same body (see `verdict`).
fn holds(
    ctx: &Ctx,
    after: &SequenceModel,
    expect: &[Listed],
    rename: &dyn Fn(&str) -> String,
    drop: Option<&str>,
) -> Result<(), Broken> {
    verdict(ctx, after, expect, &shape(&ctx.model, rename, drop)).map(|_| ())
}

pub(super) fn same(id: &str) -> String {
    id.to_string()
}

impl<'a> Ctx<'a> {
    pub(super) fn participant(&self, id: &str) -> Result<&Participant, EditError> {
        let found = self.model.participant(id);
        found.ok_or_else(|| EditError::new(format!("the participant `{id}` is no longer there")))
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

    /// Every participant as it is, in the order they show in.
    fn all(&self) -> Vec<Listed> {
        self.model.participants.iter().map(listed).collect()
    }

    /// The participant declarations, in text order.
    fn declarations(&self) -> impl Iterator<Item = &Mention> {
        self.mentions
            .iter()
            .filter(|m| m.node.kind() == PARTICIPANT)
    }

    /// What each declaration of `id` says after the name.
    fn heads(&self, id: &str) -> Vec<Head> {
        let own = self.declarations().filter(|m| m.id == id);
        own.filter_map(|m| Head::of(&m.node)).collect()
    }

    /// The part of a head from `from` to `to`, with the blanks before it unless the next part
    /// follows it at once (`<<a>>order 5`), which then keeps them.
    fn part(&self, from: &SyntaxToken, to: &SyntaxToken) -> Range {
        let (start, end) = (usize::from(from.text_range().start()), token_end(to));
        let alone = self.src[end..].starts_with([' ', '\t', '\r', '\n']) || end == self.src.len();
        let blanks = self.src[..start].trim_end_matches([' ', '\t']).len();
        Range {
            start: if alone { blanks } else { start } as u32,
            end: end as u32,
        }
    }

    /// Declares `p`, which only messages name, as a participant of `kind` with `parts` after its
    /// name; those before it are declared too, so the order stays.
    fn declare(
        &self,
        p: &Participant,
        kind: ParticipantKind,
        parts: &str,
    ) -> Result<Vec<TextEdit>, EditError> {
        let line = format!("{}{parts}", declaration(kind, &p.label, &p.id));
        let lines = HashMap::from([(p.id.clone(), line)]);
        self.arrange(&self.order(), None, Some(&p.id), &lines)
    }

    /// Adds `parts` (` <<a>>`, ` order 5`) to a declaration of `p` at `at`; without one, to a
    /// declaration made for it.
    fn append(
        &self,
        p: &Participant,
        at: Option<usize>,
        parts: String,
    ) -> Result<Vec<TextEdit>, EditError> {
        match at {
            Some(at) => Ok(vec![TextEdit::insert(at, parts)]),
            None => self.declare(p, p.kind, &parts),
        }
    }

    /// Writes `value` as one part of the declarations of `p`: in place of each one `written` (its
    /// range, and the token that holds its value), else after `lead` at `at` (see `append`).
    /// Without a value, the parts are cut.
    fn write_part(
        &self,
        p: &Participant,
        written: &[(Range, &SyntaxToken)],
        value: Option<&str>,
        lead: &str,
        at: Option<usize>,
    ) -> Result<Vec<TextEdit>, EditError> {
        let Some(value) = value else {
            return Ok(removal_edits(written.iter().map(|(r, _)| *r).collect()));
        };
        if written.is_empty() {
            return self.append(p, at, format!("{lead}{value}"));
        }
        let values = written.iter().map(|(_, token)| token);
        Ok(values
            .filter_map(|token| replace(token, value.to_string()))
            .collect())
    }

    /// `edits`, when they leave the participants as `expect`, `id` as `ok` wants it and the body
    /// as it was; else the refusal `refused`, which says what cannot be done.
    fn settled(
        &self,
        edits: Vec<TextEdit>,
        id: &str,
        expect: &[Listed],
        ok: impl Fn(&Participant) -> bool,
        refused: &str,
    ) -> Result<Vec<TextEdit>, EditError> {
        let after = self.edited(&edits);
        holds(self, &after, expect, &same, None).map_err(|b| b.of(refused))?;
        if after.participant(id).is_some_and(ok) {
            Ok(edits)
        } else {
            err(format!("{refused} here: edit it in the source"))
        }
    }

    /// The blanks the line of `at` starts with.
    pub(super) fn indent(&self, at: usize) -> &'a str {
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
    pub(super) fn top(&self) -> usize {
        let end = self.root.children_with_tokens().find(|e| {
            e.kind() == DIRECTIVE && e.to_string().to_ascii_lowercase().starts_with("@end")
        });
        let at = self.body().map(|n| start(&n)).or_else(|| {
            let directive = end?;
            Some(directive.text_range().start().into())
        });
        at.map_or(self.src.len(), |at| line_start(self.src, at))
    }

    /// `edits` with the declarations that keep the participants `keep` (in the order they show
    /// in) where they are, when the edited text alone would move or lose one: those the edit
    /// leaves without a first mention are declared. Returns the diagram they leave too.
    pub(super) fn pinned(
        &self,
        edits: Vec<TextEdit>,
        keep: &[&Participant],
    ) -> Result<(Vec<TextEdit>, SequenceModel), EditError> {
        let text = apply(self.src, &edits);
        let after = read(&text)?;
        if after.ids().iter().eq(keep.iter().map(|p| &p.id)) {
            return Ok((edits, after.model));
        }
        let kept = |id: &String| keep.iter().any(|p| p.id == *id);
        let desired: Vec<String> = self.order().into_iter().filter(kept).collect();
        let gone = keep
            .iter()
            .filter(|p| after.model.participant(&p.id).is_none());
        let plain = |p: &&Participant| {
            let line = declaration(ParticipantKind::Participant, &p.label, &p.id);
            (p.id.clone(), line)
        };
        let pins = after.arrange(&desired, None, None, &gone.map(plain).collect())?;
        // Declarations above what the edits change are where they are in both texts: written
        // beside the edits, which stay as they are (a moved block stays one delete and one insert).
        let first = edits.first().map_or(u32::MAX, |e| e.start);
        let edits = if pins.iter().all(|p| p.end <= first) {
            joined(pins.into_iter().chain(edits).collect())
        } else {
            diff(self.src, &apply(&text, &pins))
        };
        let model = self.edited(&edits);
        Ok((edits, model))
    }

    /// Declares participants so that the text first names them in the order `desired`: those
    /// that only messages name are pinned with a declaration under the last one (or above the
    /// body), as far down the order as needed. `placing` is taken out of its place (a new one has
    /// none) and put where `desired` has it, joining a box between two of its members; `through`
    /// is pinned whatever the order; `lines` gives the declaration to write for a participant
    /// instead of a plain one.
    fn arrange(
        &self,
        desired: &[String],
        placing: Option<&str>,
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
        // Those that stay where they are: all but the placing one.
        let staying: Vec<&Decl> = zone
            .iter()
            .copied()
            .filter(|d| Some(d.id.as_str()) != placing)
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
            let is_placing = Some(id.as_str()) == placing;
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
            let own_box = in_box(own).filter(|_| is_placing);
            // A placing participant stays in its box beside a neighbour of that box, and joins a
            // box between two of its members.
            let (at, indent) = match (prev, next) {
                (Some(p), _) if own_box.is_some() && in_box(Some(p)) == own_box => after(&p.node),
                (_, Some(n)) if own_box.is_some() && in_box(Some(n)) == own_box => before(&n.node),
                (Some(p), Some(n))
                    if is_placing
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
    let message = format!("a participant named `{id}` is already there");
    EditError::because(message, Cause::Taken { id: id.to_string() })
}

/// Declares a participant of `kind` named `name`, right before participant `before` in the order,
/// else last. A name of several words is its label, with a one-word name for messages to use:
/// `participant "Order service" as OrderService`.
///
/// The declaration goes where the text then first names it in that place: above the declaration
/// of `before`, else under the last declaration (or above the body); the participants before it
/// that only messages name are declared too. Between two members of a box it joins the box. Where
/// an `order` sorts the participants, it takes the `order` of the one it goes before (last: of the
/// last one), so that it shows there.
pub fn add_participant(
    src: &str,
    kind: ParticipantKind,
    name: &str,
    before: Option<&str>,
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
    let all = &ctx.model.participants;
    // Its place in the order they show in; it takes the `order` of the one there, else the last.
    let place = match before {
        Some(x) => {
            ctx.participant(x)?;
            all.iter().position(|p| p.id == x).unwrap_or(all.len())
        }
        None => all.len(),
    };
    let peer = all.get(place).or(all.last());
    let mut line = declaration(kind, name, &id);
    if let Some(n) = peer.and_then(|p| p.order).filter(|&n| n != 0) {
        line.push_str(&format!(" order {n}"));
    }
    let mut desired = ctx.order();
    let named = before.and_then(|x| desired.iter().position(|d| d == x));
    desired.insert(named.unwrap_or(desired.len()), id.clone());
    let lines = HashMap::from([(id.clone(), line)]);
    // Between two members of a box, it joins the box.
    let edits = ctx.arrange(&desired, Some(&id), None, &lines)?;
    let mut expect: Vec<Listed> = all.iter().map(listed).collect();
    expect.insert(place, (id.clone(), name.to_string(), kind));
    holds(&ctx, &ctx.edited(&edits), &expect, &same, None).map_err(|_| {
        EditError::new(match before {
            Some(x) => format!("`{name}` cannot go before `{x}` here: add it in the source"),
            None => format!("`{name}` cannot be a participant's name here"),
        })
    })?;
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
    holds(ctx, &ctx.edited(&edits), &expect, &renamed, None).map_err(|_| {
        let name = if aliased { new_id } else { label };
        EditError::new(format!("`{name}` cannot be a participant's name here"))
    })?;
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
        edits = ctx.declare(p, kind, "")?;
    }
    let expect = ctx.listed_with(id, (id.to_string(), p.label.clone(), kind));
    let refused = format!("the kind of `{id}` cannot be changed");
    ctx.settled(edits, id, &expect, |_| true, &refused)
}

/// Declares a participant that only messages name, as the kind it shows as, with those before
/// it: the order stays. No edit for one that is declared.
pub fn declare_participant(src: &str, id: &str) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    if p.declared {
        return Ok(Vec::new());
    }
    let edits = ctx.declare(p, p.kind, "")?;
    let refused = format!("`{id}` cannot be declared");
    ctx.settled(edits, id, &ctx.all(), |p| p.declared, &refused)
}

/// The colour `color` names (`LightBlue`, `#99FF99`), as written after a `#`; None when blank.
pub(super) fn color_of(color: &str) -> Result<Option<String>, EditError> {
    let name = color.trim().trim_start_matches('#');
    if !name.chars().all(|c| c.is_ascii_alphanumeric()) {
        return err("a colour is a name or a hex code, like `LightBlue` or `99FF99`");
    }
    Ok((!name.is_empty()).then(|| format!("#{name}")))
}

/// Sets a participant's colour (`LightBlue`, `#99FF99`) in its declaration, replacing only the
/// colour that is there; an empty `color` removes it. One that only messages name is declared.
pub fn set_participant_color(src: &str, id: &str, color: &str) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let color = color_of(color)?;
    let heads = ctx.heads(id);
    let colors = heads.iter().filter_map(|h| h.color.as_ref());
    let written: Vec<_> = colors.map(|t| (ctx.part(t, t), t)).collect();
    let at = heads.first().map(Head::end);
    let edits = ctx.write_part(p, &written, color.as_deref(), " ", at)?;
    let refused = format!("the colour of `{id}` cannot be changed");
    ctx.settled(edits, id, &ctx.all(), |p| p.color == color, &refused)
}

/// Sets a participant's `order`, a whole number that sorts the participants (those without one
/// count as 0), in its declaration; an empty `order` removes it. One that only messages name is
/// declared.
pub fn set_participant_order(src: &str, id: &str, order: &str) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let order = match order.trim() {
        "" => None,
        n => match n.parse::<i32>() {
            // As many digits as PlantUML reads.
            Ok(n) if n.unsigned_abs() <= 9_999_999 => Some(n),
            _ => return err("an order is a whole number of at most 7 digits, like 10"),
        },
    };
    let heads = ctx.heads(id);
    let orders = heads.iter().filter_map(|h| h.order.as_ref());
    let written: Vec<_> = orders.map(|(word, n)| (ctx.part(word, n), n)).collect();
    let at = heads.first().map(Head::stereotypes_end);
    let value = order.map(|n| n.to_string());
    let edits = ctx.write_part(p, &written, value.as_deref(), " order ", at)?;
    // Those of one `order` show in the order the text first names them.
    let named = ctx.order();
    let mut expect: Vec<&Participant> = named
        .iter()
        .filter_map(|x| ctx.model.participant(x))
        .collect();
    expect.sort_by_key(|q| if q.id == id { order } else { q.order }.unwrap_or(0));
    let expect: Vec<Listed> = expect.into_iter().map(listed).collect();
    let refused = format!("the order of `{id}` cannot be changed");
    ctx.settled(edits, id, &expect, |p| p.order == order, &refused)
}

/// Sets a participant's stereotypes (`<<Service>>`) in its declaration: one that is there gets
/// its new name in place, keeping its blanks (`<< Service >>`). One that only messages name is
/// declared.
pub fn set_participant_stereotypes(
    src: &str,
    id: &str,
    stereotypes: &[String],
) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let p = ctx.participant(id)?;
    let names = stereotype_names(stereotypes)?;
    let heads = ctx.heads(id);
    let written: Vec<&SyntaxToken> = heads.iter().flat_map(|h| &h.stereotypes).collect();
    let mut edits = Vec::new();
    let mut cut = Vec::new();
    for (i, token) in written.iter().enumerate() {
        let Some(name) = names.get(i) else {
            cut.push(ctx.part(token, token));
            continue;
        };
        let text = token.text();
        let inner = &text[2..text.len() - 2];
        let lead = &inner[..inner.len() - inner.trim_start().len()];
        let trail = &inner[inner.trim_end().len().max(lead.len())..];
        edits.extend(replace(token, format!("<<{lead}{name}{trail}>>")));
    }
    let more = names.iter().skip(written.len());
    let more: String = more.map(|n| format!(" <<{n}>>")).collect();
    if !more.is_empty() {
        // After the last one written, else after the first declaration's name.
        let holder = if written.is_empty() {
            heads.first()
        } else {
            heads.last()
        };
        edits.extend(ctx.append(p, holder.map(Head::stereotypes_end), more)?);
    }
    edits.extend(removal_edits(cut));
    let refused = format!("the stereotypes of `{id}` cannot be changed");
    let same_names = |p: &Participant| {
        p.stereotypes
            .iter()
            .map(String::as_str)
            .eq(names.iter().copied())
    };
    ctx.settled(joined(edits), id, &ctx.all(), same_names, &refused)
}

/// `ids` written for a message: "`A`", "`A` and `B`", "`A`, `B` and `C`".
fn listing(ids: &[String]) -> String {
    let quoted: Vec<String> = ids.iter().map(|id| format!("`{id}`")).collect();
    match quoted.split_last() {
        Some((last, rest)) if !rest.is_empty() => format!("{} and {last}", rest.join(", ")),
        _ => quoted.concat(),
    }
}

/// Removes the `order` of the participants `ids` and moves their declarations to where it put
/// them, so that all keep their places: after it the text alone places them, and each can move.
pub fn remove_participant_orders(src: &str, ids: &[String]) -> Result<Vec<TextEdit>, EditError> {
    let ctx = read(src)?;
    let removed = |id: &String| ids.contains(id);
    let own = ctx.declarations().filter(|m| removed(&m.id));
    let orders = own.filter_map(|m| order_tokens(&m.node));
    let cut: Vec<Range> = orders.map(|(word, n)| ctx.part(&word, &n)).collect();
    if cut.is_empty() {
        return Ok(Vec::new());
    }
    let refused = || {
        EditError::new(format!(
            "without the `order` of {} the participants cannot keep their places: remove it in the source",
            listing(ids)
        ))
    };
    let mut text = apply(src, &removal_edits(cut));
    // Each goes after the one it shows after; those before it are in place already.
    let mut now = read(&text)?.ids();
    let mut before: Option<&str> = None;
    for p in &ctx.model.participants {
        if removed(&p.id) && p.order.is_some() {
            now.retain(|x| *x != p.id);
            let to = match before {
                Some(b) => now.iter().position(|x| x == b).ok_or_else(refused)? + 1,
                None => 0,
            };
            let moves = move_to(&text, &p.id, to).map_err(|_| refused())?;
            text = apply(&text, &moves);
            now.insert(to, p.id.clone());
        }
        before = Some(&p.id);
    }
    let edits = diff(src, &text);
    let after = ctx.edited(&edits);
    holds(&ctx, &after, &ctx.all(), &same, None).map_err(|_| refused())?;
    if after
        .participants
        .iter()
        .any(|p| removed(&p.id) && p.order.is_some())
    {
        return Err(refused());
    }
    Ok(edits)
}

/// Moves a participant to place `to` of the order (0 is the first) by moving its declaration;
/// participants that only messages name are declared where the order needs it. Where an `order`
/// fixes the places, the refusal names the participants whose `order` to remove (see
/// `remove_participant_orders`) for the move to go through.
pub fn move_participant(src: &str, id: &str, to: usize) -> Result<Vec<TextEdit>, EditError> {
    move_to(src, id, to).map_err(|refused| match orders_in_the_way(src, id, to) {
        Some(ids) => EditError::because(
            format!(
                "the `order` of {} fixes the places: remove it to move `{id}` there",
                listing(&ids)
            ),
            Cause::Order { ids },
        ),
        None => refused,
    })
}

/// The participants whose `order` keeps `id` from place `to`, when removing it lets the move
/// through: those of `id` and of the participants it passes, else all of them.
fn orders_in_the_way(src: &str, id: &str, to: usize) -> Option<Vec<String>> {
    let model = super::analyze(src);
    let all = &model.participants;
    if all.iter().all(|p| p.order.is_none()) {
        return None;
    }
    let from = all.iter().position(|p| p.id == id)?;
    let to = to.min(all.len() - 1);
    let ordered = |ps: &[Participant]| -> Vec<String> {
        let ordered = ps.iter().filter(|p| p.order.is_some());
        ordered.map(|p| p.id.clone()).collect()
    };
    let mut tries = vec![ordered(&all[from.min(to)..=from.max(to)]), ordered(all)];
    tries.dedup();
    tries.into_iter().filter(|ids| !ids.is_empty()).find(|ids| {
        let unordered = remove_participant_orders(src, ids);
        unordered.is_ok_and(|edits| move_to(&apply(src, &edits), id, to).is_ok())
    })
}

fn move_to(src: &str, id: &str, to: usize) -> Result<Vec<TextEdit>, EditError> {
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
        EditError::new(format!(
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
    holds(&ctx, &ctx.edited(&edits), &expect, &same, None)
        .map_err(|b| b.of(&format!("`{id}` cannot move there")))?;
    Ok(edits)
}

/// What deleting participant `id` takes with it (see `delete_participant`), counted.
pub fn participant_collateral(src: &str, id: &str) -> Result<Removed, EditError> {
    let ctx = read(src)?;
    ctx.participant(id)?;
    Ok(collateral(&ctx, id).1)
}

/// The statements about participant `id` that go with it (see `delete_participant`): the parts of
/// the text to cut, and what they are.
fn collateral(ctx: &Ctx, id: &str) -> (Vec<Range>, Removed) {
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
    let mut ranges: Vec<Range> = Vec::new();
    let mut removed = Removed::default();
    walk(ctx, &ctx.model.items, id, &mut ranges, &mut removed);
    (ranges, removed)
}

/// Deletes a participant: its declarations and every statement that is only about it (its
/// messages with the lines that depend on them, its notes, its `activate`... lines). A note or a
/// `ref` over several participants only loses its name. The others keep their place: one that
/// the deleted statements named first is declared.
pub fn delete_participant(src: &str, id: &str) -> Result<ParticipantDelete, EditError> {
    let ctx = read(src)?;
    ctx.participant(id)?;
    let (mut ranges, removed) = collateral(&ctx, id);
    for d in ctx.decls().iter().filter(|d| d.id == id) {
        ranges.push(whole_lines(src, d.node.text_range().into()));
    }
    // The others stay, in their order: those the deleted statements named first are declared.
    let rest: Vec<&Participant> = ctx
        .model
        .participants
        .iter()
        .filter(|p| p.id != id)
        .collect();
    let (edits, result) = ctx.pinned(removal_edits(ranges), &rest)?;
    let expect: Vec<Listed> = rest.into_iter().map(listed).collect();
    holds(&ctx, &result, &expect, &same, Some(id))
        .map_err(|b| b.of(&format!("`{id}` cannot be deleted")))?;
    Ok(ParticipantDelete { edits, removed })
}

/// The statement `r` refers to, or an error saying it is gone.
pub fn statement<'m>(
    model: &'m SequenceModel,
    r: &model::StatementRef,
) -> Result<&'m Item, EditError> {
    let found = model.item(r);
    found.ok_or_else(|| EditError::new(format!("the {} is no longer there", r.kind)))
}

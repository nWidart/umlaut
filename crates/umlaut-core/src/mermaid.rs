//! A diagram as Mermaid text: a class diagram as a `classDiagram`, a sequence diagram as a
//! `sequenceDiagram`.
//!
//! Mermaid draws less than PlantUML, so the translation keeps what it can and says what it drops:
//! a statement Mermaid has no form for becomes a `%%` comment holding its PlantUML text. Names
//! Mermaid would not accept as ids are replaced by safe ids, the name kept as the label. Layout
//! (`' @pos` lines, arrow directions) and colours are not carried over.

use std::collections::{HashMap, HashSet};

use crate::diagram::Diagram;
use crate::model::{ElementKind, Head, Model};
use crate::notes::other_end;
use crate::sequence::{
    Group, GroupKind, Item, LifecycleOp, Message, Note, Participant, ParticipantKind, Placement,
    SeqHead, SequenceModel,
};
use crate::types::is_separator;

/// `diagram` (read from `src`) as Mermaid text.
pub fn to_mermaid(diagram: &Diagram, src: &str) -> String {
    match diagram {
        Diagram::Class(m) => class(m),
        Diagram::Sequence(m) => sequence(m, src),
    }
}

const KEYWORDS: &[&str] = &[
    "end",
    "class",
    "namespace",
    "note",
    "participant",
    "actor",
    "box",
    "rect",
    "loop",
    "alt",
    "else",
    "opt",
    "par",
    "and",
    "critical",
    "option",
    "break",
    "activate",
    "deactivate",
    "create",
    "destroy",
    "autonumber",
    "title",
    "link",
    "click",
    "style",
    "classdef",
    "direction",
];

/// Mermaid ids for names: the name when Mermaid accepts it as one, else its letters and digits
/// with `_` for the rest, numbered when that is taken.
#[derive(Default)]
struct Ids {
    of: HashMap<String, String>,
    taken: HashSet<String>,
}

impl Ids {
    /// The id of `key`, made from `name` the first time.
    fn named(&mut self, key: &str, name: &str) -> String {
        if let Some(id) = self.of.get(key) {
            return id.clone();
        }
        let mut base: String = name
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .collect();
        // Mermaid keywords are no ids.
        if base.is_empty() || KEYWORDS.contains(&base.to_ascii_lowercase().as_str()) {
            base.push('_');
        }
        let mut id = base.clone();
        let mut n = 2;
        while self.taken.contains(&id) {
            id = format!("{base}_{n}");
            n += 1;
        }
        self.taken.insert(id.clone());
        self.of.insert(key.to_string(), id.clone());
        id
    }

    fn get(&mut self, key: &str) -> String {
        self.named(key, key)
    }
}

/// Text inside a Mermaid string or label: quotes and statement separators as entities, line
/// breaks (written `\n` in PlantUML, or real ones) as `<br/>`.
fn text(s: &str) -> String {
    s.trim()
        .replace(';', "#59;")
        .replace('"', "#quot;")
        .replace("\\n", "<br/>")
        .replace('\n', "<br/>")
}

/// A source statement Mermaid cannot draw, kept as a comment line per line.
fn comment(out: &mut String, indent: &str, source: &str) {
    for line in source.lines() {
        out.push_str(&format!("{indent}%% {}\n", line.trim()));
    }
}

fn class(m: &Model) -> String {
    let (mut ids, mut spaces) = (Ids::default(), Ids::default());
    let mut out = String::from("classDiagram\n");
    let is_note = |id: &str| m.element(id).is_some_and(|e| e.kind == ElementKind::Note);

    // Mermaid namespaces do not nest: each package holding elements becomes one, named in full.
    let mut packages: Vec<Option<&str>> = vec![None];
    packages.extend(m.packages.iter().map(|p| Some(p.id.as_str())));
    for package in packages {
        let mut body = String::new();
        let indent = if package.is_some() { "    " } else { "  " };
        for e in m
            .elements
            .iter()
            .filter(|e| e.package.as_deref() == package && e.kind != ElementKind::Note)
        {
            class_decl(&mut body, indent, &mut ids, e);
        }
        match package {
            Some(p) if !body.is_empty() => {
                out.push_str(&format!("  namespace {} {{\n{body}  }}\n", spaces.get(p)));
            }
            _ => out.push_str(&body),
        }
    }

    // Notes linked to something, which Mermaid writes as `note for` it.
    let mut linked = HashSet::new();
    for r in m.relations.iter().filter(|r| !r.hidden) {
        let note = [&r.from, &r.to].into_iter().find(|id| is_note(id));
        if let Some(note) = note {
            linked.insert(note.as_str());
            let target = other_end(r, note);
            if !is_note(target) {
                let body = m
                    .element(note)
                    .and_then(|n| n.text.as_deref())
                    .unwrap_or("");
                out.push_str(&format!(
                    "  note for {} \"{}\"\n",
                    ids.get(target),
                    text(body)
                ));
            }
            continue;
        }
        let line = if r.dashed { ".." } else { "--" };
        let card = |c: &Option<String>| {
            c.as_ref()
                .map(|c| format!(" \"{}\"", text(c)))
                .unwrap_or_default()
        };
        let label = r
            .label
            .as_ref()
            .map(|l| format!(" : {}", text(l)))
            .unwrap_or_default();
        out.push_str(&format!(
            "  {}{} {}{line}{}{} {}{label}\n",
            ids.get(&r.from),
            card(&r.from_card),
            head(r.left_head, true),
            head(r.right_head, false),
            card(&r.to_card),
            ids.get(&r.to),
        ));
    }

    // Notes on nothing.
    for e in &m.elements {
        if e.kind == ElementKind::Note && !linked.contains(e.id.as_str()) {
            let body = text(e.text.as_deref().unwrap_or(""));
            out.push_str(&format!("  note \"{body}\"\n"));
        }
    }
    out
}

fn class_decl(out: &mut String, indent: &str, ids: &mut Ids, e: &crate::model::Element) {
    let id = ids.named(&e.id, &e.name);
    let generics = e
        .generics
        .as_ref()
        .map(|g| format!("~{}~", generic_tildes(g)))
        .unwrap_or_default();
    let label = if id == e.name {
        String::new()
    } else {
        format!("[\"{}\"]", text(&e.name))
    };
    let kind = match e.kind {
        ElementKind::Class => None,
        ElementKind::AbstractClass => Some("abstract"),
        ElementKind::Enum => Some("enumeration"),
        k => Some(k.keyword()),
    };
    let annotation: Vec<&str> = kind
        .into_iter()
        .chain(e.stereotypes.iter().map(String::as_str))
        .collect();
    let members: Vec<String> = e.members.iter().filter_map(|m| member(&m.text)).collect();
    out.push_str(&format!("{indent}class {id}{generics}{label}"));
    if annotation.is_empty() && members.is_empty() {
        out.push('\n');
        return;
    }
    out.push_str(" {\n");
    if !annotation.is_empty() {
        out.push_str(&format!("{indent}  <<{}>>\n", annotation.join(", ")));
    }
    for m in members {
        out.push_str(&format!("{indent}  {m}\n"));
    }
    out.push_str(&format!("{indent}}}\n"));
}

/// A member line in Mermaid's form: `{static}` / `{abstract}` as its `$` / `*` suffix, generic
/// brackets as tildes. `None` for a separator line, which Mermaid lacks.
fn member(src: &str) -> Option<String> {
    let s = src.trim();
    if s.is_empty() || is_separator(s) {
        return None;
    }
    let mut suffix = "";
    let mut s = s.to_string();
    for (tag, mark) in [
        ("{static}", "$"),
        ("{classifier}", "$"),
        ("{abstract}", "*"),
    ] {
        if let Some(i) = s.find(tag) {
            s.replace_range(i..i + tag.len(), "");
            suffix = mark;
        }
    }
    Some(format!(
        "{}{suffix}",
        generic_tildes(s.trim()).replace(['{', '}'], "")
    ))
}

fn generic_tildes(s: &str) -> String {
    s.replace(['<', '>'], "~")
}

/// The Mermaid form of an arrowhead, at the `left` or the right end of the line.
fn head(h: Head, left: bool) -> &'static str {
    match (h, left) {
        (Head::Triangle, true) => "<|",
        (Head::Triangle, false) => "|>",
        (Head::DiamondFilled, _) => "*",
        (Head::DiamondHollow, _) => "o",
        (Head::Arrow, true) => "<",
        (Head::Arrow, false) => ">",
        _ => "",
    }
}

fn sequence(m: &SequenceModel, src: &str) -> String {
    // The keys of the messages, which are where Mermaid can create a participant.
    fn message_keys<'a>(items: &'a [Item], keys: &mut HashSet<&'a str>) {
        for i in items {
            match i {
                Item::Message(msg) => _ = keys.insert(&msg.key),
                Item::Group(g) => g.sections.iter().for_each(|s| message_keys(&s.items, keys)),
                _ => {}
            }
        }
    }
    let mut messages = HashSet::new();
    message_keys(&m.items, &mut messages);
    let mut w = Seq {
        m,
        src,
        ids: Ids::default(),
        out: String::from("sequenceDiagram\n"),
        order: m.participants.iter().map(|p| p.id.as_str()).collect(),
        created: m
            .participants
            .iter()
            .filter(|p| p.created.as_deref().is_some_and(|k| messages.contains(k)))
            .map(|p| p.id.as_str())
            .collect(),
    };
    if let Some(t) = &m.title {
        w.out.push_str(&format!("  title {}\n", text(&t.text)));
    }
    if m.autonumber {
        w.out.push_str("  autonumber\n");
    }

    // `participants` is in display order.
    for run in m.participants.chunk_by(|a, b| a.in_box == b.in_box) {
        let boxed = run[0].in_box.and_then(|b| m.boxes.get(b));
        if let Some(b) = boxed {
            // Mermaid reads a leading word as a colour, so always give one.
            let color = match b.color.as_deref() {
                Some(c) if c.len() > 1 && c[1..].chars().all(|c| c.is_ascii_hexdigit()) => c,
                Some(c) => c.trim_start_matches('#'),
                None => "transparent",
            };
            w.line(
                "  box",
                &format!(
                    "{color} {}",
                    b.title.as_deref().map(text).unwrap_or_default()
                ),
            );
        }
        let indent = if boxed.is_some() { "    " } else { "  " };
        // A participant a message creates is declared there.
        for p in run {
            if !w.created.contains(p.id.as_str()) {
                let decl = w.declaration(p);
                w.out.push_str(&format!("{indent}{decl}\n"));
            }
        }
        if boxed.is_some() {
            w.out.push_str("  end\n");
        }
    }

    w.items(&m.items, "  ");
    w.out
}

struct Seq<'a> {
    m: &'a SequenceModel,
    src: &'a str,
    ids: Ids,
    out: String,
    /// The participants' ids, from the left.
    order: Vec<&'a str>,
    /// The participants a message creates.
    created: HashSet<&'a str>,
}

impl<'a> Seq<'a> {
    /// `start` and `rest` on a line, without a trailing space when `rest` is empty.
    fn line(&mut self, start: &str, rest: &str) {
        self.out.push_str(format!("{start} {rest}").trim_end());
        self.out.push('\n');
    }

    fn declaration(&mut self, p: &Participant) -> String {
        let id = self.ids.get(&p.id);
        let keyword = if p.kind == ParticipantKind::Actor {
            "actor"
        } else {
            "participant"
        };
        if id == p.label {
            format!("{keyword} {id}")
        } else {
            format!("{keyword} {id} as {}", text(&p.label))
        }
    }

    fn items(&mut self, items: &'a [Item], indent: &str) {
        for item in items {
            match item {
                Item::Message(msg) => self.message(msg, indent),
                Item::Note(n) => self.note(n, &[], indent),
                Item::Group(g) => self.group(g, indent),
                Item::Divider { label, .. } | Item::Delay { label, .. } => {
                    let label = label.as_deref().map(text).unwrap_or_else(|| "…".into());
                    self.across(&label, indent);
                }
                Item::Ref { over, text: t, .. } => {
                    let over: Vec<String> = over.iter().map(|p| self.ids.get(p)).collect();
                    self.out.push_str(&format!(
                        "{indent}note over {}: ref {}\n",
                        over.join(","),
                        text(t)
                    ));
                }
                Item::Raw { key, .. } if self.m.title.as_ref().is_some_and(|t| &t.key == key) => {}
                // Written once at the top; numbering that says more is kept as a comment.
                Item::Raw { text: t, .. } if t.trim().eq_ignore_ascii_case("autonumber") => {}
                // Bars are written from the ones the model computed, a creation at the message
                // that creates.
                Item::Lifecycle {
                    op: LifecycleOp::Activate | LifecycleOp::Deactivate,
                    ..
                } => {}
                Item::Lifecycle {
                    op: LifecycleOp::Create,
                    id,
                    ..
                } if self.created.contains(id.as_str()) => {}
                Item::Lifecycle { .. } | Item::Space { .. } | Item::Raw { .. } => {
                    comment(&mut self.out, indent, item.range().slice(self.src));
                }
            }
            self.bars(item.key(), indent);
        }
    }

    /// The activations that start or end at the item `key`.
    fn bars(&mut self, key: &str, indent: &str) {
        let acts = &self.m.activations;
        for a in acts.iter().filter(|a| a.to.as_deref() == Some(key)) {
            let id = self.ids.get(&a.participant);
            self.out.push_str(&format!("{indent}deactivate {id}\n"));
        }
        for a in acts.iter().filter(|a| a.from == key) {
            let id = self.ids.get(&a.participant);
            self.out.push_str(&format!("{indent}activate {id}\n"));
        }
    }

    fn message(&mut self, msg: &'a Message, indent: &str) {
        let (Some(from), Some(to)) = (msg.from.id(), msg.to.id()) else {
            // Mermaid has no edge of the diagram to start or end at.
            comment(&mut self.out, indent, msg.range.slice(self.src));
            return;
        };
        let key = Some(msg.key.as_str());
        for p in &self.m.participants {
            if p.created.as_deref() == key {
                let decl = self.declaration(p);
                self.out.push_str(&format!("{indent}create {decl}\n"));
            }
            if p.destroyed.as_deref() == key {
                let id = self.ids.get(&p.id);
                self.out.push_str(&format!("{indent}destroy {id}\n"));
            }
        }
        let line = if msg.dashed || msg.is_return {
            "--"
        } else {
            "-"
        };
        let tip = match msg.head {
            SeqHead::Cross => "x",
            SeqHead::None => "",
            SeqHead::Open | SeqHead::OpenHalfUp | SeqHead::OpenHalfDown => ")",
            _ => ">>",
        };
        let both = ![SeqHead::None, SeqHead::Cross].contains(&msg.tail);
        let arrow = if both && msg.head != SeqHead::None {
            format!("<<{line}>>")
        } else {
            format!("{line}{tip}")
        };
        let label = msg.label.as_deref().map(text).unwrap_or_default();
        let (a, b) = (self.ids.get(from), self.ids.get(to));
        // Mermaid wants text after the colon: a space when there is no label.
        self.out
            .push_str(&format!("{indent}{a}{arrow}{b}: {label}\n"));
        for n in &msg.notes {
            self.note(n, &[from, to], indent);
        }
    }

    /// `ends`: the participants of the message a note without participants of its own is on.
    fn note(&mut self, n: &Note, ends: &[&str], indent: &str) {
        let body = text(&n.text);
        let mut over: Vec<&str> = n.over.iter().map(String::as_str).collect();
        if over.is_empty() {
            over = ends.to_vec();
        }
        over.sort_by_key(|p| self.order.iter().position(|o| o == p));
        let (Some(&first), Some(&last)) = (over.first(), over.last()) else {
            return self.across(&body, indent);
        };
        let (place, who) = match n.placement {
            Placement::Across => return self.across(&body, indent),
            Placement::Left => ("left of", self.ids.get(first)),
            Placement::Right => ("right of", self.ids.get(last)),
            Placement::Over => ("over", self.span(first, last)),
        };
        self.out
            .push_str(&format!("{indent}note {place} {who}: {body}\n"));
    }

    /// A note over every participant: Mermaid's stand-in for dividers, delays and `note across`.
    fn across(&mut self, body: &str, indent: &str) {
        if let (Some(&first), Some(&last)) = (self.order.first(), self.order.last()) {
            let over = self.span(first, last);
            self.out
                .push_str(&format!("{indent}note over {over}: {body}\n"));
        }
    }

    /// The participants from `first` to `last`, as a note over them names them.
    fn span(&mut self, first: &str, last: &str) -> String {
        if first == last {
            self.ids.get(first)
        } else {
            format!("{},{}", self.ids.get(first), self.ids.get(last))
        }
    }

    fn group(&mut self, g: &'a Group, indent: &str) {
        // Mermaid has no plain labelled group: a `rect` frames it, its label kept as a comment.
        let (open, more) = match g.kind {
            GroupKind::Alt => (Some("alt"), Some("else")),
            GroupKind::Par => (Some("par"), Some("and")),
            GroupKind::Critical => (Some("critical"), Some("option")),
            GroupKind::Opt => (Some("opt"), None),
            GroupKind::Loop => (Some("loop"), None),
            GroupKind::Break => (Some("break"), None),
            GroupKind::Group | GroupKind::Partition => (None, None),
        };
        let inner = format!("{indent}  ");
        for (i, s) in g.sections.iter().enumerate() {
            let label = s.label.as_deref().map(text).unwrap_or_default();
            match (i, open, more) {
                (0, Some(open), _) => self.line(&format!("{indent}{open}"), &label),
                (0, None, _) => {
                    self.out
                        .push_str(&format!("{indent}rect rgba(128, 128, 128, 0.1)\n"));
                    if !label.is_empty() {
                        self.out.push_str(&format!("{inner}%% {label}\n"));
                    }
                }
                (_, _, Some(more)) => self.line(&format!("{indent}{more}"), &label),
                _ => comment(&mut self.out, &inner, s.head_range.slice(self.src)),
            }
            self.items(&s.items, &inner);
        }
        self.out.push_str(&format!("{indent}end\n"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mermaid(src: &str) -> String {
        to_mermaid(&crate::read(src), src)
    }

    #[test]
    fn class_diagram_keeps_classes_members_packages_relations_and_notes() {
        let src = r#"@startuml
package shop.orders {
  class "Order Line" as OL <<Persistent>> {
    {static} +count : int
    -- private --
    -items : List<Item>
    {abstract} +total() : double
  }
  interface Priced<T>
}
abstract class end
enum Color
class Base
class Item extends Base
OL "1" *-- "many" Item : holds; "all"
Item ..|> Priced
Item -[hidden]- Color
Item --> end
note "Sold by weight" as N
N .. Item
note "On nothing" as F
@enduml
"#;
        assert_eq!(
            mermaid(src),
            r#"classDiagram
  class end_["end"] {
    <<abstract>>
  }
  class Color {
    <<enumeration>>
  }
  class Base
  class Item
  namespace shop_orders {
    class Order_Line["Order Line"] {
      <<Persistent>>
      +count : int$
      -items : List~Item~
      +total() : double*
    }
    class Priced~T~ {
      <<interface>>
    }
  }
  Item --|> Base
  Order_Line "1" *-- "many" Item : holds#59; #quot;all#quot;
  Item ..|> Priced
  Item --> end_
  note for Item "Sold by weight"
  note "On nothing"
"#
        );
    }

    #[test]
    fn sequence_diagram_keeps_participants_messages_bars_notes_and_groups() {
        let src = r#"@startuml
title Checkout
autonumber
actor "Shop user" as U
box "Back end" #LightBlue
participant Api
database Db
end box
U -> Api ++ : order; now
Api -> Db : "load"
Db --> Api
note left : read
Api ->x Db : lost
Api <-> Db : sync
create Cache
Api -> Cache : new
Api -> Cache !! : drop
alt found
  Api ->> U : ok
else missing
  Api -->> U : no
end
group retries
  U -> Api
end
== Later ==
note across : all
[-> Api : from outside
return done
@enduml
"#;
        assert_eq!(
            mermaid(src),
            r#"sequenceDiagram
  title Checkout
  autonumber
  actor U as Shop user
  box LightBlue Back end
    participant Api
    participant Db
  end
  U->>Api: order#59; now
  activate Api
  Api->>Db: #quot;load#quot;
  Db-->>Api: 
  note left of Api: read
  Api-xDb: lost
  Api<<->>Db: sync
  create participant Cache
  Api->>Cache: new
  destroy Cache
  Api->>Cache: drop
  alt found
    Api-)U: ok
  else missing
    Api--)U: no
  end
  rect rgba(128, 128, 128, 0.1)
    %% retries
    U->>Api: 
  end
  note over U,Cache: Later
  note over U,Cache: all
  %% [-> Api : from outside
  Api-->>U: done
  deactivate Api
"#
        );
    }
}

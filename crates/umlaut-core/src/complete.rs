//! Names to complete in the source: what a reference being typed can name, each written the
//! shortest way that resolves to it from where it is typed.

use std::collections::HashSet;

use serde::Serialize;

use crate::diagram::DiagramKind;
use crate::model::{ElementKind, Lookup, analyze, find, find_in_clause, short_name};
use crate::parser;
use crate::sequence::{self, ParticipantKind, parser::SeqParse};
use crate::syntax::{SyntaxKind::*, SyntaxNode};

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Completion {
    /// What to write: the shortest name that resolves to the element or participant there,
    /// quoted when it must be.
    pub text: String,
    pub kind: CompletionKind,
    /// The owning package of an element; the label of a participant drawn under another name.
    pub detail: Option<String>,
}

/// `{"element": "class"}` or `{"participant": "actor"}`: some kinds (`entity`) are both.
#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CompletionKind {
    Element(ElementKind),
    Participant(ParticipantKind),
}

/// Stands in for the word being typed, so the text reads as it will once a name is there and the
/// half-typed word declares nothing.
const HOLE: &str = "umlaut_completion_hole";

/// Names to complete while the word at `from..to` (byte offsets) is typed: empty unless the word
/// is where a reference goes (an end of a relation or message, a type in a member, a clause, a
/// note's target, the start of a statement). A text that does not decide its diagram type names
/// nothing a reference could name, and is read as a class diagram.
pub fn completions(src: &str, from: usize, to: usize) -> Vec<Completion> {
    let text = format!("{}{HOLE}{}", &src[..from], &src[to..]);
    let parse = sequence::parser::parse(&text);
    match parse.kind.unwrap_or(DiagramKind::Class) {
        DiagramKind::Class => elements(&text, from),
        DiagramKind::Sequence => participants(&text, &parse, from),
    }
}

/// Where the hole at `at` sits, when a reference goes there.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Place {
    /// An `extends` / `implements` clause, which looks names up more narrowly.
    Clause,
    Reference,
}

fn place(root: &SyntaxNode, text: &str, at: usize) -> Option<Place> {
    let token = root.token_at_offset((at as u32).into()).right_biased()?;
    let parent = token.parent()?;
    match (token.kind(), parent.kind()) {
        (WORD, NAME_REF) if parent.parent().is_some_and(|p| p.kind() == CLAUSE) => {
            Some(Place::Clause)
        }
        (WORD, NAME_REF) => Some(Place::Reference),
        // A type: `-items: List<Line>`.
        (TEXT, MEMBER) if text[..at].trim_end().ends_with([':', '<']) => Some(Place::Reference),
        // A statement not finished yet, the hole first: `Ord`, `Order -->`.
        (TEXT, OTHER) if usize::from(token.text_range().start()) == at => Some(Place::Reference),
        _ => None,
    }
}

fn participants(text: &str, parse: &SeqParse, at: usize) -> Vec<Completion> {
    if place(&SyntaxNode::new_root(parse.green.clone()), text, at).is_none() {
        return Vec::new();
    }
    sequence::model::build(text, parse)
        .participants
        .into_iter()
        .filter(|p| p.id != HOLE)
        .map(|p| Completion {
            text: sequence::edit::written(&p.id),
            kind: CompletionKind::Participant(p.kind),
            detail: (p.label != p.id).then_some(p.label),
        })
        .collect()
}

fn elements(text: &str, at: usize) -> Vec<Completion> {
    let Some(place) = place(&parser::parse(text).syntax(), text, at) else {
        return Vec::new();
    };
    let model = analyze(text);
    // The innermost package the hole is in.
    let scope = model
        .package_stmts
        .iter()
        .filter(|s| s.range.start as usize <= at && at < s.range.end as usize)
        .min_by_key(|s| s.range.end - s.range.start)
        .map_or("", |s| s.id.as_str());
    let ids: HashSet<&str> = model.elements.iter().map(|e| e.id.as_str()).collect();
    let exists = |id: &str| ids.contains(id);
    let resolves = |code: &str, id: &str| match place {
        Place::Clause => find_in_clause(exists, scope, code).as_deref() == Some(id),
        Place::Reference => matches!(
            find(exists, ids.iter().copied(), scope, code),
            Lookup::Found { id: found } if found == id
        ),
    };
    model
        .elements
        .iter()
        .filter(|e| !e.anonymous && short_name(&e.id) != HOLE)
        .map(|e| {
            // The id's last segments, shortest first, then the whole id; else written from the
            // root, which always resolves.
            let suffixes =
                e.id.char_indices()
                    .filter(|&(_, c)| c == '.')
                    .map(|(i, _)| &e.id[i + 1..]);
            let name = suffixes
                .rev()
                .chain([e.id.as_str()])
                .find(|s| resolves(s, &e.id))
                .map_or_else(|| format!(".{}", e.id), str::to_string);
            Completion {
                text: crate::edit::quote_if_needed(&name),
                kind: CompletionKind::Element(e.kind),
                detail: e.package.clone(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The names offered where `|` stands in `src`, as `text` (or `text detail`).
    fn offered(src: &str) -> Vec<String> {
        let at = src.find('|').unwrap();
        let src = src.replacen('|', "", 1);
        let from = src[..at]
            .rfind(|c: char| !(c.is_alphanumeric() || "_$.".contains(c)))
            .map_or(0, |i| i + 1);
        let mut names: Vec<String> = completions(&src, from, at)
            .into_iter()
            .map(|c| match c.detail {
                Some(d) => format!("{} {d}", c.text),
                None => c.text,
            })
            .collect();
        names.sort();
        names
    }

    #[test]
    fn names_resolve_from_the_package_typed_in() {
        let src = "package shop {\n  class Order\n  package billing {\n    class Invoice\n  }\n}\npackage crm {\n  class Order\n}\nclass Root\n";
        // Inside `shop`: its own `Order` by short name, `crm`'s by its id, the unique `Invoice` by
        // its short name.
        let inside = format!("{src}package shop {{\n  Order --> Ord|\n}}\n");
        assert_eq!(
            offered(&inside),
            [
                "Invoice shop.billing",
                "Order shop",
                "Root",
                "crm.Order crm"
            ]
        );
        // At the root `Order` is ambiguous: both are written by their ids. `Invoice` is unique.
        assert_eq!(
            offered(&format!("{src}Root --> |\n")),
            [
                "Invoice shop.billing",
                "Root",
                "crm.Order crm",
                "shop.Order shop"
            ]
        );
    }

    #[test]
    fn half_typed_word_declares_nothing() {
        assert_eq!(offered("class Order\nOrd|\n"), ["Order"]);
        assert_eq!(offered("class Order\nOrder --> Li|\n"), ["Order"]);
        assert_eq!(
            offered("class \"Order Line\"\nclass A\nA --> |\n"),
            ["\"Order Line\"", "A"]
        );
    }

    #[test]
    fn offered_only_where_a_reference_goes() {
        let decl = "class Order\nclass Line {\n  -order: Ord|\n}\n";
        assert_eq!(offered(decl), ["Line", "Order"]);
        for src in [
            "class Order\nclass Ord|\n",
            "class Order\nOrder --> Order : ow|\n",
            "class Order\n' Ord|\n",
            "class Order\nclass Line {\n  -ord|\n}\n",
            "class Order\nnote \"Ord|\" as N\n",
        ] {
            assert_eq!(offered(src), Vec::<String>::new(), "{src}");
        }
    }

    #[test]
    fn clauses_use_their_narrower_lookup() {
        let src = "package a {\n  class Base\n}\npackage b {\n  class Mine extends |\n}\n";
        // From `b`, a plain `Base` would make a new class: only the id resolves.
        assert_eq!(offered(src), ["Mine b", "a.Base a"]);
    }

    #[test]
    fn sequence_participants() {
        let src = "participant \"Bob Smith\" as Bob\nactor Alice\nAlice -> B|\n";
        assert_eq!(offered(src), ["Alice", "Bob Bob Smith"]);
        assert_eq!(offered("Alice -> Bob\nBob -> |\n"), ["Alice", "Bob"]);
        assert_eq!(
            offered("participant Alice\nparticipant A|\n"),
            Vec::<String>::new()
        );
        assert_eq!(offered("Alice -> Bob : hi A|\n"), Vec::<String>::new());
    }
}

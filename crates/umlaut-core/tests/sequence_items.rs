//! Canvas edits of any statement of a sequence diagram's body (`sequence/items.rs`): a divider or a
//! delay written into a slot, relabelled (as a message is) and deleted, as minimal text edits that keep comments,
//! formatting and what the other statements say.

use umlaut_core::sequence::{
    self, Item, ItemSpec, Slot, StatementRef, add_item, delete_blocks, delete_item, set_item_label,
    set_title,
};
use umlaut_core::{Cause, EditError, apply};

/// Dividers and delays with and without labels, written loosely, in and out of a group; comments.
const DOC: &str = "\
@startuml
participant Alice
participant Bob

' the start
Alice -> Bob : order
==  Checkout  ==
alt paid
  ' paid by card
  Bob -> Alice : ok
  ...5 minutes later...
else
  ====
end
...
Bob -> Alice : bye
@enduml
";

fn items(src: &str) -> Vec<Item> {
    fn flat(items: &[Item], out: &mut Vec<Item>) {
        for item in items {
            out.push(item.clone());
            if let Item::Group(g) = item {
                g.sections.iter().for_each(|s| flat(&s.items, out));
            }
        }
    }
    let mut out = Vec::new();
    flat(&sequence::analyze(src).items, &mut out);
    out
}

/// The `n`th statement of type `kind`, in text order.
fn nth(src: &str, kind: &str, n: usize) -> StatementRef {
    let item = items(src).into_iter().filter(|i| i.kind() == kind).nth(n);
    let item = item.unwrap_or_else(|| panic!("{kind} {n}"));
    StatementRef {
        at: item.range().start,
        kind: kind.into(),
    }
}

fn divider(label: Option<&str>) -> ItemSpec {
    ItemSpec::Divider {
        label: label.map(str::to_string),
    }
}

fn delay(label: Option<&str>) -> ItemSpec {
    ItemSpec::Delay {
        label: label.map(str::to_string),
    }
}

fn refusal<T: std::fmt::Debug>(result: Result<T, EditError>) -> String {
    result.unwrap_err().message
}

/// The lines `after` has that `before` has not, and the reverse.
fn changed(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let only = |a: &str, b: &str| {
        let lines = a.lines().filter(|l| !b.lines().any(|x| x == *l));
        lines.map(str::to_string).collect::<Vec<_>>()
    };
    (only(after, before), only(before, after))
}

/// The labels of the dividers and delays of `src`, in text order.
fn bands(src: &str) -> Vec<(&'static str, Option<String>)> {
    let band = |item: Item| match item {
        Item::Divider { label, .. } => Some(("divider", label)),
        Item::Delay { label, .. } => Some(("delay", label)),
        _ => None,
    };
    items(src).into_iter().filter_map(band).collect()
}

#[test]
fn add_writes_a_divider_or_a_delay_into_the_slot_with_the_blanks_beside_it() {
    let in_alt = Slot::Before {
        before: nth(DOC, "message", 1),
    };
    let end_of_else = Slot::EndOf {
        end_of: nth(DOC, "group", 0),
        section: 1,
    };
    let cases = [
        (&in_alt, divider(Some(" Paid ")), "  == Paid ==", "alt paid"),
        (&in_alt, delay(Some("later")), "  ...later...", "alt paid"),
        (&end_of_else, divider(None), "  == ==", "  ===="),
        (
            &Slot::End { end: true },
            delay(None),
            "...",
            "Bob -> Alice : bye",
        ),
        (
            &Slot::End { end: true },
            delay(Some("  ")),
            "...",
            "Bob -> Alice : bye",
        ),
    ];
    for (slot, spec, line, above) in cases {
        let add = add_item(DOC, slot, &spec).unwrap();
        let text = apply(DOC, &add.edits);
        assert_eq!(changed(DOC, &text).1, Vec::<String>::new(), "{spec:?}");
        assert!(
            text.contains(&format!("{above}\n{line}\n")),
            "{spec:?}:\n{text}"
        );
        assert!(text[add.at as usize..].starts_with(line.trim()), "{spec:?}");
    }
    // The comment right above the statement it goes before stays with that statement.
    let first = Slot::Before {
        before: nth(DOC, "message", 0),
    };
    let text = apply(DOC, &add_item(DOC, &first, &delay(None)).unwrap().edits);
    assert!(
        text.contains("\n...\n' the start\nAlice -> Bob : order\n"),
        "{text}"
    );

    // A body of declarations only: set apart from them by a blank line.
    let src = "@startuml\nactor Alice\n@enduml\n";
    let text = apply(
        src,
        &add_item(src, &Slot::End { end: true }, &divider(Some("Go")))
            .unwrap()
            .edits,
    );
    assert_eq!(text, "@startuml\nactor Alice\n\n== Go ==\n@enduml\n");
}

#[test]
fn add_refuses_a_label_plantuml_would_read_otherwise_and_a_place_inside_a_block() {
    let end = Slot::End { end: true };
    assert_eq!(
        refusal(add_item(DOC, &end, &divider(Some("a\nb")))),
        "a divider's label is one line"
    );
    assert_eq!(
        refusal(add_item(DOC, &end, &delay(Some("a\rb")))),
        "a delay's label is one line"
    );
    assert_eq!(
        refusal(add_item(DOC, &end, &divider(Some("=x")))),
        "a divider's label cannot start or end with `=`"
    );
    let src = "@startuml\nA -> B\nnote left of A: one\n/ note right of B: two\n@enduml\n";
    let beside = Slot::Before {
        before: nth(src, "note", 1),
    };
    assert_eq!(
        refusal(add_item(src, &beside, &divider(None))),
        "nothing goes between a note and the `/ note` beside it"
    );
    // Between a message and the note that hangs on it, nothing is a slot: the next one is under it.
    let src = "@startuml\nA -> B\nnote right: on it\nB -> A\n@enduml\n";
    let under = Slot::Before {
        before: nth(src, "message", 1),
    };
    let text = apply(src, &add_item(src, &under, &delay(None)).unwrap().edits);
    assert_eq!(
        text,
        "@startuml\nA -> B\nnote right: on it\n...\nB -> A\n@enduml\n"
    );

    // The JSON the canvas sends.
    let specs: Vec<ItemSpec> = serde_json::from_str(
        r#"[{"type":"divider","label":"x"},{"type":"delay","label":null},{"type":"message","from":{"id":"A"},"to":{"id":"B"},"head":"filled","dashed":false,"label":null}]"#,
    )
    .unwrap();
    assert!(matches!(
        specs[..],
        [
            ItemSpec::Divider { .. },
            ItemSpec::Delay { label: None },
            ItemSpec::Message(_)
        ]
    ));
}

#[test]
fn set_label_rewrites_only_the_label_when_there_is_one_before_and_after() {
    let relabel = |src: &str, r: &StatementRef, label: &str| {
        let edit = set_item_label(src, r, label).unwrap();
        let text = apply(src, &edit.edits);
        assert_eq!(edit.at, r.at, "{label}: the statement stays where it is");
        let (added, removed) = changed(src, &text);
        assert_eq!(removed.len(), added.len().min(1));
        (added.first().cloned().unwrap_or_default(), text)
    };
    let checkout = nth(DOC, "divider", 0);
    assert_eq!(relabel(DOC, &checkout, " Pay ").0, "==  Pay  ==");
    assert_eq!(relabel(DOC, &checkout, "").0, "== ==");
    let empty = nth(DOC, "divider", 1);
    assert_eq!(relabel(DOC, &empty, "Other").0, "  == Other ==");
    let later = nth(DOC, "delay", 0);
    assert_eq!(relabel(DOC, &later, "an hour").0, "  ...an hour...");
    assert_eq!(relabel(DOC, &later, " ").0, "  ...");
    let bare = nth(DOC, "delay", 1);
    let (line, text) = relabel(DOC, &bare, "then");
    assert_eq!(line, "...then...");
    assert_eq!(
        bands(&text),
        [
            ("divider", Some("Checkout".into())),
            ("delay", Some("5 minutes later".into())),
            ("divider", None),
            ("delay", Some("then".into())),
        ]
    );
    // The label it has: nothing to write.
    assert!(
        set_item_label(DOC, &checkout, "Checkout")
            .unwrap()
            .edits
            .is_empty()
    );

    assert_eq!(
        refusal(set_item_label(DOC, &checkout, "x==")),
        "a divider's label cannot start or end with `=`"
    );
    // A message's label, as `update_message` writes it.
    assert_eq!(
        relabel(DOC, &nth(DOC, "message", 0), "buy").0,
        "Alice -> Bob : buy"
    );
    let gone = StatementRef {
        at: checkout.at + 1,
        kind: "divider".into(),
    };
    assert_eq!(
        refusal(set_item_label(DOC, &gone, "x")),
        "the divider is no longer there"
    );
}

#[test]
fn delete_takes_the_statement_with_what_depends_on_it_and_nothing_else() {
    for (kind, n, line) in [
        ("divider", 0, "==  Checkout  =="),
        ("delay", 0, "  ...5 minutes later..."),
        ("divider", 1, "  ===="),
        ("delay", 1, "..."),
    ] {
        let text = apply(DOC, &delete_item(DOC, &nth(DOC, kind, n)).unwrap());
        assert_eq!(
            changed(DOC, &text),
            (vec![], vec![line.to_string()]),
            "{line}"
        );
    }
    // A group with all it holds; an emptied section stays.
    let text = apply(DOC, &delete_item(DOC, &nth(DOC, "group", 0)).unwrap());
    assert!(
        text.contains("==  Checkout  ==\n...\nBob -> Alice : bye\n"),
        "{text}"
    );
    assert!(!text.contains("' paid by card"));
    // A note with the `/ note` beside it.
    let src = "@startuml\nA -> B\nnote over A: one\n/ note over B: two\nB -> A\n@enduml\n";
    let text = apply(src, &delete_item(src, &nth(src, "note", 0)).unwrap());
    assert_eq!(text, "@startuml\nA -> B\nB -> A\n@enduml\n");
}

#[test]
fn delete_blocks_takes_the_rows_with_the_comments_right_above_them_and_keeps_those_set_apart() {
    // From the divider to the delay under the group, either first: the group and all it holds.
    let (first, last) = (nth(DOC, "divider", 0), nth(DOC, "delay", 1));
    for (a, b) in [(&first, &last), (&last, &first)] {
        let text = apply(DOC, &delete_blocks(DOC, a, b).unwrap());
        assert_eq!(
            text,
            "@startuml\nparticipant Alice\nparticipant Bob\n\n' the start\nAlice -> Bob : order\nBob -> Alice : bye\n@enduml\n"
        );
    }
    // Rows of one section, inside a group, with the comment right above the first.
    let (ok, later) = (nth(DOC, "message", 1), nth(DOC, "delay", 0));
    let text = apply(DOC, &delete_blocks(DOC, &ok, &later).unwrap());
    assert!(text.contains("alt paid\nelse\n"), "{text}");
    // A blank line sets a comment apart: it stays, with the blank lines; the comments right above
    // a row go with it.
    let src = "A -> B : one\n' keep me\n\n' about two\n' and more\nB -> A : two\n' about three\nA -> B : three\n";
    let (one, two) = (nth(src, "message", 0), nth(src, "message", 1));
    let text = apply(src, &delete_blocks(src, &one, &two).unwrap());
    assert_eq!(text, "' keep me\n\n' about three\nA -> B : three\n");
    let text = apply(src, &delete_item(src, &two).unwrap());
    assert_eq!(
        text,
        "A -> B : one\n' keep me\n\n' about three\nA -> B : three\n"
    );
    // Rows of different sections are refused.
    assert_eq!(
        refusal(delete_blocks(DOC, &later, &nth(DOC, "divider", 1))),
        "the rows to delete are in different groups: select rows of one section, or the group around them"
    );
}

#[test]
fn set_title_rewrites_writes_or_removes_a_one_line_title_and_leaves_a_block_to_the_source() {
    const TITLED: &str = include_str!("../../../fixtures/sequence/title.puml");
    let title = |src: &str| sequence::analyze(src).title.map(|t| t.text);
    assert_eq!(title(TITLED).as_deref(), Some("Order <b>flow</b>"));

    // Only its text changes; the same text is no edit, and a blank one removes the line.
    let text = apply(TITLED, &set_title(TITLED, " Checkout ").unwrap());
    assert_eq!(
        changed(TITLED, &text),
        (
            vec!["title   Checkout".into()],
            vec!["title   Order <b>flow</b>".into()]
        )
    );
    assert!(set_title(&text, "Checkout").unwrap().is_empty());
    let none = apply(TITLED, &set_title(TITLED, "").unwrap());
    assert_eq!(
        changed(TITLED, &none),
        (vec![], vec!["title   Order <b>flow</b>".into()])
    );
    assert_eq!(title(&none), None);
    assert!(set_title(&none, " ").unwrap().is_empty());

    // Written under `@startuml`, a raw row of the body before the others.
    let back = apply(&none, &set_title(&none, "Order <b>flow</b>").unwrap());
    assert!(
        back.starts_with("@startuml\ntitle Order <b>flow</b>\n' A one-line"),
        "{back}"
    );
    assert_eq!(title(&back).as_deref(), Some("Order <b>flow</b>"));
    let key = sequence::analyze(&back).title.unwrap().key;
    assert_eq!(sequence::analyze(&back).items[0].key(), key);
    assert_eq!(
        apply("A -> B\n", &set_title("A -> B\n", "T").unwrap()),
        "title T\nA -> B\n"
    );

    // A block, or a title without text, is no title to draw; a block stays the source's.
    let block = "@startuml\ntitle\n  Two\n  lines\nend title\nA -> B\n@enduml\n";
    assert_eq!(title(block), None);
    assert_eq!(title("@startuml\ntitle\nA -> B\n@enduml\n"), None);
    let refused = set_title(block, "One");
    assert_eq!(
        refused.clone().unwrap_err().cause,
        Some(Cause::Source { at: 10 })
    );
    assert_eq!(
        refusal(refused),
        "the title spans lines: change it in the source"
    );
    // Inside a group it is no diagram title.
    assert_eq!(
        title("@startuml\ngroup g\ntitle Inner\nA -> B\nend\n@enduml\n"),
        None
    );
}

//! Canvas edits of a sequence diagram's messages (`sequence/messages.rs`, written and deleted as
//! any statement by `sequence/items.rs`): each is a minimal text edit that keeps comments,
//! formatting and what the statements around the message say.

use umlaut_core::sequence::{
    self, End, Item, ItemEdit, ItemSpec, MessageSpec, SeqHead, Slot, StatementRef, add_item,
    add_reply, delete_item, set_autonumber, update_message,
};
use umlaut_core::{Cause, EditError, apply};

/// Declared participants and one only messages name, a message with a bar and a note, an arrow
/// written backwards with a colour, groups with and without statements, a comment.
const SHOP: &str = "\
@startuml
' the shop
actor Alice
participant Bob

Alice -> Bob ++ : order
note right: checks it
Bob <-[#red]- Alice : again
alt paid
  Bob ->> Carol : Paid
else declined
  ' nothing yet
end
loop
end
Bob --> Alice -- : done
@enduml
";

fn end(id: &str) -> End {
    End::Participant { id: id.into() }
}

fn spec(from: &str, to: &str, head: SeqHead, dashed: bool, label: Option<&str>) -> MessageSpec {
    MessageSpec {
        from: end(from),
        to: end(to),
        head,
        dashed,
        label: label.map(str::to_string),
        activate: None,
        deactivate: None,
    }
}

fn call(from: &str, to: &str, label: &str) -> MessageSpec {
    spec(from, to, SeqHead::Filled, false, Some(label))
}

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

fn at(item: &Item) -> StatementRef {
    StatementRef {
        at: item.range().start,
        kind: item.kind().into(),
    }
}

/// The message labelled `label`, or the group of kind `label`.
fn find(src: &str, label: &str) -> StatementRef {
    let named = |item: &Item| match item {
        Item::Message(m) => m.label.as_deref() == Some(label),
        Item::Group(g) => format!("{:?}", g.kind).to_lowercase() == label,
        _ => false,
    };
    at(items(src).iter().find(|i| named(i)).expect(label))
}

/// The message labelled `label` as a spec, to change one thing of.
fn said(src: &str, label: &str) -> MessageSpec {
    let all = items(src);
    let found = all.iter().find_map(|i| match i {
        Item::Message(m) if m.label.as_deref() == Some(label) => Some(m),
        _ => None,
    });
    let m = found.expect(label);
    MessageSpec {
        from: m.from.clone(),
        to: m.to.clone(),
        head: m.head,
        dashed: m.dashed,
        label: m.label.clone(),
        activate: None,
        deactivate: None,
    }
}

fn add_message(src: &str, slot: &Slot, spec: &MessageSpec) -> Result<ItemEdit, EditError> {
    add_item(src, slot, &ItemSpec::Message(spec.clone()))
}

fn refusal<T: std::fmt::Debug>(result: Result<T, EditError>) -> String {
    result.unwrap_err().message
}

fn cause<T: std::fmt::Debug>(result: Result<T, EditError>) -> Option<Cause> {
    result.unwrap_err().cause
}

/// The lines `after` has that `before` has not, and the reverse.
fn changed(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let only = |a: &str, b: &str| {
        let lines = a.lines().filter(|l| !b.lines().any(|x| x == *l));
        lines.map(str::to_string).collect::<Vec<_>>()
    };
    (only(after, before), only(before, after))
}

/// `src` with the message `label` updated by `change`: the line written for it.
fn updated(src: &str, label: &str, change: impl FnOnce(&mut MessageSpec)) -> String {
    let mut spec = said(src, label);
    change(&mut spec);
    let edit = update_message(src, &find(src, label), &spec).unwrap();
    let text = apply(src, &edit.edits);
    let line = text[edit.at as usize..].lines().next().unwrap().to_string();
    let (added, removed) = changed(src, &text);
    assert_eq!(added, [text.lines().find(|l| l.trim() == line).unwrap()]);
    assert_eq!(removed.len(), 1, "one line changes");
    line
}

#[test]
fn add_writes_one_line_into_the_slot_with_the_blanks_of_the_statement_beside_it() {
    let before = |label: &str| Slot::Before {
        before: find(SHOP, label),
    };
    let end_of = |kind: &str, section: usize| Slot::EndOf {
        end_of: find(SHOP, kind),
        section,
    };
    // The slot, and the lines around the new one.
    let slots = [
        (before("order"), "\n", "Alice -> Bob ++ : order"),
        (
            before("again"),
            "note right: checks it",
            "Bob <-[#red]- Alice : again",
        ),
        (before("Paid"), "alt paid", "  Bob ->> Carol : Paid"),
        (end_of("alt", 0), "  Bob ->> Carol : Paid", "else declined"),
        // A section without a statement: one level under its group, as the text nests.
        (end_of("alt", 1), "else declined", "  ' nothing yet"),
        (end_of("loop", 0), "loop", "end"),
        (
            Slot::End { end: true },
            "Bob --> Alice -- : done",
            "@enduml",
        ),
    ];
    for (slot, above, below) in slots {
        let add = add_message(SHOP, &slot, &call("Bob", "Alice", "new")).unwrap();
        let text = apply(SHOP, &add.edits);
        let nested = below.starts_with(' ') || above.starts_with(' ') || below == "end";
        let line = if nested {
            "  Bob -> Alice : new"
        } else {
            "Bob -> Alice : new"
        };
        let around = format!("{above}\n{line}\n{below}").replace("\n\n", "\n");
        assert!(text.contains(&around), "{slot:?}:\n{text}");
        assert_eq!(changed(SHOP, &text), (vec![line.to_string()], vec![]));
        assert!(text[add.at as usize..].starts_with("Bob -> Alice : new\n"));
    }
}

#[test]
fn add_writes_the_arrow_for_the_head_and_the_line_and_no_colon_without_a_label() {
    let arrows = [
        (SeqHead::Filled, false, "->"),
        (SeqHead::Open, false, "->>"),
        (SeqHead::Filled, true, "-->"),
        (SeqHead::Open, true, "-->>"),
    ];
    for (head, dashed, arrow) in arrows {
        for (label, written) in [
            (None, ""),
            (Some("  "), ""),
            (Some(" hi\\nyou "), " : hi\\nyou"),
        ] {
            let say = spec("Bob", "Bob", head, dashed, label);
            let add = add_message(SHOP, &Slot::End { end: true }, &say).unwrap();
            let line = format!("Bob {arrow} Bob{written}\n@enduml");
            assert!(apply(SHOP, &add.edits).contains(&line), "{line}");
        }
    }
}

#[test]
fn add_starts_a_body_under_the_declarations_and_nests_by_four_blanks_where_nothing_nests_yet() {
    let src = "@startuml\nactor Alice\nactor Bob\n@enduml\n";
    let add = add_message(src, &Slot::End { end: true }, &call("Alice", "Bob", "hi")).unwrap();
    assert_eq!(
        apply(src, &add.edits),
        "@startuml\nactor Alice\nactor Bob\n\nAlice -> Bob : hi\n@enduml\n"
    );

    let src = "@startuml\nA -> B\nopt\nend";
    let slot = Slot::EndOf {
        end_of: find(src, "opt"),
        section: 0,
    };
    let add = add_message(src, &slot, &call("B", "A", "hi")).unwrap();
    assert_eq!(
        apply(src, &add.edits),
        "@startuml\nA -> B\nopt\n    B -> A : hi\nend"
    );
    // A text that ends without a line break.
    let add = add_message(src, &Slot::End { end: true }, &call("B", "A", "hi")).unwrap();
    assert_eq!(
        apply(src, &add.edits),
        "@startuml\nA -> B\nopt\nend\nB -> A : hi\n"
    );
}

#[test]
fn an_edit_that_would_move_a_participant_declares_it_where_it_is() {
    let src = "@startuml\nAlice -> Bob : one\nBob -> Carol : two\n@enduml\n";
    let ids = |text: &str| {
        let all = sequence::analyze(text).participants;
        all.into_iter().map(|p| p.id).collect::<Vec<_>>()
    };
    // Carol named first, a message that was Bob's first mention retargeted, Carol's only one deleted.
    let before = Slot::Before {
        before: find(src, "one"),
    };
    let add = add_message(src, &before, &call("Carol", "Alice", "zero")).unwrap();
    let mut two = said(src, "one");
    two.to = end("Carol");
    let texts = [
        apply(src, &add.edits),
        apply(
            src,
            &update_message(src, &find(src, "one"), &two).unwrap().edits,
        ),
        apply(src, &delete_item(src, &find(src, "two")).unwrap()),
    ];
    for text in &texts {
        assert_eq!(ids(text), ["Alice", "Bob", "Carol"], "{text}");
    }
    assert_eq!(
        texts[0],
        "@startuml\nparticipant Alice\nparticipant Bob\n\nCarol -> Alice : zero\nAlice -> Bob : one\nBob -> Carol : two\n@enduml\n"
    );
    assert!(texts[2].contains("participant Carol\n\nAlice -> Bob : one\n@enduml"));
    // The message is found again under the declarations.
    assert!(texts[0][add.at as usize..].starts_with("Carol -> Alice : zero"));
}

#[test]
fn update_rewrites_only_what_changes_and_keeps_the_side_the_arrow_points_to() {
    let line = |label: &str, change: fn(&mut MessageSpec)| updated(SHOP, label, change);
    // The label: the bar's `++` and the colon stay.
    assert_eq!(
        line("order", |s| s.label = Some("buy".into())),
        "Alice -> Bob ++ : buy"
    );
    assert_eq!(line("order", |s| s.label = None), "Alice -> Bob ++");
    assert_eq!(
        line("order", |s| s.label = Some(" ".into())),
        "Alice -> Bob ++"
    );
    // The ends of an arrow written backwards, which stays so, with its colour.
    assert_eq!(
        line("again", |s| s.to = end("Carol")),
        "Carol <-[#red]- Alice : again"
    );
    assert_eq!(
        line("again", |s| s.from = end("Carol")),
        "Bob <-[#red]- Carol : again"
    );
    assert_eq!(
        line("again", |s| std::mem::swap(&mut s.from, &mut s.to)),
        "Alice <-[#red]- Bob : again"
    );
    assert_eq!(
        line("again", |s| s.to = end("Alice")),
        "Alice <-[#red]- Alice : again"
    );
    // The head and the line.
    assert_eq!(
        line("again", |s| s.dashed = false),
        "Bob <-[#red] Alice : again"
    );
    assert_eq!(
        line("again", |s| s.head = SeqHead::Open),
        "Bob <<-[#red]- Alice : again"
    );
    assert_eq!(
        line("order", |s| s.head = SeqHead::Open),
        "Alice ->> Bob ++ : order"
    );
    assert_eq!(
        line("order", |s| s.dashed = true),
        "Alice --> Bob ++ : order"
    );
    assert_eq!(
        line("Paid", |s| s.head = SeqHead::Filled),
        "Bob -> Carol : Paid"
    );
    assert_eq!(
        line("done", |s| (s.head, s.dashed) = (SeqHead::Open, false)),
        "Bob ->> Alice -- : done"
    );

    // Nothing to change: no edit.
    let same = update_message(SHOP, &find(SHOP, "again"), &said(SHOP, "again")).unwrap();
    assert_eq!(same.edits, []);
}

#[test]
fn update_keeps_what_the_canvas_does_not_write() {
    let src = "\
@startuml
A ->o B : circle
A o<-(10) B : slanted
A -[#blue,dashed]> B : styled
A -> B: tight
A -> B
[-> B : in
A -x B : lost
\"Long name\" as L -> B : declared
@enduml
";
    let line = |label: &str, change: fn(&mut MessageSpec)| updated(src, label, change);
    assert_eq!(
        line("circle", |s| s.head = SeqHead::Open),
        "A ->>o B : circle"
    );
    assert_eq!(
        line("slanted", |s| s.head = SeqHead::Open),
        "A o<<-(10) B : slanted"
    );
    assert_eq!(
        line("slanted", |s| s.dashed = true),
        "A o<--(10) B : slanted"
    );
    assert_eq!(
        line("styled", |s| s.dashed = false),
        "A -[#blue]> B : styled"
    );
    assert_eq!(
        line("tight", |s| s.label = Some("loose".into())),
        "A -> B: loose"
    );
    assert_eq!(line("in", |s| s.to = end("A")), "[-> A : in");
    assert_eq!(line("lost", |s| s.head = SeqHead::Filled), "A -> B : lost");

    // A message without a label gets one after what is written.
    let bare = items(src).into_iter().nth(4).unwrap();
    let edit = update_message(src, &at(&bare), &call("A", "B", "now")).unwrap();
    assert!(apply(src, &edit.edits).contains("\nA -> B : now\n[->"));

    // An end at the diagram's edge stays there, and a head the canvas does not write is refused.
    let mut from_a = said(src, "in");
    from_a.from = end("A");
    assert_eq!(
        refusal(update_message(src, &find(src, "in"), &from_a)),
        "a message from or to the diagram's edge is written in the source"
    );
    let mut cross = said(src, "circle");
    cross.head = SeqHead::Cross;
    assert_eq!(
        refusal(update_message(src, &find(src, "circle"), &cross)),
        "the canvas writes the heads `>` and `>>` only"
    );
    // A participant declared where the message names it is declared above once it is not.
    let mut other = said(src, "declared");
    other.from = end("A");
    let edit = update_message(src, &find(src, "declared"), &other).unwrap();
    let text = apply(src, &edit.edits);
    assert!(text.contains("participant \"Long name\" as L\n\nA ->o B : circle\n"));
    assert!(text[edit.at as usize..].starts_with("A -> B : declared\n@enduml"));
    let unknown = update_message(src, &find(src, "tight"), &call("A", "Nobody", "tight"));
    assert_eq!(
        refusal(unknown),
        "the participant `Nobody` is no longer there"
    );
    let lines = update_message(src, &find(src, "tight"), &call("A", "B", "two\nlines"));
    assert_eq!(
        refusal(lines),
        "a label is one line: write `\\n` where it breaks"
    );
}

#[test]
fn a_return_only_takes_a_label() {
    let src = "@startuml\nA -> B ++ : call\nreturn done\nA -> B : next\n@enduml\n";
    assert_eq!(
        updated(src, "done", |s| s.label = Some("ok".into())),
        "return ok"
    );
    assert_eq!(updated(src, "done", |s| s.label = None), "return");
    let bare = "@startuml\nA -> B ++ : call\nreturn\n@enduml\n";
    let answer = items(bare).into_iter().nth(1).unwrap();
    let mut spec = spec("B", "A", SeqHead::Filled, true, Some("ok"));
    let edit = update_message(bare, &at(&answer), &spec).unwrap();
    assert_eq!(
        apply(bare, &edit.edits),
        "@startuml\nA -> B ++ : call\nreturn ok\n@enduml\n"
    );

    spec.dashed = false;
    assert_eq!(
        refusal(update_message(bare, &at(&answer), &spec)),
        "a `return` takes its ends and its arrow from the message it answers: only its label changes here"
    );
    // The canvas can show the statement in the source, where it is edited.
    let at_return = bare.find("return").unwrap() as u32;
    assert_eq!(
        cause(update_message(bare, &at(&answer), &spec)),
        Some(Cause::Source { at: at_return })
    );
}

#[test]
fn delete_takes_the_lines_that_depend_on_the_message_and_nothing_else() {
    let text = apply(SHOP, &delete_item(SHOP, &find(SHOP, "order")).unwrap());
    assert_eq!(
        changed(SHOP, &text),
        (
            vec![],
            vec![
                "Alice -> Bob ++ : order".to_string(),
                "note right: checks it".to_string()
            ]
        )
    );
    let text = apply(SHOP, &delete_item(SHOP, &find(SHOP, "Paid")).unwrap());
    // Carol, whom only that message named, stays: declared after the others.
    assert_eq!(
        changed(SHOP, &text),
        (
            vec!["participant Carol".to_string()],
            vec!["  Bob ->> Carol : Paid".to_string()]
        )
    );
    assert!(text.contains("alt paid\nelse declined\n  ' nothing yet\nend\n"));

    let src = "@startuml\nA -> B : call\nactivate B\nnote left: one\nnote right\n  two\nend note\nB --> A : reply\ndeactivate B\n@enduml\n";
    let text = apply(src, &delete_item(src, &find(src, "call")).unwrap());
    // A, whom the next message would name after B, is declared first.
    assert_eq!(
        text,
        "@startuml\nparticipant A\n\nB --> A : reply\ndeactivate B\n@enduml\n"
    );

    let gone = StatementRef {
        at: 3,
        kind: "message".into(),
    };
    assert_eq!(
        refusal(delete_item(SHOP, &gone)),
        "the message is no longer there"
    );
}

#[test]
fn an_edit_that_would_change_another_statement_is_refused() {
    let returns =
        "`return done` would answer another message: write it as an arrow in the source first";
    let depends = "a line that depends on a message (a note, an `activate`) would go to another one: move it in the source first";
    let src = "\
@startuml
A -> B : call
return done
== later ==
note left: alone
A -> C : other
activate B
create D
A -> D : make
@enduml
";
    let before = |label: &str| Slot::Before {
        before: find(src, label),
    };
    let nth = |n: usize| at(&items(src)[n]);

    // The `return` answers the message above it.
    assert_eq!(refusal(delete_item(src, &find(src, "call"))), returns);
    let at_return = src.find("return").unwrap() as u32;
    assert_eq!(
        cause(delete_item(src, &find(src, "call"))),
        Some(Cause::Return { at: at_return })
    );
    let mut other = said(src, "call");
    other.to = end("C");
    assert_eq!(
        refusal(update_message(src, &find(src, "call"), &other)),
        returns
    );
    let above_return = Slot::Before { before: nth(1) };
    assert_eq!(
        refusal(add_message(src, &above_return, &call("A", "C", "new"))),
        returns
    );

    // A bare note, and an `activate` of a receiver, go to the message above them.
    let above_note = Slot::Before { before: nth(3) };
    assert_eq!(
        refusal(add_message(src, &above_note, &call("A", "B", "new"))),
        depends
    );
    let above_activate = Slot::Before { before: nth(5) };
    assert_eq!(
        refusal(add_message(src, &above_activate, &call("A", "B", "new"))),
        depends
    );
    // To another receiver the `activate` stays alone.
    assert!(add_message(src, &above_activate, &call("B", "A", "new")).is_ok());
    let mut to_b = said(src, "other");
    to_b.to = end("B");
    assert_eq!(
        refusal(update_message(src, &find(src, "other"), &to_b)),
        depends
    );

    // `create D` makes the next message to D create it.
    assert_eq!(
        refusal(add_message(src, &before("make"), &call("A", "D", "new"))),
        "another statement would read differently: edit it in the source"
    );
}

#[test]
fn a_slot_is_a_place_between_statements_that_are_still_there() {
    let moved = StatementRef {
        at: find(SHOP, "again").at + 1,
        kind: "message".into(),
    };
    let add = add_message(
        SHOP,
        &Slot::Before { before: moved },
        &call("Bob", "Alice", "new"),
    );
    assert_eq!(refusal(add), "the message is no longer there");
    let no_section = Slot::EndOf {
        end_of: find(SHOP, "alt"),
        section: 2,
    };
    assert_eq!(
        refusal(add_message(SHOP, &no_section, &call("Bob", "Alice", "new"))),
        "the group has no such part"
    );
    let in_message = Slot::EndOf {
        end_of: find(SHOP, "again"),
        section: 0,
    };
    assert_eq!(
        refusal(add_message(SHOP, &in_message, &call("Bob", "Alice", "new"))),
        "a message holds no statements"
    );
    let edge = MessageSpec {
        from: End::Edge {
            edge: sequence::Side::Left,
            short: false,
        },
        ..call("Bob", "Alice", "new")
    };
    assert_eq!(
        refusal(add_message(SHOP, &Slot::End { end: true }, &edge)),
        "a message from or to the diagram's edge is written in the source"
    );

    // The JSON the canvas sends.
    let slots: Vec<Slot> = serde_json::from_str(
        r#"[{"before":{"at":7,"kind":"message"}},{"endOf":{"at":9,"kind":"group"},"section":1},{"end":true}]"#,
    )
    .unwrap();
    assert!(matches!(
        slots[..],
        [
            Slot::Before { .. },
            Slot::EndOf { section: 1, .. },
            Slot::End { .. }
        ]
    ));
}

/// `src` with the message `label` told to activate its receiver and deactivate its sender as
/// given (None: as it does).
fn toggled(src: &str, label: &str, activate: Option<bool>, deactivate: Option<bool>) -> String {
    let spec = MessageSpec {
        activate,
        deactivate,
        ..said(src, label)
    };
    apply(
        src,
        &update_message(src, &find(src, label), &spec).unwrap().edits,
    )
}

/// The message labelled `label` in `src`.
fn message(src: &str, label: &str) -> sequence::Message {
    let found = items(src).into_iter().find_map(|i| match i {
        Item::Message(m) if m.label.as_deref() == Some(label) => Some(m),
        _ => None,
    });
    found.expect(label)
}

#[test]
fn activation_toggles_write_the_suffix_in_front_of_the_colour_and_the_label() {
    let on = |src: &str, label: &str| updated(src, label, |s| s.activate = Some(true));
    let off = |src: &str, label: &str| updated(src, label, |s| s.activate = Some(false));
    assert_eq!(off(SHOP, "order"), "Alice -> Bob : order");
    // The receiver of an arrow written backwards is on the left; the suffix goes last anyway.
    assert_eq!(on(SHOP, "again"), "Bob <-[#red]- Alice ++ : again");
    assert_eq!(on(SHOP, "done"), "Bob --> Alice --++ : done");
    let ends = |src: &str, label: &str, d| updated(src, label, |s| s.deactivate = Some(d));
    assert_eq!(ends(SHOP, "done", false), "Bob --> Alice : done");
    assert_eq!(ends(SHOP, "order", true), "Alice -> Bob --++ : order");
    let colour = "@startuml\nA -> B #red : x\n@enduml\n";
    assert_eq!(on(colour, "x"), "A -> B ++ #red : x");
    let both = "@startuml\nA -> B --++ : x\n@enduml\n";
    assert_eq!(off(both, "x"), "A -> B -- : x");
    let m = message(&toggled(both, "x", Some(false), Some(false)), "x");
    assert!(!m.activate && !m.deactivate);
    // Without a label, with the label changed in the same edit.
    let bare = "@startuml\nA -> B\nB -> A : y\n@enduml\n";
    let r = StatementRef {
        at: 10,
        kind: "message".into(),
    };
    let spec = MessageSpec {
        activate: Some(true),
        ..spec("A", "B", SeqHead::Filled, false, Some("x"))
    };
    let text = apply(bare, &update_message(bare, &r, &spec).unwrap().edits);
    assert!(text.contains("\nA -> B ++ : x\n"), "{text}");
    let m = message(&text, "x");
    assert!(m.activate && !m.deactivate);
}

#[test]
fn activation_toggles_edit_the_activate_lines_a_message_has() {
    let src = "\
@startuml
A -> B : call
' B works
activate B
B -> C : next
deactivate B
A -> D ** : make
@enduml
";
    let off = toggled(src, "call", Some(false), None);
    assert_eq!(changed(src, &off), (vec![], vec!["activate B".to_string()]));
    assert!(!message(&off, "call").activate);
    // A line where the text has lines: the sender's above the receiver's, as `--++` reads.
    let both = toggled(src, "call", None, Some(true));
    assert!(
        both.contains("A -> B : call\ndeactivate A\n' B works\nactivate B\n"),
        "{both}"
    );
    let m = message(&both, "call");
    assert!(m.activate && m.deactivate);
    // `**` takes no other suffix: a line then.
    let made = toggled(src, "make", Some(true), None);
    assert!(
        made.ends_with("A -> D ** : make\nactivate D\n@enduml\n"),
        "{made}"
    );
    assert!(message(&made, "make").activate);
    // Back: the line goes, the rest stays.
    assert_eq!(toggled(&made, "make", Some(false), None), src);
}

#[test]
fn activation_toggles_leave_autoactivate_and_returns_to_the_source() {
    let src = "\
@startuml
A -> B : before
autoactivate on
A -> B : call
B -> C : next
autoactivate off
A -> C : after
@enduml
";
    let call = message(src, "call");
    assert!(call.activate && call.autoactivated);
    assert!(!message(src, "before").autoactivated && !message(src, "after").autoactivated);
    let r = find(src, "call");
    let off = MessageSpec {
        activate: Some(false),
        ..said(src, "call")
    };
    let refused = update_message(src, &r, &off);
    let at = src.find("autoactivate on").unwrap() as u32;
    assert_eq!(cause(refused.clone()), Some(Cause::Source { at }));
    assert_eq!(
        refusal(refused),
        "`autoactivate on` activates the receiver of every message: change it in the source"
    );
    // Its sender's bar is the text's still, and so are messages where autoactivate is off.
    assert!(message(&toggled(src, "call", None, Some(true)), "call").deactivate);
    assert!(message(&toggled(src, "after", Some(true), None), "after").activate);

    let answered = "@startuml\nA -> B ++ : call\nreturn done\n@enduml\n";
    let spec = MessageSpec {
        deactivate: Some(false),
        ..said(answered, "done")
    };
    let at = answered.find("return").unwrap() as u32;
    let refused = update_message(answered, &find(answered, "done"), &spec);
    assert_eq!(cause(refused), Some(Cause::Source { at }));
}

#[test]
fn a_reply_goes_right_below_the_message_and_ends_the_bar_only_it_would_end() {
    // The reply to `order` goes below its note; `done` ends Bob's bar already.
    let reply = |src: &str, label: &str, text: Option<&str>| {
        let edit = add_reply(src, &find(src, label), text).unwrap();
        let after = apply(src, &edit.edits);
        let line = after[edit.at as usize..]
            .lines()
            .next()
            .unwrap()
            .to_string();
        (after, line)
    };
    let (after, line) = reply(SHOP, "order", None);
    assert_eq!(line, "Bob --> Alice");
    assert!(
        after.contains("note right: checks it\nBob --> Alice\nBob <-[#red]- Alice"),
        "{after}"
    );
    // In a group, last in its section, with the blanks of the message.
    let (after, line) = reply(SHOP, "Paid", Some("ok"));
    assert_eq!(line, "Carol --> Bob : ok");
    assert!(
        after.contains("  Bob ->> Carol : Paid\n  Carol --> Bob : ok\nelse declined"),
        "{after}"
    );

    let src = "\
@startuml
A -> B ++ : call
B -> C : next
A -> B : plain
autoactivate on
A -> D : auto
@enduml
";
    let (after, line) = reply(src, "call", Some("result"));
    assert_eq!(line, "B --> A -- : result");
    assert!(
        after.contains("A -> B ++ : call\nB --> A -- : result\nB -> C : next"),
        "{after}"
    );
    let bars = sequence::analyze(&after).activations;
    assert!(
        bars.iter().all(|a| a.to.is_some() || a.participant == "D"),
        "{bars:?}"
    );
    assert_eq!(reply(src, "plain", None).1, "B --> A");
    assert_eq!(reply(src, "auto", None).1, "D --> A");

    let edge = "@startuml\n[-> A : in\n@enduml\n";
    let at = edge.find("[->").unwrap() as u32;
    assert_eq!(
        cause(add_reply(edge, &find(edge, "in"), None)),
        Some(Cause::Source { at })
    );
}

#[test]
fn autonumber_toggles_a_plain_autonumber_and_leaves_any_other_to_the_source() {
    let on = apply(SHOP, &set_autonumber(SHOP, true).unwrap());
    assert!(
        on.contains("participant Bob\n\nautonumber\nAlice -> Bob ++ : order\n"),
        "{on}"
    );
    assert!(sequence::analyze(&on).autonumber);
    assert!(set_autonumber(&on, true).unwrap().is_empty());
    assert_eq!(apply(&on, &set_autonumber(&on, false).unwrap()), SHOP);

    let twice =
        "@startuml\n' numbered\nautonumber\nA -> B : one\nautonumber\nA -> B : two\n@enduml\n";
    let off = apply(twice, &set_autonumber(twice, false).unwrap());
    assert_eq!(
        off,
        "@startuml\n' numbered\nA -> B : one\nA -> B : two\n@enduml\n"
    );
    assert!(!sequence::analyze(&off).autonumber);

    for variant in [
        "autonumber 10 5",
        "autonumber stop",
        "autonumber \"<b>[000]\"",
    ] {
        let src =
            format!("@startuml\nautonumber\nA -> B : one\n{variant}\nA -> B : two\n@enduml\n");
        let at = src.find(variant).unwrap() as u32;
        assert!(
            sequence::analyze(&src)
                .custom_autonumber
                .is_some_and(|r| r.start == at)
        );
        for on in [true, false] {
            let refused = set_autonumber(&src, on);
            assert_eq!(cause(refused.clone()), Some(Cause::Source { at }));
            assert_eq!(
                refusal(refused),
                format!("`{variant}` numbers the messages its own way: change it in the source")
            );
        }
    }
    assert!(sequence::analyze(SHOP).custom_autonumber.is_none());
}

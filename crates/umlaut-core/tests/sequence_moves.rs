//! Moving blocks of a sequence diagram's body (`sequence/moves.rs`): one delete and one insert of
//! the same lines, indented as the statements in the slot, keeping what everything else says.

use umlaut_core::model::Severity;
use umlaut_core::sequence::{self, BlockMove, Item, Slot, StatementRef, move_blocks};
use umlaut_core::{EditError, apply};

/// Declared participants, a message with the lines that depend on it, groups, comments.
const SHOP: &str = "\
@startuml
participant Alice
participant Bob
participant Carol

Alice -> Bob : order
activate Bob
note right: checks it
' about the stock
Bob -> Carol : stock
alt in stock
  Carol -> Bob : yes
  ' the happy path
else out
  Carol -> Bob : no
end
loop retry
end
Bob -> Alice : done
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

/// The message labelled `label`, or the group of kind `label`, or the note saying `label`.
fn find(src: &str, label: &str) -> StatementRef {
    let named = |item: &Item| match item {
        Item::Message(m) => m.label.as_deref() == Some(label),
        Item::Group(g) => format!("{:?}", g.kind).to_lowercase() == label,
        Item::Note(n) => n.text == label,
        _ => false,
    };
    let item = items(src).into_iter().find(named).expect(label);
    StatementRef {
        at: item.range().start,
        kind: item.kind().into(),
    }
}

fn before(src: &str, label: &str) -> Slot {
    Slot::Before {
        before: find(src, label),
    }
}

fn end_of(src: &str, kind: &str, section: usize) -> Slot {
    Slot::EndOf {
        end_of: find(src, kind),
        section,
    }
}

fn moved(src: &str, first: &str, last: &str, slot: &Slot) -> Result<BlockMove, EditError> {
    move_blocks(src, &find(src, first), &find(src, last), slot)
}

/// `src` with the block `label` moved to `slot`.
fn one(src: &str, label: &str, slot: &Slot) -> String {
    let m = moved(src, label, label, slot).unwrap();
    apply(src, &m.edits)
}

/// The body of a diagram: its lines from the first message on.
fn body(text: &str) -> Vec<&str> {
    let lines = text.lines().skip_while(|l| !l.contains("->"));
    lines.filter(|l| *l != "@enduml").collect()
}

/// The line each moved statement starts on: in `src`, then in `text`.
fn lines(src: &str, text: &str, m: &BlockMove) -> Vec<(String, String)> {
    let line = |t: &str, at: u32| {
        let from = t[..at as usize].rfind('\n').map_or(0, |i| i + 1);
        t[from..].lines().next().unwrap().to_string()
    };
    let pairs = m.moved.iter();
    pairs.map(|&(a, b)| (line(src, a), line(text, b))).collect()
}

#[test]
fn a_message_moves_with_its_lines_as_one_delete_and_one_insert_and_says_where_it_went() {
    let m = moved(SHOP, "order", "order", &before(SHOP, "done")).unwrap();
    assert_eq!(m.edits.len(), 2, "{:?}", m.edits);
    let text = apply(SHOP, &m.edits);
    let same = |l: &str| (l.to_string(), l.to_string());
    assert_eq!(
        lines(SHOP, &text, &m),
        [same("Alice -> Bob : order"), same("note right: checks it"),]
    );
    assert_eq!(
        body(&text),
        [
            "Bob -> Carol : stock",
            "alt in stock",
            "  Carol -> Bob : yes",
            "  ' the happy path",
            "else out",
            "  Carol -> Bob : no",
            "end",
            "loop retry",
            "end",
            "Alice -> Bob : order",
            "activate Bob",
            "note right: checks it",
            "Bob -> Alice : done",
        ]
    );
    // The comment above the next statement stays where it was.
    assert!(text.contains("participant Carol\n\n' about the stock\nBob -> Carol"));
}

#[test]
fn a_block_moved_into_or_out_of_a_group_takes_the_blanks_of_its_new_section() {
    // Into a section with statements, last in it; into an empty one, one level under its group.
    let text = one(SHOP, "done", &end_of(SHOP, "alt", 0));
    assert!(
        text.contains("  Carol -> Bob : yes\n  Bob -> Alice : done\n  ' the happy path\nelse out")
    );
    let text = one(SHOP, "done", &end_of(SHOP, "loop", 0));
    assert!(text.contains("loop retry\n  Bob -> Alice : done\nend\n@enduml"));
    // Out of one, at the top level.
    let text = one(SHOP, "no", &before(SHOP, "done"));
    assert!(
        text.contains("else out\nend\nloop retry\nend\nCarol -> Bob : no\nBob -> Alice : done")
    );
    // The last gap of a section and the gap after its group are two places.
    let after_alt = one(SHOP, "done", &before(SHOP, "loop"));
    assert!(after_alt.contains("  Carol -> Bob : no\nend\nBob -> Alice : done\nloop retry"));
}

#[test]
fn a_group_moves_whole_and_its_lines_are_indented_for_their_new_depth() {
    let text = one(SHOP, "alt", &end_of(SHOP, "loop", 0));
    assert!(
        text.contains(
            "loop retry\n  alt in stock\n    Carol -> Bob : yes\n    ' the happy path\n  else out\n    Carol -> Bob : no\n  end\nend"
        ),
        "{text}"
    );
    // And back out: as it was.
    let back = one(&text, "alt", &before(&text, "loop"));
    assert_eq!(back, SHOP);
}

#[test]
fn rows_side_by_side_move_together_with_the_comments_between_them() {
    let m = moved(SHOP, "order", "stock", &end_of(SHOP, "loop", 0)).unwrap();
    let text = apply(SHOP, &m.edits);
    let block = "  Alice -> Bob : order\n  activate Bob\n  note right: checks it\n  ' about the stock\n  Bob -> Carol : stock";
    assert!(
        text.contains(&format!("loop retry\n{block}\nend")),
        "{text}"
    );
    let at = |l: &str| (l.to_string(), format!("  {l}"));
    assert_eq!(
        lines(SHOP, &text, &m),
        [
            at("Alice -> Bob : order"),
            at("note right: checks it"),
            at("Bob -> Carol : stock"),
        ]
    );
    // The same, named last to first.
    let m2 = moved(SHOP, "stock", "order", &end_of(SHOP, "loop", 0)).unwrap();
    assert_eq!(apply(SHOP, &m2.edits), text);
}

#[test]
fn a_row_moves_with_the_comments_right_above_it_and_goes_above_those_of_its_slot() {
    let src = "\
@startuml
participant Web
participant API
participant Auth
Web -> API : order
' auth first
' then the rest
API -> Auth : check(token)
' set apart

Auth --> API : ok
@enduml
";
    // Up: above the row before it, with its comments.
    let text = one(src, "check(token)", &before(src, "order"));
    assert_eq!(
        text,
        "@startuml\nparticipant Web\nparticipant API\nparticipant Auth\n' auth first\n' then the rest\nAPI -> Auth : check(token)\nWeb -> API : order\n' set apart\n\nAuth --> API : ok\n@enduml\n"
    );
    // Down: below the row after it, whose comments stay with it.
    let back = one(&text, "order", &before(&text, "check(token)"));
    assert_eq!(back, src);
    // A blank line sets a comment apart: it stays.
    let text = one(src, "ok", &before(src, "order"));
    assert!(
        text.contains("Auth\nAuth --> API : ok\nWeb -> API : order\n"),
        "{text}"
    );
    assert!(
        text.contains("check(token)\n' set apart\n\n@enduml"),
        "{text}"
    );
}

#[test]
fn a_move_into_its_own_gap_changes_nothing() {
    for slot in [before(SHOP, "order"), before(SHOP, "stock")] {
        assert_eq!(moved(SHOP, "order", "order", &slot).unwrap().edits, []);
    }
    assert_eq!(
        moved(SHOP, "no", "no", &end_of(SHOP, "alt", 1))
            .unwrap()
            .edits,
        []
    );
    let last = moved(SHOP, "done", "done", &Slot::End { end: true }).unwrap();
    assert_eq!(last.edits, []);
}

#[test]
fn moves_that_would_cut_a_block_or_a_group_are_refused_with_the_reason() {
    let refusal = |r: Result<BlockMove, EditError>| r.unwrap_err().message;
    // Into itself.
    let why = refusal(moved(SHOP, "alt", "alt", &end_of(SHOP, "alt", 1)));
    assert!(why.contains("inside itself"), "{why}");
    // Rows of two sections.
    let why = refusal(moved(SHOP, "yes", "no", &Slot::End { end: true }));
    assert!(why.contains("different groups"), "{why}");
    let why = refusal(moved(SHOP, "stock", "yes", &Slot::End { end: true }));
    assert!(why.contains("different groups"), "{why}");
    // Between a note and the `/ note` beside it, or the `/ note` alone.
    let src =
        "@startuml\nA -> B : hi\nnote over A: one\n/ note over B: two\nB -> A : bye\n@enduml\n";
    let why = refusal(moved(src, "bye", "bye", &before(src, "two")));
    assert!(why.contains("`/ note` beside it"), "{why}");
    let why = refusal(moved(src, "two", "two", &Slot::End { end: true }));
    assert!(why.contains("note above it"), "{why}");
}

#[test]
fn a_note_takes_the_note_beside_it_along() {
    let src =
        "@startuml\nA -> B : hi\nnote over A: one\n/ note over B: two\nB -> A : bye\n@enduml\n";
    let text = one(src, "one", &Slot::End { end: true });
    assert_eq!(
        text,
        "@startuml\nA -> B : hi\nB -> A : bye\nnote over A: one\n/ note over B: two\n@enduml\n"
    );
}

#[test]
fn a_return_that_would_answer_another_message_is_written_as_the_arrow_it_was() {
    let src = "\
@startuml
participant Alice
participant Bob
participant Carol
Alice -> Bob : ask
Bob -> Carol ++ : check
return ok
Bob -> Alice : thanks
@enduml
";
    // Without `check` above it, the `return` would answer `ask`: it says what it said.
    let text = one(src, "check", &Slot::End { end: true });
    assert!(
        text.ends_with("Alice -> Bob : ask\nCarol --> Bob -- : ok\nBob -> Alice : thanks\nBob -> Carol ++ : check\n@enduml\n"),
        "{text}"
    );
    // A `return` that answers the same message stays one.
    let text = one(src, "ask", &Slot::End { end: true });
    assert!(
        text.contains("Bob -> Carol ++ : check\nreturn ok\n"),
        "{text}"
    );
    // A moved `return` is written as an arrow too: above `check`, it would answer `ask`.
    let src2 = "@startuml\nparticipant Alice\nparticipant Bob\nAlice -> Bob : ask\nBob -> Alice : more\nreturn ok\n@enduml\n";
    let text = one(src2, "ok", &before(src2, "more"));
    assert!(
        text.contains("Alice -> Bob : ask\nAlice --> Bob : ok\nBob -> Alice : more\n"),
        "{text}"
    );
}

#[test]
fn participants_keep_their_columns_when_a_move_changes_which_is_named_first() {
    let src = "@startuml\nAlice -> Bob : hi\nBob -> Carol : on\n@enduml\n";
    let text = one(src, "on", &before(src, "hi"));
    let ids = |t: &str| {
        let ps = sequence::analyze(t).participants;
        ps.into_iter().map(|p| p.id).collect::<Vec<_>>()
    };
    assert_eq!(ids(&text), ["Alice", "Bob", "Carol"]);
    assert_eq!(body(&text), ["Bob -> Carol : on", "Alice -> Bob : hi"]);
    assert!(text.starts_with("@startuml\nparticipant Alice\n"), "{text}");
}

#[test]
fn an_activation_a_move_leaves_unbalanced_is_a_warning_not_a_refusal() {
    let src = "@startuml\nparticipant A\nparticipant B\nA -> B : go\nactivate B\nB -> A : back\nA -> A : self\ndeactivate B\n@enduml\n";
    let deactivate = items(src)
        .into_iter()
        .find(|i| matches!(i, Item::Lifecycle { .. }))
        .unwrap();
    let r = StatementRef {
        at: deactivate.range().start,
        kind: "lifecycle".into(),
    };
    let m = move_blocks(src, &r, &r, &before(src, "go")).unwrap();
    let text = apply(src, &m.edits);
    assert!(text.contains("deactivate B\nA -> B : go"), "{text}");
    let warned = sequence::analyze(&text).diagnostics;
    assert!(
        warned
            .iter()
            .any(|d| d.severity == Severity::Warning && d.message.contains("not active"))
    );
}

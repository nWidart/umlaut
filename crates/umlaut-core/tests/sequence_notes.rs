//! Canvas edits of a sequence diagram's notes (`sequence/notes.rs`): a note on a message, one
//! beside, over or across participants written into a slot, their text (one line or several),
//! place, shape and colour changed, and deleted, as minimal text edits that keep comments,
//! formatting and what the other statements say.

use umlaut_core::sequence::{
    self, Item, ItemSpec, Note, NoteShape, NoteSpec, Placement, Slot, StatementRef, add_item,
    add_message_note, delete_item, set_item_label, update_note,
};
use umlaut_core::{EditError, apply};

/// A note on a message inside a group, a multi-line note over two participants, an alias.
const DOC: &str = "\
@startuml
participant Alice
participant \"Order Service\" as OS

' the start
Alice -> OS : order
activate OS
alt paid
  ' paid by card
  OS -> Alice : ok
  note right: by card
else
  OS -> Alice : later
end
note over Alice, OS
  first line
  second line
end note
@enduml
";

/// Every note of `src` in text order, those on messages too.
fn notes(src: &str) -> Vec<Note> {
    fn walk(items: &[Item], out: &mut Vec<Note>) {
        for item in items {
            match item {
                Item::Note(n) => out.push(n.clone()),
                Item::Message(m) => out.extend(m.notes.iter().cloned()),
                Item::Group(g) => g.sections.iter().for_each(|s| walk(&s.items, out)),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    walk(&sequence::analyze(src).items, &mut out);
    out
}

/// The `n`th message of `src` (groups included), in text order.
fn message(src: &str, n: usize) -> StatementRef {
    fn walk(items: &[Item], out: &mut Vec<u32>) {
        for item in items {
            match item {
                Item::Message(m) => out.push(m.range.start),
                Item::Group(g) => g.sections.iter().for_each(|s| walk(&s.items, out)),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    walk(&sequence::analyze(src).items, &mut out);
    StatementRef {
        at: out[n],
        kind: "message".into(),
    }
}

/// The `n`th note of `src`.
fn note(src: &str, n: usize) -> StatementRef {
    StatementRef {
        at: notes(src)[n].range.start,
        kind: "note".into(),
    }
}

fn spec(placement: Placement, over: &[&str], text: &str) -> NoteSpec {
    NoteSpec {
        placement,
        over: over.iter().map(|s| s.to_string()).collect(),
        shape: NoteShape::Note,
        text: text.into(),
        color: None,
    }
}

/// What note `n` of `src` says now, as a spec.
fn spec_of(src: &str, n: usize) -> NoteSpec {
    let n = &notes(src)[n];
    NoteSpec {
        placement: n.placement,
        over: n.over.clone(),
        shape: n.shape,
        text: n.text.clone(),
        color: n.color.clone(),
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

#[test]
fn a_note_on_a_message_goes_after_its_block_and_stays_on_it() {
    // The first message has an `activate` line; the second, in a group, a note already.
    for (n, side, line, after) in [
        (
            0,
            Placement::Right,
            "note right: checks stock",
            "activate OS",
        ),
        (
            1,
            Placement::Left,
            "  note left: two\\nlines",
            "  note right: by card",
        ),
    ] {
        let text = if n == 0 {
            "checks stock"
        } else {
            "two\\nlines"
        };
        let r = add_message_note(DOC, &message(DOC, n), &spec(side, &[], text)).unwrap();
        let out = apply(DOC, &r.edits);
        let (added, removed) = changed(DOC, &out);
        assert_eq!(added, [line], "{out}");
        assert!(removed.is_empty(), "{out}");
        let at = out.find(line).unwrap() + out[out.find(line).unwrap()..].find('n').unwrap();
        assert_eq!(r.at as usize, at, "{out}");
        assert_eq!(
            out[out.find(after).unwrap() + after.len() + 1..]
                .lines()
                .next(),
            Some(line)
        );
        // The note is the message's, read again.
        let model = sequence::analyze(&out);
        let messages: Vec<_> = notes(&out)
            .into_iter()
            .filter(|x| x.range.start == r.at)
            .collect();
        assert_eq!(messages.len(), 1);
        let on = model.note_at(r.at).unwrap().1.expect("on a message");
        assert_eq!(on.range.start, message(&out, n).at);
    }
    // Several lines go up to `end note`, at the message's indent.
    let r = add_message_note(DOC, &message(DOC, 1), &spec(Placement::Right, &[], "a\nb")).unwrap();
    let out = apply(DOC, &r.edits);
    assert!(
        out.contains("  note right: by card\n  note right\n  a\n  b\n  end note\nelse"),
        "{out}"
    );
}

#[test]
fn a_note_on_a_message_is_left_or_right_of_it() {
    for (placement, over) in [
        (Placement::Over, vec!["Alice"]),
        (Placement::Left, vec!["Alice"]),
        (Placement::Across, vec![]),
    ] {
        let over: Vec<&str> = over;
        let why = refusal(add_message_note(
            DOC,
            &message(DOC, 0),
            &spec(placement, &over, "x"),
        ));
        assert_eq!(why, "a note on a message is left or right of it");
    }
    let why = refusal(add_message_note(
        DOC,
        &message(DOC, 0),
        &spec(Placement::Right, &[], "  \n "),
    ));
    assert_eq!(why, "a note needs some text");
}

#[test]
fn add_writes_a_note_beside_over_or_across_participants_into_a_slot() {
    let in_else = Slot::EndOf {
        end_of: StatementRef {
            at: DOC.find("alt").unwrap() as u32,
            kind: "group".into(),
        },
        section: 1,
    };
    let cases = [
        (
            &in_else,
            spec(Placement::Left, &["OS"], "wait"),
            "  note left of OS: wait",
        ),
        (
            &Slot::End { end: true },
            spec(Placement::Over, &["Alice", "OS"], "both"),
            "note over Alice, OS: both",
        ),
        (
            &Slot::End { end: true },
            NoteSpec {
                shape: NoteShape::Hnote,
                color: Some("Pink".into()),
                ..spec(Placement::Across, &[], "all")
            },
            "hnote across #Pink: all",
        ),
    ];
    for (slot, spec, line) in cases {
        let r = add_item(DOC, slot, &ItemSpec::Note(spec.clone())).unwrap();
        let out = apply(DOC, &r.edits);
        let (added, removed) = changed(DOC, &out);
        assert_eq!(added, [line], "{out}");
        assert!(removed.is_empty());
        let made = notes(&out)
            .into_iter()
            .find(|n| n.range.start == r.at)
            .expect("the new note");
        assert_eq!(
            (made.placement, made.over, made.shape),
            (spec.placement, spec.over, spec.shape)
        );
    }
    // Over a participant not there, or beside two.
    let why = refusal(add_item(
        DOC,
        &Slot::End { end: true },
        &ItemSpec::Note(spec(Placement::Over, &["Carol"], "x")),
    ));
    assert!(why.contains("Carol"), "{why}");
    let why = refusal(add_item(
        DOC,
        &Slot::End { end: true },
        &ItemSpec::Note(spec(Placement::Left, &["Alice", "OS"], "x")),
    ));
    assert_eq!(why, "a note is beside one participant");
    let why = refusal(add_item(
        DOC,
        &Slot::End { end: true },
        &ItemSpec::Note(spec(Placement::Right, &[], "x")),
    ));
    assert_eq!(why, "a note is beside one participant");
}

#[test]
fn text_goes_onto_lines_of_its_own_and_back_with_minimal_edits() {
    // One line to one line: the text only.
    let r = update_note(
        DOC,
        &note(DOC, 0),
        &NoteSpec {
            text: "by cash".into(),
            ..spec_of(DOC, 0)
        },
    )
    .unwrap();
    assert_eq!(r.edits.len(), 1);
    let out = apply(DOC, &r.edits);
    assert_eq!(
        changed(DOC, &out),
        (
            vec!["  note right: by cash".into()],
            vec!["  note right: by card".into()]
        )
    );
    // A note's label is its text: the same edit.
    assert_eq!(set_item_label(DOC, &note(DOC, 0), "by cash").unwrap(), r);

    // One line to several: up to `end note`, at the note's indent; still on its message.
    let r = update_note(
        DOC,
        &note(DOC, 0),
        &NoteSpec {
            text: "by card\nor cash".into(),
            ..spec_of(DOC, 0)
        },
    )
    .unwrap();
    let out = apply(DOC, &r.edits);
    assert!(out.contains("  ' paid by card\n  OS -> Alice : ok\n  note right\n  by card\n  or cash\n  end note\nelse"), "{out}");
    assert_eq!(r.at, note(&out, 0).at);
    assert!(sequence::analyze(&out).note_at(r.at).unwrap().1.is_some());

    // Several to several: only the lines that change, keeping their blanks.
    let r = update_note(
        DOC,
        &note(DOC, 1),
        &NoteSpec {
            text: "first line\nsecond line\nthird".into(),
            ..spec_of(DOC, 1)
        },
    )
    .unwrap();
    let out = apply(DOC, &r.edits);
    assert_eq!(changed(DOC, &out), (vec!["  third".into()], vec![]));
    let at = DOC.find("end note").unwrap() as u32;
    let only = umlaut_core::TextEdit {
        start: at,
        end: at,
        insert: "  third\n".into(),
    };
    assert_eq!(r.edits, [only]);

    // Several to one: after a colon again.
    let r = update_note(
        DOC,
        &note(DOC, 1),
        &NoteSpec {
            text: "just one".into(),
            ..spec_of(DOC, 1)
        },
    )
    .unwrap();
    let out = apply(DOC, &r.edits);
    assert!(
        out.contains("end\nnote over Alice, OS: just one\n@enduml"),
        "{out}"
    );
    assert_eq!(notes(&out)[1].text, "just one");

    // Nothing changes: no edit.
    let r = update_note(DOC, &note(DOC, 1), &spec_of(DOC, 1)).unwrap();
    assert!(r.edits.is_empty());

    // A line that would close the note.
    let why = refusal(update_note(
        DOC,
        &note(DOC, 1),
        &NoteSpec {
            text: "a\nend note".into(),
            ..spec_of(DOC, 1)
        },
    ));
    assert!(why.contains("`end note`"), "{why}");
}

#[test]
fn place_shape_and_colour_rewrite_the_head_only() {
    let multi = note(DOC, 1);
    let cases = [
        (
            NoteSpec {
                over: vec!["OS".into()],
                ..spec_of(DOC, 1)
            },
            "note over OS",
        ),
        (
            NoteSpec {
                placement: Placement::Left,
                over: vec!["OS".into()],
                ..spec_of(DOC, 1)
            },
            "note left of OS",
        ),
        (
            NoteSpec {
                placement: Placement::Across,
                over: vec![],
                ..spec_of(DOC, 1)
            },
            "note across",
        ),
        (
            NoteSpec {
                shape: NoteShape::Rnote,
                color: Some("#FFAAAA".into()),
                ..spec_of(DOC, 1)
            },
            "rnote over Alice, OS #FFAAAA",
        ),
    ];
    for (spec, head) in cases {
        let r = update_note(DOC, &multi, &spec).unwrap();
        let out = apply(DOC, &r.edits);
        assert_eq!(
            changed(DOC, &out),
            (
                vec![head.to_string()],
                vec!["note over Alice, OS".to_string()]
            ),
            "{out}"
        );
        let n = &notes(&out)[1];
        assert_eq!(
            (n.placement, &n.over, n.shape, &n.color, &*n.text),
            (
                spec.placement,
                &spec.over,
                spec.shape,
                &spec.color,
                "first line\nsecond line"
            )
        );
    }
    // A note on a message changes side, keeps its text.
    let r = update_note(
        DOC,
        &note(DOC, 0),
        &NoteSpec {
            placement: Placement::Left,
            ..spec_of(DOC, 0)
        },
    )
    .unwrap();
    assert_eq!(
        changed(DOC, &apply(DOC, &r.edits)).0,
        ["  note left: by card"]
    );
    // It stays on its message.
    let why = refusal(update_note(
        DOC,
        &note(DOC, 0),
        &NoteSpec {
            placement: Placement::Over,
            over: vec!["OS".into()],
            ..spec_of(DOC, 0)
        },
    ));
    assert_eq!(why, "a note on a message is left or right of it");
}

#[test]
fn delete_takes_a_note_on_a_message_without_its_message() {
    let r = delete_item(DOC, &note(DOC, 0)).unwrap();
    let out = apply(DOC, &r);
    assert_eq!(
        changed(DOC, &out),
        (vec![], vec!["  note right: by card".into()])
    );
    // A note of its own goes with its lines.
    let out = apply(DOC, &delete_item(DOC, &note(DOC, 1)).unwrap());
    assert!(out.ends_with("end\n@enduml\n"), "{out}");
    assert!(!out.contains("first line"));
}

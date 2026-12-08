//! Canvas edits of the groups of a sequence diagram (`sequence/groups.rs`): wrap blocks in a
//! group, unwrap one, change its kind and labels, add and remove `else`s, as minimal text edits
//! that keep comments, formatting and what the other statements say.

use umlaut_core::sequence::{
    self, GroupKind, Item, ItemSpec, Slot, StatementRef, add_else, add_item, delete_else,
    remove_else, set_group_kind, set_item_label, set_section_label, unwrap_group, wrap_blocks,
};
use umlaut_core::{Cause, EditError, apply};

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

fn refusal<T: std::fmt::Debug>(result: Result<T, EditError>) -> EditError {
    result.unwrap_err()
}

/// Messages with comments between them, indented with a tab and three blanks, one in an `alt`.
const DOC: &str = "\
@startuml
participant Alice
participant Bob
Alice -> Bob : one
' about two
\tBob -> Alice : two
note right : a note on two
   Alice -> Bob : three
alt#Gold paid
  Bob -> Alice : four
else declined
  ' none
  Bob -> Alice : five
end
@enduml
";

#[test]
fn wrap_writes_a_head_and_an_end_and_indents_only_the_lines_it_wraps() {
    let (first, last) = (nth(DOC, "message", 1), nth(DOC, "message", 2));
    let r = wrap_blocks(DOC, &first, &last, GroupKind::Loop, Some(" 3 times ")).unwrap();
    let out = apply(DOC, &r.edits);
    // The unit the diagram indents with (two blanks, from the `alt`) in front of every wrapped
    // line, comments and the note included; the head and the `end` take the first line's blanks.
    let want = DOC.replace(
        "\tBob -> Alice : two\nnote right : a note on two\n   Alice -> Bob : three\n",
        "\tloop 3 times\n  \tBob -> Alice : two\n  note right : a note on two\n     Alice -> Bob : three\n\tend\n",
    );
    assert_eq!(out, want);
    assert_eq!(&out[r.at as usize..][..12], "loop 3 times");
    // Every edit only inserts: no line is rewritten.
    assert!(r.edits.iter().all(|e| e.start == e.end));
    let Item::Group(g) = &items(&out)[1] else {
        panic!("a group")
    };
    assert_eq!((g.kind, g.sections[0].items.len()), (GroupKind::Loop, 2));
}

#[test]
fn wrap_in_a_section_and_at_the_end_of_a_file_without_a_last_line_break() {
    // One block in the `else`, with the comment above it outside.
    let five = nth(DOC, "message", 4);
    let out = apply(
        DOC,
        &wrap_blocks(DOC, &five, &five, GroupKind::Opt, None)
            .unwrap()
            .edits,
    );
    assert!(
        out.contains("  ' none\n  opt\n    Bob -> Alice : five\n  end\nend\n"),
        "{out}"
    );

    let src = "A -> B\nB -> A";
    let one = nth(src, "message", 0);
    let two = nth(src, "message", 1);
    let r = wrap_blocks(src, &one, &two, GroupKind::Group, Some("both")).unwrap();
    assert_eq!(
        apply(src, &r.edits),
        "group both\n    A -> B\n    B -> A\nend\n"
    );
}

#[test]
fn wrap_refuses_rows_that_cut_across_a_group_naming_the_blocks_that_hold_them() {
    let (three, four) = (nth(DOC, "message", 2), nth(DOC, "message", 3));
    let e = refusal(wrap_blocks(DOC, &three, &four, GroupKind::Alt, None));
    let alt = nth(DOC, "group", 0);
    assert_eq!(
        e.cause,
        Some(Cause::Cuts {
            first: three.at,
            last: alt.at
        })
    );
    // Two sections of one group: the group holds them.
    let five = nth(DOC, "message", 4);
    let e = refusal(wrap_blocks(DOC, &five, &four, GroupKind::Alt, None));
    assert_eq!(
        e.cause,
        Some(Cause::Cuts {
            first: alt.at,
            last: alt.at
        })
    );
    // A `/ note` stays with the note beside it.
    let src = "A -> B\nnote over A : a\n/ note over B : b\n";
    let aligned = nth(src, "note", 1);
    let e = refusal(wrap_blocks(src, &aligned, &aligned, GroupKind::Alt, None));
    assert!(e.message.contains("`/ note`"), "{}", e.message);
    let e = refusal(wrap_blocks(
        DOC,
        &three,
        &three,
        GroupKind::Alt,
        Some("#red"),
    ));
    assert!(e.message.contains("colour"), "{}", e.message);
}

#[test]
fn unwrap_cuts_the_head_else_and_end_lines_and_keeps_what_it_held_in_order() {
    let alt = nth(DOC, "group", 0);
    let out = apply(DOC, &unwrap_group(DOC, &alt).unwrap());
    let want = DOC.replace(
        "alt#Gold paid\n  Bob -> Alice : four\nelse declined\n  ' none\n  Bob -> Alice : five\nend\n",
        "Bob -> Alice : four\n' none\nBob -> Alice : five\n",
    );
    assert_eq!(out, want);

    // A nested group keeps its own level; odd blanks lose only what one level has.
    let src = "\
A -> B
  opt outer
      loop inner
        A -> B
      end
     B -> A
  end
";
    let out = apply(src, &unwrap_group(src, &nth(src, "group", 0)).unwrap());
    assert_eq!(out, "A -> B\n  loop inner\n    A -> B\n  end\n  B -> A\n");

    // Wrap then unwrap: the text as it was.
    let (first, last) = (nth(DOC, "message", 0), nth(DOC, "message", 2));
    let wrapped = apply(
        DOC,
        &wrap_blocks(DOC, &first, &last, GroupKind::Par, None)
            .unwrap()
            .edits,
    );
    let back = unwrap_group(&wrapped, &nth(&wrapped, "group", 0)).unwrap();
    assert_eq!(apply(&wrapped, &back), DOC);

    let open = "A -> B\nalt x\nA -> B\n";
    let e = refusal(unwrap_group(open, &nth(open, "group", 0)));
    assert!(e.message.contains("`end`"), "{}", e.message);
}

#[test]
fn kind_changes_only_the_keyword() {
    let alt = nth(DOC, "group", 0);
    let r = set_group_kind(DOC, &alt, GroupKind::Critical).unwrap();
    assert_eq!(r.edits.len(), 1);
    assert_eq!(
        apply(DOC, &r.edits),
        DOC.replace("alt#Gold paid", "critical#Gold paid")
    );
    assert_eq!(r.at, alt.at);
    assert!(
        set_group_kind(DOC, &alt, GroupKind::Alt)
            .unwrap()
            .edits
            .is_empty()
    );
}

#[test]
fn labels_of_the_head_and_the_elses_are_written_cut_and_added_in_place_at_their_line() {
    let alt = nth(DOC, "group", 0);
    let cases = [
        (0, "card", "alt#Gold card\n"),
        (0, " ", "alt#Gold\n"),
        (1, "refused", "else refused\n"),
        (1, "", "else\n"),
    ];
    for (section, label, line) in cases {
        let r = set_section_label(DOC, &alt, section, label).unwrap();
        let out = apply(DOC, &r.edits);
        assert!(out.contains(line), "{label:?}: {out}");
        assert_eq!(out.lines().count(), DOC.lines().count());
        // Where the line of that section starts, changed or not.
        assert!(out[r.at as usize..].starts_with(line), "{label:?}");
        let again = set_section_label(&out, &nth(&out, "group", 0), section, label).unwrap();
        assert_eq!((again.edits.len(), again.at), (0, r.at));
    }
    // The same path as the other rows' labels, for the head; and a label added where none was.
    let out = apply(DOC, &set_item_label(DOC, &alt, "by card").unwrap().edits);
    assert!(out.contains("alt#Gold by card\n"));
    let src = "loop\nA -> B\nend\n";
    let r = set_item_label(src, &nth(src, "group", 0), "forever").unwrap();
    assert_eq!(apply(src, &r.edits), "loop forever\nA -> B\nend\n");
    let e = refusal(set_section_label(DOC, &alt, 1, "two\nlines"));
    assert!(e.message.contains("one line"));
    assert!(set_section_label(DOC, &alt, 2, "x").is_err());
}

#[test]
fn else_is_added_at_the_end_of_a_section_or_above_a_row_and_removed_into_the_section_above() {
    let alt = nth(DOC, "group", 0);
    let end_of_head = Slot::EndOf {
        end_of: alt.clone(),
        section: 0,
    };
    let r = add_else(DOC, &end_of_head, Some("later")).unwrap();
    let out = apply(DOC, &r.edits);
    assert!(
        out.contains("  Bob -> Alice : four\nelse later\nelse declined\n"),
        "{out}"
    );
    assert_eq!(&out[r.at as usize..][..10], "else later");

    // Above a row of the last section: the rows from it on, with the comment right above it, go
    // into the new section.
    let five = nth(DOC, "message", 4);
    let r = add_else(DOC, &Slot::Before { before: five }, None).unwrap();
    let out = apply(DOC, &r.edits);
    assert!(
        out.contains("else declined\nelse\n  ' none\n  Bob -> Alice : five\nend\n"),
        "{out}"
    );
    let Item::Group(g) = &items(&out)[3] else {
        panic!("a group")
    };
    assert_eq!(g.sections.len(), 3);

    let top = Slot::Before {
        before: nth(DOC, "message", 0),
    };
    assert!(
        refusal(add_else(DOC, &top, None))
            .message
            .contains("inside a group")
    );
    assert!(add_else(DOC, &Slot::End { end: true }, None).is_err());

    let r = remove_else(DOC, &alt, 1).unwrap();
    let out = apply(DOC, &r.edits);
    assert_eq!(out, DOC.replace("else declined\n", ""));
    let Item::Group(g) = &items(&out)[3] else {
        panic!("a group")
    };
    assert_eq!((g.sections.len(), g.sections[0].items.len()), (1, 2));
    assert!(remove_else(DOC, &alt, 0).is_err());
}

#[test]
fn delete_else_cuts_its_lines_with_their_comments_and_declares_who_only_it_named() {
    let alt = nth(DOC, "group", 0);
    let r = delete_else(DOC, &alt, 1).unwrap();
    let out = apply(DOC, &r.edits);
    assert_eq!(
        out,
        DOC.replace("else declined\n  ' none\n  Bob -> Alice : five\n", "")
    );
    assert_eq!(&out[r.at as usize..][..8], "alt#Gold");
    assert!(delete_else(DOC, &alt, 0).is_err());
    assert!(delete_else(DOC, &alt, 2).is_err());

    // A middle section, with the comment right above its `else`, up to the comment right above
    // the next `else`; Carol, named only there, stays declared.
    let src = "\
@startuml
participant Alice
alt one
  Alice -> Alice : a
  ' kept: a blank line sets it apart

  ' about two
else two
  ' about b
  Alice -> Carol : b
  ' about three
else three
  Alice -> Alice : c
end
@enduml
";
    let alt = nth(src, "group", 0);
    let out = apply(src, &delete_else(src, &alt, 1).unwrap().edits);
    assert!(
        out.contains("  Alice -> Alice : a\n  ' kept: a blank line sets it apart\n\n  ' about three\nelse three\n  Alice -> Alice : c\nend\n"),
        "{out}"
    );
    assert!(
        !out.contains("about b") && !out.contains("about two"),
        "{out}"
    );
    let ids: Vec<_> = sequence::analyze(&out)
        .participants
        .into_iter()
        .map(|p| p.id)
        .collect();
    assert_eq!(ids, ["Alice", "Carol"]);
}

#[test]
fn an_empty_group_is_written_into_a_slot_as_its_head_and_its_end() {
    let group = |kind, label: Option<&str>| ItemSpec::Group {
        kind,
        label: label.map(str::to_string),
    };
    let alt = nth(DOC, "group", 0);
    let in_else = Slot::EndOf {
        end_of: alt,
        section: 1,
    };
    let r = add_item(DOC, &in_else, &group(GroupKind::Loop, Some("retry"))).unwrap();
    let out = apply(DOC, &r.edits);
    assert!(
        out.contains("  Bob -> Alice : five\n  loop retry\n  end\nend\n"),
        "{out}"
    );
    assert_eq!(&out[r.at as usize..][..10], "loop retry");

    // Into the new group, with one level more than it.
    let empty = Slot::EndOf {
        end_of: nth(&out, "group", 1),
        section: 0,
    };
    let spec = ItemSpec::Divider { label: None };
    let inner = apply(&out, &add_item(&out, &empty, &spec).unwrap().edits);
    assert!(
        inner.contains("  loop retry\n    == ==\n  end\n"),
        "{inner}"
    );

    let e = refusal(add_item(
        DOC,
        &in_else,
        &group(GroupKind::Opt, Some("a\nb")),
    ));
    assert!(e.message.contains("one line"));
}

use umlaut_core::{
    Attach, NoteSpec, RelationKind, RelationRef, add_note, add_relation, analyze, apply,
    delete_element, note_spec, set_relation_kind, update_note,
};

const SRC: &str = "@startuml\npackage p {\n  class A\n  class B\n}\nclass C\n@enduml\n";

fn floating(text: &str, alias: Option<&str>, links: &[&str]) -> NoteSpec {
    NoteSpec {
        text: text.into(),
        alias: alias.map(Into::into),
        attach: None,
        links: links.iter().map(|s| s.to_string()).collect(),
    }
}

fn attached(text: &str, target: &str, side: &str) -> NoteSpec {
    NoteSpec {
        text: text.into(),
        alias: None,
        attach: Some(Attach {
            target: target.into(),
            side: side.into(),
        }),
        links: vec![],
    }
}

fn add(
    src: &str,
    package: Option<&str>,
    spec: &NoteSpec,
    pos: Option<[f64; 2]>,
) -> (String, String) {
    let r = add_note(src, package, spec, pos).unwrap();
    (apply(src, &r.edits), r.id)
}

fn update(src: &str, id: &str, spec: &NoteSpec) -> (String, String) {
    let r = update_note(src, id, spec).unwrap();
    (apply(src, &r.edits), r.id)
}

#[test]
fn floating_note_gets_an_alias_and_a_position() {
    let (out, id) = add(SRC, None, &floating("hello", None, &[]), Some([10.0, 20.0]));
    assert_eq!(id, "N1");
    assert!(
        out.contains("class C\nnote \"hello\" as N1\n' @pos N1 10 20\n@enduml"),
        "{out}"
    );
}

#[test]
fn floating_note_in_a_package_with_links() {
    let (out, id) = add(
        SRC,
        Some("p"),
        &floating("see", Some("Hint"), &["p.A", "C"]),
        None,
    );
    assert_eq!(id, "p.Hint");
    assert!(
        out.contains("  class B\n    note \"see\" as Hint\n    Hint .. A\n}\nclass C\nHint .. C\n"),
        "{out}"
    );
    let m = analyze(&out);
    let mut linked: Vec<_> = m
        .relations
        .iter()
        .filter(|r| r.from == "p.Hint")
        .map(|r| r.to.as_str())
        .collect();
    linked.sort();
    assert_eq!(linked, ["C", "p.A"]);

    // A link belongs to the note: its kind is not the canvas's to change, from either side.
    let flipped = format!("{out}C .. Hint\n");
    let m = analyze(&flipped);
    let links: Vec<_> = m
        .relations
        .iter()
        .filter(|r| r.from == "p.Hint" || r.to == "p.Hint")
        .collect();
    assert_eq!(links.len(), 3);
    for r in links {
        assert!(!r.editable, "{r:?}");
        assert!(
            set_relation_kind(&flipped, &RelationRef::from(r), RelationKind::Composition).is_err()
        );
    }
}

#[test]
fn canvas_links_to_notes_are_plain_and_need_a_name() {
    let (out, _) = add(SRC, None, &floating("t", Some("N"), &[]), None);
    for (from, to) in [("C", "N"), ("N", "C")] {
        let linked = apply(
            &out,
            &add_relation(&out, from, to, RelationKind::Composition).unwrap(),
        );
        assert!(linked.contains(&format!("\n{from} .. {to}\n")), "{linked}");
    }

    // An alias of its own may look like a generated id.
    let (out, _) = add(SRC, None, &floating("t", Some("__notebook"), &[]), None);
    assert!(!analyze(&out).element("__notebook").unwrap().anonymous);
    assert_eq!(
        note_spec(&out, "__notebook").unwrap().alias.as_deref(),
        Some("__notebook")
    );
    let linked = apply(
        &out,
        &add_relation(&out, "C", "__notebook", RelationKind::Link).unwrap(),
    );
    assert!(linked.contains("\nC .. __notebook\n"), "{linked}");

    let (out, id) = add(SRC, None, &attached("t", "C", "right"), None);
    assert!(analyze(&out).element(&id).unwrap().anonymous);
    for (from, to) in [("C", id.as_str()), (id.as_str(), "C")] {
        let e = add_relation(&out, from, to, RelationKind::Association).unwrap_err();
        assert!(e.message.contains("make it a floating note"), "{e:?}");
    }
}

#[test]
fn multi_line_notes_are_blocks() {
    let (out, _) = add(SRC, None, &floating("one\ntwo", Some("M"), &[]), None);
    assert!(out.contains("note as M\n  one\n  two\nend note\n"), "{out}");
    let (out, _) = add(SRC, None, &attached("one\ntwo", "p.B", "right"), None);
    assert!(
        out.contains("  class B\n  note right of B\n    one\n    two\n  end note\n}"),
        "{out}"
    );
    assert_eq!(
        note_spec(&out, "p.__note1").unwrap(),
        attached("one\ntwo", "p.B", "right")
    );
}

#[test]
fn attached_note_goes_after_its_target() {
    let (out, id) = add(SRC, None, &attached("top!", "p.A", "top"), Some([1.0, 2.0]));
    assert_eq!(id, "p.__note1");
    assert!(
        out.contains("  class A\n  note top of A : top!\n  class B\n"),
        "{out}"
    );
    assert!(out.contains("' @pos p.__note1 1 2"));
    assert_eq!(
        note_spec(&out, &id).unwrap(),
        attached("top!", "p.A", "top")
    );
    // From the root, the target needs its qualified name.
    let (out, _) = add(SRC, None, &attached("c", "C", "left"), None);
    assert!(out.contains("class C\nnote left of C : c\n"), "{out}");
}

#[test]
fn adding_an_anonymous_note_renumbers_the_layout_of_later_ones() {
    let src = "@startuml\nclass A\nclass B\nnote top of B : b\n' @pos __note1 5 5\n@enduml\n";
    let (out, id) = add(src, None, &attached("a", "A", "bottom"), Some([9.0, 9.0]));
    assert_eq!(id, "__note1");
    assert!(out.contains("' @pos __note2 5 5"), "{out}");
    assert!(out.contains("' @pos __note1 9 9"), "{out}");
    // Deleting it shifts them back.
    let back = apply(&out, &delete_element(&out, "__note1").unwrap());
    assert!(
        back.contains("' @pos __note1 5 5") && !back.contains("__note2"),
        "{back}"
    );
}

#[test]
fn spec_reads_every_form() {
    let src = "@startuml\nclass A\nnote \"x\" as N\nN .. A\nnote bottom of A : y\nnote as L\n  l1\n  l2\nend note\n@enduml\n";
    assert_eq!(
        note_spec(src, "N").unwrap(),
        floating("x", Some("N"), &["A"])
    );
    assert_eq!(
        note_spec(src, "__note1").unwrap(),
        attached("y", "A", "bottom")
    );
    assert_eq!(
        note_spec(src, "L").unwrap(),
        floating("l1\nl2", Some("L"), &[])
    );
}

#[test]
fn update_text_in_place() {
    let src = "@startuml\nclass A\n  note \"x\" as N\nN .. A\n@enduml\n";
    let (out, id) = update(src, "N", &floating("new text", Some("N"), &["A"]));
    assert_eq!(id, "N");
    assert_eq!(
        out,
        "@startuml\nclass A\n  note \"new text\" as N\nN .. A\n@enduml\n"
    );
    let (out, _) = update(src, "N", &floating("two\nlines", Some("N"), &["A"]));
    assert!(
        out.contains("  note as N\n    two\n    lines\n  end note\nN .. A\n"),
        "{out}"
    );
}

#[test]
fn renaming_the_alias_updates_links_and_layout() {
    let src = "@startuml\nclass A\nnote \"x\" as N\nN .. A\n' @pos N 3 4\n@enduml\n";
    let (out, id) = update(src, "N", &floating("x", Some("Why"), &["A"]));
    assert_eq!(id, "Why");
    assert!(
        out.contains("note \"x\" as Why\nWhy .. A\n' @pos Why 3 4\n"),
        "{out}"
    );
}

#[test]
fn links_are_added_and_removed() {
    let src = "@startuml\nclass A\nclass B\nnote \"x\" as N\nN .. A\n@enduml\n";
    let (out, _) = update(src, "N", &floating("x", Some("N"), &["B"]));
    assert_eq!(
        out,
        "@startuml\nclass A\nclass B\nnote \"x\" as N\nN .. B\n@enduml\n"
    );
}

#[test]
fn floating_and_attached_convert_both_ways() {
    let src = "@startuml\nclass A\nnote \"x\" as N\nN .. A\n' @pos N 3 4\n@enduml\n";
    let (out, id) = update(src, "N", &attached("x", "A", "left"));
    assert_eq!(id, "__note1");
    assert_eq!(
        out,
        "@startuml\nclass A\nnote left of A : x\n' @pos __note1 3 4\n@enduml\n"
    );
    let (back, id) = update(&out, &id, &floating("x", None, &["A"]));
    assert_eq!(id, "N1");
    assert_eq!(
        back,
        "@startuml\nclass A\nnote \"x\" as N1\nN1 .. A\n' @pos N1 3 4\n@enduml\n"
    );
}

#[test]
fn deleting_a_class_drops_its_attached_notes() {
    let (out, _) = add(SRC, None, &attached("t", "p.A", "top"), None);
    let out = apply(&out, &delete_element(&out, "p.A").unwrap());
    assert!(!out.contains("note") && !out.contains("class A"), "{out}");
}

#[test]
fn invalid_notes_are_refused() {
    let err = |r: Result<umlaut_core::NoteEdit, umlaut_core::EditError>| r.unwrap_err().message;
    assert!(
        err(add_note(SRC, None, &floating("  \n ", None, &[]), None)).contains("needs some text")
    );
    assert!(
        err(add_note(
            SRC,
            None,
            &floating("a\nend note", Some("X"), &[]),
            None
        ))
        .contains("end note")
    );
    let mut spec = attached("x", "C", "top");
    spec.alias = Some("X".into());
    assert!(err(add_note(SRC, None, &spec, None)).contains("no alias"));
    assert!(err(add_note(SRC, None, &attached("x", "C", "middle"), None)).contains("not a side"));
    assert!(
        err(add_note(SRC, None, &floating("x", Some("C"), &[]), None)).contains("already used")
    );
    assert!(
        err(add_note(
            SRC,
            None,
            &floating("x", Some("N"), &["Nope"]),
            None
        ))
        .contains("unknown element")
    );
    assert!(err(update_note(SRC, "p.A", &floating("x", None, &[]))).contains("not a note"));
}

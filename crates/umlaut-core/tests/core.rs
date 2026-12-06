use std::collections::BTreeMap;

use umlaut_core::model::{ElementKind, Severity};
use umlaut_core::{RelationKind, analyze, apply, parse};

const FIXTURE: &str = include_str!("../../../fixtures/harbor.puml");

const SNIPPETS: &str = include_str!("../../../fixtures/snippets.puml");

#[test]
fn fixture_round_trips_byte_for_byte() {
    assert_eq!(parse(FIXTURE).syntax().to_string(), FIXTURE);
    assert_eq!(parse(SNIPPETS).syntax().to_string(), SNIPPETS);
}

/// Every prefix is a plausible "while typing" state: must not panic and must stay lossless.
#[test]
fn every_prefix_round_trips() {
    for src in [FIXTURE, SNIPPETS] {
        for (i, _) in src.char_indices() {
            let prefix = &src[..i];
            assert_eq!(
                parse(prefix).syntax().to_string(),
                prefix,
                "prefix of {i} bytes"
            );
            analyze(prefix);
        }
    }
}

#[test]
fn crlf_and_unicode_round_trip() {
    let src = "@startuml\r\nclass Café {\r\n  +naïve(): Ünï\r\n}\r\nCafé --> Bär\r\n@enduml\r\n";
    assert_eq!(parse(src).syntax().to_string(), src);
    let m = analyze(src);
    assert!(m.element("Café").is_some() && m.element("Bär").is_some());
    let u16 = m.clone().into_utf16(src);
    let cafe = u16.element("Café").unwrap();
    let utf16: Vec<u16> = src.encode_utf16().collect();
    let decl =
        String::from_utf16(&utf16[cafe.range.start as usize..cafe.range.end as usize]).unwrap();
    assert!(decl.starts_with("class Café {"));
}

#[test]
fn fixture_model() {
    let m = analyze(FIXTURE);
    let errors: Vec<_> = m
        .diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Error)
        .collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert!(m.diagnostics.is_empty(), "{:?}", m.diagnostics);

    let repo = m
        .element("org.example.harbor.shipping.repository.CrateRepository")
        .unwrap();
    assert_eq!(repo.generics.as_deref(), Some("Crate"));
    let crate_el = m
        .element("org.example.harbor.shipping.entity.Crate")
        .unwrap();
    assert_eq!(crate_el.kind, ElementKind::Entity);
    let terminal = m
        .element("org.example.harbor.shipping.gateway.TerminalManifestService")
        .unwrap();
    assert_eq!(terminal.members.len(), 2);
    assert!(
        m.elements.iter().all(|e| e.declared),
        "no implicit elements"
    );

    // Two ManifestService classes, each reference resolved to the right one.
    let service_doc = "org.example.harbor.shipping.service.ManifestService";
    let integration_doc = "org.example.harbor.integration.customs.ManifestService";
    assert_eq!(m.element(service_doc).unwrap().kind, ElementKind::Interface);
    assert_eq!(m.element(integration_doc).unwrap().kind, ElementKind::Class);
    let implementors = m
        .relations
        .iter()
        .filter(|r| r.to == service_doc && r.kind == RelationKind::Implementation)
        .count();
    assert_eq!(implementors, 3);
    assert!(
        m.relations
            .iter()
            .any(|r| r.from == integration_doc && r.to.ends_with("gateway.TerminalManifestService"))
    );
}

#[test]
fn snippet_relations_decode() {
    let m = analyze(SNIPPETS);
    let kind = |from: &str| m.relations.iter().find(|r| r.from == from).map(|r| r.kind);
    assert_eq!(kind("A"), Some(RelationKind::Composition));
    assert_eq!(kind("C"), Some(RelationKind::Aggregation));
    assert_eq!(kind("E"), Some(RelationKind::DirectedAssociation));
    assert_eq!(kind("G"), Some(RelationKind::Implementation));
    assert_eq!(kind("I"), Some(RelationKind::Association));
    let a = m.relations.iter().find(|r| r.from == "A").unwrap();
    assert_eq!(
        (
            a.from_card.as_deref(),
            a.to_card.as_deref(),
            a.label.as_deref()
        ),
        (Some("1"), Some("many"), Some("contains >"))
    );
    assert_eq!(m.element("LN").unwrap().name, "Long Name");
    assert_eq!(m.element("Shape").unwrap().kind, ElementKind::AbstractClass);
    assert_eq!(m.element("Shape").unwrap().members.len(), 3);
    assert_eq!(
        m.element("N1").unwrap().text.as_deref(),
        Some("multi\nline")
    );
    assert!(m.element("P").is_some(), "class inside together block");
    assert!(
        m.diagnostics
            .iter()
            .all(|d| d.severity == Severity::Warning),
        "{:?}",
        m.diagnostics
    );
}

#[test]
fn positions_insert_then_update_in_place() {
    let mut pos = BTreeMap::new();
    pos.insert(
        "org.example.harbor.shipping.entity.Crate".to_string(),
        [120.0, 40.4],
    );
    let edits = umlaut_core::set_positions(FIXTURE, &pos);
    let once = apply(FIXTURE, &edits);
    assert!(once.ends_with("' @pos org.example.harbor.shipping.entity.Crate 120 40\n@enduml\n"));
    assert_eq!(
        analyze(&once)
            .element("org.example.harbor.shipping.entity.Crate")
            .unwrap()
            .position,
        Some([120.0, 40.0])
    );

    pos.insert(
        "org.example.harbor.shipping.entity.Crate".to_string(),
        [10.0, 20.0],
    );
    pos.insert(
        "org.example.harbor.shipping.entity.Pallet".to_string(),
        [30.0, 40.0],
    );
    let twice = apply(&once, &umlaut_core::set_positions(&once, &pos));
    assert!(twice.ends_with(
        "' @pos org.example.harbor.shipping.entity.Crate 10 20\n' @pos org.example.harbor.shipping.entity.Pallet 30 40\n@enduml\n"
    ));
    assert!(
        twice.starts_with(&FIXTURE[..FIXTURE.len() - "@enduml\n".len()]),
        "rest of the file untouched"
    );
}

#[test]
fn relation_kind_rewrites_only_the_arrow() {
    let m = analyze(FIXTURE);
    let r = m
        .relations
        .iter()
        .find(|r| r.arrow == "<--" && r.to.ends_with("CrateService"))
        .unwrap();
    let edits = umlaut_core::set_relation_kind(
        FIXTURE,
        &umlaut_core::RelationRef::from(r),
        RelationKind::Composition,
    )
    .unwrap();
    assert_eq!(edits.len(), 1);
    assert_eq!(edits[0].insert, "*--");
    let after = analyze(&apply(FIXTURE, &edits));
    assert_eq!(after.relations[r.index].kind, RelationKind::Composition);

    let short = m.relations.iter().find(|r| r.arrow == "*-").unwrap();
    let e = umlaut_core::set_relation_kind(
        FIXTURE,
        &umlaut_core::RelationRef::from(short),
        RelationKind::Dependency,
    )
    .unwrap();
    assert_eq!(e[0].insert, "<.", "keeps length and head side");

    let implements = m.relations.iter().find(|r| !r.editable).unwrap();
    assert!(
        umlaut_core::set_relation_kind(
            FIXTURE,
            &umlaut_core::RelationRef::from(implements),
            RelationKind::Composition
        )
        .is_err()
    );
}

#[test]
fn rewrite_arrow_keeps_direction_and_style() {
    use umlaut_core::edit::rewrite_arrow;
    assert_eq!(
        rewrite_arrow("-left->", RelationKind::Implementation).unwrap(),
        ".left.|>"
    );
    assert_eq!(
        rewrite_arrow("-[#red]->", RelationKind::Composition).unwrap(),
        "-[#red]-*"
    );
    assert_eq!(
        rewrite_arrow("--", RelationKind::Aggregation).unwrap(),
        "o--"
    );
    assert_eq!(
        rewrite_arrow("<|--", RelationKind::Association).unwrap(),
        "--"
    );
}

#[test]
fn add_relation_uses_short_names_when_unambiguous() {
    let from = "org.example.harbor.shipping.gateway.TerminalBerthService";
    let to = "org.example.harbor.shipping.service.CrateService";
    let edits =
        umlaut_core::add_relation(FIXTURE, from, to, RelationKind::DirectedAssociation).unwrap();
    assert_eq!(
        edits[0].insert,
        "            TerminalBerthService --> CrateService\n"
    );
    let after = apply(FIXTURE, &edits);
    assert!(after.contains("TerminalCarrierService --> VesselService\n            TerminalBerthService --> CrateService\n        }"));
}

#[test]
fn add_relation_qualifies_ambiguous_names() {
    // From the integration ManifestService to the *service* ManifestService: the short name
    // resolves locally to itself, so the target must be qualified.
    let from = "org.example.harbor.integration.customs.ManifestService";
    let to = "org.example.harbor.shipping.service.ManifestService";
    let edits = umlaut_core::add_relation(FIXTURE, from, to, RelationKind::Dependency).unwrap();
    assert_eq!(
        edits[0].insert,
        "        ManifestService ..> org.example.harbor.shipping.service.ManifestService\n"
    );
}

#[test]
fn add_relation_falls_back_to_root_for_forward_references() {
    // BerthService is declared after the entity package: a reference from inside `entity`
    // would create a new implicit class, so the line goes to the end of the diagram.
    let from = "org.example.harbor.shipping.entity.Crate";
    let to = "org.example.harbor.integration.customs.BerthService";
    let edits = umlaut_core::add_relation(FIXTURE, from, to, RelationKind::Association).unwrap();
    assert_eq!(edits[0].start as usize, FIXTURE.len() - "@enduml\n".len());
    let after = analyze(&apply(FIXTURE, &edits));
    assert!(after.relations.iter().any(|r| r.from == from && r.to == to));
}

#[test]
fn relations_are_addressed_by_their_place_in_the_text_and_their_ends() {
    let src = "@startuml\nclass A\nclass B\nA --> B\nB --> A\n@enduml\n";
    let m = analyze(src);
    let second = umlaut_core::RelationRef::from(&m.relations[1]);
    // A relation added before it shifts every index, but the reference, mapped through the
    // edit like an editor maps a position, still finds the same statement.
    let inserted = "A ..> B\n";
    let src2 = src.replacen("A --> B\n", &format!("{inserted}A --> B\n"), 1);
    let moved = umlaut_core::RelationRef {
        at: second.at + inserted.len() as u32,
        ..second.clone()
    };
    let m2 = analyze(&src2);
    assert_eq!(m2.relations[1].from, "A"); // index 1 is now another relation
    let edits = umlaut_core::set_relation_kind(&src2, &moved, RelationKind::Dependency).unwrap();
    assert!(apply(&src2, &edits).contains("A ..> B\nA --> B\nB ..> A\n"));
    // A stale reference (unmapped, or to a relation whose ends changed) is refused, not misapplied.
    let err = umlaut_core::set_relation_kind(&src2, &second, RelationKind::Dependency).unwrap_err();
    assert!(err.message.contains("no longer there"), "{}", err.message);
    let wrong = umlaut_core::RelationRef {
        from: "B".into(),
        to: "B".into(),
        ..moved
    };
    assert!(umlaut_core::delete_relation(&src2, &wrong).is_err());
}

#[test]
fn clause_names_resolve_like_plantuml() {
    let src = include_str!("../../../fixtures/clauses.puml");
    let m = analyze(src);
    let implements = |id: &str| m.element(id).unwrap().implements.clone();
    let extends = |id: &str| m.element(id).unwrap().extends.clone();
    assert_eq!(implements("same.Impl"), ["same.Api"]);
    // A plain name is looked up in the current package only.
    assert_eq!(implements("ancestor.inner.Impl"), ["ancestor.inner.Api"]);
    assert_eq!(implements("fromroot.Impl"), ["fromroot.RootApi"]);
    assert_eq!(implements("siblings.right.Impl"), ["siblings.right.Api"]);
    assert_eq!(extends("nephew.Impl"), ["nephew.Base"]);
    assert!(!m.element("nephew.Base").unwrap().declared);
    // Relations look further, but now find the class the clause created first.
    assert_eq!(extends("nephew.ByRelation"), ["nephew.Base"]);
    // A dotted name: from the root first, then from the current package.
    assert_eq!(implements("relative.Impl"), ["relative.inner.Api"]);
    assert_eq!(implements("relative.Absolute"), ["relative.inner.Api"]);
    assert_eq!(implements("qualified.Impl"), ["relative.inner.Api"]);
    assert_eq!(implements("shadow.Impl"), ["left.Api"]);
    assert_eq!(implements("shadow.deep.Impl"), ["left.Api"]);
    // A new class where another one was probably meant is worth a warning.
    let warnings: Vec<_> = m
        .diagnostics
        .iter()
        .filter(|d| d.severity == Severity::Warning)
        .map(|d| d.message.as_str())
        .collect();
    assert!(
        warnings
            .iter()
            .any(|w| w.contains("`Base`") && w.contains("write `.nephew.inner.Base`")),
        "{warnings:?}"
    );
}

#[test]
fn set_supertypes_qualifies_a_parent_in_another_package() {
    let src =
        "@startuml\npackage a {\n  package b {\n    interface J\n  }\n  class X\n}\n@enduml\n";
    let edits = umlaut_core::set_supertypes(src, "a.X", &[], &["a.b.J".to_string()]).unwrap();
    let out = apply(src, &edits);
    assert!(out.contains("class X implements a.b.J\n"), "{out}");
    let m = analyze(&out);
    assert_eq!(m.element("a.X").unwrap().implements, ["a.b.J"]);
    assert_eq!(m.elements.len(), 2);
}

use umlaut_core::model::ElementKind;
use umlaut_core::{RelationKind, analyze, apply};

const FIXTURE: &str = include_str!("../../../fixtures/harbor.puml");
const SNIPPETS: &str = include_str!("../../../fixtures/snippets.puml");
const P: &str = "org.example.harbor.shipping";

fn run(src: &str, edits: Result<Vec<umlaut_core::TextEdit>, umlaut_core::EditError>) -> String {
    apply(src, &edits.unwrap())
}

#[test]
fn rename_updates_declaration_references_and_layout() {
    let id = format!("{P}.service.CrateService");
    let src = apply(
        FIXTURE,
        &umlaut_core::set_positions(FIXTURE, &[(id.clone(), [1.0, 2.0])].into()),
    );
    let out = run(
        &src,
        umlaut_core::rename_element(&src, &id, "AdviceService"),
    );
    assert!(out.contains("class AdviceService implements ManifestService"));
    assert!(out.contains("CrateRepository <-- AdviceService"));
    assert!(out.contains("TerminalManifestService --> AdviceService"));
    assert!(out.contains(&format!("' @pos {P}.service.AdviceService 1 2")));
    assert!(!out.contains("CrateService"));
}

#[test]
fn rename_only_touches_the_right_homonym() {
    let id = "org.example.harbor.integration.customs.ManifestService";
    let out = run(
        FIXTURE,
        umlaut_core::rename_element(FIXTURE, id, "VoyageManifestService"),
    );
    assert!(out.contains("class VoyageManifestService\n"));
    assert!(out.contains("VoyageManifestService --> TerminalManifestService"));
    assert_eq!(
        out.matches("implements ManifestService").count(),
        3,
        "service interface untouched"
    );
}

#[test]
fn rename_rejects_collisions_and_bad_names() {
    let id = format!("{P}.service.CrateService");
    assert!(umlaut_core::rename_element(FIXTURE, &id, "PalletService").is_err());
    assert!(umlaut_core::rename_element(FIXTURE, &id, "has space").is_err());
}

#[test]
fn move_into_sibling_package_reindents_and_keeps_meaning() {
    let id = format!("{P}.entity.Vessel");
    let edits = umlaut_core::move_element(FIXTURE, &id, Some(&format!("{P}.repository"))).unwrap();
    let out = apply(FIXTURE, &edits);
    assert!(out.contains("package \"repository\" {\n            entity Vessel\n            class CrateRepository<Crate>\n"), "{out}");
    let m = analyze(&out);
    assert!(m.element(&format!("{P}.repository.Vessel")).is_some());
    assert!(m.element(&id).is_none());
}

#[test]
fn move_requalifies_forward_references() {
    // TerminalBerthService moves into a package declared later in the file: the reference in
    // `gateway` would otherwise create a new implicit class, so it becomes absolute.
    let id = format!("{P}.gateway.TerminalBerthService");
    let target = "org.example.harbor.integration.customs";
    let out = run(
        FIXTURE,
        umlaut_core::move_element(FIXTURE, &id, Some(target)),
    );
    assert!(
        out.contains(&format!(".{target}.TerminalBerthService --> TankService")),
        "{out}"
    );
    assert!(out.contains("        class TerminalBerthService {\n            +getBerthWithCrates(berthNumber): Future<Berth>\n        }\n"));
}

#[test]
fn move_rejects_name_clash() {
    let id = format!("{P}.service.ManifestService");
    let err =
        umlaut_core::move_element(FIXTURE, &id, Some("org.example.harbor.integration.customs"))
            .unwrap_err();
    assert!(err.message.contains("already exists"), "{err}");
}

#[test]
fn move_to_root() {
    let id = format!("{P}.entity.Vessel");
    let out = run(FIXTURE, umlaut_core::move_element(FIXTURE, &id, None));
    assert!(
        out.starts_with("@startuml\nentity Vessel\n\npackage"),
        "{out}"
    );
    assert!(analyze(&out).element("Vessel").is_some());
}

#[test]
fn add_element_with_position() {
    let pkg = format!("{P}.service");
    let out = run(
        FIXTURE,
        umlaut_core::add_element(
            FIXTURE,
            Some(&pkg),
            ElementKind::Interface,
            "Auditable",
            Some([5.0, 6.0]),
        ),
    );
    assert!(out.contains(
        "            VesselRepository <-- VesselService\n            interface Auditable\n"
    ));
    assert!(out.contains(&format!("' @pos {pkg}.Auditable 5 6\n@enduml")));
    assert!(
        umlaut_core::add_element(
            FIXTURE,
            Some(&pkg),
            ElementKind::Class,
            "CrateService",
            None
        )
        .is_err()
    );
}

#[test]
fn delete_element_removes_relations_and_clauses() {
    let out = run(
        FIXTURE,
        umlaut_core::delete_element(FIXTURE, &format!("{P}.entity.Shipment")),
    );
    assert!(!out.contains("Shipment"), "{out}");
    assert!(out.contains("            entity Crate\n"));
    assert!(
        out.contains("note \"Marker Interface\" as n2\n"),
        "note itself stays"
    );
    let m = analyze(&out);
    assert_eq!(m.elements.len(), analyze(FIXTURE).elements.len() - 1);
}

#[test]
fn delete_relation_statement_and_clause_reference() {
    let m = analyze(FIXTURE);
    let r = m.relations.iter().find(|r| r.arrow == "<--").unwrap();
    let out = run(
        FIXTURE,
        umlaut_core::delete_relation(FIXTURE, &umlaut_core::RelationRef::from(r)),
    );
    assert!(!out.contains("CrateRepository <-- CrateService"));

    let m = analyze(SNIPPETS);
    let r = m.relations.iter().find(|r| r.to == "Comparable").unwrap();
    let out = run(
        SNIPPETS,
        umlaut_core::delete_relation(SNIPPETS, &umlaut_core::RelationRef::from(r)),
    );
    assert!(
        out.contains("class Foo<T> extends Base implements Serializable\n"),
        "{out}"
    );
    let r = m.relations.iter().find(|r| r.to == "Base").unwrap();
    let out = run(
        SNIPPETS,
        umlaut_core::delete_relation(SNIPPETS, &umlaut_core::RelationRef::from(r)),
    );
    assert!(
        out.contains("class Foo<T> implements Comparable, Serializable\n"),
        "{out}"
    );
}

#[test]
fn members_edit_add_and_create_body() {
    let terminal = format!("{P}.gateway.TerminalBerthService");
    let out = run(
        FIXTURE,
        umlaut_core::set_member(FIXTURE, &terminal, 0, "+getBerth(id): Berth"),
    );
    assert!(out.contains("    +getBerth(id): Berth\n            }"));

    let out = run(
        FIXTURE,
        umlaut_core::add_member(FIXTURE, &terminal, "-cache: Map", Some(0)),
    );
    assert!(out.contains(
        "+getBerthWithCrates(berthNumber): Future<Berth>\n                -cache: Map\n            }"
    ));

    let out = run(
        FIXTURE,
        umlaut_core::add_member(
            FIXTURE,
            &format!("{P}.entity.Shipment"),
            "+id(): String",
            None,
        ),
    );
    assert!(out.contains("interface Shipment {\n                +id(): String\n            }\n"));

    let out = run(
        FIXTURE,
        umlaut_core::add_member(
            FIXTURE,
            &format!("{P}.entity.Vessel"),
            "-name: String",
            None,
        ),
    );
    assert!(out.contains("entity Vessel {\n                -name: String\n            }\n"));

    // Deleting the only member takes the body with it, unless the body holds more (a comment).
    let out = run(FIXTURE, umlaut_core::set_member(FIXTURE, &terminal, 0, ""));
    assert!(out.contains("class TerminalBerthService\n"), "{out}");
    let commented = FIXTURE.replace(
        "+getBerthWithCrates(berthNumber): Future<Berth>\n",
        "+getBerthWithCrates(berthNumber): Future<Berth>\n                ' keep\n",
    );
    let out = run(
        &commented,
        umlaut_core::set_member(&commented, &terminal, 0, ""),
    );
    assert!(
        out.contains("class TerminalBerthService {\n                ' keep\n            }"),
        "{out}"
    );
}

#[test]
fn element_kind_rewrites_keyword() {
    let out = run(
        FIXTURE,
        umlaut_core::set_element_kind(
            FIXTURE,
            &format!("{P}.entity.Vessel"),
            ElementKind::AbstractClass,
        ),
    );
    assert!(out.contains("abstract class Vessel\n"));
    let m = analyze(&out);
    assert_eq!(
        m.element(&format!("{P}.entity.Vessel")).unwrap().kind,
        ElementKind::AbstractClass
    );
}

#[test]
fn hidden_relations_are_flagged() {
    let m = analyze(SNIPPETS);
    assert!(m.relations.iter().any(|r| r.hidden && r.from == "I"));
    assert_eq!(m.relations.iter().filter(|r| r.hidden).count(), 1);
}

#[test]
fn generics_set_replace_and_remove() {
    let repo = format!("{P}.repository.CrateRepository");
    let out = run(
        FIXTURE,
        umlaut_core::set_generics(FIXTURE, &repo, "Crate, Long"),
    );
    assert!(out.contains("class CrateRepository<Crate, Long>\n"));
    let out = run(FIXTURE, umlaut_core::set_generics(FIXTURE, &repo, ""));
    assert!(out.contains("class CrateRepository\n"));
    let svc = format!("{P}.service.CrateService");
    let out = run(FIXTURE, umlaut_core::set_generics(FIXTURE, &svc, "T"));
    assert!(out.contains("class CrateService<T> implements ManifestService\n"));
    assert!(umlaut_core::set_generics(FIXTURE, &svc, "List<T").is_err());
    assert!(
        umlaut_core::set_generics(FIXTURE, &repo, "Crate")
            .unwrap()
            .is_empty()
    );
}

#[test]
fn stereotypes_replace_all() {
    let svc = format!("{P}.service.CrateService");
    let out = run(
        FIXTURE,
        umlaut_core::set_stereotypes(FIXTURE, &svc, &["Service".into(), "Terminal".into()]),
    );
    assert!(
        out.contains("class CrateService <<Service>> <<Terminal>> implements ManifestService\n"),
        "{out}"
    );
    let m = analyze(&out);
    assert_eq!(
        m.element(&svc).unwrap().stereotypes,
        ["Service", "Terminal"]
    );
    let back = run(&out, umlaut_core::set_stereotypes(&out, &svc, &[]));
    assert_eq!(back, FIXTURE);
}

#[test]
fn members_replace_whole_body() {
    let terminal = format!("{P}.gateway.TerminalManifestService");
    let m = analyze(FIXTURE);
    let mut members: Vec<String> = m
        .element(&terminal)
        .unwrap()
        .members
        .iter()
        .map(|m| m.text.clone())
        .collect();
    assert!(
        umlaut_core::set_members(FIXTURE, &terminal, &members)
            .unwrap()
            .is_empty(),
        "unchanged => no edit"
    );
    members.reverse();
    members.push("-cache: Map<Long, Manifest>".into());
    let edits = umlaut_core::set_members(FIXTURE, &terminal, &members).unwrap();
    let out = apply(FIXTURE, &edits);
    assert!(out.contains("class TerminalManifestService {\n                +getAllManifestsForShipper(shipperId): Future<List<Manifest>>\n                +getManifestsForBerth(berthNumber): Future<List<Manifest>>\n                -cache: Map<Long, Manifest>\n            }\n"), "{out}");

    let ent = format!("{P}.entity.Vessel");
    let out = run(
        FIXTURE,
        umlaut_core::set_members(FIXTURE, &ent, &["-name: String".into()]),
    );
    assert!(out.contains("entity Vessel {\n                -name: String\n            }\n"));
    let back = run(&out, umlaut_core::set_members(&out, &ent, &[]));
    assert_eq!(back, FIXTURE);
}

#[test]
fn lookup_matches_plantuml_rules() {
    use umlaut_core::Lookup;
    let m = analyze(FIXTURE);
    let found = |id: &str| Lookup::Found { id: id.into() };
    assert_eq!(
        m.lookup(Some(&format!("{P}.repository")), "Crate"),
        found(&format!("{P}.entity.Crate"))
    );
    assert_eq!(
        m.lookup(
            Some("org.example.harbor.integration.customs"),
            "ManifestService"
        ),
        found("org.example.harbor.integration.customs.ManifestService")
    );
    assert!(matches!(
        m.lookup(Some(&format!("{P}.gateway")), "ManifestService"),
        Lookup::Ambiguous { .. }
    ));
    assert_eq!(m.lookup(None, "Manifest"), Lookup::Missing);
}

#[test]
fn add_element_declares_implicit_elements() {
    let out = run(
        SNIPPETS,
        umlaut_core::add_element(SNIPPETS, None, ElementKind::Interface, "Comparable", None),
    );
    assert!(
        out.starts_with("@startuml\ninterface Comparable\n"),
        "{out}"
    );
    let m = analyze(&out);
    let c = m.element("Comparable").unwrap();
    assert!(c.declared && c.kind == ElementKind::Interface);
    assert_eq!(m.elements.len(), analyze(SNIPPETS).elements.len());
}

#[test]
fn add_element_in_blockless_package_uses_qualified_name() {
    // `package "org.example.harbor"` creates `be` and `org.example` without blocks of their own.
    let out = run(
        FIXTURE,
        umlaut_core::add_element(
            FIXTURE,
            Some("org.example"),
            ElementKind::Class,
            "Shared",
            None,
        ),
    );
    assert!(
        out.ends_with("}\nclass org.example.Shared\n@enduml\n"),
        "{out}"
    );
    let m = analyze(&out);
    assert_eq!(
        m.element("org.example.Shared").unwrap().package.as_deref(),
        Some("org.example")
    );
}

#[test]
fn supertypes_from_clauses_and_statements() {
    let m = analyze(FIXTURE);
    assert_eq!(
        m.element(&format!("{P}.entity.Crate")).unwrap().implements,
        [format!("{P}.entity.Shipment")]
    );
    let s = analyze(SNIPPETS);
    let foo = s.element("Foo").unwrap();
    assert_eq!(
        (foo.extends.clone(), foo.implements.clone()),
        (
            vec!["Base".to_string()],
            vec!["Comparable".to_string(), "Serializable".to_string()]
        )
    );
    assert_eq!(
        s.element("G").unwrap().implements,
        ["H"],
        "from `G .[#red]up.|> H`"
    );
}

#[test]
fn set_supertypes_writes_clauses() {
    let ident = format!("{P}.entity.Vessel");
    let out = run(
        FIXTURE,
        umlaut_core::set_supertypes(FIXTURE, &ident, &[], &[format!("{P}.entity.Shipment")]),
    );
    assert!(
        out.contains("            entity Vessel implements Shipment\n"),
        "{out}"
    );

    let crate_el = format!("{P}.entity.Crate");
    let out = run(
        FIXTURE,
        umlaut_core::set_supertypes(FIXTURE, &crate_el, &[], &[]),
    );
    assert!(out.contains("            entity Crate\n"));

    // The integration ManifestService is shadowed by the local one and declared later in the
    // file, so the reference has to be absolute (leading `.`).
    let svc = format!("{P}.service.CrateService");
    let other = "org.example.harbor.integration.customs.ManifestService".to_string();
    let out = run(
        FIXTURE,
        umlaut_core::set_supertypes(
            FIXTURE,
            &svc,
            std::slice::from_ref(&other),
            &[format!("{P}.service.ManifestService")],
        ),
    );
    assert!(
        out.contains(&format!(
            "class CrateService extends .{other} implements ManifestService\n"
        )),
        "{out}"
    );
    assert!(umlaut_core::set_supertypes(FIXTURE, &svc, std::slice::from_ref(&svc), &[]).is_err());
}

#[test]
fn set_supertypes_keeps_or_removes_statements() {
    let src = "@startuml\nclass A\nclass B\nclass C {\n  +x\n}\nB <|-- A\n@enduml\n";
    let out = run(
        src,
        umlaut_core::set_supertypes(src, "A", &["B".into()], &["C".into()]),
    );
    assert_eq!(
        out,
        "@startuml\nclass A implements C\nclass B\nclass C {\n  +x\n}\nB <|-- A\n@enduml\n"
    );
    let out = run(src, umlaut_core::set_supertypes(src, "A", &[], &[]));
    assert_eq!(
        out,
        "@startuml\nclass A\nclass B\nclass C {\n  +x\n}\n@enduml\n"
    );
    let out = run(
        src,
        umlaut_core::set_supertypes(src, "C", &["A".into()], &[]),
    );
    assert!(out.contains("class C extends A {\n"), "{out}");
}

fn patch(rel: &umlaut_core::model::Relation) -> umlaut_core::RelationPatch {
    umlaut_core::RelationPatch {
        from: rel.from.clone(),
        to: rel.to.clone(),
        kind: rel.kind,
        label: rel.label.clone(),
        from_card: rel.from_card.clone(),
        to_card: rel.to_card.clone(),
        direction: rel.direction.clone(),
    }
}

#[test]
fn update_relation_rewrites_statement() {
    let m = analyze(FIXTURE);
    let rel = m
        .relations
        .iter()
        .find(|r| r.arrow == "<--" && r.to.ends_with("CrateService"))
        .unwrap();
    assert!(
        umlaut_core::update_relation(FIXTURE, &umlaut_core::RelationRef::from(rel), &patch(rel))
            .unwrap()
            .is_empty(),
        "no change, no edit"
    );
    let mut p = patch(rel);
    p.kind = RelationKind::Composition;
    p.label = Some("uses".into());
    p.from_card = Some("1".into());
    p.to_card = Some("*".into());
    p.direction = Some("left".into());
    let out = run(
        FIXTURE,
        umlaut_core::update_relation(FIXTURE, &umlaut_core::RelationRef::from(rel), &p),
    );
    assert!(
        out.contains("            CrateRepository \"1\" *-left- \"*\" CrateService : uses\n"),
        "{out}"
    );
    let r = &analyze(&out).relations[rel.index];
    assert_eq!(
        (r.kind, r.direction.as_deref(), r.label.as_deref()),
        (RelationKind::Composition, Some("left"), Some("uses"))
    );

    // swap endpoints; a shadowed target gets qualified
    let mut p = patch(rel);
    std::mem::swap(&mut p.from, &mut p.to);
    let out = run(
        FIXTURE,
        umlaut_core::update_relation(FIXTURE, &umlaut_core::RelationRef::from(rel), &p),
    );
    assert!(
        out.contains("            CrateService <-- CrateRepository\n"),
        "{out}"
    );
    let mut p = patch(rel);
    p.to = "org.example.harbor.integration.customs.ManifestService".into();
    let out = run(
        FIXTURE,
        umlaut_core::update_relation(FIXTURE, &umlaut_core::RelationRef::from(rel), &p),
    );
    assert!(
        out.contains(
            "CrateRepository <-- .org.example.harbor.integration.customs.ManifestService\n"
        ),
        "{out}"
    );

    let clause = m
        .relations
        .iter()
        .find(|r| r.arrow == "extends" || r.arrow == "implements")
        .unwrap();
    assert!(
        umlaut_core::update_relation(
            FIXTURE,
            &umlaut_core::RelationRef::from(clause),
            &patch(clause)
        )
        .is_err()
    );
}

#[test]
fn refused_moves_say_why() {
    // `repository` uses Vessel before `service`, and PlantUML rejects declaring an entity
    // after its first use.
    let id = format!("{P}.entity.Vessel");
    let e = umlaut_core::move_element(FIXTURE, &id, Some(&format!("{P}.service"))).unwrap_err();
    assert!(e.message.contains("declare it before its first use"), "{e}");
}

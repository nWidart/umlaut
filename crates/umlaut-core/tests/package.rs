use umlaut_core::{analyze, apply};

const FIXTURE: &str = include_str!("../../../fixtures/library.puml");
const P: &str = "org.example.library.lending";

fn run(src: &str, edits: Result<Vec<umlaut_core::TextEdit>, umlaut_core::EditError>) -> String {
    apply(src, &edits.unwrap())
}

fn packages(src: &str) -> Vec<String> {
    let mut v: Vec<String> = analyze(src).packages.into_iter().map(|p| p.id).collect();
    v.sort();
    v
}

/// `package "a.b.c"` declares a chain; `a.b` is reopened elsewhere and named in qualified refs.
const DOTTED: &str = "@startuml
package \"a.b.c\" {
    class Foo
}
class Bar
Bar --> a.b.c.Foo
Bar ..> .a.b.c.Foo
package a {
    package b {
        class Baz
    }
    b.Baz --> b.c.Foo
}
' @pos a.b.c.Foo 1 2
' @pos a.b.Baz 3 4
@enduml
";

#[test]
fn add_empty_package_at_root_with_position() {
    let src = "@startuml\nclass A\n@enduml\n";
    let out = run(
        src,
        umlaut_core::add_package(src, None, "billing", Some([10.0, 20.0])),
    );
    assert_eq!(
        out,
        "@startuml\npackage billing {\n}\nclass A\n' @pos billing 10 20\n@enduml\n"
    );
    let m = analyze(&out);
    assert_eq!(m.package("billing").unwrap().position, Some([10.0, 20.0]));
    assert!(m.diagnostics.is_empty(), "{:?}", m.diagnostics);
}

#[test]
fn add_package_inside_a_package_follows_quoting_and_indent() {
    let out = run(
        FIXTURE,
        umlaut_core::add_package(FIXTURE, Some(P), "billing", None),
    );
    assert!(
        out.contains("    package \"lending\"  {\n        package \"billing\" {\n        }\n\n        package \"entity\" { \n"),
        "{out}"
    );
    assert!(analyze(&out).package(&format!("{P}.billing")).is_some());
}

#[test]
fn add_package_inside_a_blockless_package_qualifies_it() {
    let out = run(
        FIXTURE,
        umlaut_core::add_package(FIXTURE, Some("org.example"), "shared", None),
    );
    assert!(
        out.starts_with("@startuml\npackage \"org.example.shared\" {\n}\n"),
        "{out}"
    );
    assert!(analyze(&out).package("org.example.shared").is_some());
}

#[test]
fn add_package_rejects_clashes_and_bad_names() {
    let err = umlaut_core::add_package(FIXTURE, Some(P), "entity", None).unwrap_err();
    assert!(err.0.contains("already exists"), "{err}");
    assert!(umlaut_core::add_package(FIXTURE, Some(P), "a b", None).is_err());
    assert!(umlaut_core::add_package(FIXTURE, Some(P), "a.b", None).is_err());
    assert!(umlaut_core::add_package(FIXTURE, Some("nope"), "x", None).is_err());
}

#[test]
fn new_package_can_receive_classes() {
    // "New package from selection": create the package, then move each class into it.
    let src = run(
        FIXTURE,
        umlaut_core::add_package(FIXTURE, Some(P), "billing", None),
    );
    let target = format!("{P}.billing");
    let src = run(
        &src,
        umlaut_core::move_element(&src, &format!("{P}.entity.Author"), Some(&target)),
    );
    let src = run(
        &src,
        umlaut_core::move_element(
            &src,
            &format!("{P}.service.AuthorService"),
            Some(&target),
        ),
    );
    assert!(
        src.contains("        package \"billing\" {\n            class AuthorService\n            entity Author\n        }\n"),
        "{src}"
    );
    let m = analyze(&src);
    assert!(m.element(&format!("{target}.Author")).is_some());
}

#[test]
fn rename_package_rewrites_its_name_everywhere() {
    let src = apply(
        FIXTURE,
        &umlaut_core::set_positions(
            FIXTURE,
            &[(format!("{P}.entity.Book"), [1.0, 2.0])].into(),
        ),
    );
    let out = run(
        &src,
        umlaut_core::rename_package(&src, &format!("{P}.entity"), "model"),
    );
    assert!(out.contains("        package \"model\" { \n"), "{out}");
    assert!(out.contains(&format!("' @pos {P}.model.Book 1 2")));
    let m = analyze(&out);
    assert!(m.element(&format!("{P}.model.Book")).is_some());
    assert!(m.package(&format!("{P}.entity")).is_none());
    // Short references keep their spelling.
    assert!(out.contains("BookRepository *- Book\n"));
}

#[test]
fn rename_middle_of_a_dotted_package_name() {
    let out = run(DOTTED, umlaut_core::rename_package(DOTTED, "a.b", "x"));
    assert_eq!(
        out,
        "@startuml
package \"a.x.c\" {
    class Foo
}
class Bar
Bar --> a.x.c.Foo
Bar ..> .a.x.c.Foo
package a {
    package x {
        class Baz
    }
    x.Baz --> x.c.Foo
}
' @pos a.x.c.Foo 1 2
' @pos a.x.Baz 3 4
@enduml
"
    );
}

#[test]
fn rename_package_rejects_clashes() {
    let err = umlaut_core::rename_package(FIXTURE, &format!("{P}.entity"), "service").unwrap_err();
    assert!(err.0.contains("already exists"), "{err}");
    assert!(umlaut_core::rename_package(FIXTURE, &format!("{P}.entity"), "x.y").is_err());
    assert_eq!(
        umlaut_core::rename_package(FIXTURE, &format!("{P}.entity"), "entity").unwrap(),
        vec![]
    );
}

#[test]
fn rename_outer_level_of_a_dotted_declaration() {
    let out = run(
        FIXTURE,
        umlaut_core::rename_package(FIXTURE, "org.example", "acme"),
    );
    assert!(out.contains("package \"org.acme.library\" {"), "{out}");
    assert!(
        analyze(&out)
            .element("org.acme.library.lending.entity.Book")
            .is_some()
    );
}

#[test]
fn move_package_to_root() {
    let out = run(
        FIXTURE,
        umlaut_core::move_package(FIXTURE, &format!("{P}.entity"), None),
    );
    assert!(
        out.starts_with("@startuml\npackage \"entity\" { \n    interface LibraryItem {}\n    note \"Marker Interface\" as n2\n"),
        "{out}"
    );
    let m = analyze(&out);
    assert!(m.element("entity.Book").is_some());
    assert!(m.package(&format!("{P}.entity")).is_none());
    assert!(m.relations.iter().any(|r| r.to == "entity.Book"));
}

#[test]
fn move_part_of_a_dotted_package() {
    let out = run(DOTTED, umlaut_core::move_package(DOTTED, "a.b", None));
    assert_eq!(
        out,
        "@startuml
package \"b.c\" {
    class Foo
}
package b {
    class Baz
}
class Bar
Bar --> b.c.Foo
Bar ..> .b.c.Foo
package a {
    b.Baz --> b.c.Foo
}
' @pos b.c.Foo 1 2
' @pos b.Baz 3 4
@enduml
"
    );
    assert_eq!(packages(&out), ["a", "b", "b.c"]);
}

#[test]
fn move_package_into_a_sibling() {
    let target = format!("{P}.service");
    let out = run(
        FIXTURE,
        umlaut_core::move_package(FIXTURE, &format!("{P}.repository"), Some(&target)),
    );
    assert!(
        out.contains("        package \"service\" {\n            package \"repository\" {\n                class BookRepository<Book>\n"),
        "{out}"
    );
    assert!(
        analyze(&out)
            .element(&format!("{target}.repository.BookRepository"))
            .is_some()
    );
}

#[test]
fn move_package_into_a_blockless_package_writes_it_qualified() {
    let id = "org.example.library.integration.catalogmanagement";
    let out = run(
        FIXTURE,
        umlaut_core::move_package(FIXTURE, id, Some("org.example")),
    );
    assert!(
        out.starts_with(
            "@startuml\npackage \"org.example.catalogmanagement\"  {\n    class DocumentService\n"
        ),
        "{out}"
    );
    let ps = packages(&out);
    assert!(ps.contains(&"org.example.catalogmanagement".to_string()));
    // `integration` only existed in front of `catalogmanagement`.
    assert!(!ps.contains(&"org.example.library.integration".to_string()));
}

#[test]
fn move_package_rejects_impossible_targets() {
    let id = format!("{P}.entity");
    assert!(umlaut_core::move_package(FIXTURE, P, Some(&id)).is_err());
    assert!(umlaut_core::move_package(FIXTURE, &id, Some(&id)).is_err());
    assert_eq!(
        umlaut_core::move_package(FIXTURE, &id, Some(P)).unwrap(),
        vec![]
    );
    let src = run(
        FIXTURE,
        umlaut_core::add_package(FIXTURE, None, "entity", None),
    );
    let err = umlaut_core::move_package(&src, &id, None).unwrap_err();
    assert!(err.0.contains("already exists"), "{err}");
}

#[test]
fn delete_empty_package_undoes_add() {
    let added = run(
        FIXTURE,
        umlaut_core::add_package(FIXTURE, Some(P), "billing", Some([1.0, 1.0])),
    );
    let out = run(
        &added,
        umlaut_core::delete_package(&added, &format!("{P}.billing")),
    );
    assert_eq!(out, FIXTURE);
}

#[test]
fn delete_dotted_empty_package_and_its_nested_packages() {
    let src = "@startuml\nclass A\npackage \"x.y\" {\n    package z {\n    }\n    ' a comment\n}\n' @pos x.y.z 1 1\n@enduml\n";
    let out = run(src, umlaut_core::delete_package(src, "x.y"));
    assert_eq!(out, "@startuml\nclass A\n@enduml\n");
}

#[test]
fn delete_refuses_packages_with_content() {
    let err = umlaut_core::delete_package(FIXTURE, &format!("{P}.entity")).unwrap_err();
    assert!(err.0.contains("not empty"), "{err}");
    let src = "@startuml\nclass A\nclass B\npackage x {\n    A --> B\n}\n@enduml\n";
    let err = umlaut_core::delete_package(src, "x").unwrap_err();
    assert!(err.0.contains("still contains"), "{err}");
}

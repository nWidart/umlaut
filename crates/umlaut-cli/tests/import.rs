//! Runs `umlaut import` on the sample Java project in `fixtures/java-shop`.

use std::process::Command;

use umlaut_core::{RelationKind, analyze};

const SHOP: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/java-shop");

fn import(args: &[&str]) -> String {
    let out = Command::new(env!("CARGO_BIN_EXE_umlaut"))
        .arg("import")
        .args(args)
        .output()
        .unwrap();
    let stderr = String::from_utf8(out.stderr).unwrap();
    assert!(out.status.success(), "{stderr}");
    assert!(!stderr.contains("warning"), "{stderr}");
    String::from_utf8(out.stdout).unwrap()
}

/// Expected output is `tests/java-shop.puml`; regenerate it with
/// `cargo run -p umlaut-cli -- import fixtures/java-shop -o crates/umlaut-cli/tests/java-shop.puml`.
#[test]
fn java_project_matches_expected_diagram() {
    assert_eq!(import(&[SHOP]), include_str!("java-shop.puml"));
}

#[test]
fn diagram_reads_back_with_resolved_relations() {
    let model = analyze(&import(&[SHOP]));
    let rel = |from: &str, to: &str| {
        let (from, to) = (
            format!("com.acme.shop.{from}"),
            format!("com.acme.shop.{to}"),
        );
        model
            .relations
            .iter()
            .find(|r| r.from == from && r.to == to)
            .map(|r| r.kind)
    };
    assert_eq!(
        rel("model.OnlineOrder", "model.Order"),
        Some(RelationKind::Extension)
    );
    assert_eq!(
        rel("model.Product", "model.Entity"),
        Some(RelationKind::Implementation)
    );
    // through a single-type import of a nested type
    assert_eq!(
        rel("service.OrderService", "model.Order$Status"),
        Some(RelationKind::DirectedAssociation)
    );
    // through a fully qualified name
    assert_eq!(
        rel("model.Order$Status", "model.Labelled"),
        Some(RelationKind::Implementation)
    );
    assert!(model.diagnostics.is_empty(), "{:?}", model.diagnostics);
}

#[test]
fn test_sources_are_included_on_request() {
    let id = "com.acme.shop.OrderServiceTest";
    assert!(analyze(&import(&[SHOP])).element(id).is_none());
    assert!(analyze(&import(&[SHOP, "--tests"])).element(id).is_some());
}

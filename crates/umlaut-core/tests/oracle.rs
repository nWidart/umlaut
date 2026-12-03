//! Differential test against the reference PlantUML jar (`.tools/plantuml.jar`).
//!
//! PlantUML's SVG output carries `data-qualified-name` on entities and `data-entity-1/2` on
//! links. The test compares those with our model for every fixture, and for fixtures after
//! applying `add_relation` edits. Skipped (with a message) when java or the jar is missing,
//! unless `UMLAUT_REQUIRE_ORACLE` is set (CI sets it, so there a missing oracle fails).

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use umlaut_core::model::ElementKind;
use umlaut_core::{RelationKind, analyze, apply};

const ROOT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../..");

fn render_svg(src: &str) -> Option<String> {
    let jar = Path::new(ROOT).join(".tools/plantuml.jar");
    if !jar.exists() {
        return None;
    }
    let mut child = Command::new("java")
        .args(["-Djava.awt.headless=true", "-jar"])
        .arg(&jar)
        .args(["-tsvg", "-Playout=smetana", "-pipe"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(src.as_bytes()).ok()?;
    let out = child.wait_with_output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let start = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    Some(&tag[start..start + tag[start..].find('"')?])
}

/// (qualified names, links as sorted name pairs)
fn oracle(svg: &str) -> (Vec<String>, Vec<(String, String)>) {
    let tags: Vec<&str> = svg
        .split("<g ")
        .skip(1)
        .map(|t| &t[..t.find('>').unwrap_or(t.len())])
        .collect();
    let ids: BTreeMap<&str, &str> = tags
        .iter()
        .filter_map(|t| Some((attr(t, "id")?, attr(t, "data-qualified-name")?)))
        .collect();
    // Anonymous notes get generated names (GMN<n>); ours are `__note<n>`. Both are skipped.
    let generated = |n: &str| {
        n.rsplit('.')
            .next()
            .unwrap()
            .strip_prefix("GMN")
            .is_some_and(|d| d.chars().all(|c| c.is_ascii_digit()))
    };
    let mut names: Vec<String> = ids
        .values()
        .filter(|n| !generated(n))
        .map(|s| s.to_string())
        .collect();
    names.sort();
    let mut links: Vec<(String, String)> = tags
        .iter()
        .filter_map(|t| {
            let a = ids.get(attr(t, "data-entity-1")?)?.to_string();
            let b = ids.get(attr(t, "data-entity-2")?)?.to_string();
            Some(if a <= b { (a, b) } else { (b, a) })
        })
        .collect();
    links.sort();
    (names, links)
}

fn ours(src: &str) -> (Vec<String>, Vec<(String, String)>) {
    let m = analyze(src);
    // Links of anonymous notes cannot be matched by name. PlantUML draws a note linked to a
    // single element next to it, without a link; links of a note linked more often are drawn.
    let is_note = |id: &str| m.element(id).is_some_and(|e| e.kind == ElementKind::Note);
    let note_links = |id: &str| {
        m.relations
            .iter()
            .filter(|r| r.from == id || r.to == id)
            .count()
    };
    let is_anon = |id: &str| {
        is_note(id) && (id.rsplit('.').next().unwrap().starts_with("__note") || note_links(id) < 2)
    };
    let mut names: Vec<String> = m
        .elements
        .iter()
        .map(|e| e.id.clone())
        .filter(|id| !id.rsplit('.').next().unwrap().starts_with("__note"))
        // PlantUML draws a package holding nothing at all, but gives it no qualified name.
        .chain(
            m.packages
                .iter()
                .filter(|p| {
                    m.elements.iter().any(|e| e.package.as_ref() == Some(&p.id))
                        || m.packages.iter().any(|c| c.parent.as_ref() == Some(&p.id))
                })
                .map(|p| p.id.clone()),
        )
        .collect();
    names.sort();
    let mut links: Vec<(String, String)> = m
        .relations
        .iter()
        .filter(|r| !is_anon(&r.from) && !is_anon(&r.to) && !r.arrow.contains("[hidden]")) // not drawn in SVG
        .map(|r| {
            if r.from <= r.to {
                (r.from.clone(), r.to.clone())
            } else {
                (r.to.clone(), r.from.clone())
            }
        })
        .collect();
    links.sort();
    (names, links)
}

fn check(label: &str, src: &str) -> bool {
    let Some(svg) = render_svg(src) else {
        // CI sets this so a missing jar or java fails instead of skipping silently.
        assert!(
            std::env::var_os("UMLAUT_REQUIRE_ORACLE").is_none(),
            "UMLAUT_REQUIRE_ORACLE is set but .tools/plantuml.jar or java is not available"
        );
        return false;
    };
    assert!(svg.contains("<svg"), "{label}: PlantUML produced no SVG");
    let (o, u) = (oracle(&svg), ours(src));
    assert_eq!(
        u.0, o.0,
        "{label}: entities differ (left = ours, right = PlantUML)"
    );
    assert_eq!(
        u.1, o.1,
        "{label}: links differ (left = ours, right = PlantUML)"
    );
    true
}

#[test]
fn fixtures_match_plantuml() {
    let mut ran = false;
    for dir in ["fixtures", "fixtures/demos"] {
        for entry in std::fs::read_dir(Path::new(ROOT).join(dir)).unwrap() {
            let path = entry.unwrap().path();
            if path.extension().is_some_and(|e| e == "puml") {
                ran |= check(
                    &path.display().to_string(),
                    &std::fs::read_to_string(&path).unwrap(),
                );
            }
        }
    }
    if !ran {
        eprintln!("skipped: .tools/plantuml.jar or java not available");
    }
}

#[test]
fn edits_match_plantuml() {
    let src = std::fs::read_to_string(Path::new(ROOT).join("fixtures/harbor.puml")).unwrap();
    let cases = [
        (
            "org.example.harbor.shipping.gateway.TerminalBerthService",
            "org.example.harbor.shipping.service.CrateService",
        ),
        (
            "org.example.harbor.integration.customs.ManifestService",
            "org.example.harbor.shipping.service.ManifestService",
        ),
        (
            "org.example.harbor.shipping.entity.Crate",
            "org.example.harbor.integration.customs.BerthService",
        ),
    ];
    for (from, to) in cases {
        let edits = umlaut_core::add_relation(&src, from, to, RelationKind::Dependency).unwrap();
        let edited = apply(&src, &edits);
        if !check(&format!("{from} -> {to}"), &edited) {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        }
    }
}

#[test]
fn refactors_match_plantuml() {
    let src = std::fs::read_to_string(Path::new(ROOT).join("fixtures/harbor.puml")).unwrap();
    let p = "org.example.harbor.shipping";
    let integration = "org.example.harbor.integration.customs";
    let cases: Vec<(
        &str,
        Result<Vec<umlaut_core::TextEdit>, umlaut_core::EditError>,
    )> = vec![
        (
            "move forward",
            umlaut_core::move_element(
                &src,
                &format!("{p}.gateway.TerminalBerthService"),
                Some(integration),
            ),
        ),
        (
            "move sibling",
            umlaut_core::move_element(
                &src,
                &format!("{p}.entity.Vessel"),
                Some(&format!("{p}.repository")),
            ),
        ),
        (
            "move root",
            umlaut_core::move_element(&src, &format!("{p}.service.VesselService"), None),
        ),
        (
            "rename",
            umlaut_core::rename_element(
                &src,
                &format!("{integration}.ManifestService"),
                "VoyageManifests",
            ),
        ),
        (
            "delete",
            umlaut_core::delete_element(&src, &format!("{p}.entity.Shipment")),
        ),
        (
            "stereotypes",
            umlaut_core::set_stereotypes(
                &src,
                &format!("{p}.service.CrateService"),
                &["Service".into(), "Terminal".into()],
            ),
        ),
        (
            "generics",
            umlaut_core::set_generics(
                &src,
                &format!("{p}.service.CrateService"),
                "T extends Manifest",
            ),
        ),
        (
            "members",
            umlaut_core::set_members(
                &src,
                &format!("{p}.entity.Vessel"),
                &["-name: String".into(), "+id(): Long".into()],
            ),
        ),
        (
            "supertypes",
            umlaut_core::set_supertypes(
                &src,
                &format!("{p}.service.CrateService"),
                &[format!("{integration}.ManifestService")],
                &[format!("{p}.service.ManifestService")],
            ),
        ),
        ("relation", {
            let m = umlaut_core::analyze(&src);
            let rel = m.relations.iter().find(|r| r.arrow == "<--").unwrap();
            let patch = umlaut_core::RelationPatch {
                from: rel.from.clone(),
                to: format!("{integration}.ManifestService"),
                kind: umlaut_core::RelationKind::Composition,
                label: Some("uses".into()),
                from_card: Some("1".into()),
                to_card: Some("*".into()),
                direction: Some("left".into()),
            };
            umlaut_core::update_relation(&src, &umlaut_core::RelationRef::from(rel), &patch)
        }),
        (
            "blockless add",
            umlaut_core::add_element(
                &src,
                Some("org.example"),
                umlaut_core::ElementKind::Class,
                "Shared",
                None,
            ),
        ),
    ];
    for (label, edits) in cases {
        let edited = apply(&src, &edits.unwrap());
        if !check(label, &edited) {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        }
    }
}

#[test]
fn notes_match_plantuml() {
    use umlaut_core::{Attach, NoteSpec};
    let src = std::fs::read_to_string(Path::new(ROOT).join("fixtures/harbor.puml")).unwrap();
    let p = "org.example.harbor.shipping";
    let floating = |text: &str, alias: Option<&str>, links: Vec<String>| NoteSpec {
        text: text.into(),
        alias: alias.map(Into::into),
        attach: None,
        links,
    };
    let attached = |text: &str, target: String, side: &str| NoteSpec {
        text: text.into(),
        alias: None,
        attach: Some(Attach {
            target,
            side: side.into(),
        }),
        links: vec![],
    };
    let cases = [
        (
            "floating note linked across packages",
            umlaut_core::add_note(
                &src,
                Some(&format!("{p}.repository")),
                &floating(
                    "Spring Data",
                    Some("Repos"),
                    vec![
                        format!("{p}.repository.CrateRepository"),
                        format!("{p}.service.CrateService"),
                    ],
                ),
                Some([10.0, 10.0]),
            ),
        ),
        (
            "multi-line floating note at the root",
            umlaut_core::add_note(
                &src,
                None,
                &floating("one\ntwo \"quoted\"", None, vec![]),
                None,
            ),
        ),
        (
            "attached note",
            umlaut_core::add_note(
                &src,
                None,
                &attached(
                    "entry point",
                    format!("{p}.gateway.TerminalManifestService"),
                    "top",
                ),
                None,
            ),
        ),
        (
            "multi-line attached note",
            umlaut_core::add_note(
                &src,
                None,
                &attached("a\nb", format!("{p}.service.CrateService"), "right"),
                None,
            ),
        ),
        (
            "floating note becomes attached",
            umlaut_core::update_note(
                &src,
                &format!("{p}.n1"),
                &attached(
                    "Main entrypoint",
                    format!("{p}.gateway.TerminalManifestService"),
                    "left",
                ),
            ),
        ),
        (
            "note renamed and relinked",
            umlaut_core::update_note(
                &src,
                &format!("{p}.entity.n2"),
                &floating(
                    "Marker\ninterface",
                    Some("Marker"),
                    vec![format!("{p}.entity.Crate")],
                ),
            ),
        ),
    ];
    for (label, result) in cases {
        let edited = apply(
            &src,
            &result.unwrap_or_else(|e| panic!("{label}: {e}")).edits,
        );
        if !check(label, &edited) {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        }
    }
}

#[test]
fn package_edits_match_plantuml() {
    let src = std::fs::read_to_string(Path::new(ROOT).join("fixtures/harbor.puml")).unwrap();
    let p = "org.example.harbor.shipping";
    let dotted = "@startuml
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
@enduml
";
    let grouped = {
        let target = format!("{p}.billing");
        let s = apply(
            &src,
            &umlaut_core::add_package(&src, Some(p), "billing", None).unwrap(),
        );
        let s = apply(
            &s,
            &umlaut_core::move_element(&s, &format!("{p}.entity.Vessel"), Some(&target)).unwrap(),
        );
        apply(
            &s,
            &umlaut_core::move_element(&s, &format!("{p}.service.VesselService"), Some(&target))
                .unwrap(),
        )
    };
    let cases: Vec<(&str, String)> = vec![
        (
            "add empty package",
            umlaut_core::add_package(&src, Some(p), "billing", None)
                .map(|e| apply(&src, &e))
                .unwrap(),
        ),
        (
            "add in blockless package",
            umlaut_core::add_package(&src, Some("org.example"), "shared", None)
                .map(|e| apply(&src, &e))
                .unwrap(),
        ),
        ("group into new package", grouped),
        (
            "rename package",
            umlaut_core::rename_package(&src, &format!("{p}.entity"), "model")
                .map(|e| apply(&src, &e))
                .unwrap(),
        ),
        (
            "rename dotted outer level",
            umlaut_core::rename_package(&src, "org.example", "org")
                .map(|e| apply(&src, &e))
                .unwrap(),
        ),
        (
            "rename dotted middle level",
            umlaut_core::rename_package(dotted, "a.b", "x")
                .map(|e| apply(dotted, &e))
                .unwrap(),
        ),
        (
            "move package to root",
            umlaut_core::move_package(&src, &format!("{p}.entity"), None)
                .map(|e| apply(&src, &e))
                .unwrap(),
        ),
        (
            "move package into sibling",
            umlaut_core::move_package(
                &src,
                &format!("{p}.repository"),
                Some(&format!("{p}.service")),
            )
            .map(|e| apply(&src, &e))
            .unwrap(),
        ),
        (
            "move package into blockless",
            umlaut_core::move_package(
                &src,
                "org.example.harbor.integration.customs",
                Some("org.example"),
            )
            .map(|e| apply(&src, &e))
            .unwrap(),
        ),
        (
            "move dotted middle level",
            umlaut_core::move_package(dotted, "a.b", None)
                .map(|e| apply(dotted, &e))
                .unwrap(),
        ),
        (
            "move dotted into package",
            umlaut_core::move_package(dotted, "a.b.c", Some("a"))
                .map(|e| apply(dotted, &e))
                .unwrap(),
        ),
        ("delete package", {
            let s = apply(
                &src,
                &umlaut_core::add_package(&src, None, "tmp", None).unwrap(),
            );
            apply(&s, &umlaut_core::delete_package(&s, "tmp").unwrap())
        }),
    ];
    for (label, edited) in cases {
        if !check(label, &edited) {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        }
    }
}

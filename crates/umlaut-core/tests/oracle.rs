//! Differential test against the reference PlantUML jar (`.tools/plantuml.jar`).
//!
//! PlantUML's SVG output carries the diagram type on its root, `data-qualified-name` on entities
//! and `data-entity-1/2` on links and messages. The test compares those with our model for every
//! fixture, and for fixtures after applying `add_relation` edits. Skipped (with a message) when
//! java or the jar is missing, unless `UMLAUT_REQUIRE_ORACLE` is set (CI sets it, so there a
//! missing oracle fails).

use std::collections::BTreeMap;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use umlaut_core::model::ElementKind;
use umlaut_core::sequence::{End, GroupKind, Item};
use umlaut_core::{Diagram, RelationKind, analyze, apply, read};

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

/// PlantUML's drawing of `src`, or `None` when the oracle is not available (which fails where
/// it is required).
fn rendered(label: &str, src: &str) -> Option<String> {
    let Some(svg) = render_svg(src) else {
        // CI sets this so a missing jar or java fails instead of skipping silently.
        assert!(
            std::env::var_os("UMLAUT_REQUIRE_ORACLE").is_none(),
            "UMLAUT_REQUIRE_ORACLE is set but .tools/plantuml.jar or java is not available"
        );
        return None;
    };
    assert!(svg.contains("<svg"), "{label}: PlantUML produced no SVG");
    Some(svg)
}

/// Whether PlantUML read the text it drew as `svg` as a sequence diagram.
fn drawn_as_sequence(svg: &str) -> bool {
    let root = svg.find("<svg").map_or("", |at| &svg[at..]);
    attr(
        &root[..root.find('>').unwrap_or(root.len())],
        "data-diagram-type",
    ) == Some("SEQUENCE")
}

fn read_as_sequence(src: &str) -> bool {
    matches!(read(src), Diagram::Sequence(_))
}

fn check(label: &str, src: &str) -> bool {
    let Some(svg) = rendered(label, src) else {
        return false;
    };
    assert!(
        !drawn_as_sequence(&svg) && !read_as_sequence(src),
        "{label}: a class diagram for PlantUML and for us"
    );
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

/// A sequence diagram's participants in display order and its messages as (0-based line, sender,
/// receiver, drawn texts: the number, then the label's lines).
type Sequence = (Vec<String>, Vec<(usize, String, String, Vec<String>)>);

fn oracle_sequence(svg: &str) -> Sequence {
    // Each `<g ...>` up to its `</g>` (from the space on, as `attr` wants), and its opening tag.
    let groups: Vec<&str> = svg
        .split("<g")
        .skip(1)
        .filter(|g| g.starts_with(' '))
        .map(|g| &g[..g.find("</g>").unwrap_or(g.len())])
        .collect();
    let head = |g: &str| g[..g.find('>').unwrap_or(g.len())].to_string();
    let lifelines: Vec<String> = groups
        .iter()
        .map(|g| head(g))
        .filter(|t| attr(t, "class") == Some("participant-lifeline"))
        .collect();
    let name = |uid: &str| {
        let of = lifelines
            .iter()
            .find(|t| attr(t, "data-entity-uid") == Some(uid));
        of.and_then(|t| attr(t, "data-qualified-name"))
            .unwrap_or(uid)
            .to_string()
    };
    let participants = lifelines
        .iter()
        .filter_map(|t| attr(t, "data-qualified-name").map(str::to_string))
        .collect();
    let messages = groups
        .iter()
        .filter(|g| attr(&head(g), "class") == Some("message"))
        .map(|g| {
            let t = head(g);
            let texts = g
                .split("<text ")
                .skip(1)
                .filter_map(|x| Some(x[x.find('>')? + 1..x.find("</text>")?].to_string()))
                .filter(|x| !x.replace('\u{a0}', " ").trim().is_empty())
                .collect();
            (
                attr(&t, "data-source-line").unwrap().parse().unwrap(),
                name(attr(&t, "data-entity-1").unwrap()),
                name(attr(&t, "data-entity-2").unwrap()),
                texts,
            )
        })
        .collect();
    (participants, messages)
}

fn our_sequence(src: &str) -> Sequence {
    let Diagram::Sequence(m) = read(src) else {
        panic!("not read as a sequence diagram");
    };
    fn messages(src: &str, items: &[Item], out: &mut Vec<(usize, String, String, Vec<String>)>) {
        for item in items {
            match item {
                Item::Message(m) => {
                    // A message from or to the diagram's edge has its participant at both ends.
                    let id = |end: &End, other: &End| end.id().or(other.id()).unwrap().to_string();
                    let label = m.label.as_deref().unwrap_or_default();
                    let texts = m
                        .number
                        .iter()
                        .map(String::as_str)
                        .chain(label.split("\\n"));
                    out.push((
                        src[..m.range.start as usize].matches('\n').count(),
                        id(&m.from, &m.to),
                        id(&m.to, &m.from),
                        texts
                            .filter(|t| !t.trim().is_empty())
                            .map(str::to_string)
                            .collect(),
                    ));
                }
                Item::Group(g) => g.sections.iter().for_each(|s| messages(src, &s.items, out)),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    messages(src, &m.items, &mut out);
    (m.participants.into_iter().map(|p| p.id).collect(), out)
}

#[test]
fn sequence_fixtures_match_plantuml() {
    for entry in std::fs::read_dir(Path::new(ROOT).join("fixtures/sequence")).unwrap() {
        let path = entry.unwrap().path();
        let label = path.display().to_string();
        let src = std::fs::read_to_string(&path).unwrap();
        let Some(svg) = rendered(&label, &src) else {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        };
        assert!(
            drawn_as_sequence(&svg),
            "{label}: a sequence diagram for PlantUML"
        );
        let (o, u) = (oracle_sequence(&svg), our_sequence(&src));
        assert!(
            !o.1.is_empty(),
            "{label}: no message found in PlantUML's drawing"
        );
        assert_eq!(
            u.0, o.0,
            "{label}: participants differ (left = ours, right = PlantUML)"
        );
        assert_eq!(
            u.1, o.1,
            "{label}: messages differ (left = ours, right = PlantUML)"
        );
    }
}

/// The diagram type is PlantUML's choice: each text is read as a sequence diagram exactly when
/// PlantUML draws it as one.
#[test]
fn diagram_type_matches_plantuml() {
    let cases = [
        // A message is enough, also where a class diagram would read the line as a relation.
        "A -> B",
        "A --> B",
        "A --> B : uses",
        "A <-- B",
        "A <-> B",
        "A x-- B",
        "A -->o B",
        "A -[#red]> B",
        "[-> A",
        "participant A",
        "actor A",
        "entity Order\nOrder --> Stock",
        "title Checkout\nA -> B",
        "A -> B\nnote left: on the message",
        "A -> B\nnote left of A\nA -- B\nend note",
        "A -> B\nskinparam sequence {\nArrowColor red\n}",
        "A -> B\nhide circle",
        // One line that needs the class grammar makes a class diagram.
        "class A",
        "A -> B\nclass C",
        "entity Order {\n}",
        "interface A",
        "A <|-- B",
        "A *-- B",
        "A o-- B",
        "A --o B",
        "A -- B",
        "A .. B",
        "A ..> B",
        "A -> B\nB --> A\nA ..> B",
        "A --|> B",
        "A -left-> B",
        "A \"1\" --> \"*\" B",
        "A -> B\npackage shop {\n}",
        "A -> B\nnote top of A: on top",
        "note \"floating\" as N",
        "A -> B\nleft to right direction",
        "A -> B\ntogether {\n}",
        // Nothing decides: PlantUML falls back to a class diagram, and so do we.
        "title Checkout",
        "skinparam shadowing false",
    ];
    for case in cases {
        let src = format!("@startuml\n{case}\n@enduml\n");
        let Some(svg) = rendered(case, &src) else {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        };
        assert_eq!(
            read_as_sequence(&src),
            drawn_as_sequence(&svg),
            "`{case}`: read as a sequence diagram (left = by us, right = by PlantUML)"
        );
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

/// The group heads and section labels PlantUML draws, in text order: a group's keyword (a
/// `group`'s own label), then `[label]` for each section with one.
fn oracle_groups(svg: &str) -> Vec<String> {
    svg.split("<text ")
        .skip(1)
        .filter_map(|t| {
            let tag = &t[..t.find('>')?];
            let text = &t[t.find('>')? + 1..t.find("</text>")?];
            let size = attr(tag, "font-size")?;
            let head = size == "13" && text != "ref";
            (attr(tag, "font-weight") == Some("700") && (head || size == "11"))
                .then(|| text.to_string())
        })
        .collect()
}

fn our_groups(src: &str) -> Vec<String> {
    fn walk(items: &[Item], out: &mut Vec<String>) {
        for item in items {
            let Item::Group(g) = item else { continue };
            for (i, s) in g.sections.iter().enumerate() {
                let label = s.label.as_deref();
                match (i, g.kind, label) {
                    (0, GroupKind::Group, Some(l)) => match l.find('[') {
                        Some(at) => out.extend([l[..at].trim().into(), l[at..].trim().into()]),
                        None => out.push(l.into()),
                    },
                    (0, kind, _) => {
                        out.push(kind.keyword().into());
                        out.extend(label.map(|l| format!("[{l}]")));
                    }
                    _ => out.extend(label.map(|l| format!("[{l}]"))),
                }
                walk(&s.items, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(&umlaut_core::sequence::analyze(src).items, &mut out);
    out
}

/// Each group edit leaves a text PlantUML reads as we do: the same messages, and the same group
/// heads and section labels.
#[test]
fn group_edits_match_plantuml() {
    use umlaut_core::sequence::{self as seq, ItemSpec, Slot, StatementRef};
    let path = Path::new(ROOT).join("fixtures/sequence/notes-groups.puml");
    let src = std::fs::read_to_string(path).unwrap();
    let nth = |kind: &str, n: usize| {
        fn flat<'a>(items: &'a [Item], out: &mut Vec<&'a Item>) {
            for item in items {
                out.push(item);
                if let Item::Group(g) = item {
                    g.sections.iter().for_each(|s| flat(&s.items, out));
                }
            }
        }
        let model = seq::analyze(&src);
        let mut all = Vec::new();
        flat(&model.items, &mut all);
        let item = all.into_iter().filter(|i| i.kind() == kind).nth(n).unwrap();
        StatementRef {
            at: item.range().start,
            kind: kind.into(),
        }
    };
    let (hello, opt, par) = (nth("message", 0), nth("group", 1), nth("group", 2));
    let critical = nth("group", 3);
    let cases = [
        (
            "wrap",
            seq::wrap_blocks(&src, &hello, &hello, GroupKind::Loop, Some("again")),
        ),
        (
            "wrap in a group",
            seq::wrap_blocks(
                &src,
                &critical,
                &nth("group", 4),
                GroupKind::Group,
                Some("both [inner]"),
            ),
        ),
        (
            "unwrap",
            seq::unwrap_group(&src, &opt).map(|edits| seq::ItemEdit { edits, at: 0 }),
        ),
        (
            "unwrap with an else",
            seq::unwrap_group(&src, &par).map(|edits| seq::ItemEdit { edits, at: 0 }),
        ),
        ("kind", seq::set_group_kind(&src, &par, GroupKind::Critical)),
        ("label", seq::set_section_label(&src, &par, 1, "late")),
        ("no label", seq::set_section_label(&src, &critical, 0, "")),
        (
            "else",
            seq::add_else(
                &src,
                &Slot::EndOf {
                    end_of: critical.clone(),
                    section: 0,
                },
                Some("fails"),
            ),
        ),
        (
            "else above",
            seq::add_else(
                &src,
                &Slot::Before {
                    before: nth("message", 2),
                },
                None,
            ),
        ),
        ("no else", seq::remove_else(&src, &par, 1)),
        (
            "empty group",
            seq::add_item(
                &src,
                &Slot::Before {
                    before: hello.clone(),
                },
                &ItemSpec::Group {
                    kind: GroupKind::Break,
                    label: Some("now".into()),
                },
            ),
        ),
    ];
    for (label, edit) in cases {
        let edited = apply(&src, &edit.unwrap().edits);
        let Some(svg) = rendered(label, &edited) else {
            eprintln!("skipped: .tools/plantuml.jar or java not available");
            return;
        };
        assert!(
            drawn_as_sequence(&svg),
            "{label}: a sequence diagram for PlantUML"
        );
        assert_eq!(
            our_sequence(&edited),
            oracle_sequence(&svg),
            "{label}: messages (left = ours)"
        );
        assert_eq!(
            our_groups(&edited),
            oracle_groups(&svg),
            "{label}: groups (left = ours)"
        );
    }
}

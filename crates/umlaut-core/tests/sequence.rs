use std::collections::HashMap;
use std::path::Path;

use umlaut_core::model::Severity;
use umlaut_core::sequence::{
    self, End, GroupKind, Item, LifecycleOp, Message, NoteShape, ParticipantKind, Placement,
    SeqHead, SequenceModel, Side,
};
use umlaut_core::{Diagram, DiagramKind, detect, read, read_as};

const CHECKOUT: &str = include_str!("../../../fixtures/sequence/checkout.puml");
const ARROWS: &str = include_str!("../../../fixtures/sequence/arrows.puml");
const LIFECYCLE: &str = include_str!("../../../fixtures/sequence/lifecycle.puml");
const AUTONUMBER: &str = include_str!("../../../fixtures/sequence/autonumber.puml");
const NOTES_GROUPS: &str = include_str!("../../../fixtures/sequence/notes-groups.puml");

fn fixtures() -> Vec<String> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/sequence");
    let files = std::fs::read_dir(dir).unwrap();
    files
        .map(|f| std::fs::read_to_string(f.unwrap().path()).unwrap())
        .collect()
}

/// The model of a diagram's body: `lines` between `@startuml` and `@enduml`.
fn body(lines: &str) -> SequenceModel {
    sequence::analyze(&format!("@startuml\n{lines}\n@enduml\n"))
}

/// Every message, in text order, groups included.
fn messages(items: &[Item]) -> Vec<&Message> {
    let mut out = Vec::new();
    for item in items {
        match item {
            Item::Message(m) => out.push(m),
            Item::Group(g) => g
                .sections
                .iter()
                .for_each(|s| out.extend(messages(&s.items))),
            _ => {}
        }
    }
    out
}

fn message<'a>(m: &'a SequenceModel, label: &str) -> &'a Message {
    let all = messages(&m.items);
    let found = all.into_iter().find(|m| m.label.as_deref() == Some(label));
    found.unwrap_or_else(|| panic!("no message `{label}`"))
}

/// A message as `from>to`, the diagram's edges as `[` and `]`.
fn ends(m: &Message) -> String {
    let end = |e: &End| match e {
        End::Participant { id } => id.clone(),
        End::Edge {
            edge: Side::Left, ..
        } => "[".into(),
        End::Edge {
            edge: Side::Right, ..
        } => "]".into(),
    };
    format!("{}>{}", end(&m.from), end(&m.to))
}

/// The kind of each item, a message as its label.
fn kinds(items: &[Item]) -> Vec<String> {
    let kind = |i: &Item| match i {
        Item::Message(m) => m.label.clone().unwrap_or_default(),
        Item::Note(_) => "note".into(),
        Item::Group(_) => "group".into(),
        Item::Divider { .. } => "divider".into(),
        Item::Delay { .. } => "delay".into(),
        Item::Space { .. } => "space".into(),
        Item::Ref { .. } => "ref".into(),
        Item::Lifecycle { .. } => "lifecycle".into(),
        Item::Raw { .. } => "raw".into(),
    };
    items.iter().map(kind).collect()
}

#[test]
fn the_text_decides_the_diagram_type() {
    use DiagramKind::*;
    let cases = [
        // Nothing decides.
        ("", None),
        ("@startuml\n@enduml\n", None),
        (
            "@startuml\n' a comment\ntitle Checkout\nskinparam shadowing false\n@enduml\n",
            None,
        ),
        ("my-service -> B", None),
        // A message or a participant makes a sequence diagram.
        ("A -> B", Some(Sequence)),
        ("A --> B : uses", Some(Sequence)),
        ("actor A", Some(Sequence)),
        ("entity Order\nOrder --> Stock", Some(Sequence)),
        ("[-> A", Some(Sequence)),
        ("ACTOR A\nA -> B\nACTIVATE B", Some(Sequence)),
        ("A -> B\nnote left of A : beside it", Some(Sequence)),
        // One line only the class grammar reads makes a class diagram.
        ("class A", Some(Class)),
        ("A -> B\nclass C", Some(Class)),
        ("entity Order {\n}", Some(Class)),
        ("A <|-- B", Some(Class)),
        ("A o-- B", Some(Class)),
        ("A -- B", Some(Class)),
        ("A ..> B", Some(Class)),
        ("A -left-> B", Some(Class)),
        ("A \"1\" --> \"*\" B", Some(Class)),
        ("A -> B\nnote top of A : above it", Some(Class)),
        ("A -> B\npackage shop {\n}", Some(Class)),
    ];
    for (src, kind) in cases {
        assert_eq!(detect(src), kind, "`{src}`");
        let sequence = matches!(read(src), Diagram::Sequence(_));
        assert_eq!(sequence, kind == Some(Sequence), "`{src}` read");
        // Only a text that does not decide is read as the type the caller falls back to.
        let sequence = matches!(read_as(src, Sequence), Diagram::Sequence(_));
        assert_eq!(sequence, kind != Some(Class), "`{src}` read as sequence");
    }
}

/// Every prefix is a plausible "while typing" state: no panic, and the tree keeps every byte.
#[test]
fn fixtures_and_their_prefixes_round_trip() {
    for src in fixtures() {
        assert_eq!(detect(&src), Some(DiagramKind::Sequence));
        let m = sequence::analyze(&src);
        assert!(m.diagnostics.is_empty(), "{:?}", m.diagnostics);
        for (i, _) in src.char_indices() {
            let prefix = &src[..i];
            let parse = sequence::parser::parse(prefix);
            assert_eq!(parse.syntax().to_string(), prefix, "prefix of {i} bytes");
            sequence::model::build(prefix, &parse);
        }
    }
}

#[test]
fn participants_keep_their_kind_alias_box_and_order() {
    let m = sequence::analyze(CHECKOUT);
    use ParticipantKind::*;
    let read: Vec<_> = m
        .participants
        .iter()
        .map(|p| (p.id.as_str(), p.label.as_str(), p.kind, p.in_box, p.order))
        .collect();
    let expected = [
        ("Customer", "Customer", Actor, None, None),
        ("Shop", "Web shop", Boundary, None, None),
        ("Checkout", "Checkout", Control, Some(0), None),
        ("Order", "Order", Entity, Some(0), None),
        ("Orders", "Order store", Database, Some(0), None),
        ("Events", "Events", Queue, None, None),
        ("Workers", "Workers", Collections, None, None),
        ("Courier", "Courier", Participant, None, Some(10)),
    ];
    assert_eq!(read, expected);
    assert!(m.participants.iter().all(|p| p.declared));
    let boxes: Vec<_> = m
        .boxes
        .iter()
        .map(|b| (b.title.as_deref(), b.color.as_deref()))
        .collect();
    assert_eq!(boxes, [(Some("Order service"), Some("#LightBlue"))]);

    // Display order: by `order` (0 without one), then by first mention.
    let m = body(
        "A -> B\nparticipant Last order 5 #red\nparticipant First <<svc>> order -5\nB -> M\nparticipant B",
    );
    let shown: Vec<_> = m
        .participants
        .iter()
        .map(|p| (p.id.as_str(), p.declared))
        .collect();
    assert_eq!(
        shown,
        [
            ("First", true),
            ("A", false),
            ("B", true),
            ("M", false),
            ("Last", true)
        ]
    );
    assert_eq!(m.participant("First").unwrap().stereotypes, ["svc"]);
    assert_eq!(
        m.participant("Last").unwrap().color.as_deref(),
        Some("#red")
    );

    // Names declared where a message uses them.
    let m = sequence::analyze(ARROWS);
    let implicit: Vec<_> = m.participants.iter().filter(|p| !p.declared).collect();
    let named: Vec<_> = implicit
        .iter()
        .map(|p| (p.id.as_str(), p.label.as_str()))
        .collect();
    let expected = [
        ("x", "x"),
        ("Carol", "Carol Smith"),
        ("Dave", "Dave Jones"),
        ("Erin Neil", "Erin Neil"),
    ];
    assert_eq!(named, expected);
}

#[test]
fn arrows_give_ends_heads_and_line_style() {
    let m = sequence::analyze(ARROWS);
    use SeqHead::*;
    // label, from>to, head, tail, dashed, reversed
    let expected = [
        ("sync", "Alice>Bob", Filled, None, false, false),
        ("async", "Alice>Bob", Open, None, false, false),
        ("dashed", "Alice>Bob", Filled, None, true, false),
        ("reversed dashed", "Bob>Alice", Filled, None, true, true),
        ("reversed async", "Bob>Alice", Open, None, false, true),
        ("upper half", "Alice>Bob", HalfUp, None, false, false),
        (
            "lower half open",
            "Alice>Bob",
            OpenHalfDown,
            None,
            false,
            false,
        ),
        (
            "reversed upper half",
            "Bob>Alice",
            HalfUp,
            None,
            false,
            true,
        ),
        ("lost", "Alice>Bob", Cross, None, false, false),
        ("cross at start", "Alice>Bob", Filled, Cross, false, false),
        ("both ways dashed", "Alice>Bob", Open, Open, true, false),
        ("coloured dashed", "Alice>Bob", Filled, None, true, false),
        ("no spaces", "Alice>Bob", Filled, None, false, false),
        ("self", "Alice>Alice", Filled, None, false, false),
        (
            "to a participant named x",
            "Alice>x",
            Filled,
            None,
            false,
            false,
        ),
        ("from the left edge", "[>Alice", Filled, None, false, false),
        ("to the left edge", "Alice>[", Filled, None, false, true),
        ("to the right edge", "Bob>]", Filled, None, false, false),
        ("from the right edge", "]>Bob", Filled, None, false, true),
        ("slanted", "Alice>Bob", Filled, None, false, false),
    ];
    for (label, way, head, tail, dashed, reversed) in expected {
        let msg = message(&m, label);
        let read = (ends(msg), msg.head, msg.tail, msg.dashed, msg.reversed);
        assert_eq!(
            read,
            (way.to_string(), head, tail, dashed, reversed),
            "{label}"
        );
    }
    let circles = |label| {
        (
            message(&m, label).tail_circle,
            message(&m, label).head_circle,
        )
    };
    assert_eq!(circles("circle at end"), (false, true));
    assert_eq!(circles("circle at start"), (true, false));
    assert_eq!(circles("circles"), (true, true));
    assert_eq!(circles("sync"), (false, false));
    assert_eq!(message(&m, "coloured").color.as_deref(), Some("#red"));
    assert_eq!(message(&m, "coloured").arrow, "-[#red]>");
    let short = |label| match (&message(&m, label).from, &message(&m, label).to) {
        (End::Edge { short, .. }, _) | (_, End::Edge { short, .. }) => *short,
        _ => panic!("{label}: no end at the edge"),
    };
    assert!(short("short incoming") && short("short outgoing") && !short("from the left edge"));
}

#[test]
fn activation_bars_span_the_items_that_open_and_close_them() {
    let m = sequence::analyze(LIFECYCLE);
    // Item key to the label of its message.
    let labels: HashMap<&str, &str> = messages(&m.items)
        .into_iter()
        .map(|m| (m.key.as_str(), m.label.as_deref().unwrap()))
        .collect();
    let label = |key: &str| labels.get(key).copied().unwrap_or("(statement)");
    let bars: Vec<_> = m
        .activations
        .iter()
        .map(|a| {
            (
                a.participant.as_str(),
                label(&a.from),
                a.to.as_deref().map(label),
                a.level,
            )
        })
        .collect();
    let expected = [
        // `activate` and `deactivate` lines right after the message they belong to.
        ("Api", "request", Some("response"), 0),
        ("Db", "query", Some("rows"), 0),
        ("Db", "plan", Some("done"), 1),
        // `++`, `--++` and `return`.
        ("Api", "again", Some("hand over"), 0),
        ("Cache", "hand over", Some("cached"), 0),
        ("Api", "third", Some("finished"), 0),
        ("Db", "load", Some("loaded"), 0),
        // `autoactivate on`.
        ("Api", "automatic", Some("from Api"), 0),
        ("Db", "nested", Some("from Db"), 0),
        // An `activate` line for another participant than the message's receiver, never closed.
        ("User", "(statement)", None, 0),
    ];
    assert_eq!(bars, expected);
    assert_eq!(m.activations[1].color.as_deref(), Some("#gold"));

    // `return` answers the message that opened the bar it closes.
    let answers = ["cached", "loaded", "finished", "from Db", "from Api"].map(|l| {
        let msg = message(&m, l);
        (ends(msg), msg.is_return, msg.deactivate, msg.dashed)
    });
    let expected = ["Cache>Api", "Db>Api", "Api>User", "Db>Api", "Api>User"]
        .map(|way| (way.to_string(), true, true, true));
    assert_eq!(answers, expected);

    // Lines that depend on a message are part of it; others are items of their own.
    let request = message(&m, "request");
    assert!(request.activate && request.range.slice(LIFECYCLE).ends_with("activate Api"));
    let own: Vec<_> = m
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Lifecycle { op, id, .. } => Some((*op, id.as_str())),
            _ => None,
        })
        .collect();
    assert_eq!(
        own,
        [
            (LifecycleOp::Create, "Cache2"),
            (LifecycleOp::Activate, "User")
        ]
    );

    // `create` starts a lifeline at the next message to the participant; `destroy` ends it.
    let cache = m.participant("Cache2").unwrap();
    assert_eq!(cache.created.as_deref().map(label), Some("new"));
    assert_eq!(cache.destroyed.as_deref().map(label), Some("warm up"));
    assert!(message(&m, "new").create && message(&m, "warm up").destroy);
    assert_eq!(m.participant("Api").unwrap().created, None);

    let m = body("A -> B\ndeactivate B\nreturn late");
    let warnings: Vec<_> = m
        .diagnostics
        .iter()
        .map(|d| (d.severity, d.message.as_str()))
        .collect();
    let expected = "`B` is not active here, so there is nothing to deactivate";
    assert_eq!(warnings, [(Severity::Warning, expected)]);
    // With no bar open, `return` answers the message before it and closes nothing.
    let late = message(&m, "late");
    assert_eq!((ends(late), late.deactivate), ("B>A".to_string(), false));
}

#[test]
fn autonumber_numbers_messages() {
    let m = sequence::analyze(AUTONUMBER);
    assert!(m.autonumber);
    let numbers: Vec<_> = messages(&m.items)
        .into_iter()
        .map(|m| (m.label.as_deref().unwrap_or_default(), m.number.as_deref()))
        .collect();
    let expected = [
        ("unnumbered", None),
        ("one", Some("1")),
        ("two", Some("2")),
        ("ten", Some("10")),
        ("fifteen", Some("15")),
        ("stopped", None),
        ("twenty", Some("20")),
        ("formatted", Some("[001]")),
        ("formatted with a start", Some("Step 40")),
        ("stopped again", None),
        ("resumed with a step", Some("Step 50")),
        ("next", Some("Step 52")),
        ("levels", Some("1.1.1")),
        ("last level counts", Some("1.1.2")),
        ("first level", Some("2.1.1")),
        ("second level", Some("2.2.1")),
        ("first line\\nsecond line", Some("7")),
        ("", Some("8")),
        ("", Some("9")),
    ];
    assert_eq!(numbers, expected);

    let m = body("A -> B : plain\nautonumber every 2\nA -> B : still plain");
    assert!(!m.autonumber && messages(&m.items).iter().all(|m| m.number.is_none()));
    let warnings: Vec<_> = m.diagnostics.iter().map(|d| d.message.as_str()).collect();
    assert_eq!(
        warnings,
        ["`autonumber every 2` is not understood; the numbering stays as it was"]
    );
}

#[test]
fn notes_groups_and_other_rows_become_items() {
    let m = sequence::analyze(NOTES_GROUPS);
    let top = [
        "raw", "raw", "raw", "raw", "note", "note", "note", "note", "note", "note", "note",
    ];
    let rest = ["hello", "group", "ref", "group"];
    assert_eq!(kinds(&m.items), [&top[..], &rest[..]].concat());

    // Blocks that are not drawn keep their whole text.
    let Item::Raw { text, range, .. } = &m.items[1] else {
        unreachable!()
    };
    assert_eq!(text, "skinparam sequence {\n  ArrowColor DeepSkyBlue\n}");
    assert_eq!(range.slice(NOTES_GROUPS), text);

    let notes: Vec<_> = m
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Note(n) => Some((
                n.placement,
                n.over.join(","),
                n.shape,
                n.text.as_str(),
                n.aligned,
            )),
            _ => None,
        })
        .collect();
    use NoteShape::{Hnote, Note as Plain, Rnote};
    let expected = [
        (
            Placement::Left,
            "Alice".to_string(),
            Plain,
            "left of Alice",
            false,
        ),
        (
            Placement::Right,
            "Carol".to_string(),
            Plain,
            "right of Carol",
            false,
        ),
        (Placement::Over, "Bob".to_string(), Plain, "over Bob", false),
        (
            Placement::Over,
            "Carol".to_string(),
            Plain,
            "aligned with it",
            true,
        ),
        (Placement::Over, "Alice".to_string(), Hnote, "idle", false),
        (
            Placement::Over,
            "Bob,Carol".to_string(),
            Rnote,
            "several lines\nover two",
            false,
        ),
        (
            Placement::Across,
            String::new(),
            Plain,
            "across everyone",
            false,
        ),
    ];
    assert_eq!(notes, expected);

    // Bare `note left` / `note right` lines belong to the message above them.
    let hello = message(&m, "hello");
    let on_message: Vec<_> = hello
        .notes
        .iter()
        .map(|n| (n.placement, n.text.as_str()))
        .collect();
    let expected = [
        (Placement::Left, "on the message"),
        (Placement::Right, "two notes\non one message"),
    ];
    assert_eq!(on_message, expected);
    assert!(hello.range.slice(NOTES_GROUPS).ends_with("end note"));

    // Groups nest, each with one section per `else`.
    fn outline(items: &[Item]) -> String {
        let mut out = String::new();
        for item in items {
            match item {
                Item::Message(m) => out += m.label.as_deref().unwrap_or_default(),
                Item::Group(g) => {
                    let sections = g.sections.iter().map(|s| {
                        format!(
                            "{}:{}",
                            s.label.as_deref().unwrap_or("-"),
                            outline(&s.items)
                        )
                    });
                    let kind = format!("{:?}", g.kind).to_lowercase();
                    out += &format!("{kind}[{}]", sections.collect::<Vec<_>>().join("|"));
                }
                _ => out += "?",
            }
            out += " ";
        }
        out.trim_end().to_string()
    }
    let alt = "alt[first case:one opt[maybe:two par[at once:three|and:four]]|\
        second case:critical[must not fail:five] break[stop here:six]|\
        -:group[My own label [second label]:seven]]";
    assert_eq!(outline(&m.items[12..13]), alt);
    let Item::Group(g) = &m.items[12] else {
        unreachable!()
    };
    assert_eq!(g.kind, GroupKind::Alt);
    assert_eq!(
        g.sections[1].head_range.slice(NOTES_GROUPS),
        "else #Pink second case"
    );
    assert!(g.range.slice(NOTES_GROUPS).ends_with("\nend"));
    assert_eq!(outline(&m.items[14..]), "loop[3 times:]");

    let Item::Ref { over, text, .. } = &m.items[13] else {
        unreachable!()
    };
    assert_eq!(
        (over.join(","), text.as_str()),
        ("Alice".to_string(), "several lines\nof reference")
    );

    let m = sequence::analyze(CHECKOUT);
    let rows: Vec<_> = m
        .items
        .iter()
        .filter_map(|i| match i {
            Item::Divider { label, .. } => Some(("divider", label.clone(), None)),
            Item::Delay { label, .. } => Some(("delay", label.clone(), None)),
            Item::Space { px, .. } => Some(("space", None, *px)),
            _ => None,
        })
        .collect();
    let expected = [
        ("divider", Some("Delivery".to_string()), None),
        ("delay", Some("two days later".to_string()), None),
        ("space", None, None),
    ];
    assert_eq!(rows, expected);
    let m = body("A -> B\n||45||\n...\n====");
    let rows: Vec<_> = m.items[1..]
        .iter()
        .map(|i| match i {
            Item::Space { px, .. } => format!("space {px:?}"),
            Item::Delay { label, .. } => format!("delay {label:?}"),
            Item::Divider { label, .. } => format!("divider {label:?}"),
            _ => "?".into(),
        })
        .collect();
    assert_eq!(rows, ["space Some(45)", "delay None", "divider None"]);
}

#[test]
fn item_keys_are_unique() {
    fn keys<'a>(items: &'a [Item], out: &mut Vec<&'a str>) {
        for item in items {
            out.push(item.key());
            match item {
                Item::Message(m) => out.extend(m.notes.iter().map(|n| n.key.as_str())),
                Item::Group(g) => g.sections.iter().for_each(|s| keys(&s.items, out)),
                _ => {}
            }
        }
    }
    for src in fixtures() {
        let m = sequence::analyze(&src);
        let mut all = Vec::new();
        keys(&m.items, &mut all);
        let count = all.len();
        all.sort();
        all.dedup();
        assert_eq!(all.len(), count);
    }
}

#[test]
fn malformed_statements_become_raw_rows_with_diagnostics() {
    let m = body(
        "A -> B : before\n\
         participant\n\
         note over\n\
         ref over\n\
         activate\n\
         A -> : no receiver\n\
         some words nobody reads\n\
         A -> B : after",
    );
    assert_eq!(
        kinds(&m.items),
        ["before", "raw", "raw", "raw", "raw", "raw", "raw", "after"]
    );
    let Item::Raw { text, .. } = &m.items[5] else {
        unreachable!()
    };
    assert_eq!(text, "A -> : no receiver");
    let found: Vec<_> = m
        .diagnostics
        .iter()
        .map(|d| (d.severity, d.message.as_str()))
        .collect();
    use Severity::*;
    let expected = [
        (Warning, "not interpreted: `participant`"),
        (Error, "malformed `note` statement"),
        (Error, "malformed `ref` statement"),
        (Warning, "not interpreted: `activate`"),
        (Warning, "not interpreted: `A -> : no receiver`"),
        (Warning, "not interpreted: `some words nobody reads`"),
    ];
    assert_eq!(found, expected);
    let ids: Vec<_> = m.participants.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["A", "B"]);

    // Unclosed and stray block lines.
    let m = body("alt open\nA -> B : inside\nelse\nA -> B : other");
    let Item::Group(g) = &m.items[0] else {
        unreachable!()
    };
    assert_eq!(g.sections.len(), 2);
    let errors: Vec<_> = m.diagnostics.iter().map(|d| d.message.as_str()).collect();
    assert_eq!(errors, ["missing `end`"]);
    let m = body("A -> B : first\nend\nelse\nreturn\nA -> B : last");
    assert_eq!(kinds(&m.items), ["first", "raw", "raw", "", "last"]);
    let m = body("return nothing");
    assert_eq!(kinds(&m.items), ["raw"]);
    let errors: Vec<_> = m.diagnostics.iter().map(|d| d.message.as_str()).collect();
    assert_eq!(errors, ["nothing to return from here"]);
}

#[test]
fn ranges_convert_to_utf16() {
    let src = "@startuml\n' Zoë's café ☕\nZoë -> Café : ça va 😀\nnote right : très bien\nCafé --> Zoë\n@enduml\n";
    let m = sequence::analyze(src).into_utf16(src);
    let utf16: Vec<u16> = src.encode_utf16().collect();
    let slice = |r: umlaut_core::model::Range| {
        String::from_utf16(&utf16[r.start as usize..r.end as usize]).unwrap()
    };
    let all = messages(&m.items);
    assert_eq!(
        slice(all[0].range),
        "Zoë -> Café : ça va 😀\nnote right : très bien"
    );
    assert_eq!(slice(all[0].notes[0].range), "note right : très bien");
    assert_eq!(slice(all[1].range), "Café --> Zoë");
    assert_eq!(slice(m.participant("Café").unwrap().range), "Café");
}

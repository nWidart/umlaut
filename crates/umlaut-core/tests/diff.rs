use umlaut_core::DiagramKind;
use umlaut_core::diff::{
    Change, ClassDiff, Diff, Entry, RowDiff, SequenceDiff, Status, Summary, diff,
};

const SHOP_BEFORE: &str = include_str!("../../../fixtures/diff/shop-before.puml");
const SHOP_AFTER: &str = include_str!("../../../fixtures/diff/shop-after.puml");
const CHECKOUT_BEFORE: &str = include_str!("../../../fixtures/sequence/checkout.puml");
const CHECKOUT_AFTER: &str = include_str!("../../../fixtures/diff/checkout-after.puml");

fn doc(lines: &str) -> String {
    format!("@startuml\n{lines}\n@enduml\n")
}

/// The diff of two class diagram bodies.
fn class(before: &str, after: &str) -> ClassDiff {
    match diff(&doc(before), &doc(after)) {
        Diff::Class(d) => d,
        other => panic!("not a class diff: {other:?}"),
    }
}

/// The diff of two sequence diagram bodies.
fn seq(before: &str, after: &str) -> SequenceDiff {
    match diff(&doc(before), &doc(after)) {
        Diff::Sequence(d) => d,
        other => panic!("not a sequence diff: {other:?}"),
    }
}

/// Added, removed, changed, moved.
fn counts(s: Summary) -> [usize; 4] {
    [s.added, s.removed, s.changed, s.moved]
}

/// `field: before -> after` of each change, `-` for no value.
fn changes(list: &[Change]) -> Vec<String> {
    let value = |v: &Option<String>| v.clone().unwrap_or("-".into());
    let line = |c: &Change| format!("{}: {} -> {}", c.field, value(&c.before), value(&c.after));
    list.iter().map(line).collect()
}

fn mark(status: Status) -> char {
    match status {
        Status::Unchanged => ' ',
        Status::Added => '+',
        Status::Removed => '-',
        Status::Changed => '~',
        Status::Moved => '>',
    }
}

/// An entry as `<mark> <before>/<after> <what>` and its changes.
fn entry<R: std::fmt::Display>(e: &Entry<R>, what: &str) -> String {
    let side = |r: &Option<R>| r.as_ref().map_or("-".into(), R::to_string);
    let fields = changes(&e.changes).join("; ");
    format!(
        "{} {}/{} {what} [{fields}]",
        mark(e.status),
        side(&e.before),
        side(&e.after)
    )
}

/// The merged rows, one line each: mark, indentation, text. An `else` section is a line too.
fn rows(list: &[RowDiff]) -> Vec<String> {
    fn walk(list: &[RowDiff], depth: usize, out: &mut Vec<String>) {
        let pad = "  ".repeat(depth);
        for r in list {
            out.push(format!("{} {pad}{}", mark(r.entry.status), r.text));
            for (k, s) in r.sections.iter().enumerate() {
                if k > 0 {
                    out.push(format!("{} {pad}{}", mark(s.entry.status), s.text));
                }
                walk(&s.rows, depth + 1, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(list, 0, &mut out);
    out
}

/// The rows that are not unchanged, with their changes.
fn changed_rows(list: &[RowDiff]) -> Vec<String> {
    let mut out = Vec::new();
    for r in list {
        if r.entry.status != Status::Unchanged {
            out.push(entry(&r.entry, &r.text));
        }
        for s in &r.sections {
            out.extend(changed_rows(&s.rows));
        }
    }
    out
}

#[test]
fn formatting_comments_and_statement_order_are_not_changes() {
    let before = "class A {\n  +run()\n}\nclass B\nnote right of A : first\nnote right of B : second\n\
                  A --> B : uses\nclass C extends A\n' @pos A 10 20";
    let after = "' reordered and reformatted\n\nclass B\nnote left of B : second\n\
                 class C\nA <|-- C\n  class   A  {\n      +run()\n  }\n\
                 B <--- A : uses\nnote left of A : first\n' @pos A 10 20\nA -[hidden]-> C";
    let d = class(before, after);
    assert_eq!(counts(d.summary), [0; 4]);
    assert!(d.elements.is_empty() && d.packages.is_empty() && d.relations.is_empty());

    let before = "participant A\nA -> B : hi\nalt ok\n  B --> A : done\nend";
    let after = "' a comment\nparticipant A\n\nA  ->  B  :  hi\nalt ok\n      A <-- B : done\nend";
    let d = seq(before, after);
    assert_eq!(counts(d.summary), [0; 4]);
    assert!(rows(&d.rows).iter().all(|r| r.starts_with(' ')));
}

#[test]
fn class_fixture_reports_each_kind_of_change_once() {
    let Diff::Class(d) = diff(SHOP_BEFORE, SHOP_AFTER) else {
        panic!("not a class diff");
    };
    assert_eq!(counts(d.summary), [2, 2, 8, 1]);
    let elements: Vec<String> = d
        .elements
        .iter()
        .map(|e| entry(&e.entry, &format!("{:?} {}", e.kind, e.name)))
        .collect();
    assert_eq!(
        elements,
        [
            // Only its `@pos` changed; its attached note went from right to bottom.
            "> Customer/Customer Class Customer []",
            "~ shop.Order/shop.Order Class Order [generics: - -> T]",
            // Renamed: same kind, same position, same members.
            "~ shop.Cart/shop.Basket Class Basket [name: Cart -> Basket]",
            "~ shop.Line/shop.Line Entity Line [kind: class -> entity; stereotypes: - -> value]",
            "~ shop.Status/shop.Status Enum Status []",
            "~ billing.Invoice/shop.Invoice Class Invoice [package: billing -> shop]",
            "+ -/shop.PaymentService Class PaymentService []",
            "~ shop.N1/shop.N1 Note Prices exclude tax [text: Prices include tax -> Prices exclude tax]",
            "- billing.Ledger/- Class Ledger []",
        ]
    );
    let members = |id: &str| -> Vec<String> {
        let e = d
            .elements
            .iter()
            .find(|e| e.entry.after.as_deref() == Some(id));
        let members = e.unwrap().members.iter();
        members.map(|m| entry(&m.entry, &m.text)).collect()
    };
    assert_eq!(
        members("shop.Order"),
        [
            "  0/0 +id: Long []",
            "- 2/- +cancel() []",
            "~ 1/1 +total(currency: Currency): Money [text: +total(): Money -> +total(currency: Currency): Money]",
            "+ -/2 +refund(): Receipt []",
        ]
    );
    // The same member elsewhere is one changed member.
    assert_eq!(
        members("shop.Status"),
        ["  1/0 PAID []", "~ 0/1 OPEN [order: 1 -> 2]"]
    );
    assert!(members("shop.Basket").is_empty());

    // `implements Payment` became `Payment <|.. CardPayment`, `Cart --> Order` follows the
    // rename and the `hidden` relation is gone: none is a change.
    let relations: Vec<String> = d
        .relations
        .iter()
        .map(|r| entry(&r.entry, &r.text))
        .collect();
    assert_eq!(
        relations,
        [
            "~ 1/2 Line --o Order : holds [kind: composition -> aggregation]",
            "+ -/4 PaymentService ..> Payment []",
            // Written the other way round: the cardinality is at the same end.
            "~ 6/5 Order <-- Customer : places [toCard: 1 -> 0..1]",
            "- 3/- Order --> Status []",
        ]
    );
}

#[test]
fn a_rename_needs_strong_evidence() {
    let renamed = |before: &str, after: &str| {
        let d = class(before, after);
        let all = d.elements.iter().map(|e| e.entry.status);
        let all: Vec<Status> = all.collect();
        match all[..] {
            [Status::Changed] => true,
            [Status::Added, Status::Removed] => false,
            _ => panic!("{before} / {after}: {all:?}"),
        }
    };
    // Nothing in common but the kind.
    assert!(!renamed("class Cart", "class Basket"));
    // Same position; same position but another kind.
    assert!(renamed(
        "class Cart\n' @pos Cart 1 2",
        "class Basket\n' @pos Basket 1 2"
    ));
    assert!(!renamed(
        "class Cart\n' @pos Cart 1 2",
        "interface Basket\n' @pos Basket 1 2"
    ));
    // Most members equal; half of them is not most.
    let cart = "class Cart {\n +add()\n +clear()\n +size()\n}";
    assert!(renamed(
        cart,
        "class Basket {\n +add()\n +size()\n +total()\n}"
    ));
    assert!(!renamed(cart, "class Basket {\n +add()\n +total()\n}"));
    // Moved to another package under its own name; not when its members say otherwise.
    assert!(renamed(
        "package a {\n class Order\n}",
        "package b {\n class Order\n}\npackage a {\n}"
    ));
    assert!(!renamed(
        "package a {\n class Order {\n +pay()\n +ship()\n +cancel()\n }\n}",
        "package b {\n class Order {\n +pay()\n +print()\n +archive()\n }\n}\npackage a {\n}"
    ));

    // Two candidates: no guess. The relation of the removed one is removed and added.
    let members = "{\n +id: Long\n}";
    let d = class(
        &format!("class Cart {members}\nclass Shop\nShop --> Cart"),
        &format!("class Basket {members}\nclass Trolley {members}\nclass Shop\nShop --> Basket"),
    );
    assert_eq!(counts(d.summary), [3, 2, 0, 0]);
    let relations: Vec<String> = d
        .relations
        .iter()
        .map(|r| entry(&r.entry, &r.text))
        .collect();
    assert_eq!(
        relations,
        ["+ -/0 Shop --> Basket []", "- 0/- Shop --> Cart []"]
    );
}

#[test]
fn a_relation_between_the_same_ends_changes_and_between_other_ends_is_replaced() {
    let relations = |before: &str, after: &str| -> Vec<String> {
        let d = class(
            &format!("class A\nclass B\nclass C\n{before}"),
            &format!("class A\nclass B\nclass C\n{after}"),
        );
        let list = d.relations.iter().map(|r| entry(&r.entry, &r.text));
        list.collect()
    };
    assert_eq!(
        relations("A --> B", "A --> B : reads"),
        ["~ 0/0 A --> B : reads [label: - -> reads]"]
    );
    assert_eq!(
        relations("A \"1\" --> \"*\" B", "A \"1\" --> \"0..3\" B"),
        ["~ 0/0 A --> B [toCard: * -> 0..3]"]
    );
    // The other way round is the same kind: the arrow says what changed.
    assert_eq!(
        relations("A --> B", "A <-- B"),
        ["~ 0/0 A <-- B [arrow: A --> B -> A <-- B]"]
    );
    assert_eq!(
        relations("A --> B", "A --> C"),
        ["+ -/0 A --> C []", "- 0/- A --> B []"]
    );
    // A second relation between the same ends is added: the first is the one that is the same.
    assert_eq!(
        relations("A --> B : one", "A ..> B : two\nA --> B : one"),
        ["+ -/0 A ..> B : two []"]
    );
    // Length and direction hints are layout.
    assert!(relations("A --> B", "A -up-> B").is_empty());
}

#[test]
fn only_a_saved_position_that_changes_is_a_move() {
    let moved = |before: &str, after: &str| counts(class(before, after).summary);
    assert_eq!(
        moved("class A\n' @pos A 1 2", "class A\n' @pos A 1 3"),
        [0, 0, 0, 1]
    );
    assert_eq!(moved("class A", "class A\n' @pos A 1 3"), [0; 4]);
    assert_eq!(moved("class A\n' @pos A 1 2", "class A"), [0; 4]);
    // A change with a move is a change.
    assert_eq!(
        moved("class A\n' @pos A 1 2", "interface A\n' @pos A 1 3"),
        [0, 0, 1, 0]
    );

    let d = class(
        "package p {\n}\npackage old {\n}\n' @pos p 1 2",
        "package p {\n}\npackage new {\n}\n' @pos p 5 6",
    );
    let packages: Vec<String> = d.packages.iter().map(|p| entry(p, "")).collect();
    assert_eq!(packages, ["> p/p  []", "+ -/new  []", "- old/-  []"]);
    assert_eq!(counts(d.summary), [1, 1, 0, 1]);
}

#[test]
fn an_attached_note_is_matched_by_what_it_is_on_and_its_text() {
    // A note above shifts the generated ids: the two that stay are not changes.
    let d = class(
        "class A\nclass B\nnote right of A : one\nnote right of B : two",
        "class A\nclass B\nnote left of B : new\nnote right of A : one\nnote right of B : 2",
    );
    let notes: Vec<String> = d
        .elements
        .iter()
        .map(|e| entry(&e.entry, &e.name))
        .collect();
    assert_eq!(
        notes,
        [
            "~ __note2/__note1 new [text: two -> new]",
            "+ -/__note3 2 []"
        ]
    );
    assert!(d.relations.is_empty());
}

#[test]
fn sequence_fixture_merges_both_bodies_in_one_tree() {
    let Diff::Sequence(d) = diff(CHECKOUT_BEFORE, CHECKOUT_AFTER) else {
        panic!("not a sequence diff");
    };
    assert_eq!(counts(d.summary), [4, 3, 4, 0]);
    let changed = d.participants.iter();
    let changed = changed.filter(|p| p.entry.status != Status::Unchanged);
    let changed: Vec<String> = changed.map(|p| entry(&p.entry, &p.name)).collect();
    assert_eq!(
        changed,
        [
            // Its alias changed, not its label: its messages are the same messages.
            "~ Shop/Web Web shop [id: Shop -> Web]",
            "~ Courier/Courier Courier [kind: participant -> actor]",
        ]
    );
    assert_eq!(d.participants.len(), 8);
    assert_eq!(
        rows(&d.rows),
        [
            "  title Checkout",
            "  autonumber",
            "  Customer -> Web : Place order",
            "~ Web -> Checkout : submit(cart)",
            "+ Checkout -> Checkout : check fraud",
            "  Checkout -> Order : new",
            "  Checkout -> Orders : save(order)",
            "  return saved",
            "  alt payment accepted",
            "    Checkout ->> Events : OrderPlaced",
            "+   Events -> Workers : pack all",
            "-   loop for each parcel",
            "-     Events -> Workers : pack",
            "-     Workers --> Events : packed",
            "  else payment declined",
            "    Checkout -> Order : discard",
            "    Checkout --> Web : declined",
            "+ else payment timed out",
            "+   Checkout --> Web : retry",
            "  Checkout --> Web : confirmation",
            "~ Web --> Customer : Thanks",
            "  == Delivery ==",
            "  ref over Workers, Courier : Hand over parcels",
            "  ...two days later...",
            "  Courier ->] : deliver",
            "  [<- Courier : signature",
            "  note over Customer, Web",
            "  |||",
            "  Customer <- Web : Delivered",
        ]
    );
    assert_eq!(
        changed_rows(&d.rows)[..2],
        [
            "~ 3/3 Web -> Checkout : submit(cart) [notes: Validates the cart first -> -]",
            "+ -/4 Checkout -> Checkout : check fraud []",
        ]
    );
    // Rows are addressed inside their section; a removed group's rows are removed with it.
    let alt = &d.rows[8].sections;
    let branch: Vec<String> = alt.iter().map(|s| entry(&s.entry, &s.text)).collect();
    assert_eq!(
        branch,
        [
            "  0/0 alt payment accepted []",
            "  1/1 else payment declined []",
            "+ -/2 else payment timed out []",
        ]
    );
    assert_eq!(
        changed_rows(&alt[0].rows),
        [
            "+ -/1 Events -> Workers : pack all []",
            "- 1/- loop for each parcel []",
            "- 0/- Events -> Workers : pack []",
            "- 1/- Workers --> Events : packed []",
        ]
    );
}

#[test]
fn each_kind_of_sequence_row_change_is_one_changed_row() {
    let cases = [
        ("A -> B : hi", "A -> B : hello", "label: hi -> hello"),
        ("A -> B : hi", "A -> C : hi", "to: B -> C"),
        ("A -> B : hi", "C -> B : hi", "from: A -> C"),
        ("A -> B : hi", "A -->> B : hi", "arrow: -> -> -->>"),
        ("A -> B : hi", "A -> B ++ : hi", "lifecycle: - -> ++"),
        (
            "A -> B : hi",
            "A -> B : hi\nnote right : why",
            "notes: - -> why",
        ),
        (
            "note over A : old",
            "note over A : new",
            "label: old -> new",
        ),
        (
            "note over A : same",
            "note over B : same",
            "statement: note over A : same -> note over B : same",
        ),
        ("ref over A : old", "ref over A : new", "label: old -> new"),
        (
            "activate A",
            "deactivate A",
            "label: activate -> deactivate",
        ),
        (
            "alt paid\nA -> B : x\nend",
            "alt settled\nA -> B : x\nend",
            "label: paid -> settled",
        ),
        (
            "alt paid\nA -> B : x\nend",
            "opt paid\nA -> B : x\nend",
            "statement: alt paid -> opt paid",
        ),
    ];
    for (before, after, change) in cases {
        let lead = "participant A\nparticipant B\nparticipant C\nC -> C : first\n";
        let d = seq(
            &format!("{lead}{before}\nC -> C : last"),
            &format!("{lead}{after}\nC -> C : last"),
        );
        assert_eq!(counts(d.summary), [0, 0, 1, 0], "{before} / {after}");
        assert_eq!(changes(&d.rows[1].entry.changes), [change], "{before}");
    }

    // Nothing shared: removed and added, never a guess. Other row types do not pair.
    let lead = "participant A\nparticipant B\nparticipant C\nC -> C : first\n";
    for (before, after) in [
        ("A -> B : hi", "B -> C : bye"),
        ("== old ==", "== new =="),
        ("A -> B : hi", "note over A : hi"),
    ] {
        let d = seq(&format!("{lead}{before}"), &format!("{lead}{after}"));
        assert_eq!(counts(d.summary), [1, 1, 0, 0], "{before} / {after}");
    }

    // An `else` branch whose label changed, and a row inside a nested group.
    let d = seq(
        "alt a\n  loop l\n    A -> B : in\n  end\nelse b\n  A -> B : other\nend",
        "alt a\n  loop l\n    A -> B : in\n    B -> A : back\n  end\nelse c\n  A -> B : other\nend",
    );
    assert_eq!(
        rows(&d.rows),
        [
            "  alt a",
            "    loop l",
            "      A -> B : in",
            "+     B -> A : back",
            "~ else c",
            "    A -> B : other",
        ]
    );
    assert_eq!(
        changes(&d.rows[0].sections[1].entry.changes),
        ["label: b -> c"]
    );
    assert_eq!(counts(d.summary), [1, 0, 1, 0]);
}

#[test]
fn repeated_messages_pair_in_order_and_numbers_take_no_part() {
    let pairs = |d: &SequenceDiff| -> Vec<(Option<usize>, Option<usize>)> {
        d.rows
            .iter()
            .map(|r| (r.entry.before, r.entry.after))
            .collect()
    };
    let ping = "A -> B : ping\n";
    let d = seq(&ping.repeat(2), &ping.repeat(3));
    assert_eq!(
        pairs(&d),
        [(Some(0), Some(0)), (Some(1), Some(1)), (None, Some(2))]
    );
    assert_eq!(counts(d.summary), [1, 0, 0, 0]);
    let d = seq(&ping.repeat(3), ping);
    assert_eq!(
        pairs(&d),
        [(Some(0), Some(0)), (Some(1), None), (Some(2), None)]
    );

    // `autonumber` renumbers every message below the new one: only the new one is a change.
    let numbered = "autonumber\nA -> B : one\nB -> A : two\nA -> B : three";
    let d = seq(
        numbered,
        &numbered.replace("A -> B : one", "A -> A : zero\nA -> B : one"),
    );
    assert_eq!(counts(d.summary), [1, 0, 0, 0]);
    assert_eq!(changed_rows(&d.rows), ["+ -/1 A -> A : zero []"]);
}

#[test]
fn participants_report_what_changed_and_where_they_moved() {
    let d = seq(
        "actor A\nparticipant \"Long name\" as L\nparticipant B\nparticipant C\nparticipant Gone\nA -> B : x",
        "box Inside\nparticipant \"Longer name\" as L #red\nend box\nparticipant C\ndatabase B <<store>>\nactor A\nparticipant New\nA -> B : x",
    );
    let all: Vec<String> = d
        .participants
        .iter()
        .map(|p| entry(&p.entry, &format!("{:?} {}", p.kind, p.name)))
        .collect();
    assert_eq!(
        all,
        [
            "~ L/L Participant Longer name [label: Long name -> Longer name; color: - -> #red; box: - -> Inside]",
            "  C/C Participant C []",
            "- Gone/- Participant Gone []",
            // After C now: its place is the same number, what is around it moved.
            "~ B/B Database B [kind: participant -> database; stereotypes: - -> store; order: 3 -> 3]",
            "~ A/A Actor A [order: 1 -> 4]",
            "+ -/New Participant New []",
        ]
    );
}

#[test]
fn the_diagram_type_decides_the_variant() {
    let class_text = doc("class A {\n}\nclass B");
    let seq_text = doc("A -> B : hi\nB --> A : ok");
    match diff(&class_text, &seq_text) {
        Diff::KindChanged {
            summary,
            before,
            after,
        } => {
            assert_eq!(counts(summary), [0, 0, 1, 0]);
            assert_eq!((before, after), (DiagramKind::Class, DiagramKind::Sequence));
        }
        other => panic!("not a type change: {other:?}"),
    }

    // An empty or undecided text is read as the type of the other.
    for empty in [
        "",
        "@startuml\n@enduml\n",
        "@startuml\n' Nothing yet\n@enduml\n",
    ] {
        let Diff::Class(d) = diff(empty, &class_text) else {
            panic!("not a class diff");
        };
        assert_eq!(counts(d.summary), [2, 0, 0, 0], "{empty:?}");
        let Diff::Class(d) = diff(&class_text, empty) else {
            panic!("not a class diff");
        };
        assert_eq!(counts(d.summary), [0, 2, 0, 0], "{empty:?}");
        let Diff::Sequence(d) = diff(empty, &seq_text) else {
            panic!("not a sequence diff");
        };
        assert_eq!(d.participants.len(), 2, "{empty:?}");
        assert_eq!(d.summary.removed + d.summary.changed, 0, "{empty:?}");
        let Diff::Sequence(d) = diff(&seq_text, empty) else {
            panic!("not a sequence diff");
        };
        assert_eq!(d.summary.added + d.summary.changed, 0, "{empty:?}");
        assert_eq!(d.rows.iter().filter(|r| r.kind == "message").count(), 2);
        assert_eq!(counts(diff(empty, empty).summary()), [0; 4], "{empty:?}");
    }
}

#[test]
fn a_text_with_errors_is_compared_from_what_its_model_holds() {
    let d = class("class A\nclass B", "class A {\n  +run()\nclass C");
    let all: Vec<String> = d
        .elements
        .iter()
        .map(|e| entry(&e.entry, &e.name))
        .collect();
    assert!(all.contains(&"- B/- B []".to_string()), "{all:?}");
    assert_eq!(d.summary.removed, 1);
}

#[test]
fn the_json_tags_the_variant_and_flattens_each_entry() {
    let json =
        serde_json::to_value(diff(&doc("A -> B : hi"), &doc("A -> B : hi\nalt x\nend"))).unwrap();
    assert_eq!(json["diagram"], "sequence");
    assert_eq!(json["summary"]["added"], 1);
    let row = &json["rows"][1];
    assert_eq!(
        (
            row["status"].as_str(),
            row["type"].as_str(),
            row["after"].as_u64()
        ),
        (Some("added"), Some("group"), Some(1))
    );
    assert!(row["before"].is_null());
    assert_eq!(row["sections"][0]["text"], "alt x");
    // A row that is not a group has no sections.
    assert!(json["rows"][0].get("sections").is_none());
    assert_eq!(
        serde_json::to_value(diff(&doc("class A {\n}"), &doc("A -> B : hi"))).unwrap()["diagram"],
        "kind_changed"
    );
}

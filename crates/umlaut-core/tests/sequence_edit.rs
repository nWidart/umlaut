//! Canvas edits of a sequence diagram's participants (`sequence/edit.rs`): each is a minimal text
//! edit that keeps comments, formatting and the order of the other participants.

use umlaut_core::sequence::{
    self, ParticipantKind, Removed, StatementRef, add_participant, declare_participant,
    delete_participant, move_participant, participant_collateral, remove_participant_orders,
    rename_participant, set_participant_alias, set_participant_color, set_participant_kind,
    set_participant_order, set_participant_stereotypes, statement,
};
use umlaut_core::{Cause, EditError, TextEdit, apply};

/// A diagram with declarations in a box and out of it, comments, an alias both ways and every
/// kind of statement that names a participant.
const SHOP: &str = "\
@startuml
' Bob takes the orders
title Shop

actor Alice
box \"Back office\" #LightBlue
  participant Bob
  database \"Order store\" as Orders <<db>> order 5 #red
end box
queue Events as \"Event bus\"

Alice -> Bob ++ : order
note right: Bob checks it
Bob -> Orders : save
alt paid
  Bob ->> Events : Paid
  activate Events
  note over Bob, Events : later
else declined
  Bob --> Alice : sorry
end
ref over Bob, Orders : audit
destroy Bob
@enduml
";

/// Only messages name the participants.
const IMPLICIT: &str = "\
@startuml
Alice -> Bob : hi
Bob -> Carol : hello
Carol -> Dave : hey
@enduml
";

fn edited(src: &str, edits: Result<Vec<TextEdit>, EditError>) -> String {
    apply(src, &edits.unwrap())
}

fn refusal<T: std::fmt::Debug>(result: Result<T, EditError>) -> String {
    result.unwrap_err().message
}

fn cause<T: std::fmt::Debug>(result: Result<T, EditError>) -> Option<Cause> {
    result.unwrap_err().cause
}

/// The participants of `src` as `id=label:kind`, in the order they show.
fn participants(src: &str) -> Vec<String> {
    let model = sequence::analyze(src);
    let all = model.participants.iter();
    all.map(|p| {
        let kind = p.kind.keyword();
        if p.id == p.label {
            format!("{}:{kind}", p.id)
        } else {
            format!("{}={}:{kind}", p.id, p.label)
        }
    })
    .collect()
}

fn ids(src: &str) -> Vec<String> {
    let model = sequence::analyze(src);
    model.participants.into_iter().map(|p| p.id).collect()
}

/// The lines `after` has that `before` has not, and the reverse.
fn changed(before: &str, after: &str) -> (Vec<String>, Vec<String>) {
    let only = |a: &str, b: &str| {
        let lines = a.lines().filter(|l| !b.lines().any(|x| x == *l));
        lines.map(str::to_string).collect::<Vec<_>>()
    };
    (only(after, before), only(before, after))
}

#[test]
fn add_declares_under_the_last_declaration_with_its_indent() {
    let add = add_participant(SHOP, ParticipantKind::Control, "Billing", None).unwrap();
    assert_eq!(add.id, "Billing");
    let text = apply(SHOP, &add.edits);
    // Last: after `Orders`, which its `order 5` shows last, by the same `order`.
    assert_eq!(
        changed(SHOP, &text),
        (vec!["control Billing order 5".to_string()], vec![])
    );
    assert!(
        text.contains("queue Events as \"Event bus\"\ncontrol Billing order 5\n\nAlice -> Bob")
    );
    assert_eq!(ids(&text), ["Alice", "Bob", "Events", "Orders", "Billing"]);

    // Under an indented declaration, with the same indent.
    let indented = "@startuml\n  actor Alice\n  Alice -> Alice\n@enduml\n";
    let add = add_participant(indented, ParticipantKind::Queue, "Jobs", None).unwrap();
    assert_eq!(
        apply(indented, &add.edits),
        "@startuml\n  actor Alice\n  queue Jobs\n  Alice -> Alice\n@enduml\n"
    );
}

#[test]
fn add_gives_a_name_of_several_words_an_alias() {
    let add = add_participant(SHOP, ParticipantKind::Participant, "Order service", None).unwrap();
    assert_eq!(add.id, "OrderService");
    let text = apply(SHOP, &add.edits);
    assert!(text.contains("\nparticipant \"Order service\" as OrderService order 5\n"));
    assert!(participants(&text).contains(&"OrderService=Order service:participant".to_string()));

    // The alias is free: a second one of the same label gets a number.
    let again =
        add_participant(&text, ParticipantKind::Participant, "Order service", None).unwrap();
    assert_eq!(again.id, "OrderService2");
}

#[test]
fn add_pins_the_participants_messages_name_so_the_new_one_is_last() {
    let add = add_participant(IMPLICIT, ParticipantKind::Actor, "Eve", None).unwrap();
    let text = apply(IMPLICIT, &add.edits);
    assert_eq!(
        text,
        "@startuml\nparticipant Alice\nparticipant Bob\nparticipant Carol\nparticipant Dave\nactor Eve\n\n\
         Alice -> Bob : hi\nBob -> Carol : hello\nCarol -> Dave : hey\n@enduml\n"
    );
    assert_eq!(ids(&text), ["Alice", "Bob", "Carol", "Dave", "Eve"]);

    // Only those named under the declarations need a pin.
    let mixed = "@startuml\nparticipant Alice\nAlice -> Bob\n@enduml\n";
    let add = add_participant(mixed, ParticipantKind::Actor, "Eve", None).unwrap();
    assert_eq!(
        apply(mixed, &add.edits),
        "@startuml\nparticipant Alice\nparticipant Bob\nactor Eve\nAlice -> Bob\n@enduml\n"
    );
}

#[test]
fn add_before_a_participant_declares_it_above_that_ones_declaration() {
    let add = |src: &str, before: &str| {
        let added = add_participant(src, ParticipantKind::Actor, "Eve", Some(before));
        apply(src, &added.unwrap().edits)
    };
    // Above `queue Events`, out of the box before it; the comments and the rest stay.
    let text = add(SHOP, "Events");
    assert_eq!(
        changed(SHOP, &text),
        (vec!["actor Eve".to_string()], vec![])
    );
    assert!(text.contains("end box\nactor Eve\nqueue Events"));
    assert_eq!(ids(&text), ["Alice", "Bob", "Eve", "Events", "Orders"]);
    // Before the first one: first.
    let text = add(SHOP, "Alice");
    assert!(text.contains("title Shop\n\nactor Eve\nactor Alice\n"));
    assert_eq!(ids(&text)[0], "Eve");

    // Undeclared: those before it are declared too, so it shows there.
    let text = add(IMPLICIT, "Carol");
    assert_eq!(
        text,
        "@startuml\nparticipant Alice\nparticipant Bob\nactor Eve\n\n\
         Alice -> Bob : hi\nBob -> Carol : hello\nCarol -> Dave : hey\n@enduml\n"
    );
    assert_eq!(ids(&text), ["Alice", "Bob", "Eve", "Carol", "Dave"]);
    assert!(add(IMPLICIT, "Alice").starts_with("@startuml\nactor Eve\n\nAlice -> Bob"));
    // A declared one before undeclared ones stays where it is.
    let mixed = "@startuml\nparticipant Carol\nAlice -> Bob\nBob -> Carol\n@enduml\n";
    let text = add(mixed, "Bob");
    assert!(
        text.starts_with(
            "@startuml\nparticipant Carol\nparticipant Alice\nactor Eve\nAlice -> Bob"
        )
    );
    assert_eq!(ids(&text), ["Carol", "Alice", "Eve", "Bob"]);

    let gone = add_participant(SHOP, ParticipantKind::Actor, "Eve", Some("Zed"));
    assert_eq!(refusal(gone), "the participant `Zed` is no longer there");
}

#[test]
fn add_between_two_members_of_a_box_joins_it() {
    let boxed = "\
@startuml
actor Alice
box \"Back\"
  participant Bob
  ' the store
  database Store
end box
Alice -> Bob
@enduml
";
    let add = |before: &str| {
        let added = add_participant(boxed, ParticipantKind::Queue, "Jobs", Some(before));
        apply(boxed, &added.unwrap().edits)
    };
    let text = add("Store");
    assert!(text.contains("  participant Bob\n  ' the store\n  queue Jobs\n  database Store\n"));
    assert_eq!(ids(&text), ["Alice", "Bob", "Jobs", "Store"]);
    let model = sequence::analyze(&text);
    assert_eq!(model.participant("Jobs").unwrap().in_box, Some(0));
    // Before the first member: out of the box.
    let text = add("Bob");
    assert!(text.contains("actor Alice\nqueue Jobs\nbox \"Back\""));
    assert_eq!(
        sequence::analyze(&text).participant("Jobs").unwrap().in_box,
        None
    );
}

#[test]
fn add_takes_the_order_of_the_one_it_goes_before() {
    let ordered = "\
@startuml
participant A order -1
participant B
participant C order 2
A -> C
@enduml
";
    let add = |before: Option<&str>| {
        let added = add_participant(ordered, ParticipantKind::Participant, "N", before);
        let text = apply(ordered, &added.unwrap().edits);
        let (new, gone) = changed(ordered, &text);
        assert!(gone.is_empty());
        (new.concat(), ids(&text))
    };
    let cases = [
        (Some("A"), "participant N order -1", ["N", "A", "B", "C"]),
        (Some("B"), "participant N", ["A", "N", "B", "C"]),
        (Some("C"), "participant N order 2", ["A", "B", "N", "C"]),
        (None, "participant N order 2", ["A", "B", "C", "N"]),
    ];
    for (before, line, order) in cases {
        let (written, ids) = add(before);
        assert_eq!(
            (written.as_str(), ids),
            (line, order.map(String::from).to_vec())
        );
    }
}

#[test]
fn add_refuses_a_taken_name_a_keyword_and_an_empty_name() {
    let taken = add_participant(SHOP, ParticipantKind::Actor, "Bob", None).unwrap_err();
    assert_eq!(taken.message, "a participant named `Bob` is already there");
    assert_eq!(taken.cause, Some(Cause::Taken { id: "Bob".into() }));
    let refused =
        |src: &str, name: &str| refusal(add_participant(src, ParticipantKind::Actor, name, None));
    // An alias counts: messages name `Orders`.
    assert!(refused(SHOP, "Orders").contains("Orders"));
    assert_eq!(refused(SHOP, "  "), "a participant needs a name");
    assert!(refused("@startuml\nclass A\n@enduml\n", "B").contains("class diagram"));
}

#[test]
fn rename_without_an_alias_renames_every_mention_and_nothing_else() {
    let rename = rename_participant(SHOP, "Bob", "Clerk").unwrap();
    assert_eq!(rename.id, "Clerk");
    let text = apply(SHOP, &rename.edits);
    // Comments and note text that say Bob are not mentions.
    assert_eq!(
        text,
        SHOP.replace("Bob", "Clerk")
            .replace("' Clerk takes", "' Bob takes")
            .replace("Clerk checks", "Bob checks")
    );
    assert_eq!(ids(&text), ["Alice", "Clerk", "Events", "Orders"]);
}

#[test]
fn rename_with_an_alias_changes_the_label_only() {
    // The label first, quoted.
    let rename = rename_participant(SHOP, "Orders", "Order database").unwrap();
    assert_eq!(rename.id, "Orders");
    let text = apply(SHOP, &rename.edits);
    let line = "  database \"Order database\" as Orders <<db>> order 5 #red".to_string();
    assert_eq!(
        changed(SHOP, &text),
        (
            vec![line],
            vec!["  database \"Order store\" as Orders <<db>> order 5 #red".to_string()]
        )
    );

    // The alias first: the label stays quoted, or it would become the alias.
    let text = edited(
        SHOP,
        rename_participant(SHOP, "Events", "Bus").map(|r| r.edits),
    );
    assert!(text.contains("queue Events as \"Bus\"\n"));
    assert!(participants(&text).contains(&"Events=Bus:queue".to_string()));

    // Two words, `Label as Alias`: a label of several words gets its quotes.
    let words = "@startuml\nparticipant Clerk as C\nC -> C\n@enduml\n";
    let text = edited(
        words,
        rename_participant(words, "C", "Desk clerk").map(|r| r.edits),
    );
    assert_eq!(
        text,
        "@startuml\nparticipant \"Desk clerk\" as C\nC -> C\n@enduml\n"
    );
}

#[test]
fn rename_to_several_words_writes_a_label_and_an_alias_or_quotes() {
    // Declared: the label on the declaration, a one-word name everywhere.
    let rename = rename_participant(SHOP, "Alice", "Alice Smith").unwrap();
    assert_eq!(rename.id, "AliceSmith");
    let text = apply(SHOP, &rename.edits);
    assert!(text.contains("actor \"Alice Smith\" as AliceSmith\n"));
    assert!(text.contains("AliceSmith -> Bob ++ : order"));
    assert!(text.contains("Bob --> AliceSmith : sorry"));
    assert_eq!(participants(&text)[0], "AliceSmith=Alice Smith:actor");

    // Not declared: quoted wherever it is named, which keeps its place in the order.
    let rename = rename_participant(IMPLICIT, "Carol", "Carol Jones").unwrap();
    assert_eq!(rename.id, "Carol Jones");
    let text = apply(IMPLICIT, &rename.edits);
    assert!(text.contains("Bob -> \"Carol Jones\" : hello\n\"Carol Jones\" -> Dave : hey\n"));
    assert_eq!(ids(&text), ["Alice", "Bob", "Carol Jones", "Dave"]);
    // And back to one word, without quotes.
    let back = edited(
        &text,
        rename_participant(&text, "Carol Jones", "Carol").map(|r| r.edits),
    );
    assert_eq!(back, IMPLICIT);
}

#[test]
fn rename_refuses_a_name_that_is_taken_or_would_read_as_something_else() {
    assert_eq!(
        refusal(rename_participant(SHOP, "Bob", "Alice")),
        "a participant named `Alice` is already there"
    );
    // `end -> Orders` closes a group; `return ...` answers a message.
    for keyword in ["end", "return", "note"] {
        let why = refusal(rename_participant(SHOP, "Bob", keyword));
        assert_eq!(
            why,
            format!("`{keyword}` cannot be a participant's name here")
        );
    }
    assert!(refusal(rename_participant(SHOP, "Nobody", "X")).contains("no longer there"));
    // The same name is no edit.
    assert_eq!(
        rename_participant(SHOP, "Bob", "Bob").unwrap().edits,
        vec![]
    );
}

#[test]
fn alias_is_set_changed_and_removed() {
    let set = set_participant_alias(SHOP, "Bob", "B").unwrap();
    assert_eq!(set.id, "B");
    let text = apply(SHOP, &set.edits);
    assert!(text.contains("  participant Bob as B\n"));
    assert!(text.contains("Alice -> B ++ : order") && text.contains("destroy B\n"));
    assert!(participants(&text).contains(&"B=Bob:participant".to_string()));

    let changed = set_participant_alias(&text, "B", "Desk").unwrap();
    let text = apply(&text, &changed.edits);
    assert!(text.contains("  participant Bob as Desk\n") && text.contains("ref over Desk, Orders"));

    let removed = set_participant_alias(&text, "Desk", "").unwrap();
    assert_eq!(removed.id, "Bob");
    assert_eq!(apply(&text, &removed.edits), SHOP);

    assert!(refusal(set_participant_alias(SHOP, "Bob", "two words")).contains("one word"));
    assert!(refusal(set_participant_alias(SHOP, "Bob", "Alice")).contains("already there"));
    // Only a declaration can carry an alias.
    assert!(refusal(set_participant_alias(IMPLICIT, "Bob", "B")).contains("not declared"));
}

#[test]
fn kind_changes_the_keyword_only() {
    let text = edited(
        SHOP,
        set_participant_kind(SHOP, "Orders", ParticipantKind::Collections),
    );
    let line = "  collections \"Order store\" as Orders <<db>> order 5 #red".to_string();
    assert_eq!(
        changed(SHOP, &text),
        (
            vec![line],
            vec!["  database \"Order store\" as Orders <<db>> order 5 #red".to_string()]
        )
    );
    assert_eq!(
        set_participant_kind(SHOP, "Alice", ParticipantKind::Actor).unwrap(),
        vec![]
    );
}

#[test]
fn kind_of_an_undeclared_participant_declares_it_and_those_before_it() {
    let text = edited(
        IMPLICIT,
        set_participant_kind(IMPLICIT, "Bob", ParticipantKind::Database),
    );
    assert_eq!(
        text,
        "@startuml\nparticipant Alice\ndatabase Bob\n\nAlice -> Bob : hi\nBob -> Carol : hello\nCarol -> Dave : hey\n@enduml\n"
    );
    assert_eq!(
        participants(&text),
        [
            "Alice:participant",
            "Bob:database",
            "Carol:participant",
            "Dave:participant"
        ]
    );
}

/// The one line of SHOP an edit changed: as it is afterwards.
fn rewritten(edits: Result<Vec<TextEdit>, EditError>) -> String {
    let (added, removed) = changed(SHOP, &edited(SHOP, edits));
    assert_eq!(
        (added.len(), removed.len()),
        (1, 1),
        "{added:?} {removed:?}"
    );
    added[0].trim_start().to_string()
}

/// A participant with a label of several lines, which PlantUML wants after every other part.
const TITLED: &str =
    "@startuml\nparticipant Bob [\n  =Bob\n  ----\n  clerk\n]\nBob -> Bob\n@enduml\n";

fn names(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

#[test]
fn colour_is_written_last_replaced_in_place_and_removed() {
    // Replaced where it is; with or without `#`.
    for color in ["LightBlue", "#LightBlue"] {
        assert_eq!(
            rewritten(set_participant_color(SHOP, "Orders", color)),
            "database \"Order store\" as Orders <<db>> order 5 #LightBlue"
        );
    }
    assert_eq!(
        rewritten(set_participant_color(SHOP, "Orders", "")),
        "database \"Order store\" as Orders <<db>> order 5"
    );
    // Added after the name, whichever way the alias is written.
    assert_eq!(
        rewritten(set_participant_color(SHOP, "Bob", "#99FF99")),
        "participant Bob #99FF99"
    );
    assert_eq!(
        rewritten(set_participant_color(SHOP, "Events", "red")),
        "queue Events as \"Event bus\" #red"
    );
    // Before the `[` that opens a label of several lines.
    let text = edited(TITLED, set_participant_color(TITLED, "Bob", "red"));
    assert_eq!(text, TITLED.replace("Bob [", "Bob #red ["));
    assert_eq!(
        edited(&text, set_participant_color(&text, "Bob", "")),
        TITLED
    );

    assert_eq!(set_participant_color(SHOP, "Alice", "").unwrap(), vec![]);
    assert_eq!(
        set_participant_color(SHOP, "Orders", "#red").unwrap(),
        vec![]
    );
    assert!(refusal(set_participant_color(SHOP, "Bob", "red/blue")).contains("a name or a hex"));
    assert!(refusal(set_participant_color(SHOP, "Nobody", "red")).contains("no longer there"));
}

#[test]
fn stereotypes_are_written_after_the_name_and_renamed_in_place() {
    assert_eq!(
        rewritten(set_participant_stereotypes(
            SHOP,
            "Orders",
            &names(&["store", "Slow disk"])
        )),
        "database \"Order store\" as Orders <<store>> <<Slow disk>> order 5 #red"
    );
    assert_eq!(
        rewritten(set_participant_stereotypes(SHOP, "Orders", &[])),
        "database \"Order store\" as Orders order 5 #red"
    );
    assert_eq!(
        rewritten(set_participant_stereotypes(
            SHOP,
            "Events",
            &names(&[" Bus ", ""])
        )),
        "queue Events as \"Event bus\" <<Bus>>"
    );

    // The blanks inside `<< >>` stay; one more goes after it, one less takes its blank along,
    // and what follows without a blank keeps apart from the name.
    let spaced = "@startuml\nparticipant Api << Service >>order 2#red\nApi -> Api\n@enduml\n";
    let set = |list: &[&str]| {
        let text = edited(
            spaced,
            set_participant_stereotypes(spaced, "Api", &names(list)),
        );
        text.lines().nth(1).unwrap().to_string()
    };
    assert_eq!(
        set(&["Gateway", "Edge"]),
        "participant Api << Gateway >> <<Edge>>order 2#red"
    );
    assert_eq!(set(&[]), "participant Api order 2#red");

    let text = edited(
        TITLED,
        set_participant_stereotypes(TITLED, "Bob", &names(&["Clerk"])),
    );
    assert_eq!(text, TITLED.replace("Bob [", "Bob <<Clerk>> ["));

    let why = refusal(set_participant_stereotypes(SHOP, "Bob", &names(&["a>>b"])));
    assert_eq!(why, "a stereotype cannot contain `<`, `>` or line breaks");
}

#[test]
fn order_is_written_between_stereotypes_and_colour_and_sorts_the_participants() {
    // The one line of SHOP that changes, and the participants in the order they then show.
    let set = |id: &str, order: &str| {
        let text = edited(SHOP, set_participant_order(SHOP, id, order));
        (changed(SHOP, &text).0, ids(&text).join(" "))
    };
    let line = |text: &str| vec![text.to_string()];
    assert_eq!(
        set("Orders", "-1"),
        (
            line("  database \"Order store\" as Orders <<db>> order -1 #red"),
            "Orders Alice Bob Events".to_string()
        )
    );
    // Without it the text places it: between Bob and Events.
    assert_eq!(
        set("Orders", ""),
        (
            line("  database \"Order store\" as Orders <<db>> #red"),
            "Alice Bob Orders Events".to_string()
        )
    );
    assert_eq!(
        set("Bob", " 7 "),
        (
            line("  participant Bob order 7"),
            "Alice Events Orders Bob".to_string()
        )
    );
    // Added before the colour, and before the `[` of a label of several lines.
    let text = edited(SHOP, set_participant_order(SHOP, "Orders", ""));
    assert_eq!(
        edited(&text, set_participant_order(&text, "Orders", "5")),
        SHOP
    );
    let text = edited(TITLED, set_participant_order(TITLED, "Bob", "2"));
    assert_eq!(text, TITLED.replace("Bob [", "Bob order 2 ["));

    for order in ["10000000", "1.5", "last", "-"] {
        assert_eq!(
            refusal(set_participant_order(SHOP, "Bob", order)),
            "an order is a whole number of at most 7 digits, like 10"
        );
    }
}

#[test]
fn a_part_of_an_undeclared_participant_declares_it_and_those_before_it() {
    let declared = |edits: Result<Vec<TextEdit>, EditError>, line: &str| {
        let text = edited(IMPLICIT, edits);
        let head = format!("@startuml\nparticipant Alice\n{line}\n\nAlice -> Bob : hi\n");
        assert!(text.starts_with(&head), "{text}");
        text
    };
    let text = declared(
        set_participant_color(IMPLICIT, "Bob", "red"),
        "participant Bob #red",
    );
    assert_eq!(ids(&text), ids(IMPLICIT));
    declared(
        set_participant_stereotypes(IMPLICIT, "Bob", &names(&["Clerk"])),
        "participant Bob <<Clerk>>",
    );
    let text = declared(
        set_participant_order(IMPLICIT, "Bob", "3"),
        "participant Bob order 3",
    );
    assert_eq!(ids(&text), ["Alice", "Carol", "Dave", "Bob"]);
    // Nothing to remove: nothing to declare.
    assert_eq!(set_participant_color(IMPLICIT, "Bob", "").unwrap(), vec![]);
    assert_eq!(set_participant_order(IMPLICIT, "Bob", "").unwrap(), vec![]);
}

#[test]
fn declare_writes_a_plain_declaration_where_the_order_stays() {
    let text = edited(IMPLICIT, declare_participant(IMPLICIT, "Carol"));
    assert_eq!(
        text,
        IMPLICIT.replace(
            "Alice -> Bob",
            "participant Alice\nparticipant Bob\nparticipant Carol\n\nAlice -> Bob"
        )
    );
    assert_eq!(ids(&text), ids(IMPLICIT));
    assert!(
        sequence::analyze(&text)
            .participant("Carol")
            .unwrap()
            .declared
    );
    assert_eq!(declare_participant(&text, "Carol").unwrap(), vec![]);

    // Under the declarations that are there, above a comment and the body; a quoted name and a
    // label a message gives keep their form.
    let src = "@startuml\nactor Ann\n' talk\nAnn -> \"Bo Li\" : hi\n\"Carol Jones\" as Carol -> Ann\n@enduml\n";
    let text = edited(src, declare_participant(src, "Carol"));
    assert_eq!(
        text,
        src.replace(
            "actor Ann\n",
            "actor Ann\nparticipant \"Bo Li\"\nparticipant \"Carol Jones\" as Carol\n"
        )
    );
    assert_eq!(ids(&text), ["Ann", "Bo Li", "Carol"]);
}

#[test]
fn removing_every_order_moves_the_ordered_declarations_so_the_places_stay() {
    // Orders shows last by its `order 5`: its declaration goes under the last one.
    let text = edited(SHOP, remove_participant_orders(SHOP, &ids(SHOP)));
    assert_eq!(
        changed(SHOP, &text),
        (
            vec!["database \"Order store\" as Orders <<db>> #red".to_string()],
            vec!["  database \"Order store\" as Orders <<db>> order 5 #red".to_string()]
        )
    );
    assert!(text.contains("end box\nqueue Events as \"Event bus\"\ndatabase \"Order store\""));
    assert_eq!(ids(&text), ids(SHOP));
    // The move an `order` refused now works.
    let moved = edited(&text, move_participant(&text, "Alice", 3));
    assert_eq!(ids(&moved), ["Bob", "Events", "Orders", "Alice"]);
    assert_eq!(
        remove_participant_orders(&text, &ids(&text)).unwrap(),
        vec![]
    );

    // Those that only messages name are declared before the ones an `order` put after them.
    let src =
        "@startuml\n' sorted\nparticipant A order 2\nparticipant B order 1\nA -> C\n@enduml\n";
    let text = edited(src, remove_participant_orders(src, &ids(src)));
    assert_eq!(
        text,
        "@startuml\n' sorted\nparticipant C\nparticipant B\nparticipant A\nA -> C\n@enduml\n"
    );
    assert_eq!(ids(&text), ids(src));
}

#[test]
fn move_reorders_declarations_keeping_comments_and_boxes() {
    let src = "\
@startuml
actor Alice
' the clerk
participant Bob
database Orders
Alice -> Bob
@enduml
";
    // To the right: under the declaration it now follows.
    let text = edited(src, move_participant(src, "Alice", 1));
    assert_eq!(
        text,
        "@startuml\n' the clerk\nparticipant Bob\nactor Alice\ndatabase Orders\nAlice -> Bob\n@enduml\n"
    );
    // To the left: above the declaration it now precedes.
    let text = edited(src, move_participant(src, "Orders", 0));
    assert_eq!(
        text,
        "@startuml\ndatabase Orders\nactor Alice\n' the clerk\nparticipant Bob\nAlice -> Bob\n@enduml\n"
    );
    assert_eq!(move_participant(src, "Bob", 1).unwrap(), vec![]);

    // Between two members of a box it joins the box; past its end it leaves it.
    let text = edited(SHOP, move_participant(SHOP, "Alice", 1));
    assert!(text.contains("  participant Bob\n  actor Alice\n  database \"Order store\""));
    assert_eq!(
        sequence::analyze(&text)
            .participant("Alice")
            .unwrap()
            .in_box,
        Some(0)
    );
    let text = edited(SHOP, move_participant(SHOP, "Bob", 0));
    assert!(
        text.contains("\nparticipant Bob\nactor Alice\nbox \"Back office\" #LightBlue\n  database")
    );
    assert_eq!(
        sequence::analyze(&text).participant("Bob").unwrap().in_box,
        None
    );
}

#[test]
fn move_pins_the_participants_messages_name() {
    // To the front: the others still show in the order the messages name them.
    let text = edited(IMPLICIT, move_participant(IMPLICIT, "Carol", 0));
    assert_eq!(
        text,
        "@startuml\nparticipant Carol\n\nAlice -> Bob : hi\nBob -> Carol : hello\nCarol -> Dave : hey\n@enduml\n"
    );
    assert_eq!(ids(&text), ["Carol", "Alice", "Bob", "Dave"]);
    // One place to the left: those before the new place are pinned too.
    let text = edited(IMPLICIT, move_participant(IMPLICIT, "Dave", 2));
    assert!(text.starts_with(
        "@startuml\nparticipant Alice\nparticipant Bob\nparticipant Dave\n\nAlice -> Bob"
    ));
    assert_eq!(ids(&text), ["Alice", "Bob", "Dave", "Carol"]);

    // A declared one moved past undeclared ones: they are pinned before it.
    let mixed = "@startuml\nactor Alice\nAlice -> Bob\nBob -> Carol\n@enduml\n";
    let text = edited(mixed, move_participant(mixed, "Alice", 1));
    assert_eq!(
        text,
        "@startuml\nparticipant Bob\nactor Alice\nAlice -> Bob\nBob -> Carol\n@enduml\n"
    );
    assert_eq!(ids(&text), ["Bob", "Alice", "Carol"]);
}

#[test]
fn move_refuses_a_place_the_text_fixes() {
    // Orders has `order 5`: no declaration order puts another participant after it, until that
    // `order` is removed.
    let refused = move_participant(SHOP, "Alice", 3).unwrap_err();
    assert_eq!(
        refused.message,
        "the `order` of `Orders` fixes the places: remove it to move `Alice` there"
    );
    let Some(Cause::Order { ids: blocking }) = refused.cause else {
        panic!("{refused:?}");
    };
    assert_eq!(blocking, ["Orders"]);
    let text = edited(SHOP, remove_participant_orders(SHOP, &blocking));
    let moved = edited(&text, move_participant(&text, "Alice", 3));
    assert_eq!(ids(&moved), ["Bob", "Events", "Orders", "Alice"]);

    // Only the `order`s in the way are named: those of the moved one and of those it passes.
    // Without its `order`, Bob stays in his box; the others keep theirs.
    let boxed = "@startuml\nparticipant Alice\nbox Back\n  participant Bob order 5\n  participant Carol order 5\nend box\nparticipant Dave order 9\nAlice -> Bob\n@enduml\n";
    let blocking = |id: &str, to: usize| match cause(move_participant(boxed, id, to)) {
        Some(Cause::Order { ids }) => ids,
        other => panic!("{other:?}"),
    };
    assert_eq!(blocking("Bob", 0), ["Bob"]);
    let text = edited(boxed, remove_participant_orders(boxed, &["Bob".into()]));
    assert!(text.contains("box Back\n  participant Bob\n  participant Carol order 5\nend box\nparticipant Dave order 9\n"), "{text}");
    assert_eq!(ids(&text), ids(boxed));
    // Carol cannot lose her `order` alone and stay after Bob: every one goes.
    assert_eq!(blocking("Dave", 2), ["Bob", "Carol", "Dave"]);
    let text = edited(
        boxed,
        remove_participant_orders(boxed, &blocking("Dave", 2)),
    );
    let moved = edited(&text, move_participant(&text, "Dave", 2));
    assert_eq!(ids(&moved), ["Alice", "Bob", "Dave", "Carol"]);
    assert!(refusal(move_participant(SHOP, "Nobody", 0)).contains("no longer there"));
}

#[test]
fn delete_removes_the_declaration_and_every_statement_about_it() {
    let delete = delete_participant(SHOP, "Bob").unwrap();
    assert_eq!(
        delete.removed,
        Removed {
            messages: 4,
            others: 1
        }
    );
    let text = apply(SHOP, &delete.edits);
    assert_eq!(
        text,
        "\
@startuml
' Bob takes the orders
title Shop

actor Alice
box \"Back office\" #LightBlue
  database \"Order store\" as Orders <<db>> order 5 #red
end box
queue Events as \"Event bus\"

alt paid
  note over Events : later
else declined
end
ref over Orders : audit
@enduml
"
    );
    assert_eq!(ids(&text), ["Alice", "Events", "Orders"]);

    // A participant with nothing about it: its declaration alone.
    let delete = delete_participant(&text, "Alice").unwrap();
    assert_eq!(delete.removed, Removed::default());
    assert_eq!(
        changed(&text, &apply(&text, &delete.edits)),
        (vec![], vec!["actor Alice".to_string()])
    );
}

#[test]
fn delete_pins_the_participants_that_would_move_or_vanish() {
    // Only the message to Bob names Alice: without a pin she would be gone.
    let delete = delete_participant(IMPLICIT, "Bob").unwrap();
    assert_eq!(
        delete.removed,
        Removed {
            messages: 2,
            others: 0
        }
    );
    let text = apply(IMPLICIT, &delete.edits);
    assert_eq!(
        text,
        "@startuml\nparticipant Alice\n\nCarol -> Dave : hey\n@enduml\n"
    );
    assert_eq!(ids(&text), ["Alice", "Carol", "Dave"]);

    // Nothing to pin when the rest shows in the same order.
    let delete = delete_participant(IMPLICIT, "Dave").unwrap();
    assert_eq!(
        apply(IMPLICIT, &delete.edits),
        "@startuml\nAlice -> Bob : hi\nBob -> Carol : hello\n@enduml\n"
    );
}

#[test]
fn delete_refuses_when_a_return_would_answer_another_message() {
    let src = "@startuml\nAlice -> Bob : ask\nBob -> Carol : forward\nreturn done\n@enduml\n";
    // The `return` goes with Carol; with nothing left to answer nothing else changes.
    let delete = delete_participant(src, "Carol").unwrap();
    assert_eq!(
        apply(src, &delete.edits),
        "@startuml\nAlice -> Bob : ask\n@enduml\n"
    );

    // An `activate` line of its own keeps the message before it open: without it the first
    // `return` would answer `ask`.
    let src = "@startuml\nAlice -> Bob ++ : ask\nBob -> Carol : forward\nactivate Dave\nreturn done\nreturn ok\n@enduml\n";
    let refused = delete_participant(src, "Dave").unwrap_err();
    assert_eq!(
        refused.message,
        "`Dave` cannot be deleted, as `return done` would answer another message: write it as an arrow in the source first"
    );
    let at = src.find("return done").unwrap() as u32;
    assert_eq!(refused.cause, Some(Cause::Return { at }));
    // Its count does not try the delete.
    let counted = participant_collateral(src, "Dave").unwrap();
    assert_eq!((counted.messages, counted.others), (0, 1));
}

#[test]
fn a_statement_is_found_by_where_it_starts_and_its_type() {
    let model = sequence::analyze(SHOP);
    let at = |text: &str| SHOP.find(text).unwrap() as u32;
    let r = |at: u32, kind: &str| StatementRef {
        at,
        kind: kind.into(),
    };

    let inner = statement(&model, &r(at("Bob ->> Events"), "message")).unwrap();
    assert_eq!(
        inner.range().slice(SHOP),
        "Bob ->> Events : Paid\n  activate Events"
    );
    assert_eq!(
        statement(&model, &r(at("alt paid"), "group"))
            .unwrap()
            .kind(),
        "group"
    );

    // The text there is another statement now, or none starts there.
    let wrong = statement(&model, &r(at("alt paid"), "message")).unwrap_err();
    assert_eq!(wrong.message, "the message is no longer there");
    assert!(statement(&model, &r(at("Bob ->> Events") + 1, "message")).is_err());
}

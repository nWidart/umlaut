//! wasm-bindgen surface for the web canvas. JSON in/out; all offsets are UTF-16 (see web/src/model.ts).

use std::collections::BTreeMap;

use umlaut_core::model::Utf16Map;
use umlaut_core::{DiagramKind, ElementKind, RelationKind, TextEdit};
use wasm_bindgen::prelude::*;

fn to_json<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_string(value).expect("model serializes")
}

fn edits_json(src: &str, edits: Vec<TextEdit>) -> String {
    let map = Utf16Map::new(src);
    to_json(
        &edits
            .into_iter()
            .map(|e| e.into_utf16(&map))
            .collect::<Vec<_>>(),
    )
}

/// A refused call, thrown in JavaScript as an `Error`. A refused command's carries what refused
/// it as its `cause` (see `umlaut_core::Cause`, offsets in UTF-16), or null.
pub struct Refusal(JsValue);

impl From<Refusal> for JsValue {
    fn from(r: Refusal) -> JsValue {
        r.0
    }
}

impl Refusal {
    fn new(message: &str) -> Self {
        Refusal(JsError::new(message).into())
    }
}

impl From<serde_json::Error> for Refusal {
    fn from(e: serde_json::Error) -> Self {
        Refusal::new(&e.to_string())
    }
}

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(js_name = Error)]
    type Thrown;
    #[wasm_bindgen(constructor, js_class = "Error")]
    fn new(message: &str, options: JsValue) -> Thrown;
    #[wasm_bindgen(js_namespace = JSON, js_name = parse)]
    fn parse_json(text: &str) -> JsValue;
}

/// The refusal of a command on `src`.
fn refused(src: &str, e: umlaut_core::EditError) -> Refusal {
    let cause = e.cause.map(|c| c.into_utf16(&Utf16Map::new(src)));
    let options = parse_json(&format!(r#"{{"cause":{}}}"#, to_json(&cause)));
    Refusal(Thrown::new(&e.message, options).into())
}

/// The result of a command on `src`, refused as `refused` says.
fn done<T>(src: &str, result: Result<T, umlaut_core::EditError>) -> Result<T, Refusal> {
    result.map_err(|e| refused(src, e))
}

fn kind(kind: &str) -> Result<RelationKind, Refusal> {
    kind.parse().map_err(|e: String| Refusal::new(&e))
}

fn element_kind(kind: &str) -> Result<ElementKind, Refusal> {
    kind.parse().map_err(|e: String| Refusal::new(&e))
}

fn edits(
    src: &str,
    result: Result<Vec<TextEdit>, umlaut_core::EditError>,
) -> Result<String, Refusal> {
    Ok(edits_json(src, done(src, result)?))
}

/// The model of `src`, tagged with its diagram type (`diagram`: `class` or `sequence`). A text
/// that does not decide its type is read as a class diagram, or as a sequence diagram when
/// `undecided_is_sequence`.
#[wasm_bindgen]
pub fn parse(src: &str, undecided_is_sequence: bool) -> String {
    to_json(&read(src, undecided_is_sequence).into_utf16(src))
}

/// `src` as Mermaid text, read as `parse` reads it.
#[wasm_bindgen]
pub fn to_mermaid(src: &str, undecided_is_sequence: bool) -> String {
    umlaut_core::to_mermaid(&read(src, undecided_is_sequence), src)
}

fn read(src: &str, undecided_is_sequence: bool) -> umlaut_core::Diagram {
    let undecided = if undecided_is_sequence {
        DiagramKind::Sequence
    } else {
        DiagramKind::Class
    };
    umlaut_core::read_as(src, undecided)
}

/// The diagram type `src` asks for: JSON `"class"` or `"sequence"`, `null` when its text does not
/// decide.
#[wasm_bindgen]
pub fn detect(src: &str) -> String {
    to_json(&umlaut_core::detect(src))
}

/// What changed from the diagram `before` describes to the one `after` describes (`Diff` in
/// web/src/model.ts). It holds no offsets: it addresses things by the models' ids and indexes.
#[wasm_bindgen]
pub fn diff(before: &str, after: &str) -> String {
    to_json(&umlaut_core::diff(before, after))
}

/// The edits that format `src`: two-space indentation by nesting, no trailing whitespace or
/// runs of blank lines (see `umlaut_core::format`).
#[wasm_bindgen]
pub fn format(src: &str) -> String {
    edits_json(src, umlaut_core::format(src))
}

/// `positions`: JSON object `{ "<element id>": [x, y] }`.
#[wasm_bindgen]
pub fn set_positions(src: &str, positions: &str) -> Result<String, Refusal> {
    let positions: BTreeMap<String, [f64; 2]> = serde_json::from_str(positions)?;
    Ok(edits_json(src, umlaut_core::set_positions(src, &positions)))
}

/// `rel`: JSON `{ at, from, to }`, `at` a UTF-16 offset where the relation's text starts.
fn relation_ref(src: &str, rel: &str) -> Result<umlaut_core::RelationRef, Refusal> {
    let mut r: umlaut_core::RelationRef = serde_json::from_str(rel)?;
    r.at = Utf16Map::new(src).byte(r.at);
    Ok(r)
}

#[wasm_bindgen]
pub fn set_relation_kind(src: &str, rel: &str, relation_kind: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::set_relation_kind(src, &relation_ref(src, rel)?, kind(relation_kind)?),
    )
}

#[wasm_bindgen]
pub fn add_relation(
    src: &str,
    from: &str,
    to: &str,
    relation_kind: &str,
) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::add_relation(src, from, to, kind(relation_kind)?),
    )
}

/// `package`: target package id, or empty for the diagram root.
#[wasm_bindgen]
pub fn move_element(src: &str, id: &str, package: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::move_element(src, id, Some(package).filter(|p| !p.is_empty())),
    )
}

#[wasm_bindgen]
pub fn rename_element(src: &str, id: &str, name: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::rename_element(src, id, name))
}

/// `package`: empty for the root. `x`/`y`: NaN to skip the layout line.
#[wasm_bindgen]
pub fn add_element(
    src: &str,
    package: &str,
    kind: &str,
    name: &str,
    x: f64,
    y: f64,
) -> Result<String, Refusal> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let package = Some(package).filter(|p| !p.is_empty());
    edits(
        src,
        umlaut_core::add_element(src, package, element_kind(kind)?, name, position),
    )
}

#[wasm_bindgen]
pub fn delete_element(src: &str, id: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::delete_element(src, id))
}

#[wasm_bindgen]
pub fn delete_relation(src: &str, rel: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::delete_relation(src, &relation_ref(src, rel)?),
    )
}

#[wasm_bindgen]
pub fn set_member(src: &str, id: &str, index: usize, text: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::set_member(src, id, index, text))
}

/// `after`: member index to insert after, or -1 for the end.
#[wasm_bindgen]
pub fn add_member(src: &str, id: &str, text: &str, after: i32) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::add_member(src, id, text, usize::try_from(after).ok()),
    )
}

#[wasm_bindgen]
pub fn set_element_kind(src: &str, id: &str, kind: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::set_element_kind(src, id, element_kind(kind)?),
    )
}

/// `generics`: text between `<` and `>`; empty removes them.
#[wasm_bindgen]
pub fn set_generics(src: &str, id: &str, generics: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::set_generics(src, id, generics))
}

/// `stereotypes`: JSON array of names.
#[wasm_bindgen]
pub fn set_stereotypes(src: &str, id: &str, stereotypes: &str) -> Result<String, Refusal> {
    let names: Vec<String> = serde_json::from_str(stereotypes)?;
    edits(src, umlaut_core::set_stereotypes(src, id, &names))
}

/// `members`: JSON array of member lines.
#[wasm_bindgen]
pub fn set_members(src: &str, id: &str, members: &str) -> Result<String, Refusal> {
    let members: Vec<String> = serde_json::from_str(members)?;
    edits(src, umlaut_core::set_members(src, id, &members))
}

/// Resolves each name of the JSON array `names` as written in `package` (empty = root).
/// Returns a JSON array of `{status: "found", id} | {status: "ambiguous", ids} | {status: "missing"}`.
#[wasm_bindgen]
pub fn lookup(src: &str, package: &str, names: &str) -> Result<String, Refusal> {
    let names: Vec<String> = serde_json::from_str(names)?;
    let model = umlaut_core::analyze(src);
    let package = Some(package).filter(|p| !p.is_empty());
    Ok(to_json(
        &names
            .iter()
            .map(|n| model.lookup(package, n))
            .collect::<Vec<_>>(),
    ))
}

/// Names to complete while the word at `from..to` (UTF-16 offsets) is typed: a JSON array of
/// `Completion` (web/src/model.ts), empty unless a reference goes there.
#[wasm_bindgen]
pub fn completions(src: &str, from: u32, to: u32) -> String {
    let map = Utf16Map::new(src);
    let byte = |o: u32| map.byte(o) as usize;
    to_json(&umlaut_core::completions(src, byte(from), byte(to)))
}

/// Type names referenced by a type-parameter list (JSON array).
#[wasm_bindgen]
pub fn generic_refs(generics: &str) -> String {
    to_json(&umlaut_core::generic_refs(generics))
}

/// Type names referenced by a member line, ignoring the class's type variables (JSON array).
#[wasm_bindgen]
pub fn member_refs(member: &str, generics: &str) -> String {
    to_json(&umlaut_core::member_refs(member, generics))
}

/// `extends` / `implements`: JSON arrays of element ids.
#[wasm_bindgen]
pub fn set_supertypes(
    src: &str,
    id: &str,
    extends: &str,
    implements: &str,
) -> Result<String, Refusal> {
    let extends: Vec<String> = serde_json::from_str(extends)?;
    let implements: Vec<String> = serde_json::from_str(implements)?;
    edits(
        src,
        umlaut_core::set_supertypes(src, id, &extends, &implements),
    )
}

/// `patch`: JSON `{from, to, kind, label, fromCard, toCard, direction}`.
#[wasm_bindgen]
pub fn update_relation(src: &str, rel: &str, patch: &str) -> Result<String, Refusal> {
    let patch: umlaut_core::RelationPatch = serde_json::from_str(patch)?;
    edits(
        src,
        umlaut_core::update_relation(src, &relation_ref(src, rel)?, &patch),
    )
}

/// The arrow a relation would be written with for `kind`, keeping its head side, length,
/// style and direction hint (what `set_relation_kind` would write).
#[wasm_bindgen]
pub fn rewrite_arrow(arrow: &str, relation_kind: &str) -> Result<String, Refusal> {
    umlaut_core::edit::rewrite_arrow(arrow, kind(relation_kind)?)
        .map_err(|e| Refusal::new(&e.message))
}

fn note_spec_arg(spec: &str) -> Result<umlaut_core::NoteSpec, Refusal> {
    Ok(serde_json::from_str(spec)?)
}

fn note_edit_json(
    src: &str,
    result: Result<umlaut_core::NoteEdit, umlaut_core::EditError>,
) -> Result<String, Refusal> {
    let r = done(src, result)?;
    Ok(id_edit_json(src, r.edits, &r.id))
}

/// `{ edits, id }`: an edit with the id of what it made or renamed.
fn id_edit_json(src: &str, edits: Vec<umlaut_core::TextEdit>, id: &str) -> String {
    format!(
        r#"{{"edits":{},"id":{}}}"#,
        edits_json(src, edits),
        to_json(&id)
    )
}

/// The note `id` as JSON `{ text, alias, attach: { target, side } | null, links }`.
#[wasm_bindgen]
pub fn note_spec(src: &str, id: &str) -> Result<String, Refusal> {
    Ok(to_json(&done(src, umlaut_core::note_spec(src, id))?))
}

/// `package`: empty for the root (ignored for attached notes). `spec`: JSON as `note_spec`
/// returns it. `x`/`y`: NaN to skip the layout line. Returns `{ edits, id }`.
#[wasm_bindgen]
pub fn add_note(src: &str, package: &str, spec: &str, x: f64, y: f64) -> Result<String, Refusal> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let package = Some(package).filter(|p| !p.is_empty());
    note_edit_json(
        src,
        umlaut_core::add_note(src, package, &note_spec_arg(spec)?, position),
    )
}

/// Rewrites note `id` to match `spec`. Returns `{ edits, id }` (the id changes with the alias).
#[wasm_bindgen]
pub fn update_note(src: &str, id: &str, spec: &str) -> Result<String, Refusal> {
    note_edit_json(
        src,
        umlaut_core::update_note(src, id, &note_spec_arg(spec)?),
    )
}

/// `parent`: empty for the root. `x`/`y`: NaN to skip the layout line.
#[wasm_bindgen]
pub fn add_package(src: &str, parent: &str, name: &str, x: f64, y: f64) -> Result<String, Refusal> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let parent = Some(parent).filter(|p| !p.is_empty());
    edits(src, umlaut_core::add_package(src, parent, name, position))
}

#[wasm_bindgen]
pub fn rename_package(src: &str, id: &str, name: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::rename_package(src, id, name))
}

/// `target`: package id, or empty for the diagram root.
#[wasm_bindgen]
pub fn move_package(src: &str, id: &str, target: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::move_package(src, id, Some(target).filter(|t| !t.is_empty())),
    )
}

#[wasm_bindgen]
pub fn delete_package(src: &str, id: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::delete_package(src, id))
}

/// `ids`: JSON array of element ids. `positions`: JSON `{ "<original id>": [x, y] }` placing
/// each copy. Returns `{ edits, ids }`, `ids` the copies' ids in the order of `ids`.
#[wasm_bindgen]
pub fn duplicate_elements(src: &str, ids: &str, positions: &str) -> Result<String, Refusal> {
    let ids: Vec<String> = serde_json::from_str(ids)?;
    let positions: BTreeMap<String, [f64; 2]> = serde_json::from_str(positions)?;
    let d = done(src, umlaut_core::duplicate_elements(src, &ids, &positions))?;
    Ok(format!(
        r#"{{"edits":{},"ids":{}}}"#,
        edits_json(src, d.edits),
        to_json(&d.ids)
    ))
}

fn participant_kind(kind: &str) -> Result<umlaut_core::ParticipantKind, Refusal> {
    kind.parse().map_err(|e: String| Refusal::new(&e))
}

fn participant_edit_json(
    src: &str,
    result: Result<umlaut_core::sequence::ParticipantEdit, umlaut_core::EditError>,
) -> Result<String, Refusal> {
    let r = done(src, result)?;
    Ok(id_edit_json(src, r.edits, &r.id))
}

/// Declares a participant of a sequence diagram right before participant `before` in the order,
/// else last. Returns `{ edits, id }`, `id` the name messages use for it.
#[wasm_bindgen]
pub fn add_participant(
    src: &str,
    kind: &str,
    name: &str,
    before: Option<String>,
) -> Result<String, Refusal> {
    let kind = participant_kind(kind)?;
    let added = umlaut_core::sequence::add_participant(src, kind, name, before.as_deref());
    participant_edit_json(src, added)
}

/// Returns `{ edits, id }`: the id changes unless the participant has an alias.
#[wasm_bindgen]
pub fn rename_participant(src: &str, id: &str, name: &str) -> Result<String, Refusal> {
    participant_edit_json(
        src,
        umlaut_core::sequence::rename_participant(src, id, name),
    )
}

/// `alias`: the name messages use; empty for the label alone. Returns `{ edits, id }`.
#[wasm_bindgen]
pub fn set_participant_alias(src: &str, id: &str, alias: &str) -> Result<String, Refusal> {
    participant_edit_json(
        src,
        umlaut_core::sequence::set_participant_alias(src, id, alias),
    )
}

#[wasm_bindgen]
pub fn set_participant_kind(src: &str, id: &str, kind: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::sequence::set_participant_kind(src, id, participant_kind(kind)?),
    )
}

/// `to`: the participant's place in the order afterwards, 0 the first.
#[wasm_bindgen]
pub fn move_participant(src: &str, id: &str, to: usize) -> Result<String, Refusal> {
    edits(src, umlaut_core::sequence::move_participant(src, id, to))
}

/// Returns `{ edits, removed: { messages, others } }`: what goes with the participant.
#[wasm_bindgen]
pub fn delete_participant(src: &str, id: &str) -> Result<String, Refusal> {
    let r = done(src, umlaut_core::sequence::delete_participant(src, id))?;
    Ok(format!(
        r#"{{"edits":{},"removed":{}}}"#,
        edits_json(src, r.edits),
        to_json(&r.removed)
    ))
}

/// Returns `{ messages, others }`: what deleting the participant would take with it, counted
/// without trying the delete.
#[wasm_bindgen]
pub fn participant_collateral(src: &str, id: &str) -> Result<String, Refusal> {
    let removed = umlaut_core::sequence::participant_collateral(src, id);
    Ok(to_json(&done(src, removed)?))
}

/// Declares a participant that only messages name, where the order stays.
#[wasm_bindgen]
pub fn declare_participant(src: &str, id: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::sequence::declare_participant(src, id))
}

/// `color`: a name or a hex code, with or without `#`; empty removes it.
#[wasm_bindgen]
pub fn set_participant_color(src: &str, id: &str, color: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::sequence::set_participant_color(src, id, color),
    )
}

/// `stereotypes`: JSON array of names.
#[wasm_bindgen]
pub fn set_participant_stereotypes(
    src: &str,
    id: &str,
    stereotypes: &str,
) -> Result<String, Refusal> {
    let names: Vec<String> = serde_json::from_str(stereotypes)?;
    edits(
        src,
        umlaut_core::sequence::set_participant_stereotypes(src, id, &names),
    )
}

/// `order`: the whole number after `order`; empty removes it.
#[wasm_bindgen]
pub fn set_participant_order(src: &str, id: &str, order: &str) -> Result<String, Refusal> {
    edits(
        src,
        umlaut_core::sequence::set_participant_order(src, id, order),
    )
}

/// Removes the `order` of the participants `ids` (JSON array), keeping every participant's place.
#[wasm_bindgen]
pub fn remove_participant_orders(src: &str, ids: &str) -> Result<String, Refusal> {
    let ids: Vec<String> = serde_json::from_str(ids)?;
    edits(
        src,
        umlaut_core::sequence::remove_participant_orders(src, &ids),
    )
}

/// `r`: JSON `{ at, kind }`, `at` a UTF-16 offset where the statement's text starts.
fn statement_ref(src: &str, r: &str) -> Result<umlaut_core::StatementRef, Refusal> {
    let mut r: umlaut_core::StatementRef = serde_json::from_str(r)?;
    r.at = Utf16Map::new(src).byte(r.at);
    Ok(r)
}

/// `{ edits, at }`: an edit of a statement with the UTF-16 offset where the statement starts in
/// the edited text.
fn item_edit_json(
    src: &str,
    result: Result<umlaut_core::sequence::ItemEdit, umlaut_core::EditError>,
) -> Result<String, Refusal> {
    let r = done(src, result)?;
    let at = Utf16Map::new(&umlaut_core::apply(src, &r.edits)).offset(r.at);
    Ok(format!(
        r#"{{"edits":{},"at":{at}}}"#,
        edits_json(src, r.edits)
    ))
}

/// `slot`: JSON `{ before: ref }`, `{ endOf: ref, section }` or `{ end: true }`, `ref` as in
/// `statement_ref`.
fn slot_arg(src: &str, slot: &str) -> Result<umlaut_core::sequence::Slot, Refusal> {
    use umlaut_core::sequence::Slot;
    let mut slot: Slot = serde_json::from_str(slot)?;
    if let Slot::Before { before: r } | Slot::EndOf { end_of: r, .. } = &mut slot {
        r.at = Utf16Map::new(src).byte(r.at);
    }
    Ok(slot)
}

/// Writes a statement into a gap `slot` (as in `slot_arg`) of a sequence diagram's body. `spec`:
/// JSON `{ type: 'message', from, to, head, dashed, label, activate?, deactivate? }`,
/// `{ type: 'divider', label }`, `{ type: 'delay', label }`,
/// `{ type: 'note', placement, over, shape, text, color }` or `{ type: 'group', kind, label }`.
/// Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn add_item(src: &str, slot: &str, spec: &str) -> Result<String, Refusal> {
    let slot = slot_arg(src, slot)?;
    let spec: umlaut_core::sequence::ItemSpec = serde_json::from_str(spec)?;
    item_edit_json(src, umlaut_core::sequence::add_item(src, &slot, &spec))
}

/// Makes message `message` say `spec`, rewriting only what differs. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn update_message(src: &str, message: &str, spec: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, message)?;
    let spec: umlaut_core::sequence::MessageSpec = serde_json::from_str(spec)?;
    item_edit_json(src, umlaut_core::sequence::update_message(src, &r, &spec))
}

/// Writes the reply to message `message` right below it, with `label` (none: no label).
/// Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn add_reply(src: &str, message: &str, label: Option<String>) -> Result<String, Refusal> {
    let r = statement_ref(src, message)?;
    let reply = umlaut_core::sequence::add_reply(src, &r, label.as_deref());
    item_edit_json(src, reply)
}

/// Numbers a sequence diagram's messages with a plain `autonumber` (`on`), or removes it.
#[wasm_bindgen]
pub fn set_autonumber(src: &str, on: bool) -> Result<String, Refusal> {
    edits(src, umlaut_core::sequence::set_autonumber(src, on))
}

/// Gives a sequence diagram the one-line title `title` (blank: none).
#[wasm_bindgen]
pub fn set_title(src: &str, title: &str) -> Result<String, Refusal> {
    edits(src, umlaut_core::sequence::set_title(src, title))
}

/// Writes a note on message `message` (`spec`: JSON `{ placement: 'left' | 'right', over: [],
/// shape, text, color }`) after the lines of its block. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn add_message_note(src: &str, message: &str, spec: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, message)?;
    let spec: umlaut_core::sequence::NoteSpec = serde_json::from_str(spec)?;
    item_edit_json(src, umlaut_core::sequence::add_message_note(src, &r, &spec))
}

/// Makes note `note` say `spec` (as in `add_message_note`), rewriting only what differs.
/// Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn update_sequence_note(src: &str, note: &str, spec: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, note)?;
    let spec: umlaut_core::sequence::NoteSpec = serde_json::from_str(spec)?;
    item_edit_json(src, umlaut_core::sequence::update_note(src, &r, &spec))
}

/// Deletes the blocks from `first` to `last` (side by side in one section) with all between them,
/// and with the lines that depend on them; or a note on a message, both `first` and `last`.
#[wasm_bindgen]
pub fn delete_blocks(src: &str, first: &str, last: &str) -> Result<String, Refusal> {
    let (first, last) = (statement_ref(src, first)?, statement_ref(src, last)?);
    edits(
        src,
        umlaut_core::sequence::delete_blocks(src, &first, &last),
    )
}

/// Gives message, divider or delay `item` the label `label` (blank: none), or note `item` the
/// text `label`. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn set_item_label(src: &str, item: &str, label: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, item)?;
    item_edit_json(src, umlaut_core::sequence::set_item_label(src, &r, label))
}

/// Moves the blocks from `first` to `last` (side by side in one section; the same for one block)
/// into gap `slot` (as in `slot_arg`) of a sequence diagram's body. Returns `{ edits, moved }`:
/// `moved` pairs where each moved statement starts in the text and in the edited text (UTF-16).
#[wasm_bindgen]
pub fn move_blocks(src: &str, first: &str, last: &str, slot: &str) -> Result<String, Refusal> {
    let slot = slot_arg(src, slot)?;
    let (first, last) = (statement_ref(src, first)?, statement_ref(src, last)?);
    let r = done(
        src,
        umlaut_core::sequence::move_blocks(src, &first, &last, &slot),
    )?;
    let text = umlaut_core::apply(src, &r.edits);
    let (before, after) = (Utf16Map::new(src), Utf16Map::new(&text));
    let moved: Vec<_> = r
        .moved
        .iter()
        .map(|&(a, b)| [before.offset(a), after.offset(b)])
        .collect();
    Ok(format!(
        r#"{{"edits":{},"moved":{}}}"#,
        edits_json(src, r.edits),
        to_json(&moved)
    ))
}

/// `kind`: a group's keyword (`alt`, `loop`...).
fn group_kind(kind: &str) -> Result<umlaut_core::sequence::GroupKind, Refusal> {
    kind.parse().map_err(|e: String| Refusal::new(&e))
}

/// Wraps the blocks from `first` to `last` (side by side in one section) in a group of `kind`
/// labelled `label` (blank: none). Returns `{ edits, at }`, `at` where the group starts.
#[wasm_bindgen]
pub fn wrap_blocks(
    src: &str,
    first: &str,
    last: &str,
    kind: &str,
    label: &str,
) -> Result<String, Refusal> {
    let (first, last) = (statement_ref(src, first)?, statement_ref(src, last)?);
    let r = umlaut_core::sequence::wrap_blocks(src, &first, &last, group_kind(kind)?, Some(label));
    item_edit_json(src, r)
}

/// Unwraps group `group`: its head, `else` and `end` lines go, what it holds stays.
#[wasm_bindgen]
pub fn unwrap_group(src: &str, group: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, group)?;
    edits(src, umlaut_core::sequence::unwrap_group(src, &r))
}

/// Makes group `group` one of `kind`. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn set_group_kind(src: &str, group: &str, kind: &str) -> Result<String, Refusal> {
    let r = statement_ref(src, group)?;
    item_edit_json(
        src,
        umlaut_core::sequence::set_group_kind(src, &r, group_kind(kind)?),
    )
}

/// Labels section `section` of group `group` (0: its head, then one per `else`; blank: none).
/// Returns `{ edits, at }`, `at` where the group starts.
#[wasm_bindgen]
pub fn set_section_label(
    src: &str,
    group: &str,
    section: usize,
    label: &str,
) -> Result<String, Refusal> {
    let r = statement_ref(src, group)?;
    item_edit_json(
        src,
        umlaut_core::sequence::set_section_label(src, &r, section, label),
    )
}

/// Writes an `else` labelled `label` (blank: none) into gap `slot` (as in `slot_arg`) of a group.
/// Returns `{ edits, at }`, `at` where the `else` starts.
#[wasm_bindgen]
pub fn add_else(src: &str, slot: &str, label: &str) -> Result<String, Refusal> {
    let slot = slot_arg(src, slot)?;
    item_edit_json(
        src,
        umlaut_core::sequence::add_else(src, &slot, Some(label)),
    )
}

/// Removes the `else` opening section `section` (from 1) of group `group`. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn remove_else(src: &str, group: &str, section: usize) -> Result<String, Refusal> {
    let r = statement_ref(src, group)?;
    item_edit_json(src, umlaut_core::sequence::remove_else(src, &r, section))
}

/// Deletes section `section` (from 1) of group `group`: its `else` line and every line up to the
/// next `else` or the `end`. Returns `{ edits, at }`, `at` where the group starts.
#[wasm_bindgen]
pub fn delete_else(src: &str, group: &str, section: usize) -> Result<String, Refusal> {
    let r = statement_ref(src, group)?;
    item_edit_json(src, umlaut_core::sequence::delete_else(src, &r, section))
}

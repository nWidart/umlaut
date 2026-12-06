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

fn kind(kind: &str) -> Result<RelationKind, JsError> {
    kind.parse().map_err(|e: String| JsError::new(&e))
}

fn element_kind(kind: &str) -> Result<ElementKind, JsError> {
    kind.parse().map_err(|e: String| JsError::new(&e))
}

fn edits(
    src: &str,
    result: Result<Vec<TextEdit>, umlaut_core::EditError>,
) -> Result<String, JsError> {
    Ok(edits_json(src, result?))
}

/// The model of `src`, tagged with its diagram type (`diagram`: `class` or `sequence`). A text
/// that does not decide its type is read as a class diagram, or as a sequence diagram when
/// `undecided_is_sequence`.
#[wasm_bindgen]
pub fn parse(src: &str, undecided_is_sequence: bool) -> String {
    let undecided = if undecided_is_sequence {
        DiagramKind::Sequence
    } else {
        DiagramKind::Class
    };
    to_json(&umlaut_core::read_as(src, undecided).into_utf16(src))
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

/// `positions`: JSON object `{ "<element id>": [x, y] }`.
#[wasm_bindgen]
pub fn set_positions(src: &str, positions: &str) -> Result<String, JsError> {
    let positions: BTreeMap<String, [f64; 2]> = serde_json::from_str(positions)?;
    Ok(edits_json(src, umlaut_core::set_positions(src, &positions)))
}

/// `rel`: JSON `{ at, from, to }`, `at` a UTF-16 offset where the relation's text starts.
fn relation_ref(src: &str, rel: &str) -> Result<umlaut_core::RelationRef, JsError> {
    let mut r: umlaut_core::RelationRef = serde_json::from_str(rel)?;
    r.at = Utf16Map::new(src).byte(r.at);
    Ok(r)
}

#[wasm_bindgen]
pub fn set_relation_kind(src: &str, rel: &str, relation_kind: &str) -> Result<String, JsError> {
    let edits =
        umlaut_core::set_relation_kind(src, &relation_ref(src, rel)?, kind(relation_kind)?)?;
    Ok(edits_json(src, edits))
}

#[wasm_bindgen]
pub fn add_relation(
    src: &str,
    from: &str,
    to: &str,
    relation_kind: &str,
) -> Result<String, JsError> {
    let edits = umlaut_core::add_relation(src, from, to, kind(relation_kind)?)?;
    Ok(edits_json(src, edits))
}

/// `package`: target package id, or empty for the diagram root.
#[wasm_bindgen]
pub fn move_element(src: &str, id: &str, package: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::move_element(src, id, Some(package).filter(|p| !p.is_empty())),
    )
}

#[wasm_bindgen]
pub fn rename_element(src: &str, id: &str, name: &str) -> Result<String, JsError> {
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
) -> Result<String, JsError> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let package = Some(package).filter(|p| !p.is_empty());
    edits(
        src,
        umlaut_core::add_element(src, package, element_kind(kind)?, name, position),
    )
}

#[wasm_bindgen]
pub fn delete_element(src: &str, id: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::delete_element(src, id))
}

#[wasm_bindgen]
pub fn delete_relation(src: &str, rel: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::delete_relation(src, &relation_ref(src, rel)?),
    )
}

#[wasm_bindgen]
pub fn set_member(src: &str, id: &str, index: usize, text: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::set_member(src, id, index, text))
}

/// `after`: member index to insert after, or -1 for the end.
#[wasm_bindgen]
pub fn add_member(src: &str, id: &str, text: &str, after: i32) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::add_member(src, id, text, usize::try_from(after).ok()),
    )
}

#[wasm_bindgen]
pub fn set_element_kind(src: &str, id: &str, kind: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::set_element_kind(src, id, element_kind(kind)?),
    )
}

/// `generics`: text between `<` and `>`; empty removes them.
#[wasm_bindgen]
pub fn set_generics(src: &str, id: &str, generics: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::set_generics(src, id, generics))
}

/// `stereotypes`: JSON array of names.
#[wasm_bindgen]
pub fn set_stereotypes(src: &str, id: &str, stereotypes: &str) -> Result<String, JsError> {
    let names: Vec<String> = serde_json::from_str(stereotypes)?;
    edits(src, umlaut_core::set_stereotypes(src, id, &names))
}

/// `members`: JSON array of member lines.
#[wasm_bindgen]
pub fn set_members(src: &str, id: &str, members: &str) -> Result<String, JsError> {
    let members: Vec<String> = serde_json::from_str(members)?;
    edits(src, umlaut_core::set_members(src, id, &members))
}

/// Resolves each name of the JSON array `names` as written in `package` (empty = root).
/// Returns a JSON array of `{status: "found", id} | {status: "ambiguous", ids} | {status: "missing"}`.
#[wasm_bindgen]
pub fn lookup(src: &str, package: &str, names: &str) -> Result<String, JsError> {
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
) -> Result<String, JsError> {
    let extends: Vec<String> = serde_json::from_str(extends)?;
    let implements: Vec<String> = serde_json::from_str(implements)?;
    edits(
        src,
        umlaut_core::set_supertypes(src, id, &extends, &implements),
    )
}

/// `patch`: JSON `{from, to, kind, label, fromCard, toCard, direction}`.
#[wasm_bindgen]
pub fn update_relation(src: &str, rel: &str, patch: &str) -> Result<String, JsError> {
    let patch: umlaut_core::RelationPatch = serde_json::from_str(patch)?;
    edits(
        src,
        umlaut_core::update_relation(src, &relation_ref(src, rel)?, &patch),
    )
}

/// The arrow a relation would be written with for `kind`, keeping its head side, length,
/// style and direction hint (what `set_relation_kind` would write).
#[wasm_bindgen]
pub fn rewrite_arrow(arrow: &str, relation_kind: &str) -> Result<String, JsError> {
    Ok(umlaut_core::edit::rewrite_arrow(
        arrow,
        kind(relation_kind)?,
    )?)
}

fn note_spec_arg(spec: &str) -> Result<umlaut_core::NoteSpec, JsError> {
    Ok(serde_json::from_str(spec)?)
}

fn note_edit_json(
    src: &str,
    result: Result<umlaut_core::NoteEdit, umlaut_core::EditError>,
) -> Result<String, JsError> {
    let r = result?;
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
pub fn note_spec(src: &str, id: &str) -> Result<String, JsError> {
    Ok(to_json(&umlaut_core::note_spec(src, id)?))
}

/// `package`: empty for the root (ignored for attached notes). `spec`: JSON as `note_spec`
/// returns it. `x`/`y`: NaN to skip the layout line. Returns `{ edits, id }`.
#[wasm_bindgen]
pub fn add_note(src: &str, package: &str, spec: &str, x: f64, y: f64) -> Result<String, JsError> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let package = Some(package).filter(|p| !p.is_empty());
    note_edit_json(
        src,
        umlaut_core::add_note(src, package, &note_spec_arg(spec)?, position),
    )
}

/// Rewrites note `id` to match `spec`. Returns `{ edits, id }` (the id changes with the alias).
#[wasm_bindgen]
pub fn update_note(src: &str, id: &str, spec: &str) -> Result<String, JsError> {
    note_edit_json(
        src,
        umlaut_core::update_note(src, id, &note_spec_arg(spec)?),
    )
}

/// `parent`: empty for the root. `x`/`y`: NaN to skip the layout line.
#[wasm_bindgen]
pub fn add_package(src: &str, parent: &str, name: &str, x: f64, y: f64) -> Result<String, JsError> {
    let position = (!x.is_nan() && !y.is_nan()).then_some([x, y]);
    let parent = Some(parent).filter(|p| !p.is_empty());
    edits(src, umlaut_core::add_package(src, parent, name, position))
}

#[wasm_bindgen]
pub fn rename_package(src: &str, id: &str, name: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::rename_package(src, id, name))
}

/// `target`: package id, or empty for the diagram root.
#[wasm_bindgen]
pub fn move_package(src: &str, id: &str, target: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::move_package(src, id, Some(target).filter(|t| !t.is_empty())),
    )
}

#[wasm_bindgen]
pub fn delete_package(src: &str, id: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::delete_package(src, id))
}

/// `ids`: JSON array of element ids. `positions`: JSON `{ "<original id>": [x, y] }` placing
/// each copy. Returns `{ edits, ids }`, `ids` the copies' ids in the order of `ids`.
#[wasm_bindgen]
pub fn duplicate_elements(src: &str, ids: &str, positions: &str) -> Result<String, JsError> {
    let ids: Vec<String> = serde_json::from_str(ids)?;
    let positions: BTreeMap<String, [f64; 2]> = serde_json::from_str(positions)?;
    let d = umlaut_core::duplicate_elements(src, &ids, &positions)?;
    Ok(format!(
        r#"{{"edits":{},"ids":{}}}"#,
        edits_json(src, d.edits),
        to_json(&d.ids)
    ))
}

fn participant_kind(kind: &str) -> Result<umlaut_core::ParticipantKind, JsError> {
    kind.parse().map_err(|e: String| JsError::new(&e))
}

fn participant_edit_json(
    src: &str,
    result: Result<umlaut_core::sequence::ParticipantEdit, umlaut_core::EditError>,
) -> Result<String, JsError> {
    let r = result?;
    Ok(id_edit_json(src, r.edits, &r.id))
}

/// Declares a participant of a sequence diagram, last in the order. Returns `{ edits, id }`,
/// `id` the name messages use for it.
#[wasm_bindgen]
pub fn add_participant(src: &str, kind: &str, name: &str) -> Result<String, JsError> {
    participant_edit_json(
        src,
        umlaut_core::sequence::add_participant(src, participant_kind(kind)?, name),
    )
}

/// Returns `{ edits, id }`: the id changes unless the participant has an alias.
#[wasm_bindgen]
pub fn rename_participant(src: &str, id: &str, name: &str) -> Result<String, JsError> {
    participant_edit_json(
        src,
        umlaut_core::sequence::rename_participant(src, id, name),
    )
}

/// `alias`: the name messages use; empty for the label alone. Returns `{ edits, id }`.
#[wasm_bindgen]
pub fn set_participant_alias(src: &str, id: &str, alias: &str) -> Result<String, JsError> {
    participant_edit_json(
        src,
        umlaut_core::sequence::set_participant_alias(src, id, alias),
    )
}

#[wasm_bindgen]
pub fn set_participant_kind(src: &str, id: &str, kind: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::sequence::set_participant_kind(src, id, participant_kind(kind)?),
    )
}

/// `to`: the participant's place in the order afterwards, 0 the first.
#[wasm_bindgen]
pub fn move_participant(src: &str, id: &str, to: usize) -> Result<String, JsError> {
    edits(src, umlaut_core::sequence::move_participant(src, id, to))
}

/// Returns `{ edits, removed: { messages, others } }`: what goes with the participant.
#[wasm_bindgen]
pub fn delete_participant(src: &str, id: &str) -> Result<String, JsError> {
    let r = umlaut_core::sequence::delete_participant(src, id)?;
    Ok(format!(
        r#"{{"edits":{},"removed":{}}}"#,
        edits_json(src, r.edits),
        to_json(&r.removed)
    ))
}

/// Declares a participant that only messages name, where the order stays.
#[wasm_bindgen]
pub fn declare_participant(src: &str, id: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::sequence::declare_participant(src, id))
}

/// `color`: a name or a hex code, with or without `#`; empty removes it.
#[wasm_bindgen]
pub fn set_participant_color(src: &str, id: &str, color: &str) -> Result<String, JsError> {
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
) -> Result<String, JsError> {
    let names: Vec<String> = serde_json::from_str(stereotypes)?;
    edits(
        src,
        umlaut_core::sequence::set_participant_stereotypes(src, id, &names),
    )
}

/// `order`: the whole number after `order`; empty removes it.
#[wasm_bindgen]
pub fn set_participant_order(src: &str, id: &str, order: &str) -> Result<String, JsError> {
    edits(
        src,
        umlaut_core::sequence::set_participant_order(src, id, order),
    )
}

/// Removes every `order`, keeping the participants' places.
#[wasm_bindgen]
pub fn remove_participant_orders(src: &str) -> Result<String, JsError> {
    edits(src, umlaut_core::sequence::remove_participant_orders(src))
}

/// `r`: JSON `{ at, kind }`, `at` a UTF-16 offset where the statement's text starts.
fn statement_ref(src: &str, r: &str) -> Result<umlaut_core::StatementRef, JsError> {
    let mut r: umlaut_core::StatementRef = serde_json::from_str(r)?;
    r.at = Utf16Map::new(src).byte(r.at);
    Ok(r)
}

/// `{ edits, at }`: an edit of a message with the UTF-16 offset where the message starts in the
/// edited text.
fn message_edit_json(
    src: &str,
    result: Result<umlaut_core::sequence::MessageEdit, umlaut_core::EditError>,
) -> Result<String, JsError> {
    let r = result?;
    let at = Utf16Map::new(&umlaut_core::apply(src, &r.edits)).offset(r.at);
    Ok(format!(
        r#"{{"edits":{},"at":{at}}}"#,
        edits_json(src, r.edits)
    ))
}

fn message_spec(spec: &str) -> Result<umlaut_core::sequence::MessageSpec, JsError> {
    Ok(serde_json::from_str(spec)?)
}

/// Writes a message into a gap of a sequence diagram's body. `slot`: JSON `{ before: ref }`,
/// `{ endOf: ref, section }` or `{ end: true }`, `ref` as `{ at, kind }`. `spec`: JSON
/// `{ from, to, head, dashed, label }`. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn add_message(src: &str, slot: &str, spec: &str) -> Result<String, JsError> {
    use umlaut_core::sequence::Slot;
    let mut slot: Slot = serde_json::from_str(slot)?;
    if let Slot::Before { before: r } | Slot::EndOf { end_of: r, .. } = &mut slot {
        r.at = Utf16Map::new(src).byte(r.at);
    }
    message_edit_json(
        src,
        umlaut_core::sequence::add_message(src, &slot, &message_spec(spec)?),
    )
}

/// Makes message `message` say `spec`, rewriting only what differs. Returns `{ edits, at }`.
#[wasm_bindgen]
pub fn update_message(src: &str, message: &str, spec: &str) -> Result<String, JsError> {
    let r = statement_ref(src, message)?;
    message_edit_json(
        src,
        umlaut_core::sequence::update_message(src, &r, &message_spec(spec)?),
    )
}

/// Deletes message `message` with the lines that depend on it.
#[wasm_bindgen]
pub fn delete_message(src: &str, message: &str) -> Result<String, JsError> {
    let r = statement_ref(src, message)?;
    edits(src, umlaut_core::sequence::delete_message(src, &r))
}

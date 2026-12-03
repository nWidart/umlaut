//! wasm-bindgen surface for the web canvas. JSON in/out; all offsets are UTF-16 (see web/src/model.ts).

use std::collections::BTreeMap;

use umlaut_core::model::Utf16Map;
use umlaut_core::{ElementKind, RelationKind, TextEdit};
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

#[wasm_bindgen]
pub fn parse(src: &str) -> String {
    to_json(&umlaut_core::analyze(src).into_utf16(src))
}

/// `positions`: JSON object `{ "<element id>": [x, y] }`.
#[wasm_bindgen]
pub fn set_positions(src: &str, positions: &str) -> Result<String, JsError> {
    let positions: BTreeMap<String, [f64; 2]> = serde_json::from_str(positions)?;
    Ok(edits_json(src, umlaut_core::set_positions(src, &positions)))
}

#[wasm_bindgen]
pub fn set_relation_kind(src: &str, index: usize, relation_kind: &str) -> Result<String, JsError> {
    let edits = umlaut_core::set_relation_kind(src, index, kind(relation_kind)?)?;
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
pub fn delete_relation(src: &str, index: usize) -> Result<String, JsError> {
    edits(src, umlaut_core::delete_relation(src, index))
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

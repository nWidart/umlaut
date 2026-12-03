//! wasm-bindgen surface for the web canvas. JSON in/out; all offsets are UTF-16 (see web/src/model.ts).

use std::collections::BTreeMap;

use umlaut_core::model::Utf16Map;
use umlaut_core::{RelationKind, TextEdit};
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

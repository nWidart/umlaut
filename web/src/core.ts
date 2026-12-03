// Thin typed wrapper over the wasm core. The generated package lives in ./wasm (built by scripts/build-wasm.sh).
import init, * as wasm from './wasm/umlaut_wasm.js';
import type { Model, RelationKind, TextEdit } from './model';

let ready: Promise<unknown> | null = null;
export function loadCore(): Promise<unknown> {
  ready ??= init();
  return ready;
}

export const parse = (text: string): Model => JSON.parse(wasm.parse(text));

export const setPositions = (text: string, positions: Record<string, [number, number]>): TextEdit[] =>
  JSON.parse(wasm.set_positions(text, JSON.stringify(positions)));

export const setRelationKind = (text: string, index: number, kind: RelationKind): TextEdit[] =>
  JSON.parse(wasm.set_relation_kind(text, index, kind));

export const addRelation = (text: string, from: string, to: string, kind: RelationKind): TextEdit[] =>
  JSON.parse(wasm.add_relation(text, from, to, kind));

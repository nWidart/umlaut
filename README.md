# umlaut

Interactive editor for PlantUML class diagrams. The `.puml` text stays the source of truth:
every canvas gesture becomes a minimal text edit computed by a Rust core (compiled to wasm),
so comments, formatting and ordering survive.

## Layout

```
crates/umlaut-core   lossless parser (rowan CST), semantic model + name resolution, edits
crates/umlaut-wasm   wasm-bindgen bindings (JSON in/out, UTF-16 offsets)
web/               Vite + React + xyflow canvas, elkjs auto-layout, CodeMirror source pane
fixtures/          sample diagrams, also used by the conformance tests
scripts/           build-wasm.sh
```

The JSON contract between core and canvas is `web/src/model.ts`.

## Run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd web && npm install && npm run dev     # builds wasm first (predev)
```

## Test

```sh
cargo test
```

`tests/oracle.rs` is a differential test against the reference PlantUML jar: it renders each
fixture (and edited fixtures) to SVG and compares PlantUML's `data-qualified-name` entities and
`data-entity-1/2` links with our model. It needs Java and the jar (it skips if either is missing):

```sh
mkdir -p .tools && curl -L -o .tools/plantuml.jar \
  https://github.com/plantuml/plantuml/releases/download/v1.2026.10/plantuml-1.2026.10.jar
```

Inspect the tree and model of any file:

```sh
CST=1 cargo run -p umlaut-core --example dump -- fixtures/library.puml
```

## Layout positions

Box positions are stored as comments at the end of the diagram, one line per element, keyed by
fully qualified name. PlantUML ignores them:

```
' @pos org.example.library.lending.entity.Book 120 40
@enduml
```

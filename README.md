<p align="center"><img src=".github/assets/banner.png" alt="umlaut: draw PlantUML class diagrams on a canvas" width="100%"></p>

[![CI](https://github.com/nWidart/umlaut/actions/workflows/ci.yml/badge.svg)](https://github.com/nWidart/umlaut/actions/workflows/ci.yml)

Interactive editor for PlantUML class diagrams. The `.puml` text stays the source of truth: every
canvas gesture becomes a minimal, undoable text edit computed by a Rust core (compiled to wasm),
so comments, formatting and ordering survive.

- **Canvas editing**: add, connect, rename and move classes, notes and packages; ⌘K finds any action.
- **Library**: saved diagrams with folders, search, stars and live previews.
- **Desktop app** (Tauri) that edits `.puml` files on disk, or the same app in a browser.
- **Java import**: `umlaut import` generates a class diagram from source code.

## Run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd web && npm install && npm run dev        # builds the wasm core first
```

Desktop app (also needs the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)):

```sh
cd web && npm install && cd ../desktop && npm install
npm run dev                                 # or: npx tauri dev -- -- path/to/diagram.puml
npm run build                               # bundle in desktop/src-tauri/target/release/bundle
```

On the desktop the library is a folder (`~/Documents/umlaut` by default) whose subfolders and
`.puml` files are the library's folders and diagrams, so it works with git or a sync folder.
In the browser it lives in IndexedDB.

## Generate a diagram from Java

```sh
cargo run -p umlaut-cli -- import path/to/project -o project.puml
```

Declares every type per package with its members, and draws `extends`, `implements` and field
associations between scanned types. Test sources are skipped unless `--tests` is passed.

## How it works

```
crates/umlaut-core   lossless parser (rowan CST), semantic model, name resolution, edits
crates/umlaut-wasm   wasm-bindgen bindings (JSON in/out, UTF-16 offsets)
crates/umlaut-cli    `umlaut import`: class diagrams from Java sources
web/                 React + xyflow canvas, elkjs auto-layout, CodeMirror source pane
desktop/             Tauri 2 app wrapping web/
fixtures/            sample diagrams, also used by the conformance tests
```

The JSON contract between core and canvas is `web/src/model.ts`. Box positions are kept as
comments that PlantUML ignores, one per element: `' @pos org.example.Book 120 40`.

## Test

```sh
cargo test                                  # core: parser, model, edits, PlantUML oracle
cd web && npm run test:e2e                  # Playwright tests of the whole app
cd desktop/src-tauri && cargo test          # desktop file handling
```

The oracle test compares our model with the reference PlantUML jar's output. It needs Java and
the jar, and skips otherwise:

```sh
mkdir -p .tools && curl -L -o .tools/plantuml.jar \
  https://github.com/plantuml/plantuml/releases/download/v1.2026.10/plantuml-1.2026.10.jar
```

Browser tests use the installed Google Chrome (or `PW_CHANNEL=chromium` after
`npx playwright install chromium`) and port 5299 (override with `PORT`).

## Contributing

[CI](.github/workflows/ci.yml) runs formatting, clippy, all tests and the web typecheck. Run the
same before pushing:

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo test
```

## License

MIT, see [LICENSE](LICENSE). elkjs, used for auto-layout, is EPL-2.0.

# umlaut

[![CI](https://github.com/nWidart/umlaut/actions/workflows/ci.yml/badge.svg)](https://github.com/nWidart/umlaut/actions/workflows/ci.yml)

Interactive editor for PlantUML class diagrams. The `.puml` text stays the source of truth:
every canvas gesture becomes a minimal text edit computed by a Rust core (compiled to wasm),
so comments, formatting and ordering survive.

## Layout

```
crates/umlaut-core   lossless parser (rowan CST), semantic model + name resolution, edits
crates/umlaut-wasm   wasm-bindgen bindings (JSON in/out, UTF-16 offsets)
crates/umlaut-cli    `umlaut` command: class diagrams generated from source code (Java)
web/               Vite + React + xyflow canvas, elkjs auto-layout, CodeMirror source pane
desktop/           Tauri 2 desktop app: the web app in a native window, editing files on disk
fixtures/          sample diagrams, also used by the conformance tests
scripts/           build-wasm.sh
```

The JSON contract between core and canvas is `web/src/model.ts`. Relations are addressed by where their
text starts plus their two ends (`RelationRef`), never by their position in the model; the web
app keeps a stable key per relation by mapping that anchor through every change to the text
(`web/src/relationIds.ts`).

## Run

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd web && npm install && npm run dev     # builds wasm first (predev)
```

## Desktop app

The desktop app (`desktop/`) shows the same web app in a native window and edits `.puml` files
on disk. Prerequisites: everything above, plus the
[Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/) (on macOS, the Xcode
command line tools; on Linux, WebKitGTK and friends).

```sh
cd web && npm install && cd ../desktop && npm install
npm run dev                            # tauri dev: starts the web dev server, opens the app
npx tauri dev -- -- path/to/diagram.puml # with a file
npm run build                          # release bundle in desktop/src-tauri/target/release/bundle
npx tauri build --debug --bundles app  # quicker debug .app (macOS)
```

The Tauri crate is its own Cargo workspace, so the root `cargo test` stays free of Tauri and its
system libraries. Its tests (file handling, recent files, the file watcher) run with
`cd desktop/src-tauri && cargo test`.

| Do | How |
| --- | --- |
| New / open / save / save as | ⌘N / ⌘O / ⌘S / ⇧⌘S (File menu), recent files under File → Open Recent |
| Open a file from the OS | Pass it on the command line, or use Open With / double-click once the app is installed |

Saving writes exactly the editor's text (keeping the file's CRLF line endings, if it had them).
The window title shows the file name, with a dot while there are unsaved changes; closing,
quitting with ⌘Q, opening another file or New asks first. When another program changes the open
file, the app reloads it as an undoable edit, or asks first if there are unsaved changes.

## Library

The app starts on the library: every saved diagram, with folders, search (names and diagram text),
stars, sorting and a grid of live previews. ⇧⌘L (File → Library) or the Library button returns to it.

- Desktop: the library is a folder on disk, `~/Documents/umlaut` unless you choose another one.
  Its subfolders are the library's folders and its `.puml` files are the diagrams, so it works
  with git or a sync folder. Deleting moves to the system Trash. Stars and the chosen folder are
  kept in `library.json` in the app's config folder.
- Browser: the library is kept in IndexedDB, private to that browser, and edits save themselves.
  The address names the open diagram (`#/edit/<path>`), so reloading and the back button work.

`web/src/host.ts` picks the desktop behaviour (`web/src/tauriHost.ts`) only inside the app.

## Test

```sh
cargo test                      # core: parser, model, edits, PlantUML oracle
cd web && npm run test:e2e      # browser tests of the whole app (Playwright)
```

The browser tests start the dev server themselves (building the wasm core first) and use the
installed Google Chrome. Without Chrome, run `npx playwright install chromium` once and use
`PW_CHANNEL=chromium npm run test:e2e`. Every test fails on any uncaught error or console error
in the page, so a crash hidden behind an error message still fails. They use port 5299; set
`PORT` to use another one (for example when another checkout's dev server holds it). `npx playwright test --ui`
opens the interactive runner.

`tests/oracle.rs` is a differential test against the reference PlantUML jar: it renders each
fixture (and edited fixtures) to SVG and compares PlantUML's `data-qualified-name` entities and
`data-entity-1/2` links with our model. It needs Java and the jar (it skips if either is missing,
unless `UMLAUT_REQUIRE_ORACLE` is set, as in CI):

```sh
mkdir -p .tools && curl -L -o .tools/plantuml.jar \
  https://github.com/plantuml/plantuml/releases/download/v1.2026.10/plantuml-1.2026.10.jar
```

Inspect the tree and model of any file, or try a refactor from the command line:

```sh
CST=1 cargo run -p umlaut-core --example dump -- fixtures/library.puml
cargo run -p umlaut-core --example refactor -- fixtures/library.puml rename org.example.library.lending.service.BookService AdviceService
```

## Generate a diagram from code

`umlaut import` scans a project's Java sources (tree-sitter) and writes one class diagram:

```sh
cargo run -p umlaut-cli -- import path/to/project -o project.puml
cargo install --path crates/umlaut-cli    # then: umlaut import path/to/project
```

It declares every class, interface, enum, record and annotation in a block per package, with
fields, constructors and methods (visibility, `{static}`, `{abstract}`). Nested types are named
`Outer$Inner`. Relations are drawn only between scanned types: `extends`, `implements`, and a
labelled association for every instance field whose type mentions another scanned type
(`List<Order>` included). Names resolve the way javac resolves them (nested types, imports, same
package, on-demand imports, qualified names); JDK and library types are left out. Test sources
(`src/test`) are skipped unless `--tests` is passed, and so are build output directories
(`target`, `build`, `out`, `bin` next to a `src`), hidden directories and symbolic links.

The result is read back through the core before it is written; a mismatch is reported as a
warning. Open the file in the editor to lay it out and refine it.

## Editing on the canvas

Every gesture becomes a minimal, undoable text edit; the source pane shows the result live.

| Do | How |
| --- | --- |
| Add a class | Double-click empty canvas (inside a package frame to add it there) |
| Edit a class | Double-click it, or select it and press Enter |
| Change a class kind quickly | Click its kind badge (C, I, A, E…) |
| Connect | Drag from a dot on a class to another class; the new relation is selected |
| Change a relation type | Click it and pick from the toolbar, or press 1–8 |
| Add a note | Right-click empty canvas → New note (floating), or right-click a class → Add note… (attached) |
| Edit a note | Double-click it, select it and press Enter, or press Enter on its attachment link |
| Move into a package | Drag the class onto the package frame (it highlights), or right-click → Move to |
| Add a package | Right-click empty canvas (or a package tab) → New package, or + Package |
| Wrap classes in a package | Select them (⌘-click or shift-drag), right-click → Wrap in new package, or + Package |
| Select a package | Click its tab; in a dotted tab (`a.b.c`) each segment is its own package |
| Rename or move a package | Double-click its tab (or select it and press Enter): name and parent |
| Move a package | Drag its tab; onto another package's frame to move it inside (it highlights), or right-click → Move to |
| Delete an empty package | Select it and press ⌫ |
| Delete | Select and press ⌫ |
| Undo / redo | ⌘Z / ⇧⌘Z (the editor history) |
| Show / hide source | ⌘\\, drag the splitter, or double-click it |
| Find and run any action | ⌘K (Ctrl+K): type a few letters, ↵ runs; actions on the selected class or relation are listed when one is selected |

The class editor holds kind, name, package, type parameters, stereotypes and members. Every
change is checked by running the edit through the core (a name clash, for example, is reported
before saving), and the resulting PlantUML is previewed. Types mentioned in type parameters and
members are looked up the way PlantUML resolves names; a missing one can be created on save with
the kind and package you pick. Saving is a single undo step.

The package editor holds the package's name and parent. Renaming rewrites the name wherever it is
written: package statements (one level of a dotted `package "a.b.c"` included), qualified names
such as `a.b.c.Foo`, and layout lines. Moving cuts the statements that create the package and
pastes them at the top of the new parent, keeping only the part of a dotted name from the package
down. A package that holds nothing is drawn as an empty frame, placed by its own layout line.

Right-click a class, relation, package tab or empty space for every action with its shortcut, or
press ⌘K to search them all. Menus, shortcuts and the palette share one action registry
(`web/src/actions.ts`), so a new action added there shows up in all three with the same label and
shortcut.

## Layout positions

Box positions are stored as comments at the end of the diagram, one line per element (or empty
package), keyed by fully qualified name. PlantUML ignores them:

```
' @pos org.example.library.lending.entity.Book 120 40
@enduml
```

## Contributing

Pull requests run [CI](.github/workflows/ci.yml): `cargo fmt --check`,
`cargo clippy --workspace --all-targets -- -D warnings`, `cargo test` (with the PlantUML oracle
required), the web typecheck and browser tests, and the desktop crate's `cargo fmt --check` and
`cargo test`. Run the same locally before pushing, as described under [Test](#test) and
[Desktop app](#desktop-app):

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo test
```

## License

MIT, see [LICENSE](LICENSE). elkjs, used for auto-layout, is EPL-2.0.

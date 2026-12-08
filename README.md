<p align="center"><img src=".github/assets/banner.png" alt="umlaut: draw PlantUML class diagrams on a canvas" width="100%"></p>

[![CI](https://github.com/nWidart/umlaut/actions/workflows/ci.yml/badge.svg)](https://github.com/nWidart/umlaut/actions/workflows/ci.yml)

Interactive editor for PlantUML class diagrams. The `.puml` text stays the source of truth: every
canvas gesture becomes a minimal, undoable text edit computed by a Rust core (compiled to wasm),
so comments, formatting and ordering survive.

- **Canvas editing**: add, connect, rename and move classes, notes and packages; ⌘K finds any action.
- **Sequence diagrams**: a text that is one (PlantUML decides by the text, and so does umlaut) is
  drawn on its own canvas, in step with the source. Its participants are edited there: added from
  the dock or the `+` between two boxes, renamed on their box, dragged to another place, given another kind, a colour, a
  stereotype or an `order`, deleted with what only they take part in. Their boxes are one tab
  stop: the arrow keys go between them and down into the rows, Enter renames, Alt with an arrow
  moves, the menu key opens the menu, M drafts a message from there. Messages are drawn there
  too: drag from the dot on a lifeline to another lifeline (to its own for a message to self, past
  the last one for a new participant), type the label over the arrow, and change the arrow, its
  ends and its label from the bar over the selected message, its handles or the inspector. Any
  row (a message with its notes, a group, a note...) moves to another gap, in or out of groups, by
  a drag up or down or with `Alt+↑/↓`; `M` drafts a message below the selection, aimed with
  `Tab` and `Alt+←/→` and written by `Enter`, which drafts the next one. `X` and `Shift+X` start
  a bar on a message's receiver and end its sender's (`++` and `--`, or the `activate` lines the
  text already has), `R` writes the reply below a message, and the diagram's inspector turns
  `autonumber` on and off. `N` writes a note beside a message or over a participant and `G` wraps
  rows in a group (with `else` sections), each edited in place, from its menu or the inspector.
  An empty text has no type, so the library keeps one beside each diagram (never in the file):
  the type it was created as, then the one its text last made. Undoing the first participant of
  a new sequence diagram leaves an empty sequence diagram. An empty file with no such record (an
  import, or a file opened from outside the desktop library) offers the first class or
  participant, and that choice decides.
- **Library**: saved diagrams with folders, search, stars and live previews.
- **Desktop app** (Tauri) that edits `.puml` files on disk, or the same app in a browser.
- **Java import**: `umlaut import` generates a class diagram from source code.

## Install

From the [latest release](https://github.com/nWidart/umlaut/releases/latest):

- **Desktop app**: `.dmg` (macOS), `-setup.exe` or `.msi` (Windows, not code-signed yet, so
  SmartScreen asks first), `.AppImage`, `.deb` or `.rpm` (Linux). It updates itself.
- **Browser**: https://nwidart.github.io/umlaut/
- **CLI**: `brew install nwidart/tap/umlaut`, or
  `curl -LsSf https://github.com/nWidart/umlaut/releases/latest/download/umlaut-cli-installer.sh | sh`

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

A diagram's released versions are kept beside it, in a hidden `.umlaut/` folder in its own folder
(`.umlaut/<file name>/`: an `index.json` and one `.puml` per version), for library diagrams and
files opened from anywhere alike. Whether to commit that folder or ignore it is your choice; umlaut
does not touch `.gitignore`.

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
fixtures/            test diagrams; fixtures/demos holds the examples a new browser library starts with
```

The JSON contract between core and canvas is `web/src/model.ts`: a class model or a sequence
model, as `umlaut_core::detect` reads the text. Box positions are kept as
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

Browser tests run headless (`--headed` to watch) in Playwright's bundled Chromium (run
`npx playwright install chromium` once; `PW_CHANNEL=chrome` uses Google Chrome), with two workers,
on port 5299 (override with `PORT`). They test a production build served by `vite preview`,
reusing a server already on the port; `PW_DEV=1` tests the dev server instead.

## Contributing

[CI](.github/workflows/ci.yml) runs formatting, clippy, all tests and the web typecheck. Run the
same before pushing:

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm ci && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo test
```

## Releasing

One `v<version>` tag releases the desktop app, the CLI and the web app:

1. Set the version in `Cargo.toml` (`[workspace.package]`) and `desktop/src-tauri/Cargo.toml`,
   and run `cargo check` in both workspaces to update the lock files.
2. Add a `## <version>` section to `CHANGELOG.md`; it becomes the release notes.
3. Commit, then `git tag v0.2.0 && git push origin v0.2.0`.

`release.yml` is generated by [dist](https://github.com/axodotdev/cargo-dist) from
`dist-workspace.toml`: CLI archives, installers and the Homebrew formula (`nWidart/homebrew-tap`).
Its custom jobs `desktop-bundles.yml` and `desktop-updater-manifest.yml` add the desktop bundles
and `latest.json`, which the app's updater reads from the latest release. `pages.yml` deploys the
web app. A suffixed tag (`v0.2.0-rc.1`) makes a prerelease, which the updater skips. After
`dist generate`, change the custom jobs' `uses: $/.github/…` back to `./.github/…` (a dist 0.34 bug).

Secrets: `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sign updates (the
public key is in `tauri.conf.json`; losing the private key strands installed apps).
`HOMEBREW_TAP_TOKEN` pushes the formula. `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`,
`APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` sign and notarize the
macOS app; without them it is signed ad hoc and Gatekeeper asks before opening it.

## License

MIT, see [LICENSE](LICENSE). elkjs, used for auto-layout, is EPL-2.0.

# Agent rules

Rules for coding agents working in this repo. The README covers setup, architecture, tests and
releasing; read it first.

## Worktrees

- Do every change in its own git worktree on its own branch. Never edit, commit or switch
  branches in the main checkout; other agents and the user work there.
- Create the worktree next to the repo, named after the branch, from an up-to-date `main`:

  ```sh
  git fetch origin
  git worktree add -b <branch> ../umlaut-<branch> origin/main
  ```

- Branch names are short and kebab-case, describing the change (`library`, `text-input`).
- A new worktree has no `node_modules`, no `target` and no generated `web/src/wasm`. Run
  `npm install` in `web/` (and `desktop/` for desktop work) before building or testing, and
  `npm run wasm` in `web/` before `npm run typecheck`, which needs the generated bindings. The
  first cargo build is cold; that is expected.
- Pick a free `PORT` for browser tests in a worktree (`PORT=5311 npm run test:e2e`). Locally
  Playwright reuses any server already on the port, so the default 5299 can silently test another
  checkout's code.
- Stay inside your worktree. Do not touch other worktrees or branches you did not create.
- After the branch merges, remove the worktree and the branch:
  `git worktree remove ../umlaut-<branch> && git branch -d <branch>`.

## Changes

- Keep a branch to one change. Unrelated fixes go in their own branch.
- The `.puml` text is the source of truth. Canvas features must produce minimal text edits through
  `umlaut-core`; never rewrite or reformat the whole file. Comments, formatting and ordering must
  survive.
- The JSON contract between core and canvas is `web/src/model.ts`. Change it together with the
  Rust side in `crates/umlaut-wasm` and `crates/umlaut-core`, in the same branch.
- Never edit generated files: `web/src/wasm/` (from `scripts/build-wasm.sh`) and
  `.github/workflows/release.yml` (from `dist generate`; see the README).
- `desktop/src-tauri` is a separate Cargo workspace. Run cargo commands there for desktop code.
- Pin exact versions when adding npm dependencies, as `package.json` does. Add a dependency only
  when the platform or an existing one cannot do the job.
- Add or update tests with each behavior change: Rust unit tests for core logic, fixtures in
  `fixtures/` for parser cases, Playwright tests in `web/e2e/` for user-facing behavior.

## Tests

- While iterating, run single specs (`npx playwright test e2e/canvas.spec.ts:118`), not the whole
  suite; run the suite once before committing. Tests run headless; do not pass `--headed`.
- Extend the test that already owns a behavior instead of adding a sibling in another spec.
  Search `web/e2e` for the same input or control first.
- Every assertion must be able to fail: no checks on fixture text the test never changes, no
  `void x` or `let _ = …` to silence unused imports.
- A test's title states only what its assertions check.
- One declaration per flow; loop over variants (kinds, buttons) inside it.
- Advisory: over 400 net new test lines in a PR, offset them by consolidating tests elsewhere or
  explain why in the PR body.

## Before committing

Run the checks CI runs, for the parts you touched:

```sh
cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test
cd web && npm run typecheck && npm run test:e2e
cd desktop/src-tauri && cargo fmt --check && cargo test
```

Report any check you could not run (for example, the PlantUML oracle test skips without Java and
`.tools/plantuml.jar`).

## Commits and pull requests

- Commit messages: `Area: what changed`, one sentence, sentence case, no trailing period
  (`Core: address relations by text anchor and ends, not by index`). Areas in use: `Core`, `Web`,
  `Desktop`, `CLI`, `CI`, `Tests`, `Library`, `README`, `Release`.
- Commit or push only when asked. Never push to `main`; open a pull request from the branch.
- Cut a release when asked, following "Releasing" in the README: bump the versions and
  `CHANGELOG.md` on a branch, merge its pull request once CI passes, then tag the merge commit on
  `main` and push the tag. A `v*` tag publishes to every channel, so push one only for a requested
  release, and never move or delete a pushed tag.
- Add user-facing changes to `CHANGELOG.md` only when preparing a release.

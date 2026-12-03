# Changelog

The release workflow uses the section for a release as its GitHub Release notes.

## 0.2.0

- Library imports PlantUML files with an Import button or by dropping them on the library.
- Large diagrams stay responsive: edges are rerouted only when the layout changes, and slow
  routing runs in a background worker.

## 0.1.0

First release.

- Desktop app for macOS, Windows and Linux: edit `.puml` class diagrams on a canvas while the
  text stays the source of truth, with a library of saved diagrams, and updates from GitHub
  Releases.
- Web app at https://nwidart.github.io/umlaut/, with its library kept in the browser.
- `umlaut import`: generates a class diagram from a project's Java sources.
- Refreshed interface with light and dark themes: modern class cards, a creation dock with
  single-key shortcuts, a viewport pill, a grouped command palette, and package frames tinted by
  nesting depth.
- Source editor highlights PlantUML, dims layout comments and shows diagnostics inline.
- An empty canvas offers quick create buttons, and the edge toolbar previews each relation kind.
- Library has starter templates and new example diagrams.
- `extends` and `implements` names resolve the way PlantUML resolves them.

## 0.1.0-rc.1

Release candidate for 0.1.0, to test the release pipeline.

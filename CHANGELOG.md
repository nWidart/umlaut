# Changelog

The release workflow uses the section for a release as its GitHub Release notes.

## 0.5.0

- Export opens a dialog with each format's settings and a live preview, and adds Mermaid as a
  source format for class and sequence diagrams.
- Source editor: completes element and participant names, indents with Tab (two spaces, or the
  whole selection), and formats the code from a Format button, the palette or Alt+Shift+F.
- Sequence diagrams: a title above the participants, messages, notes and groups offered in the
  dock, multi-row selection that Delete and right-click act on, and comments that move and delete
  with their statement.
- Sequence diagrams open at 80% zoom or more, wrap long message labels, and keep the selection,
  zoom controls and message bar in view at any width.
- The editor toolbar fits any width, moving what does not fit into a More menu.
- Many sequence editing fixes: else sections, deletes, keyboard shortcuts and selection through
  refits and source edits.

## 0.4.0

- Sequence diagrams: pick "Sequence" in the New diagram dialog, or open any `.puml` whose
  statements are sequence messages. Add, rename, reorder and delete participants, draw messages by
  dragging between lifelines, and change a message's arrow, direction and label in place.
- Sequence rows: insert messages, dividers, delays, notes and groups (`alt`, `opt`, `loop` and
  more, with `else` branches) from the gutter's + or the keyboard, move rows and participants with
  the keyboard, and pan and zoom the canvas.
- Activations, replies and autonumbering from the message bar, which stays inside the visible
  canvas.
- Edits the canvas cannot make explain why in a toast.
- Versions: release, restore, duplicate and delete versions of a diagram, compare any two on the
  canvas from a timeline, and see what each one changed on class and sequence diagrams.
- Menus, dialogs, tooltips with shortcuts, form fields and toasts are rebuilt for consistent
  keyboard and focus behavior.

## 0.3.2

- Hovering a relation highlights it and names it in a tooltip.
- Member visibility is picked from a dropdown in the inspector, and the member field no longer shows
  the visibility marker.

## 0.3.1

- Large diagrams are laid out package by package, and long member lists are capped until the class
  is selected.
- Zoomed out, package tabs that would overlap class names or outer package tabs are hidden.

## 0.3.0

- Docked inspector edits the selected class, relation or note in place of the edit dialogs. Long
  members wrap in growing fields, and the inspector resizes by drag or keyboard and remembers its
  width.
- Classes are created without a dialog and named on the canvas. Copy, paste, duplicate and select
  all work on the selection, and classes can be dragged out of their package.
- Dropping a connection on empty canvas creates a connected element, with a preview of the
  relation's marker.
- Export the diagram, the selection or a package as SVG, PNG or PlantUML, copy it as PNG, pick the
  PNG size or embed fonts. Rename the diagram from the toolbar, and save with ⌘S in the browser.
- Focus mode shows the elements up to two relations away. Large diagrams get a remembered minimap
  and name-only cards when zoomed out.
- Keyboard: arrow keys move elements as one undo step per burst, Alt+arrows move between elements
  and L steps through relations. The command palette finds elements and connects the selected
  class.
- Narrow windows show the source and the canvas as tabs.
- Notes link with a plain `..`, and linking an attached or anonymous note is refused with a reason.
- Library search shows what matched and opens the diagram at it, templates show previews, and the
  library is restored on return.
- Deleting a class's only member removes its empty body.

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

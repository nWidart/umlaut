//! The open file: where it lives, what we last read from or wrote to disk, and whether the editor
//! has unsaved changes. Comparing the disk with what we last saw tells an external change from the
//! echo of our own save, whatever order or number of watch events the OS delivers.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::library::DiagramKind;

#[derive(Debug, Default)]
pub struct Document {
    path: Option<PathBuf>,
    /// Exact bytes we last read from or wrote to `path`.
    disk: Option<String>,
    /// The file uses CRLF line endings. The editor works with LF only, so text is converted on the
    /// way in and back on the way out, and saving does not rewrite every line ending.
    crlf: bool,
    /// Set by the web app, which compares its text with the saved text.
    pub dirty: bool,
}

/// A file as handed to the web app.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Loaded {
    pub path: PathBuf,
    pub name: String,
    pub text: String,
    /// The type kept for a library diagram (see [`crate::library::Library::diagram`]).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diagram: Option<DiagramKind>,
}

impl Document {
    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    pub fn name(&self) -> String {
        self.path
            .as_deref()
            .map_or_else(|| "Untitled".to_owned(), display_name)
    }

    /// Window title: file name, a dot while there are unsaved changes, and the app name.
    pub fn title(&self) -> String {
        let mark = if self.dirty { "• " } else { "" };
        format!("{mark}{} — umlaut", self.name())
    }

    /// Reads `path` and makes it the open document.
    pub fn open(&mut self, path: &Path) -> io::Result<Loaded> {
        let raw = fs::read_to_string(path)?;
        let (text, crlf) = to_editor(&raw);
        *self = Document {
            path: Some(path.to_owned()),
            disk: Some(raw),
            crlf,
            dirty: false,
        };
        Ok(self.loaded(text))
    }

    /// Writes the editor's `text` to `path` (the open file, or a new one for "Save As") and makes it
    /// the open document. Only line endings are converted, back to the file's own.
    pub fn save(&mut self, path: &Path, text: &str) -> io::Result<Loaded> {
        let crlf = self.crlf && self.path.as_deref() == Some(path);
        let raw = to_disk(text, crlf);
        fs::write(path, &raw)?;
        let dirty = self.dirty;
        *self = Document {
            path: Some(path.to_owned()),
            disk: Some(raw),
            crlf,
            dirty,
        };
        Ok(self.loaded(text.to_owned()))
    }

    /// The open file was renamed to `path`. Its content is the same, so unsaved changes and line
    /// endings stay as they are.
    pub fn moved(&mut self, path: &Path) {
        self.path = Some(path.to_owned());
    }

    /// A fresh, unsaved document.
    pub fn close(&mut self) {
        *self = Document::default();
    }

    /// Called when the file may have changed on disk. Returns its new text (for the editor) only
    /// when it differs from what we last read or wrote, so our own saves are ignored. An unreadable
    /// file (deleted, or half way through another program's atomic save) is not a change: a later
    /// event brings the new content.
    pub fn disk_changed(&mut self) -> Option<String> {
        let raw = fs::read_to_string(self.path.as_deref()?).ok()?;
        if self.disk.as_deref() == Some(raw.as_str()) {
            return None;
        }
        let (text, crlf) = to_editor(&raw);
        self.crlf = crlf;
        self.disk = Some(raw);
        Some(text)
    }

    fn loaded(&self, text: String) -> Loaded {
        Loaded {
            path: self.path.clone().unwrap_or_default(),
            name: self.name(),
            text,
            diagram: None,
        }
    }
}

pub fn display_name(path: &Path) -> String {
    path.file_name().map_or_else(
        || path.display().to_string(),
        |n| n.to_string_lossy().into_owned(),
    )
}

/// Editor text (LF) and whether the file uses CRLF, judged by its first line ending.
pub fn to_editor(raw: &str) -> (String, bool) {
    match raw.find('\n') {
        Some(i) if i > 0 && raw.as_bytes()[i - 1] == b'\r' => (raw.replace("\r\n", "\n"), true),
        _ => (raw.to_owned(), false),
    }
}

fn to_disk(text: &str, crlf: bool) -> String {
    if crlf {
        text.replace('\n', "\r\n")
    } else {
        text.to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SOURCE: &str = "@startuml\n' keep me\nclass A\n@enduml\n";

    #[test]
    fn title_shows_name_and_unsaved_changes() {
        let mut doc = Document::default();
        assert_eq!(doc.title(), "Untitled — umlaut");
        doc.dirty = true;
        assert_eq!(doc.title(), "• Untitled — umlaut");

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("model.puml");
        fs::write(&path, SOURCE).unwrap();
        doc.open(&path).unwrap();
        assert_eq!(doc.title(), "model.puml — umlaut");
    }

    #[test]
    fn save_writes_the_text_exactly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        let mut doc = Document::default();
        let loaded = doc.save(&path, SOURCE).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), SOURCE);
        assert_eq!(
            loaded,
            Loaded {
                path: path.clone(),
                name: "a.puml".into(),
                text: SOURCE.into(),
                diagram: None,
            }
        );
        assert_eq!(doc.path(), Some(path.as_path()));
    }

    #[test]
    fn own_saves_are_not_external_changes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        fs::write(&path, SOURCE).unwrap();
        let mut doc = Document::default();
        doc.open(&path).unwrap();
        assert_eq!(doc.disk_changed(), None, "nothing changed since opening");

        doc.save(&path, "@startuml\nclass B\n@enduml\n").unwrap();
        assert_eq!(doc.disk_changed(), None, "the echo of our own save");
        assert_eq!(
            doc.disk_changed(),
            None,
            "repeated events for the same save"
        );

        fs::write(&path, "@startuml\nclass C\n@enduml\n").unwrap();
        assert_eq!(
            doc.disk_changed().as_deref(),
            Some("@startuml\nclass C\n@enduml\n")
        );
        assert_eq!(doc.disk_changed(), None, "reported once");
    }

    #[test]
    fn a_missing_file_is_not_a_change() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        fs::write(&path, SOURCE).unwrap();
        let mut doc = Document::default();
        doc.open(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert_eq!(doc.disk_changed(), None);
        fs::write(&path, SOURCE).unwrap();
        assert_eq!(doc.disk_changed(), None, "recreated with the same content");
    }

    #[test]
    fn crlf_files_keep_their_line_endings() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("win.puml");
        fs::write(&path, "@startuml\r\nclass A\r\n@enduml\r\n").unwrap();
        let mut doc = Document::default();
        assert_eq!(
            doc.open(&path).unwrap().text,
            "@startuml\nclass A\n@enduml\n"
        );

        doc.save(&path, "@startuml\nclass B\n@enduml\n").unwrap();
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "@startuml\r\nclass B\r\n@enduml\r\n"
        );
        assert_eq!(doc.disk_changed(), None);

        // Save As to another file writes what the editor shows.
        let other = dir.path().join("unix.puml");
        doc.save(&other, "@startuml\n@enduml\n").unwrap();
        assert_eq!(fs::read_to_string(&other).unwrap(), "@startuml\n@enduml\n");
    }

    #[test]
    fn a_moved_file_keeps_its_changes_and_disk_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        fs::write(&path, SOURCE).unwrap();
        let mut doc = Document::default();
        doc.open(&path).unwrap();
        doc.dirty = true;
        let renamed = dir.path().join("b.puml");
        fs::rename(&path, &renamed).unwrap();
        doc.moved(&renamed);
        assert_eq!(doc.path(), Some(renamed.as_path()));
        assert_eq!(doc.title(), "• b.puml — umlaut");
        assert_eq!(doc.disk_changed(), None, "same content under the new name");
    }

    #[test]
    fn closing_forgets_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        let mut doc = Document::default();
        doc.save(&path, SOURCE).unwrap();
        doc.close();
        assert_eq!(doc.path(), None);
        fs::write(&path, "changed").unwrap();
        assert_eq!(doc.disk_changed(), None);
    }
}

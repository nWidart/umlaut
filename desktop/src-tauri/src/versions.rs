//! Versions of a diagram: snapshots of its text released by the user, kept beside the diagram in a
//! hidden folder of its own folder, `.umlaut/<file name>/`. There `index.json` lists the versions
//! (oldest first) and each version's text is a plain `<id>.puml`, a copy of the file as released.
//! The folder is created by the first release and removed with the last version.
//!
//! Every function takes the diagram's file. A version's text never changes once released; its tag,
//! label and notes can.

use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::document::to_editor;
use crate::json_file;

/// The hidden folder, in a diagram's folder, that holds the versions of its diagrams.
pub const FOLDER: &str = ".umlaut";
const INDEX: &str = "index.json";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    /// Digits only: it names the version's file.
    pub id: String,
    pub tag: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Milliseconds since the Unix epoch.
    pub created_at: f64,
}

/// What the user gives a version: a tag, and optionally a label and notes.
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Details {
    pub tag: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
}

/// What the library shows of a diagram's versions.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Summary {
    pub count: usize,
    /// Tag of the newest version.
    pub latest: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Index {
    versions: Vec<Version>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, message.into())
}

/// The folder holding the versions of the diagram `file`.
pub fn folder_of(file: &Path) -> PathBuf {
    let name = file.file_name().unwrap_or_default();
    file.with_file_name(FOLDER).join(name)
}

/// The index in `dir`; an empty one when there is none yet. An index that cannot be read is an
/// error, so that no change is written over it.
fn load(dir: &Path) -> io::Result<Index> {
    match fs::read(dir.join(INDEX)) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| invalid("The list of this diagram's versions cannot be read.")),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(Index::default()),
        Err(e) => Err(e),
    }
}

/// Versions of `file`, oldest first; none when it has none or their list cannot be read.
pub fn list(file: &Path) -> Vec<Version> {
    load(&folder_of(file)).map_or_else(|_| Vec::new(), |i| i.versions)
}

/// The library's summary of `file`'s versions, when it has any.
pub fn summary(file: &Path) -> Option<Summary> {
    let versions = list(file);
    Some(Summary {
        count: versions.len(),
        latest: versions.last()?.tag.clone(),
    })
}

fn version_file(dir: &Path, id: &str) -> io::Result<PathBuf> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid("No such version."));
    }
    Ok(dir.join(format!("{id}.puml")))
}

/// The text of a version, with LF line endings as the editor wants.
pub fn read(file: &Path, id: &str) -> io::Result<String> {
    let path = version_file(&folder_of(file), id)?;
    let raw = fs::read_to_string(path).map_err(|e| match e.kind() {
        ErrorKind::NotFound => invalid("That version no longer exists."),
        _ => e,
    })?;
    Ok(to_editor(&raw).0)
}

/// Trimmed details; an empty label or notes is none. Rejects an empty tag or one another version
/// (but `except`) has.
fn checked(details: Details, versions: &[Version], except: Option<&str>) -> io::Result<Details> {
    let tag = details.tag.trim().to_owned();
    if tag.is_empty() {
        return Err(invalid("Enter a tag."));
    }
    if versions
        .iter()
        .any(|v| Some(v.id.as_str()) != except && v.tag.eq_ignore_ascii_case(&tag))
    {
        return Err(invalid(format!("A version tagged {tag} already exists.")));
    }
    let optional = |s: Option<String>| s.map(|s| s.trim().to_owned()).filter(|s| !s.is_empty());
    Ok(Details {
        tag,
        label: optional(details.label),
        notes: optional(details.notes),
    })
}

fn now() -> f64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

/// Releases a version of `file`: a copy of the file as it is on disk now.
pub fn release(file: &Path, details: Details) -> io::Result<Version> {
    let text = fs::read(file)?;
    let dir = folder_of(file);
    let mut index = load(&dir)?;
    let details = checked(details, &index.versions, None)?;
    let created_at = now();
    // The time names the version; a later one in the same millisecond takes the next number.
    let mut n = created_at as u64;
    while index.versions.iter().any(|v| v.id == n.to_string()) {
        n += 1;
    }
    let version = Version {
        id: n.to_string(),
        tag: details.tag,
        label: details.label,
        notes: details.notes,
        created_at,
    };
    fs::create_dir_all(&dir)?;
    // The text first: the index never lists a version without one.
    fs::write(version_file(&dir, &version.id)?, text)?;
    index.versions.push(version.clone());
    json_file::save(&dir.join(INDEX), &index)?;
    Ok(version)
}

/// Changes a version's tag, label and notes.
pub fn update(file: &Path, id: &str, details: Details) -> io::Result<Version> {
    let dir = folder_of(file);
    let mut index = load(&dir)?;
    let details = checked(details, &index.versions, Some(id))?;
    let version = index
        .versions
        .iter_mut()
        .find(|v| v.id == id)
        .ok_or_else(|| invalid("That version no longer exists."))?;
    version.tag = details.tag;
    version.label = details.label;
    version.notes = details.notes;
    let version = version.clone();
    json_file::save(&dir.join(INDEX), &index)?;
    Ok(version)
}

/// Deletes a version. With the last one goes the diagram's version folder, and `.umlaut` when
/// nothing else is in it.
pub fn delete(file: &Path, id: &str) -> io::Result<()> {
    let dir = folder_of(file);
    let text = version_file(&dir, id)?;
    let mut index = load(&dir)?;
    index.versions.retain(|v| v.id != id);
    if index.versions.is_empty() {
        fs::remove_dir_all(&dir)?;
        remove_if_empty(dir.parent());
        return Ok(());
    }
    // The index first: it never lists a version without its text.
    json_file::save(&dir.join(INDEX), &index)?;
    match fs::remove_file(text) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

/// Removes `dir` if it is an empty folder.
fn remove_if_empty(dir: Option<&Path>) {
    if let Some(dir) = dir {
        let _ = fs::remove_dir(dir); // fails, as it should, when not empty
    }
}

/// Moves the diagram `from` to `to` with `move_file`, and its versions with it. Checks first that
/// the versions can go there; if they then cannot, the diagram is moved back, so neither the
/// diagram nor its versions are lost.
pub fn move_diagram(
    from: &Path,
    to: &Path,
    move_file: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    let src = folder_of(from);
    if !src.is_dir() {
        return move_file();
    }
    let dst = folder_of(to);
    // Case-only renames on case-insensitive disks see the source as the target.
    let same = src
        .to_string_lossy()
        .eq_ignore_ascii_case(&dst.to_string_lossy());
    if !same && fs::symlink_metadata(&dst).is_ok() {
        return Err(invalid(format!(
            "Versions of a diagram named {} are already kept there.",
            to.file_name().unwrap_or_default().to_string_lossy()
        )));
    }
    let parent = dst.parent().expect("a version folder is in .umlaut");
    let made = !parent.exists();
    fs::create_dir_all(parent)?;
    let undo_parent = || {
        if made {
            remove_if_empty(Some(parent));
        }
    };
    if let Err(e) = move_file() {
        undo_parent();
        return Err(e);
    }
    if let Err(e) = fs::rename(&src, &dst) {
        let _ = fs::rename(to, from);
        undo_parent();
        return Err(io::Error::new(
            e.kind(),
            format!("Could not move the diagram's versions: {e}"),
        ));
    }
    remove_if_empty(src.parent());
    Ok(())
}

/// `path` and, when it is a diagram with versions, their folder: what deleting it deletes.
pub fn with_versions(path: &Path) -> Vec<PathBuf> {
    let versions = folder_of(path);
    let mut paths = vec![path.to_owned()];
    if path.is_file() && versions.is_dir() {
        paths.push(versions);
    }
    paths
}

/// After `path` and its versions went: removes `.umlaut` when nothing else is in it.
pub fn tidy(path: &Path) {
    remove_if_empty(folder_of(path).parent());
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "@startuml\r\nclass A\r\n@enduml\r\n";

    fn details(tag: &str) -> Details {
        Details {
            tag: tag.into(),
            ..Details::default()
        }
    }

    fn diagram() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("orders.puml");
        fs::write(&file, A).unwrap();
        (dir, file)
    }

    #[test]
    fn release_list_read_update_and_delete() {
        let (dir, file) = diagram();
        assert_eq!(list(&file), []);
        assert!(
            !dir.path().join(".umlaut").exists(),
            "nothing until released"
        );

        let v1 = release(
            &file,
            Details {
                tag: " v1 ".into(),
                label: Some("First".into()),
                notes: Some("  ".into()),
            },
        )
        .unwrap();
        assert_eq!(
            (v1.tag.as_str(), v1.label.as_deref(), v1.notes.as_deref()),
            ("v1", Some("First"), None)
        );
        let snapshot = dir
            .path()
            .join(format!(".umlaut/orders.puml/{}.puml", v1.id));
        assert_eq!(
            fs::read_to_string(&snapshot).unwrap(),
            A,
            "the file exactly"
        );

        fs::write(&file, "@startuml\nclass B\n@enduml\n").unwrap();
        let v2 = release(&file, details("v2")).unwrap();
        assert_ne!(v1.id, v2.id);
        assert!(release(&file, details("V2")).is_err(), "tag taken");
        assert!(release(&file, details(" ")).is_err(), "no tag");
        assert_eq!(list(&file), [v1.clone(), v2.clone()]);
        assert_eq!(
            summary(&file),
            Some(Summary {
                count: 2,
                latest: "v2".into()
            })
        );
        assert_eq!(
            read(&file, &v1.id).unwrap(),
            "@startuml\nclass A\n@enduml\n"
        );
        assert!(read(&file, "../orders").is_err(), "ids are digits only");

        let edited = update(
            &file,
            &v1.id,
            Details {
                tag: "v1".into(),
                label: None,
                notes: Some("Notes".into()),
            },
        )
        .unwrap();
        assert_eq!(
            (edited.label, edited.notes.as_deref()),
            (None, Some("Notes"))
        );
        assert!(update(&file, &v1.id, details("v2")).is_err(), "tag taken");
        assert_eq!(
            read(&file, &v1.id).unwrap(),
            "@startuml\nclass A\n@enduml\n"
        );

        delete(&file, &v1.id).unwrap();
        assert!(!snapshot.exists());
        assert_eq!(list(&file).len(), 1);
        delete(&file, &v2.id).unwrap();
        assert!(!dir.path().join(".umlaut").exists(), "cleaned up");
        assert_eq!(summary(&file), None);
    }

    #[test]
    fn an_unreadable_index_is_not_written_over() {
        let (dir, file) = diagram();
        let v = release(&file, details("v1")).unwrap();
        let index = dir.path().join(".umlaut/orders.puml/index.json");
        fs::write(&index, "<<<<<<< conflict").unwrap();
        assert_eq!(list(&file), []);
        assert!(release(&file, details("v2")).is_err());
        assert!(update(&file, &v.id, details("v3")).is_err());
        assert!(delete(&file, &v.id).is_err());
        assert_eq!(fs::read_to_string(&index).unwrap(), "<<<<<<< conflict");
        assert!(
            dir.path()
                .join(format!(".umlaut/orders.puml/{}.puml", v.id))
                .exists()
        );
    }

    #[test]
    fn the_last_delete_keeps_other_diagrams_versions() {
        let (dir, file) = diagram();
        let other = dir.path().join("other.puml");
        fs::write(&other, A).unwrap();
        let v = release(&file, details("v1")).unwrap();
        release(&other, details("v1")).unwrap();
        delete(&file, &v.id).unwrap();
        assert!(!dir.path().join(".umlaut/orders.puml").exists());
        assert_eq!(list(&other).len(), 1);
    }

    #[test]
    fn moving_a_diagram_carries_its_versions() {
        let (dir, file) = diagram();
        let v = release(&file, details("v1")).unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        let to = dir.path().join("sub/renamed.puml");
        move_diagram(&file, &to, || fs::rename(&file, &to)).unwrap();
        assert_eq!(list(&to), [v]);
        assert!(!dir.path().join(".umlaut").exists(), "old folder tidied");

        // Without versions, only the file moves.
        let plain = dir.path().join("plain.puml");
        fs::write(&plain, A).unwrap();
        let moved = dir.path().join("sub/plain.puml");
        move_diagram(&plain, &moved, || fs::rename(&plain, &moved)).unwrap();
        assert!(moved.exists());
        assert_eq!(
            fs::read_dir(dir.path().join("sub/.umlaut"))
                .unwrap()
                .count(),
            1
        );
    }

    #[test]
    fn a_move_the_versions_cannot_follow_changes_nothing() {
        let (dir, file) = diagram();
        let v = release(&file, details("v1")).unwrap();
        // Versions of a diagram that was deleted outside the app are in the way.
        let to = dir.path().join("new.puml");
        fs::create_dir_all(dir.path().join(".umlaut/new.puml")).unwrap();
        assert!(move_diagram(&file, &to, || fs::rename(&file, &to)).is_err());
        assert!(file.exists() && !to.exists());
        assert_eq!(list(&file), std::slice::from_ref(&v));

        // The versions cannot move once the file has: the file is moved back.
        fs::remove_dir(dir.path().join(".umlaut/new.puml")).unwrap();
        let blocked = || {
            fs::rename(&file, &to)?;
            fs::create_dir_all(dir.path().join(".umlaut/new.puml/in the way"))
        };
        assert!(move_diagram(&file, &to, blocked).is_err());
        assert!(file.exists() && !to.exists(), "moved back");
        assert_eq!(list(&file), [v]);
    }

    #[test]
    fn a_case_only_rename_keeps_the_versions() {
        let (dir, file) = diagram();
        let v = release(&file, details("v1")).unwrap();
        let to = dir.path().join("Orders.puml");
        move_diagram(&file, &to, || fs::rename(&file, &to)).unwrap();
        assert_eq!(list(&to), [v]);
    }
}

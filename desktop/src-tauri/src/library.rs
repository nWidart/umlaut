//! The diagram library: a folder on disk. Its subfolders are the library's folders and its PlantUML
//! files are the diagrams, so the library stays plain files (and works with git or a sync folder).
//! Which folder it is, which diagrams are starred and the type each diagram is shown as are kept
//! in a small JSON config file.
//!
//! The web app addresses everything by a path relative to the library folder, with `/` between
//! names. Every such path is checked before use, so the web app cannot reach outside the folder.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

use crate::document::to_editor;
use crate::json_file;
use crate::versions::{self, Summary};

/// Extensions of the files listed as diagrams.
const EXTENSIONS: &[&str] = &["puml", "plantuml", "pu", "iuml", "wsd"];
/// Larger files are listed without their text (no preview, no search in their content).
const MAX_TEXT: u64 = 1 << 20;

#[derive(Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
struct Config {
    root: Option<PathBuf>,
    #[serde(default)]
    starred: Vec<String>,
    /// By library path: the type each diagram was last shown as (see [`Library::set_diagram`]).
    #[serde(default)]
    diagrams: BTreeMap<String, DiagramKind>,
}

/// A diagram type, as the web app names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagramKind {
    Class,
    Sequence,
}

#[derive(Debug)]
pub struct Library {
    config_file: PathBuf,
    default_root: PathBuf,
    config: Config,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Folder,
    Diagram,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Entry {
    /// Relative to the library folder, `/` between names.
    pub path: String,
    pub kind: Kind,
    /// Milliseconds since the Unix epoch.
    pub modified: f64,
    pub created: f64,
    /// Diagrams only, and only when small enough.
    pub text: Option<String>,
    /// Diagrams with versions only.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub versions: Option<Summary>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Listing {
    /// The library folder, for display.
    pub root: String,
    pub entries: Vec<Entry>,
    pub starred: Vec<String>,
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(ErrorKind::InvalidInput, message.into())
}

/// A name the library accepts for a folder or file: not empty, not hidden, no separators.
fn check_name(name: &str) -> io::Result<()> {
    if name.trim().is_empty() {
        return Err(invalid("Enter a name."));
    }
    if name.starts_with('.') {
        return Err(invalid("A name cannot start with a dot."));
    }
    if name.contains(['/', '\\', ':', '\0']) {
        return Err(invalid("A name cannot contain / \\ or :"));
    }
    Ok(())
}

fn millis(t: io::Result<SystemTime>) -> Option<f64> {
    let d = t.ok()?.duration_since(SystemTime::UNIX_EPOCH).ok()?;
    Some(d.as_millis() as f64)
}

fn is_diagram(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTENSIONS.iter().any(|x| x.eq_ignore_ascii_case(e)))
}

impl Library {
    /// Loads the config; a missing or unreadable one means the default folder and nothing starred.
    pub fn load(config_file: PathBuf, default_root: PathBuf) -> Self {
        let config = json_file::load(&config_file);
        Library {
            config_file,
            default_root,
            config,
        }
    }

    pub fn root(&self) -> &Path {
        self.config.root.as_deref().unwrap_or(&self.default_root)
    }

    fn save_config(&self) -> io::Result<()> {
        json_file::save(&self.config_file, &self.config)
    }

    /// Uses another folder as the library. Stars and types belong to the old folder's files and
    /// are dropped.
    pub fn set_root(&mut self, root: &Path) -> io::Result<()> {
        if !root.is_dir() {
            return Err(invalid(format!("{} is not a folder.", root.display())));
        }
        self.config = Config {
            root: Some(root.to_owned()),
            ..Config::default()
        };
        self.save_config()
    }

    /// The file or folder at `rel` inside the library. Rejects anything that could leave it.
    pub fn resolve(&self, rel: &str) -> io::Result<PathBuf> {
        let mut path = self.root().to_owned();
        if rel.is_empty() {
            return Ok(path);
        }
        for name in rel.split('/') {
            check_name(name)?;
            if name == "." || name == ".." {
                return Err(invalid("Invalid path."));
            }
            path.push(name);
        }
        Ok(path)
    }

    /// The library folder. The default one is created on first use; a chosen one that is gone
    /// is an error (from [`scan`]).
    pub fn prepare_root(&self) -> io::Result<PathBuf> {
        let root = self.root().to_owned();
        if self.config.root.is_none() {
            fs::create_dir_all(&root)?;
        }
        Ok(root)
    }

    /// The listing of `entries` (a [`scan`] of `root`) with its stars. Stars and types of files
    /// deleted or renamed by other programs are dropped.
    pub fn listing(&mut self, root: &Path, entries: Vec<Entry>) -> io::Result<Listing> {
        let diagrams: HashSet<&str> = entries
            .iter()
            .filter(|e| e.kind == Kind::Diagram)
            .map(|e| e.path.as_str())
            .collect();
        let before = (self.config.starred.len(), self.config.diagrams.len());
        let config = &mut self.config;
        config.starred.retain(|s| diagrams.contains(s.as_str()));
        config.diagrams.retain(|p, _| diagrams.contains(p.as_str()));
        if (config.starred.len(), config.diagrams.len()) != before {
            self.save_config()?;
        }
        Ok(Listing {
            root: root.display().to_string(),
            starred: self.config.starred.clone(),
            entries,
        })
    }

    #[cfg(test)]
    fn list(&mut self) -> io::Result<Listing> {
        let root = self.prepare_root()?;
        let entries = scan(&root)?;
        self.listing(&root, entries)
    }

    pub fn create_folder(&self, rel: &str) -> io::Result<()> {
        let path = self.resolve(rel)?;
        if rel.is_empty() {
            return Err(invalid("Enter a name."));
        }
        fs::create_dir(&path).map_err(|e| match e.kind() {
            ErrorKind::AlreadyExists => invalid("A folder or file with that name already exists."),
            _ => e,
        })
    }

    /// Creates `<name>.puml` in `folder` holding `text`, numbering the name if it is taken.
    /// Returns the new diagram's path.
    pub fn create_diagram(&self, folder: &str, name: &str, text: &str) -> io::Result<String> {
        check_name(name)?;
        let dir = self.resolve(folder)?;
        for n in 1.. {
            let file = if n == 1 {
                format!("{name}.puml")
            } else {
                format!("{name} {n}.puml")
            };
            match fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(dir.join(&file))
            {
                Ok(mut f) => {
                    f.write_all(text.as_bytes())?;
                    return Ok(join(folder, &file));
                }
                Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
        unreachable!()
    }

    /// Renames or moves a folder or diagram. Never replaces an existing one. Stars and types follow.
    pub fn rename(&mut self, from: &str, to: &str) -> io::Result<()> {
        if from.is_empty() || to.is_empty() {
            return Err(invalid("The library folder itself cannot be renamed."));
        }
        if to == from {
            return Ok(());
        }
        if to.starts_with(&format!("{from}/")) {
            return Err(invalid("A folder cannot move into itself."));
        }
        rename_new(&self.resolve(from)?, &self.resolve(to)?)?;
        self.move_records(from, Some(to))
    }

    /// The library path of `file`, when it is inside the library folder.
    pub fn relative(&self, file: &Path) -> Option<String> {
        let names = file
            .strip_prefix(self.root())
            .ok()?
            .components()
            .map(|c| match c {
                Component::Normal(name) => name.to_str(),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()?;
        Some(names.join("/"))
    }

    /// Moves a folder or diagram to the system trash, where it can be restored; a diagram's
    /// versions go with it.
    pub fn trash(&mut self, rel: &str) -> io::Result<()> {
        if rel.is_empty() {
            return Err(invalid("The library folder itself cannot be deleted."));
        }
        let path = self.resolve(rel)?;
        trash::delete_all(versions::with_versions(&path))
            .map_err(|e| io::Error::other(e.to_string()))?;
        versions::tidy(&path);
        self.move_records(rel, None)
    }

    pub fn set_starred(&mut self, rel: &str, starred: bool) -> io::Result<()> {
        self.resolve(rel)?;
        self.config.starred.retain(|s| s != rel);
        if starred {
            self.config.starred.push(rel.to_owned());
        }
        self.save_config()
    }

    /// The type the diagram at `rel` was last shown as, if kept.
    pub fn diagram(&self, rel: &str) -> Option<DiagramKind> {
        self.config.diagrams.get(rel).copied()
    }

    /// Keeps the type the diagram at `rel` is shown as, for a text that decides none (an empty
    /// one): PlantUML reads the type from the text, so it is never written into the file.
    pub fn set_diagram(&mut self, rel: &str, kind: DiagramKind) -> io::Result<()> {
        self.resolve(rel)?;
        if self.config.diagrams.insert(rel.to_owned(), kind) == Some(kind) {
            return Ok(());
        }
        self.save_config()
    }

    /// Stars and types of `from` and of everything under it move to `to`, or go with `None`.
    fn move_records(&mut self, from: &str, to: Option<&str>) -> io::Result<()> {
        let mut changed = false;
        let mut follow = |path: String| {
            let rest = if path == from {
                ""
            } else {
                match path.strip_prefix(from).and_then(|r| r.strip_prefix('/')) {
                    Some(rest) => rest,
                    None => return Some(path),
                }
            };
            changed = true;
            let to = to?;
            Some(if rest.is_empty() {
                to.to_owned()
            } else {
                format!("{to}/{rest}")
            })
        };
        let config = &mut self.config;
        config.starred = std::mem::take(&mut config.starred)
            .into_iter()
            .filter_map(&mut follow)
            .collect();
        config.diagrams = std::mem::take(&mut config.diagrams)
            .into_iter()
            .filter_map(|(path, kind)| Some((follow(path)?, kind)))
            .collect();
        if changed {
            self.save_config()?;
        }
        Ok(())
    }
}

/// Renames the file `from` to `name` in its folder, never replacing another file. A file in the
/// library is renamed through `library`, so its star and type follow. Returns the new path.
pub fn rename_file(library: Option<&mut Library>, from: &Path, name: &str) -> io::Result<PathBuf> {
    check_name(name)?;
    let to = from.with_file_name(name);
    match library.and_then(|l| Some((l.relative(from)?, l.relative(&to)?, l))) {
        Some((rel_from, rel_to, l)) => l.rename(&rel_from, &rel_to)?,
        None => rename_new(from, &to)?,
    }
    Ok(to)
}

/// Renames `src` to `dst`, never replacing another file or folder. A diagram's versions follow it.
fn rename_new(src: &Path, dst: &Path) -> io::Result<()> {
    // Case-only renames on case-insensitive disks see the source as the target.
    let same_file = src
        .to_string_lossy()
        .eq_ignore_ascii_case(&dst.to_string_lossy());
    if !same_file && fs::symlink_metadata(dst).is_ok() {
        return Err(invalid("A folder or file with that name already exists."));
    }
    if src.is_file() {
        versions::move_diagram(src, dst, || fs::rename(src, dst))
    } else {
        fs::rename(src, dst)
    }
}

fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_owned()
    } else {
        format!("{folder}/{name}")
    }
}

/// Every folder and diagram under `root`, depth first. Hidden entries and symbolic links are
/// skipped. Reads every diagram, so callers run it without holding the app state.
pub fn scan(root: &Path) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    walk(root, "", &mut entries)?;
    Ok(entries)
}

fn walk(dir: &Path, rel: &str, out: &mut Vec<Entry>) -> io::Result<()> {
    let mut children: Vec<_> = fs::read_dir(dir)?.filter_map(Result::ok).collect();
    children.sort_by_key(|c| c.file_name());
    // Most folders keep no versions: only then is a diagram's index looked for.
    let versioned = dir.join(versions::FOLDER).is_dir();
    for child in children {
        let name = child.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        // Not following links keeps the walk inside the library and free of cycles.
        let Ok(meta) = child.metadata() else { continue };
        let path = join(rel, &name);
        let modified = millis(meta.modified()).unwrap_or(0.0);
        let created = millis(meta.created()).unwrap_or(modified);
        if meta.is_dir() {
            out.push(Entry {
                path: path.clone(),
                kind: Kind::Folder,
                modified,
                created,
                text: None,
                versions: None,
            });
            // An unreadable subfolder is listed, just empty.
            let _ = walk(&child.path(), &path, out);
        } else if meta.is_file() && is_diagram(&child.path()) {
            let text = (meta.len() <= MAX_TEXT)
                .then(|| fs::read_to_string(child.path()).ok())
                .flatten()
                .map(|t| to_editor(&t).0);
            out.push(Entry {
                path,
                kind: Kind::Diagram,
                modified,
                created,
                text,
                versions: versioned
                    .then(|| versions::summary(&child.path()))
                    .flatten(),
            });
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn library() -> (tempfile::TempDir, Library) {
        let dir = tempfile::tempdir().unwrap();
        let lib = Library::load(
            dir.path().join("config/library.json"),
            dir.path().join("lib"),
        );
        (dir, lib)
    }

    fn paths(lib: &mut Library) -> Vec<(String, Kind)> {
        lib.list()
            .unwrap()
            .entries
            .into_iter()
            .map(|e| (e.path, e.kind))
            .collect()
    }

    #[test]
    fn lists_folders_and_diagrams_only() {
        let (_dir, mut lib) = library();
        assert_eq!(paths(&mut lib), [], "default folder created empty");
        let root = lib.root().to_owned();
        fs::create_dir_all(root.join("shop/model")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(
            root.join("shop/orders.puml"),
            "@startuml\r\nclass A\r\n@enduml\r\n",
        )
        .unwrap();
        fs::write(root.join("shop/model/Item.PU"), "").unwrap();
        fs::write(root.join("notes.txt"), "").unwrap();
        fs::write(root.join(".hidden.puml"), "").unwrap();
        assert_eq!(
            paths(&mut lib),
            [
                ("shop".into(), Kind::Folder),
                ("shop/model".into(), Kind::Folder),
                ("shop/model/Item.PU".into(), Kind::Diagram),
                ("shop/orders.puml".into(), Kind::Diagram),
            ]
        );
        let listing = lib.list().unwrap();
        let orders = listing
            .entries
            .iter()
            .find(|e| e.path == "shop/orders.puml")
            .unwrap();
        assert_eq!(
            orders.text.as_deref(),
            Some("@startuml\nclass A\n@enduml\n")
        );
        assert!(orders.modified > 0.0);
    }

    #[test]
    fn paths_stay_inside_the_library() {
        let (_dir, lib) = library();
        for bad in [
            "..",
            "a/../../x",
            "/etc/passwd",
            "a//b",
            ".git/config",
            "a\\b",
            "C:x",
        ] {
            assert!(lib.resolve(bad).is_err(), "{bad}");
        }
        assert_eq!(
            lib.resolve("a/b c.puml").unwrap(),
            lib.root().join("a").join("b c.puml")
        );
    }

    #[test]
    fn creates_diagrams_with_unique_names() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_folder("shop").unwrap();
        assert!(lib.create_folder("shop").is_err());
        assert_eq!(
            lib.create_diagram("shop", "Untitled", "x").unwrap(),
            "shop/Untitled.puml"
        );
        assert_eq!(
            lib.create_diagram("shop", "Untitled", "y").unwrap(),
            "shop/Untitled 2.puml"
        );
        assert_eq!(lib.create_diagram("", "Top", "z").unwrap(), "Top.puml");
        assert_eq!(
            fs::read_to_string(lib.resolve("shop/Untitled 2.puml").unwrap()).unwrap(),
            "y"
        );
    }

    #[test]
    fn rename_never_replaces_and_stars_and_types_follow() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_folder("a").unwrap();
        lib.create_diagram("a", "one", "1").unwrap();
        lib.create_diagram("", "two", "2").unwrap();
        lib.create_diagram("", "ab", "3").unwrap();
        lib.set_starred("a/one.puml", true).unwrap();
        lib.set_starred("two.puml", true).unwrap();
        lib.set_diagram("a/one.puml", DiagramKind::Sequence)
            .unwrap();
        lib.set_diagram("ab.puml", DiagramKind::Class).unwrap();
        assert!(lib.set_diagram("../x.puml", DiagramKind::Class).is_err());

        assert!(lib.rename("two.puml", "a").is_err(), "taken");
        assert!(lib.rename("a", "a/b").is_err(), "into itself");
        lib.rename("a", "b").unwrap();
        lib.rename("two.puml", "b/two.puml").unwrap();
        let listing = lib.list().unwrap();
        assert_eq!(listing.starred, ["b/one.puml", "b/two.puml"]);
        // Only what is under the folder moves, not a file whose name starts the same.
        assert_eq!(lib.diagram("b/one.puml"), Some(DiagramKind::Sequence));
        assert_eq!(lib.diagram("a/one.puml"), None);
        assert_eq!(lib.diagram("ab.puml"), Some(DiagramKind::Class));

        // Persisted.
        let mut again = Library::load(lib.config_file.clone(), lib.default_root.clone());
        assert_eq!(again.list().unwrap().starred, ["b/one.puml", "b/two.puml"]);
        assert_eq!(again.diagram("b/one.puml"), Some(DiagramKind::Sequence));
    }

    #[test]
    fn renames_files_in_their_folder_through_the_library_when_inside_it() {
        let (dir, mut lib) = library();
        lib.list().unwrap();
        let rel = lib.create_diagram("", "a", "x").unwrap();
        lib.create_diagram("", "taken", "y").unwrap();
        lib.set_starred(&rel, true).unwrap();
        let file = lib.resolve(&rel).unwrap();

        assert!(rename_file(Some(&mut lib), &file, "taken.puml").is_err());
        assert!(rename_file(Some(&mut lib), &file, "../b.puml").is_err());
        let renamed = rename_file(Some(&mut lib), &file, "b.puml").unwrap();
        assert_eq!(renamed, lib.root().join("b.puml"));
        assert_eq!(fs::read_to_string(&renamed).unwrap(), "x");
        assert_eq!(lib.list().unwrap().starred, ["b.puml"]);

        // Outside the library: a plain rename, never replacing either.
        let outside = dir.path().join("out.puml");
        fs::write(&outside, "o").unwrap();
        fs::write(dir.path().join("other.puml"), "p").unwrap();
        assert!(rename_file(Some(&mut lib), &outside, "other.puml").is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("other.puml")).unwrap(),
            "p"
        );
        let moved = rename_file(Some(&mut lib), &outside, "new.puml").unwrap();
        assert_eq!(fs::read_to_string(moved).unwrap(), "o");
        assert!(!outside.exists());
    }

    #[test]
    fn versions_follow_renames_and_moves_and_are_listed() {
        use crate::versions::{self, Details};
        let (dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_folder("a").unwrap();
        let rel = lib.create_diagram("", "one", "1").unwrap();
        let tag = |t: &str| Details {
            tag: t.into(),
            ..Details::default()
        };
        versions::release(&lib.resolve(&rel).unwrap(), tag("v1")).unwrap();
        versions::release(&lib.resolve(&rel).unwrap(), tag("v2")).unwrap();
        let listed = |lib: &mut Library, path: &str| {
            let listing = lib.list().unwrap();
            let entry = listing
                .entries
                .into_iter()
                .find(|e| e.path == path)
                .unwrap();
            entry.versions.map(|s| (s.count, s.latest))
        };
        assert_eq!(listed(&mut lib, "one.puml"), Some((2, "v2".into())));
        assert_eq!(paths(&mut lib).len(), 2, ".umlaut is not listed");

        lib.rename("one.puml", "a/two.puml").unwrap();
        assert_eq!(listed(&mut lib, "a/two.puml"), Some((2, "v2".into())));
        assert!(!lib.root().join(".umlaut").exists());
        // A folder carries its .umlaut by itself.
        lib.rename("a", "b").unwrap();
        assert_eq!(listed(&mut lib, "b/two.puml"), Some((2, "v2".into())));

        // The open file's rename, in the library and outside it.
        let file = lib.resolve("b/two.puml").unwrap();
        let renamed = rename_file(Some(&mut lib), &file, "three.puml").unwrap();
        assert_eq!(versions::list(&renamed).len(), 2);
        let outside = dir.path().join("out.puml");
        fs::write(&outside, "o").unwrap();
        versions::release(&outside, tag("v1")).unwrap();
        let moved = rename_file(Some(&mut lib), &outside, "new.puml").unwrap();
        assert_eq!(versions::list(&moved).len(), 1);
        assert!(!dir.path().join(".umlaut/out.puml").exists());

        // Trashing a diagram trashes its versions too.
        assert_eq!(
            versions::with_versions(&renamed),
            [renamed.clone(), lib.root().join("b/.umlaut/three.puml")]
        );
        assert_eq!(
            versions::with_versions(&lib.root().join("b")),
            [lib.root().join("b")]
        );
    }

    #[test]
    fn stars_and_types_of_files_gone_are_dropped() {
        let (_dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_diagram("", "x", "").unwrap();
        lib.set_starred("x.puml", true).unwrap();
        lib.set_diagram("x.puml", DiagramKind::Sequence).unwrap();
        fs::remove_file(lib.resolve("x.puml").unwrap()).unwrap();
        assert_eq!(lib.list().unwrap().starred, Vec::<String>::new());
        assert_eq!(lib.config.diagrams.len(), 0);
    }

    #[test]
    fn another_root_starts_without_stars_or_types() {
        let (dir, mut lib) = library();
        lib.list().unwrap();
        lib.create_diagram("", "x", "").unwrap();
        lib.set_starred("x.puml", true).unwrap();
        lib.set_diagram("x.puml", DiagramKind::Sequence).unwrap();
        let other = dir.path().join("other");
        assert!(lib.set_root(&other).is_err(), "missing folder");
        fs::create_dir(&other).unwrap();
        lib.set_root(&other).unwrap();
        assert_eq!(lib.diagram("x.puml"), None);
        let listing = lib.list().unwrap();
        assert_eq!((listing.entries.len(), listing.starred.len()), (0, 0));
        fs::remove_dir(&other).unwrap();
        assert!(lib.list().is_err(), "a chosen folder is not recreated");
    }
}

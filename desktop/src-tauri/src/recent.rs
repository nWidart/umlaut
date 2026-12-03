//! Recently opened files, newest first, persisted as a JSON list of paths.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const MAX: usize = 10;

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Recent {
    paths: Vec<PathBuf>,
}

impl Recent {
    /// Loads the list; a missing or unreadable list is empty.
    pub fn load(file: &Path) -> Self {
        let paths = fs::read(file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Recent { paths }
    }

    pub fn save(&self, file: &Path) -> io::Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(file, serde_json::to_vec_pretty(&self.paths)?)
    }

    pub fn paths(&self) -> &[PathBuf] {
        &self.paths
    }

    /// Moves `path` to the front, keeping at most `MAX` entries.
    pub fn add(&mut self, path: &Path) {
        self.remove(path);
        self.paths.insert(0, path.to_owned());
        self.paths.truncate(MAX);
    }

    pub fn remove(&mut self, path: &Path) {
        self.paths.retain(|p| p != path);
    }

    pub fn clear(&mut self) {
        self.paths.clear();
    }

    /// Drops files that no longer exist. Returns whether anything was dropped.
    pub fn prune(&mut self) -> bool {
        let before = self.paths.len();
        self.paths.retain(|p| p.is_file());
        self.paths.len() != before
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn paths(r: &Recent) -> Vec<&str> {
        r.paths().iter().map(|p| p.to_str().unwrap()).collect()
    }

    #[test]
    fn newest_first_without_duplicates() {
        let mut r = Recent::default();
        r.add(Path::new("/a.puml"));
        r.add(Path::new("/b.puml"));
        r.add(Path::new("/a.puml"));
        assert_eq!(paths(&r), ["/a.puml", "/b.puml"]);
        r.remove(Path::new("/a.puml"));
        assert_eq!(paths(&r), ["/b.puml"]);
        r.clear();
        assert!(r.paths().is_empty());
    }

    #[test]
    fn keeps_the_ten_newest() {
        let mut r = Recent::default();
        for i in 0..12 {
            r.add(&PathBuf::from(format!("/{i}.puml")));
        }
        assert_eq!(r.paths().len(), MAX);
        assert_eq!(r.paths()[0], Path::new("/11.puml"));
        assert_eq!(r.paths()[9], Path::new("/2.puml"));
    }

    #[test]
    fn prunes_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        let kept = dir.path().join("kept.puml");
        fs::write(&kept, "").unwrap();
        let mut r = Recent::default();
        r.add(&dir.path().join("gone.puml"));
        r.add(&kept);
        assert!(r.prune());
        assert_eq!(r.paths(), [kept]);
        assert!(!r.prune());
    }

    #[test]
    fn round_trips_through_its_file() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("config").join("recent.json");
        assert_eq!(Recent::load(&file), Recent::default(), "missing file");

        let mut r = Recent::default();
        r.add(Path::new("/x/a.puml"));
        r.add(Path::new("/y/b b.puml"));
        r.save(&file).unwrap();
        assert_eq!(Recent::load(&file), r);

        fs::write(&file, "not json").unwrap();
        assert_eq!(Recent::load(&file), Recent::default(), "corrupt file");
    }
}

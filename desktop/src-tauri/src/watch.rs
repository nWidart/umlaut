//! Watches one file for changes by other programs.
//!
//! The parent directory is watched rather than the file, so editors that save by writing a new
//! file and renaming it over the old one are still seen. Bursts of events are coalesced: the
//! callback runs once things have been quiet for a moment, and it decides from the file's content
//! whether anything really changed (see `Document::disk_changed`).

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

const QUIET: Duration = Duration::from_millis(150);

/// Stops watching when dropped.
pub struct FileWatch {
    _watcher: RecommendedWatcher,
}

pub fn watch(path: &Path, on_change: impl Fn() + Send + 'static) -> notify::Result<FileWatch> {
    // Events carry canonical paths (on macOS /var is /private/var), so compare canonical ones.
    let path = path.canonicalize()?;
    let dir = path
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("/"));
    let (tx, rx) = mpsc::channel::<()>();
    let target = path.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        // Reads (including ours) are not changes.
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        if event.paths.contains(&target) {
            let _ = tx.send(());
        }
    })?;
    watcher.watch(&dir, RecursiveMode::NonRecursive)?;

    // Ends when the watcher (and with it the sender) is dropped.
    thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(QUIET) {
                    Ok(()) => continue,
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            on_change();
        }
    });
    Ok(FileWatch { _watcher: watcher })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::Instant;

    fn wait_for(rx: &mpsc::Receiver<()>, within: Duration) -> bool {
        rx.recv_timeout(within).is_ok()
    }

    #[test]
    fn reports_changes_to_the_file_only() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.puml");
        fs::write(&path, "one").unwrap();
        let (tx, rx) = mpsc::channel();
        let w = watch(&path, move || {
            let _ = tx.send(());
        })
        .unwrap();
        // Some backends start delivering only after a short delay.
        thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}

        fs::write(dir.path().join("other.puml"), "x").unwrap();
        assert!(
            !wait_for(&rx, Duration::from_millis(800)),
            "a sibling file is not the watched file"
        );

        let start = Instant::now();
        fs::write(&path, "two").unwrap();
        assert!(wait_for(&rx, Duration::from_secs(5)), "a write is reported");
        // Coalesced: one write gives one callback.
        assert!(
            !wait_for(&rx, Duration::from_millis(500)),
            "reported once, after {:?}",
            start.elapsed()
        );

        // Replaced by rename, the way many editors save.
        let tmp = dir.path().join(".a.puml.tmp");
        fs::write(&tmp, "three").unwrap();
        fs::rename(&tmp, &path).unwrap();
        assert!(
            wait_for(&rx, Duration::from_secs(5)),
            "an atomic replace is reported"
        );

        drop(w);
        thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}
        fs::write(&path, "four").unwrap();
        assert!(
            !wait_for(&rx, Duration::from_millis(800)),
            "no callbacks after dropping the watch"
        );
    }
}

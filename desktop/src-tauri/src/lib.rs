//! umlaut desktop: the web app in a native window, editing one `.puml` file on disk.
//!
//! The web app owns the text and decides when to open, save or discard (it asks the user). This
//! side owns the file: reading and writing it, watching it for changes by other programs, the
//! recent files list, the diagram library (a folder on disk), the menus and the window title.

mod document;
mod export;
mod json_file;
mod library;
mod recent;
mod updates;
mod versions;
mod watch;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem, MenuItemBuilder, PredefinedMenuItem, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime, WindowEvent};

use document::{Document, Loaded};
use library::{DiagramKind, Library, Listing};
use recent::Recent;
use versions::{Details, Version};
use watch::FileWatch;

const WINDOW: &str = "main";
const RECENT_MENU: &str = "recent";

#[derive(Default)]
struct Shared {
    doc: Document,
    watch: Option<FileWatch>,
    recent: Recent,
    recent_file: PathBuf,
    /// Set up at startup.
    library: Option<Library>,
    /// The web app has started and listens for events.
    started: bool,
    /// File to open once the web app has started (command line, or opened from the OS).
    pending: Option<PathBuf>,
}

type AppState = Mutex<Shared>;

fn lock<R: Runtime>(app: &AppHandle<R>) -> std::sync::MutexGuard<'_, Shared> {
    app.state::<AppState>()
        .inner()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

/// Called by the web app once it listens for events. Returns the file to show first: one given on
/// the command line or by the OS, or, when the page was reloaded, the file that was open.
#[tauri::command]
fn startup(app: AppHandle) -> Result<Option<Loaded>, String> {
    let path = {
        let mut s = lock(&app);
        s.started = true;
        s.pending
            .take()
            .or_else(|| s.doc.path().map(Path::to_path_buf))
    };
    path.map(|p| open_path(&app, &p)).transpose()
}

#[tauri::command]
fn open_file(app: AppHandle, path: PathBuf) -> Result<Loaded, String> {
    open_path(&app, &path)
}

/// Writes `text` exactly (apart from keeping the file's line endings) to `path`.
#[tauri::command]
fn save_file(app: AppHandle, path: PathBuf, text: String) -> Result<Loaded, String> {
    let mut s = lock(&app);
    let moved = s.doc.path() != Some(path.as_path());
    let loaded = s
        .doc
        .save(&path, &text)
        .map_err(|e| format!("Could not save {}: {e}", path.display()))?;
    if moved {
        s.watch = start_watch(&app, &path);
    }
    remember(&app, &mut s, &path);
    set_title(&app, &s.doc);
    Ok(loaded)
}

/// The open file under its new name.
#[derive(serde::Serialize)]
struct Renamed {
    path: PathBuf,
    name: String,
}

/// Renames the open file to `name` (with its extension) in its folder.
#[tauri::command]
fn rename_file(app: AppHandle, name: String) -> Result<Renamed, String> {
    let mut guard = lock(&app);
    let s = &mut *guard;
    let from = s
        .doc
        .path()
        .ok_or("Save the diagram to give it a name.")?
        .to_owned();
    let to = library::rename_file(s.library.as_mut(), &from, &name).map_err(|e| e.to_string())?;
    s.doc.moved(&to);
    s.recent.remove(&from);
    follow_file(&app, s, &to);
    Ok(Renamed {
        path: to,
        name: s.doc.name(),
    })
}

/// Writes an exported file; see [`export`]. Async, so a large image is written off the main thread.
#[tauri::command]
async fn write_export(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("The export has no content.".into());
    };
    let path = request
        .headers()
        .get(export::PATH_HEADER)
        .and_then(|v| v.to_str().ok())
        .and_then(export::decode_path)
        .ok_or("The export has no valid file path.")?;
    export::write(&path, data)
}

/// Forgets the open file: the web app shows a new, untitled diagram.
#[tauri::command]
fn new_file(app: AppHandle) {
    let mut s = lock(&app);
    s.doc.close();
    s.watch = None;
    set_title(&app, &s.doc);
}

#[tauri::command]
fn set_dirty(app: AppHandle, dirty: bool) {
    let mut s = lock(&app);
    s.doc.dirty = dirty;
    set_title(&app, &s.doc);
}

/// Closes the window without asking again (the web app has asked already).
#[tauri::command]
fn close_window(app: AppHandle) {
    lock(&app).doc.dirty = false;
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.close();
    }
}

/// The open diagram has unsaved changes.
fn is_dirty<R: Runtime>(app: &AppHandle<R>) -> bool {
    lock(app).doc.dirty
}

fn with_library<T>(
    app: &AppHandle,
    f: impl FnOnce(&mut Library) -> std::io::Result<T>,
) -> Result<T, String> {
    let mut s = lock(app);
    let lib = s.library.as_mut().ok_or("The library is not ready.")?;
    f(lib).map_err(|e| e.to_string())
}

/// Async, so walking and reading the folder runs off the main thread, and without the state lock.
#[tauri::command]
async fn library_list(app: AppHandle) -> Result<Listing, String> {
    let root = with_library(&app, |l| l.prepare_root())?;
    let entries = library::scan(&root).map_err(|e| e.to_string())?;
    with_library(&app, |l| l.listing(&root, entries))
}

/// Uses another folder (chosen by the user in the web app's folder dialog) as the library.
#[tauri::command]
fn library_set_root(app: AppHandle, path: PathBuf) -> Result<(), String> {
    with_library(&app, |l| l.set_root(&path))
}

#[tauri::command]
fn library_create_folder(app: AppHandle, path: String) -> Result<(), String> {
    with_library(&app, |l| l.create_folder(&path))
}

/// Creates a diagram named after `name` in `folder` holding `text`, shown as `diagram` while its
/// text decides no type; returns its path.
#[tauri::command]
fn library_create_diagram(
    app: AppHandle,
    folder: String,
    name: String,
    text: String,
    diagram: Option<DiagramKind>,
) -> Result<String, String> {
    with_library(&app, |l| {
        let path = l.create_diagram(&folder, &name, &text)?;
        if let Some(kind) = diagram {
            l.set_diagram(&path, kind)?;
        }
        Ok(path)
    })
}

#[tauri::command]
fn library_rename(app: AppHandle, from: String, to: String) -> Result<(), String> {
    with_library(&app, |l| l.rename(&from, &to))
}

#[tauri::command]
fn library_trash(app: AppHandle, path: String) -> Result<(), String> {
    with_library(&app, |l| l.trash(&path))
}

#[tauri::command]
fn library_set_starred(app: AppHandle, path: String, starred: bool) -> Result<(), String> {
    with_library(&app, |l| l.set_starred(&path, starred))
}

/// Opens a library diagram as the document.
#[tauri::command]
fn library_open(app: AppHandle, path: String) -> Result<Loaded, String> {
    let file = with_library(&app, |l| l.resolve(&path))?;
    open_path(&app, &file)
}

/// Keeps the type the diagram at `path` is shown as, when it is in the library; a file elsewhere
/// has nowhere to keep it, so its text alone decides.
#[tauri::command]
fn library_set_diagram(app: AppHandle, path: PathBuf, diagram: DiagramKind) -> Result<(), String> {
    with_library(&app, |l| match l.relative(&path) {
        Some(rel) => l.set_diagram(&rel, diagram),
        None => Ok(()),
    })
}

/// The open file, whose versions the web app shows.
fn versioned(app: &AppHandle) -> Result<PathBuf, String> {
    lock(app)
        .doc
        .path()
        .map(Path::to_path_buf)
        .ok_or_else(|| "Save the diagram to release versions of it.".into())
}

/// Versions of the open file, oldest first; none for an untitled one.
#[tauri::command]
fn versions_list(app: AppHandle) -> Vec<Version> {
    versioned(&app).map_or_else(|_| Vec::new(), |f| versions::list(&f))
}

#[tauri::command]
fn versions_read(app: AppHandle, id: String) -> Result<String, String> {
    versions::read(&versioned(&app)?, &id).map_err(|e| e.to_string())
}

/// Releases the open file as it is saved on disk (the web app saves it first).
#[tauri::command]
fn versions_release(app: AppHandle, details: Details) -> Result<Version, String> {
    versions::release(&versioned(&app)?, details).map_err(|e| e.to_string())
}

#[tauri::command]
fn versions_update(app: AppHandle, id: String, details: Details) -> Result<Version, String> {
    versions::update(&versioned(&app)?, &id, details).map_err(|e| e.to_string())
}

#[tauri::command]
fn versions_delete(app: AppHandle, id: String) -> Result<(), String> {
    versions::delete(&versioned(&app)?, &id).map_err(|e| e.to_string())
}

fn open_path<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<Loaded, String> {
    let mut s = lock(app);
    match s.doc.open(path) {
        Ok(mut loaded) => {
            follow_file(app, &mut s, path);
            let lib = s.library.as_ref();
            loaded.diagram = lib.and_then(|l| l.diagram(&l.relative(path)?));
            Ok(loaded)
        }
        Err(e) => {
            // A recent file that is gone leaves the list.
            if e.kind() == std::io::ErrorKind::NotFound {
                s.recent.remove(path);
                save_recent(app, &s);
            }
            Err(format!("Could not open {}: {e}", path.display()))
        }
    }
}

/// The open document is now the file at `path`: watch it, list it as recent and show its name.
fn follow_file<R: Runtime>(app: &AppHandle<R>, s: &mut Shared, path: &Path) {
    s.watch = start_watch(app, path);
    remember(app, s, path);
    set_title(app, &s.doc);
}

fn start_watch<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Option<FileWatch> {
    let handle = app.clone();
    let watched = path.to_owned();
    let on_change = move || {
        let mut s = lock(&handle);
        // A change reported for a file we switched away from.
        if s.doc.path() != Some(watched.as_path()) {
            return;
        }
        if let Some(text) = s.doc.disk_changed() {
            drop(s);
            let _ = handle.emit("file-changed", text);
        }
    };
    // Without a watch the app still works; external changes are just not noticed.
    watch::watch(path, on_change)
        .map_err(|e| eprintln!("cannot watch {}: {e}", path.display()))
        .ok()
}

fn remember<R: Runtime>(app: &AppHandle<R>, s: &mut Shared, path: &Path) {
    s.recent.add(path);
    save_recent(app, s);
}

fn save_recent<R: Runtime>(app: &AppHandle<R>, s: &Shared) {
    if let Err(e) = s.recent.save(&s.recent_file) {
        eprintln!("cannot save the recent files list: {e}");
    }
    rebuild_recent_menu(app, &s.recent);
}

fn set_title<R: Runtime>(app: &AppHandle<R>, doc: &Document) {
    if let Some(w) = app.get_webview_window(WINDOW) {
        let _ = w.set_title(&doc.title());
    }
}

fn build_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let item = |id: &str, label: &str, keys: &str| {
        MenuItemBuilder::with_id(id, label)
            .accelerator(keys)
            .build(app)
    };
    // Quit and Close go through the window's close request, which asks about unsaved changes
    // (the predefined Quit item would end the app without asking).
    let quit = item("quit", "Quit umlaut", "CmdOrCtrl+Q")?;
    let updates = MenuItemBuilder::with_id("check-updates", "Check for Updates…").build(app)?;
    let recent = SubmenuBuilder::with_id(app, RECENT_MENU, "Open Recent").build()?;
    let file = SubmenuBuilder::new(app, "File")
        .item(&item("library", "Library", "CmdOrCtrl+Shift+L")?)
        .separator()
        .item(&item("new", "New", "CmdOrCtrl+N")?)
        .item(&item("open", "Open…", "CmdOrCtrl+O")?)
        .item(&recent)
        .separator()
        .item(&item("save", "Save", "CmdOrCtrl+S")?)
        .item(&item("save-as", "Save As…", "CmdOrCtrl+Shift+S")?)
        .separator()
        .item(&item("close", "Close Window", "CmdOrCtrl+W")?);
    // Undo and redo are left to the web app (its editor history), not the webview's.
    let edit = SubmenuBuilder::new(app, "Edit")
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;

    #[cfg(target_os = "macos")]
    let menu = {
        let app_menu = SubmenuBuilder::new(app, "umlaut")
            .about(None)
            .item(&updates)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&quit)
            .build()?;
        Menu::with_items(app, &[&app_menu, &file.build()?, &edit, &window])?
    };
    #[cfg(not(target_os = "macos"))]
    let menu = Menu::with_items(
        app,
        &[
            &file.separator().item(&quit).build()?,
            &edit,
            &window,
            &SubmenuBuilder::new(app, "Help").item(&updates).build()?,
        ],
    )?;
    Ok(menu)
}

fn recent_submenu<R: Runtime>(app: &AppHandle<R>) -> Option<Submenu<R>> {
    app.menu()?
        .items()
        .ok()?
        .into_iter()
        .find_map(|top| top.as_submenu()?.get(RECENT_MENU)?.as_submenu().cloned())
}

fn rebuild_recent_menu<R: Runtime>(app: &AppHandle<R>, recent: &Recent) {
    let Some(menu) = recent_submenu(app) else {
        return;
    };
    let build = || -> tauri::Result<()> {
        for old in menu.items()? {
            menu.remove(&old)?;
        }
        for (i, path) in recent.paths().iter().enumerate() {
            menu.append(&MenuItem::with_id(
                app,
                format!("recent:{i}"),
                path.display().to_string(),
                true,
                None::<&str>,
            )?)?;
        }
        if recent.paths().is_empty() {
            menu.append(&MenuItem::with_id(
                app,
                "recent-none",
                "No Recent Files",
                false,
                None::<&str>,
            )?)?;
        }
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        menu.append(&MenuItem::with_id(
            app,
            "recent-clear",
            "Clear Menu",
            !recent.paths().is_empty(),
            None::<&str>,
        )?)?;
        Ok(())
    };
    if let Err(e) = build() {
        eprintln!("cannot update the recent files menu: {e}");
    }
}

fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        "library" | "new" | "open" | "save" | "save-as" => {
            let _ = app.emit("menu", id);
        }
        "close" | "quit" => {
            if let Some(w) = app.get_webview_window(WINDOW) {
                let _ = w.close();
            }
        }
        "check-updates" => updates::check(app, true),
        "recent-clear" => {
            let mut s = lock(app);
            s.recent.clear();
            save_recent(app, &s);
        }
        _ => {
            let Some(i) = id
                .strip_prefix("recent:")
                .and_then(|i| i.parse::<usize>().ok())
            else {
                return;
            };
            let path = lock(app).recent.paths().get(i).cloned();
            if let Some(path) = path {
                let _ = app.emit("open-path", path);
            }
        }
    }
}

/// A file handed over by the OS ("Open With", double-click) or the command line.
fn open_external<R: Runtime>(app: &AppHandle<R>, path: PathBuf) {
    let mut s = lock(app);
    if s.started {
        drop(s);
        // Through the web app, which asks about unsaved changes first.
        let _ = app.emit("open-path", path);
    } else {
        s.pending = Some(path);
    }
}

/// First command-line argument that is not a flag (macOS may pass `-psn_…`).
fn path_argument() -> Option<PathBuf> {
    let arg = std::env::args_os()
        .skip(1)
        .find(|a| !a.to_string_lossy().starts_with('-'))?;
    std::path::absolute(arg).ok()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .menu(build_menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && lock(window.app_handle()).doc.dirty
            {
                api.prevent_close();
                let _ = window.emit("close-requested", ());
            }
        })
        .invoke_handler(tauri::generate_handler![
            startup,
            open_file,
            save_file,
            rename_file,
            write_export,
            new_file,
            set_dirty,
            close_window,
            library_list,
            library_set_root,
            library_create_folder,
            library_create_diagram,
            library_rename,
            library_trash,
            library_set_starred,
            library_set_diagram,
            library_open,
            versions_list,
            versions_read,
            versions_release,
            versions_update,
            versions_delete
        ])
        .setup(|app| {
            let handle = app.handle();
            if let Some(path) = path_argument() {
                open_external(handle, path);
            }
            let recent_file = app.path().app_config_dir()?.join("recent.json");
            let mut recent = Recent::load(&recent_file);
            recent.prune();
            let library = Library::load(
                app.path().app_config_dir()?.join("library.json"),
                app.path().document_dir()?.join("umlaut"),
            );
            let mut s = lock(handle);
            s.library = Some(library);
            s.recent_file = recent_file;
            s.recent = recent;
            save_recent(handle, &s);
            set_title(handle, &s.doc);
            drop(s);
            // Development builds are not released, so there is nothing to update them to.
            if !cfg!(debug_assertions) {
                updates::check(handle, false);
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the umlaut desktop app")
        .run(|app, event| {
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            if let tauri::RunEvent::Opened { urls } = &event
                && let Some(path) = urls.iter().find_map(|u| u.to_file_path().ok())
            {
                open_external(app, path);
            }
            let _ = (app, event);
        });
}

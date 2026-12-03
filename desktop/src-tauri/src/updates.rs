//! Updates from GitHub Releases (`latest.json`, see `plugins.updater` in tauri.conf.json).
//!
//! The app checks once at startup, quietly, and again when the user picks Check for Updates…,
//! which also reports "up to date" and errors. Installing restarts the app (on Windows the
//! installer ends it), so it never starts while the diagram has unsaved changes.

use tauri::{AppHandle, Runtime};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

/// Checks for an update in the background. `manual` reports every outcome, not just a new version.
pub fn check<R: Runtime>(app: &AppHandle<R>, manual: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = run(&app, manual).await {
            eprintln!("update check failed: {e}");
            if manual {
                message(
                    &app,
                    MessageDialogKind::Error,
                    &format!("Could not check for updates: {e}"),
                );
            }
        }
    });
}

async fn run<R: Runtime>(app: &AppHandle<R>, manual: bool) -> tauri_plugin_updater::Result<()> {
    let Some(update) = app.updater()?.check().await? else {
        if manual {
            message(
                app,
                MessageDialogKind::Info,
                &format!(
                    "umlaut {} is the latest version.",
                    app.package_info().version
                ),
            );
        }
        return Ok(());
    };
    let install = app
        .dialog()
        .message(format!(
            "umlaut {} is available (you have {}). Install it and restart?",
            update.version, update.current_version
        ))
        .title("Update available")
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Install and Restart".into(),
            "Later".into(),
        ))
        .blocking_show();
    if !install {
        return Ok(());
    }
    let bytes = update.download(|_, _| {}, || {}).await?;
    // Checked after the download, right before installing: the user may have edited meanwhile.
    if super::is_dirty(app) {
        message(
            app,
            MessageDialogKind::Warning,
            "Save your diagram first, then choose Check for Updates… again.",
        );
        return Ok(());
    }
    update.install(bytes)?;
    app.restart();
}

fn message<R: Runtime>(app: &AppHandle<R>, kind: MessageDialogKind, text: &str) {
    app.dialog()
        .message(text)
        .title("umlaut")
        .kind(kind)
        .blocking_show();
}

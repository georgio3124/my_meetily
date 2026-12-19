use tauri::{AppHandle, Emitter};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const RECORDING_SHORTCUT: &str = "Ctrl+Alt+R";

// Register only after the frontend listener is ready. Keep the registration for
// the app's lifetime, including route changes and webview reloads.
#[tauri::command]
pub fn register_recording_shortcut(app: AppHandle) -> Result<(), String> {
    if app.global_shortcut().is_registered(RECORDING_SHORTCUT) {
        return Ok(());
    }

    app.global_shortcut()
        .on_shortcut(RECORDING_SHORTCUT, |app, _, event| {
            // Release fires once per gesture, unlike repeated key-down events.
            if event.state == ShortcutState::Released {
                if let Err(error) = app.emit("recording-shortcut-toggle", ()) {
                    log::error!("Failed to dispatch recording shortcut: {error}");
                }
            }
        })
        .map_err(|error| {
            log::warn!("Failed to register recording shortcut: {error}");
            "Ctrl + Alt + R is unavailable. It may already be used by another application."
                .to_string()
        })
}

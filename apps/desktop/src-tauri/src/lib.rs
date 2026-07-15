use std::sync::Mutex;
use tauri::{Manager, RunEvent};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

/// Porta fixa do servidor sidecar — estável para que outros dispositivos na
/// LAN possam apontar ao mesmo endereço (docs/07_Desktop.md).
const SIDECAR_PORT: &str = "8722";

struct Sidecar(Mutex<Option<CommandChild>>);

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(Sidecar(Mutex::new(None)))
        .setup(|app| {
            // Modo cliente puro (ligar a um servidor remoto sem arrancar o local).
            if std::env::var("ATLAS_NO_SIDECAR").is_ok() {
                return Ok(());
            }
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("atlas.db");
            let (_events, child) = app
                .shell()
                .sidecar("atlas-server")?
                .env("ATLAS_PORT", SIDECAR_PORT)
                .env("ATLAS_HOST", "127.0.0.1")
                .env("ATLAS_EDITION", "personal")
                .env("ATLAS_DB", db_path.to_string_lossy().to_string())
                .env("ATLAS_PARENT_PID", std::process::id().to_string())
                .spawn()?;
            app.state::<Sidecar>().0.lock().unwrap().replace(child);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao arrancar o Atlas Desktop")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}

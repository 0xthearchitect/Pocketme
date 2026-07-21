use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, WindowEvent};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_window_state::StateFlags;

/// Porta fixa do servidor sidecar — estável para que outros dispositivos na
/// LAN possam apontar ao mesmo endereço (docs/07_Desktop.md).
const SIDECAR_PORT: &str = "8722";

struct Sidecar(Mutex<Option<CommandChild>>);

/// Mostra ou esconde o widget. É o gesto central do pocket: a app vive na
/// bandeja e aparece quando é precisa.
fn toggle_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    // Em Linux (StatusNotifier/appindicator) o clique no ícone não gera evento:
    // o menu é o caminho garantido para mostrar/esconder.
    let toggle = MenuItem::with_id(app, "toggle", "Mostrar/Esconder", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Sair do Pocketme", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &quit])?;

    TrayIconBuilder::with_id("pocketme-tray")
        .icon(app.default_window_icon().unwrap().clone())
        .tooltip("Pocketme")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "toggle" => toggle_main_window(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn run() {
    // Se a janela transparente aparecer com fundo preto (WebKitGTK com
    // renderer DMA-BUF, típico em NVIDIA), descomentar:
    // std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");

    // Em Wayland, gtk_window_set_keep_above() (usado pelo setAlwaysOnTop) é um
    // no-op — só o compositor decide a ordem de empilhamento, nunca o cliente.
    // Forçar o GTK a correr via XWayland faz o pedido chegar como
    // _NET_WM_STATE_ABOVE, que o KWin (e a maioria dos WMs X11) honra.
    #[cfg(target_os = "linux")]
    std::env::set_var("GDK_BACKEND", "x11");

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_notification::init())
        // Posição e tamanho do widget persistem entre arranques; a visibilidade
        // não, para a janela abrir sempre à vista.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION)
                .build(),
        )
        .manage(Sidecar(Mutex::new(None)))
        // Fechar não sai: esconde para a bandeja. Sair é só pelo menu do tray.
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .setup(|app| {
            build_tray(app.handle())?;

            // Modo cliente puro (ligar a um servidor remoto sem arrancar o local).
            if std::env::var("POCKETME_NO_SIDECAR").is_ok() {
                return Ok(());
            }
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("pocketme.db");
            let (_events, child) = app
                .shell()
                .sidecar("pocketme-server")?
                .env("POCKETME_PORT", SIDECAR_PORT)
                // 0.0.0.0 (todas as interfaces), não 127.0.0.1: a porta fixa
                // acima só serve de LAN se o servidor de facto escutar na
                // interface de rede. Com loopback, outros dispositivos da LAN
                // (que o Dashboard convida a ligar, mostrando o IP do wlan0)
                // apanham "Server unreachable". O acesso é protegido por
                // login (password argon2 + token Bearer), por isso expor na
                // LAN é o comportamento pretendido, não um risco acrescido.
                .env("POCKETME_HOST", "0.0.0.0")
                .env("POCKETME_EDITION", "personal")
                // Liga as apps do módulo Services a containers Docker reais. O
                // sidecar corre como o utilizador (no grupo docker), por isso
                // fala com o daemon pelo socket sem sudo. Sem Docker no sistema,
                // o módulo cai sozinho no modelo de controlo.
                .env("POCKETME_DOCKER", "on")
                .env("POCKETME_DB", db_path.to_string_lossy().to_string())
                .env("POCKETME_PARENT_PID", std::process::id().to_string())
                .spawn()?;
            app.state::<Sidecar>().0.lock().unwrap().replace(child);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("erro ao arrancar o Pocketme Desktop")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(child) = app.state::<Sidecar>().0.lock().unwrap().take() {
                    let _ = child.kill();
                }
            }
        });
}

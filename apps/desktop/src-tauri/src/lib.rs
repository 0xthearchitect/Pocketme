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

/// Nome da CA local — tem de bater com LOCAL_CA_NAME no servidor (core/tls.ts).
const CA_NAME: &str = "Pocketme Local CA";

/// Caminho do certificado da CA local gerada pelo sidecar (só existe depois de
/// o HTTPS ter sido ligado uma vez).
fn local_ca_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("tls")
        .join("ca.pem"))
}

/// Adiciona a CA local à store de confiança do UTILIZADOR (sem root), para o
/// browser abrir as apps HTTPS (Vaultwarden) sem aviso. Reversível via
/// untrust_local_ca. O utilizador dispara isto explicitamente (botão nas
/// Definições) — a app só o faz a pedido dele, na sua própria máquina.
#[tauri::command]
fn trust_local_ca(app: AppHandle) -> Result<String, String> {
    let ca = local_ca_path(&app)?;
    if !ca.exists() {
        return Err("Certificate not found — turn on HTTPS first.".into());
    }
    install_ca(&ca.to_string_lossy())
}

#[tauri::command]
fn untrust_local_ca(app: AppHandle) -> Result<String, String> {
    let _ = &app;
    remove_ca()
}

#[cfg(target_os = "linux")]
fn which(bin: &str) -> Option<String> {
    let out = std::process::Command::new("which").arg(bin).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if p.is_empty() {
        None
    } else {
        Some(p)
    }
}

/// DBs NSS a atualizar no Linux: o do Chrome/Chromium (~/.pki/nssdb) + cada
/// profile do Firefox que tenha um cert9.db.
#[cfg(target_os = "linux")]
fn linux_nss_dbs(home: &str) -> Vec<String> {
    let mut dbs = vec![format!("sql:{home}/.pki/nssdb")];
    let ff = format!("{home}/.mozilla/firefox");
    if let Ok(rd) = std::fs::read_dir(&ff) {
        for e in rd.flatten() {
            if e.path().join("cert9.db").exists() {
                dbs.push(format!("sql:{}", e.path().to_string_lossy()));
            }
        }
    }
    dbs
}

#[cfg(target_os = "linux")]
fn install_ca(ca: &str) -> Result<String, String> {
    use std::process::Command;
    which("certutil").ok_or_else(|| {
        "certutil not found — install it (Arch: nss, Debian/Ubuntu: libnss3-tools).".to_string()
    })?;
    let home = std::env::var("HOME").map_err(|_| "no HOME".to_string())?;
    let nssdb = format!("{home}/.pki/nssdb");
    std::fs::create_dir_all(&nssdb).ok();
    // Cria a db do Chrome se ainda não existir (vazia, sem password).
    if !std::path::Path::new(&format!("{nssdb}/cert9.db")).exists() {
        let _ = Command::new("certutil")
            .args(["-N", "--empty-password", "-d", &format!("sql:{nssdb}")])
            .status();
    }
    let mut ok = 0;
    for db in linux_nss_dbs(&home) {
        // Idempotente: remove antes de (re)adicionar.
        let _ = Command::new("certutil").args(["-D", "-d", &db, "-n", CA_NAME]).status();
        let st = Command::new("certutil")
            .args(["-A", "-d", &db, "-t", "C,,", "-n", CA_NAME, "-i", ca])
            .status();
        if st.map(|s| s.success()).unwrap_or(false) {
            ok += 1;
        }
    }
    if ok == 0 {
        return Err("Could not add the certificate to any browser trust store.".into());
    }
    Ok(format!(
        "Certificate trusted in {ok} browser store(s). Fully quit and reopen your browser."
    ))
}

#[cfg(target_os = "linux")]
fn remove_ca() -> Result<String, String> {
    use std::process::Command;
    which("certutil").ok_or_else(|| "certutil not found.".to_string())?;
    let home = std::env::var("HOME").map_err(|_| "no HOME".to_string())?;
    for db in linux_nss_dbs(&home) {
        let _ = Command::new("certutil").args(["-D", "-d", &db, "-n", CA_NAME]).status();
    }
    Ok("Certificate trust removed. Restart your browser.".into())
}

#[cfg(target_os = "macos")]
fn install_ca(ca: &str) -> Result<String, String> {
    let home = std::env::var("HOME").map_err(|_| "no HOME".to_string())?;
    let keychain = format!("{home}/Library/Keychains/login.keychain-db");
    let st = std::process::Command::new("security")
        .args(["add-trusted-cert", "-r", "trustRoot", "-k", &keychain, ca])
        .status()
        .map_err(|e| e.to_string())?;
    if st.success() {
        Ok("Certificate trusted in your login keychain. Restart your browser.".into())
    } else {
        Err("Could not add the certificate to your keychain.".into())
    }
}

#[cfg(target_os = "macos")]
fn remove_ca() -> Result<String, String> {
    let _ = std::process::Command::new("security")
        .args(["delete-certificate", "-c", CA_NAME])
        .status();
    Ok("Certificate trust removed. Restart your browser.".into())
}

#[cfg(target_os = "windows")]
fn install_ca(ca: &str) -> Result<String, String> {
    let st = std::process::Command::new("certutil")
        .args(["-addstore", "-user", "-f", "Root", ca])
        .status()
        .map_err(|e| e.to_string())?;
    if st.success() {
        Ok("Certificate trusted in your user Root store. Restart your browser.".into())
    } else {
        Err("Could not add the certificate to the Root store.".into())
    }
}

#[cfg(target_os = "windows")]
fn remove_ca() -> Result<String, String> {
    let _ = std::process::Command::new("certutil")
        .args(["-delstore", "-user", "Root", CA_NAME])
        .status();
    Ok("Certificate trust removed. Restart your browser.".into())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    // Em Linux (StatusNotifier/appindicator) o clique no ícone não gera evento:
    // o menu é o caminho garantido para mostrar/esconder.
    let toggle = MenuItem::with_id(app, "toggle", "Show/Hide", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Pocketme", true, None::<&str>)?;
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
        .invoke_handler(tauri::generate_handler![trust_local_ca, untrust_local_ca])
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

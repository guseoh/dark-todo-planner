use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

pub fn configure(app: &AppHandle) -> tauri::Result<()> {
    app.plugin(tauri_plugin_autostart::init(
        tauri_plugin_autostart::MacosLauncher::LaunchAgent,
        Some(vec!["--minimized"]),
    ))?;
    app.plugin(tauri_plugin_notification::init())
}

#[tauri::command]
pub fn desktop_autostart(app: AppHandle, enabled: Option<bool>) -> Result<bool, String> {
    if cfg!(feature = "qa") { return Err("QA에서는 자동 실행을 설정할 수 없습니다.".into()); }
    let manager = app.autolaunch();
    match enabled {
        Some(true) => manager.enable().map_err(|error| error.to_string())?,
        Some(false) => manager.disable().map_err(|error| error.to_string())?,
        None => {}
    }
    manager.is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    if cfg!(feature = "qa") { return Err("QA에서는 알림을 표시하지 않습니다.".into()); }
    let clean = |value: String, limit| value.chars().filter(|character| !character.is_control()).take(limit).collect::<String>();
    app.notification().builder().title(clean(title, 80)).body(clean(body, 240)).show().map_err(|error| error.to_string())
}

/// Seconds since the last keyboard or mouse input anywhere in Windows. No input content is read.
#[tauri::command]
pub fn desktop_idle_seconds() -> Result<u32, String> {
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
    if unsafe { GetLastInputInfo(&mut info) } == 0 { return Err("마지막 입력 시각을 읽지 못했습니다.".into()); }
    // Both values are 32-bit milliseconds that wrap together every 49.7 days.
    Ok(unsafe { GetTickCount() }.wrapping_sub(info.dwTime) / 1000)
}

#[tauri::command]
pub async fn desktop_open_mini(app: AppHandle) -> Result<(), String> {
    if cfg!(feature = "qa") { return Err("QA에서는 미니 창을 열지 않습니다.".into()); }
    if let Some(window) = app.get_webview_window("mini") {
        window.unminimize().map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        return window.set_focus().map_err(|error| error.to_string());
    }
    WebviewWindowBuilder::new(&app, "mini", WebviewUrl::App("index.html".into()))
        .title("Tern 미니 창")
        .inner_size(340.0, 420.0)
        .min_inner_size(300.0, 360.0)
        .always_on_top(false)
        .build().map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn desktop_set_mini_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    if cfg!(feature = "qa") { return Err("QA에서는 미니 창을 열지 않습니다.".into()); }
    let window = app.get_webview_window("mini").ok_or("미니 창이 열려 있지 않습니다.")?;
    window.set_always_on_top(enabled).map_err(|error| error.to_string())
}

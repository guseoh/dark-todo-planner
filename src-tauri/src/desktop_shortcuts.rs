use crate::{desktop_window::DesktopWindowState, show_main_window};
use serde::Serialize;
use std::{collections::HashMap, sync::Mutex};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const ACTIONS: [&str; 3] = ["quick-add", "toggle-window", "toggle-timer"];

#[derive(Clone, Serialize)]
pub struct ShortcutStatus {
    action: String,
    shortcut: String,
    registered: bool,
}

#[derive(Default)]
pub struct DesktopShortcuts {
    entries: Mutex<HashMap<String, (ShortcutStatus, Option<Shortcut>)>>,
    updating: Mutex<()>,
}

fn parse(shortcut: &str) -> Result<Shortcut, String> {
    if shortcut.len() > 60 || !shortcut.split('+').any(|part| matches!(part.trim().to_ascii_lowercase().as_str(), "ctrl" | "control" | "alt" | "super" | "win" | "commandorcontrol")) {
        return Err("Ctrl, Alt 또는 Windows 키를 포함한 단축키를 입력하세요.".into());
    }
    shortcut.parse().map_err(|_| "단축키 형식이 올바르지 않습니다.".into())
}

fn dispatch(app: &AppHandle, action: &str) {
    let Some(window) = app.get_webview_window("main") else { return; };
    match action {
        "quick-add" => {
            show_main_window(app);
            let _ = window.emit("tern-open-quick-add", ());
        }
        "toggle-window" => {
            if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
                let _ = window.hide();
            } else {
                show_main_window(app);
            }
        }
        "toggle-timer" => { let _ = window.emit("tern-toggle-timer", ()); }
        _ => {}
    }
}

pub fn install(app: &AppHandle) -> tauri::Result<()> {
    app.manage(DesktopShortcuts::default());
    app.plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, shortcut, event| {
        if event.state() != ShortcutState::Pressed { return; }
        let shortcuts = app.state::<DesktopShortcuts>();
        let action = shortcuts.entries.lock().ok().and_then(|entries| entries.iter()
            .find(|(_, (_, registered))| registered.as_ref() == Some(shortcut))
            .map(|(action, _)| action.clone()));
        if let Some(action) = action { dispatch(app, &action); }
    }).build())?;
    let preferences = app.state::<DesktopWindowState>().shortcuts();
    let shortcuts = app.state::<DesktopShortcuts>();
    let mut entries = shortcuts.entries.lock().expect("desktop shortcuts mutex poisoned");
    for action in ACTIONS {
        let shortcut = preferences.get(action).cloned().unwrap_or_else(|| {
            if action == "quick-add" { "Ctrl+Shift+K".into() } else { String::new() }
        });
        let registered = parse(&shortcut).ok().filter(|value| app.global_shortcut().register(value.clone()).is_ok());
        entries.insert(action.into(), (ShortcutStatus { action: action.into(), shortcut, registered: registered.is_some() }, registered));
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_shortcut_status(app: AppHandle) -> Result<Vec<ShortcutStatus>, String> {
    let shortcuts = app.try_state::<DesktopShortcuts>().ok_or("전역 단축키를 사용할 수 없습니다.")?;
    let entries = shortcuts.entries.lock().map_err(|_| "단축키 상태를 읽지 못했습니다.")?;
    Ok(ACTIONS.iter().filter_map(|action| entries.get(*action).map(|(value, _)| value.clone())).collect())
}

#[tauri::command]
pub async fn desktop_set_shortcut(app: AppHandle, action: String, shortcut: String, preferences: State<'_, DesktopWindowState>) -> Result<(), String> {
    let shortcuts = app.try_state::<DesktopShortcuts>().ok_or("전역 단축키를 사용할 수 없습니다.")?;
    if !ACTIONS.contains(&action.as_str()) { return Err("알 수 없는 단축키 동작입니다.".into()); }
    let _updating = shortcuts.updating.lock().map_err(|_| "단축키를 바꾸지 못했습니다.")?;
    let previous = shortcuts.entries.lock().map_err(|_| "단축키를 읽지 못했습니다.")?
        .get(&action).and_then(|(_, key)| key.clone());
    let shortcut = shortcut.trim().to_string();
    let parsed = if shortcut.is_empty() { None } else { Some(parse(&shortcut)?) };
    let manager = app.global_shortcut();
    if parsed != previous {
        if let Some(key) = parsed.clone() {
            manager.register(key).map_err(|_| "이미 사용 중이거나 등록할 수 없는 단축키입니다.")?;
        }
    }
    if let Err(error) = preferences.set_shortcut(action.clone(), shortcut.clone()) {
        if parsed != previous {
            if let Some(key) = parsed { let _ = manager.unregister(key); }
        }
        return Err(error);
    }
    if parsed != previous {
        if let Some(key) = previous { let _ = manager.unregister(key); }
    }
    shortcuts.entries.lock().map_err(|_| "단축키를 바꾸지 못했습니다.")?.insert(
        action.clone(), (ShortcutStatus { action, shortcut, registered: parsed.is_some() }, parsed),
    );
    Ok(())
}

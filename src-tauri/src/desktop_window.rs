use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::{Path, PathBuf}, sync::{mpsc, Mutex}, time::Duration};
use tauri::{LogicalSize, PhysicalPosition, PhysicalSize, WebviewWindow, Window};

#[derive(Clone, Copy, Deserialize, Serialize)]
struct WindowPlacement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum CloseBehavior {
    #[default]
    Tray,
    Quit,
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopPreferences {
    close_behavior: CloseBehavior,
    #[serde(default)]
    shortcuts: HashMap<String, String>,
}

pub struct DesktopWindowState {
    placement: Mutex<Option<WindowPlacement>>,
    placement_writer: mpsc::Sender<WindowPlacement>,
    preferences: Mutex<DesktopPreferences>,
    preference_path: PathBuf,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

fn write_json(path: &Path, value: &impl Serialize) -> std::io::Result<()> {
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, serde_json::to_vec(value)?)?;
    std::fs::rename(temporary, path)
}

fn visible_on(placement: WindowPlacement, x: i32, y: i32, width: u32, height: u32) -> bool {
    let left = i64::from(placement.x);
    let top = i64::from(placement.y);
    let monitor_left = i64::from(x);
    let monitor_top = i64::from(y);
    let horizontal = (left + i64::from(placement.width)).min(monitor_left + i64::from(width)) - left.max(monitor_left);
    let vertical = (top + i64::from(placement.height)).min(monitor_top + i64::from(height)) - top.max(monitor_top);
    horizontal >= 120 && vertical >= 72 && top >= monitor_top
}

impl DesktopWindowState {
    pub fn new(directory: &Path) -> Self {
        let placement_path = directory.join("window-state.json");
        let placement = read_json(&placement_path);
        let (placement_writer, receiver) = mpsc::channel();
        std::thread::spawn(move || {
            while let Ok(mut latest) = receiver.recv() {
                while let Ok(next) = receiver.recv_timeout(Duration::from_millis(300)) {
                    latest = next;
                }
                if write_json(&placement_path, &latest).is_err() {
                    eprintln!("Tern could not save its window placement.");
                }
            }
        });
        let preference_path = directory.join("desktop_preferences.json");
        Self { placement: Mutex::new(placement), placement_writer,
            preferences: Mutex::new(read_json(&preference_path).unwrap_or_default()), preference_path }
    }

    pub fn restore(&self, window: &WebviewWindow) {
        let Some(saved) = *self.placement.lock().expect("window placement mutex poisoned") else { return; };
        let monitors = window.available_monitors().unwrap_or_default();
        if saved.width >= 480 && saved.height >= 360 && monitors.iter().any(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            saved.width <= size.width && saved.height <= size.height
                && visible_on(saved, position.x, position.y, size.width, size.height)
        }) {
            let _ = window.set_size(PhysicalSize::new(saved.width, saved.height));
            let _ = window.set_position(PhysicalPosition::new(saved.x, saved.y));
            if saved.maximized { let _ = window.maximize(); }
        } else {
            let _ = window.set_size(LogicalSize::new(1160.0, 780.0));
            let _ = window.center();
        }
    }

    pub fn record(&self, window: &Window) {
        if window.is_minimized().unwrap_or(false) { return; }
        let Ok(maximized) = window.is_maximized() else { return; };
        let mut last = self.placement.lock().expect("window placement mutex poisoned");
        let placement = if maximized {
            let Some(previous) = *last else { return; };
            WindowPlacement { maximized, ..previous }
        } else {
            let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else { return; };
            WindowPlacement { x: position.x, y: position.y, width: size.width, height: size.height, maximized }
        };
        *last = Some(placement);
        let _ = self.placement_writer.send(placement);
    }

    pub fn close_behavior(&self) -> CloseBehavior {
        self.preferences.lock().expect("desktop preferences mutex poisoned").close_behavior
    }

    pub fn set_close_behavior(&self, close_behavior: CloseBehavior) -> Result<CloseBehavior, String> {
        let mut preferences = self.preferences.lock().map_err(|_| "창 설정을 읽지 못했습니다.")?;
        let mut next = preferences.clone();
        next.close_behavior = close_behavior;
        write_json(&self.preference_path, &next).map_err(|_| "창 설정을 저장하지 못했습니다.")?;
        *preferences = next;
        Ok(close_behavior)
    }

    pub fn shortcuts(&self) -> HashMap<String, String> {
        self.preferences.lock().expect("desktop preferences mutex poisoned").shortcuts.clone()
    }

    pub fn set_shortcut(&self, action: String, shortcut: String) -> Result<(), String> {
        let mut preferences = self.preferences.lock().map_err(|_| "단축키 설정을 읽지 못했습니다.")?;
        let mut next = preferences.clone();
        next.shortcuts.insert(action, shortcut);
        write_json(&self.preference_path, &next).map_err(|_| "단축키 설정을 저장하지 못했습니다.")?;
        *preferences = next;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn disconnected_monitor_placement_is_outside_remaining_screen() {
        let placement = WindowPlacement { x: -1100, y: 30, width: 1000, height: 700, maximized: false };
        assert!(visible_on(placement, -1920, 0, 1920, 1080));
        assert!(!visible_on(placement, 0, 0, 1920, 1080));
        assert!(!visible_on(WindowPlacement { y: -500, ..placement }, -1920, 0, 1920, 1080));
    }
}

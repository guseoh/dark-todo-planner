import { invoke, isTauri } from "@tauri-apps/api/core";

export type NotificationPreferences = { reminders: boolean; goal: boolean; longTimer: boolean; blocks: boolean; idle: boolean };
const key = "dark-todo-planner:desktop-notifications";
const deliveredKey = "dark-todo-planner:desktop-delivered";
const defaults: NotificationPreferences = { reminders: false, goal: false, longTimer: false, blocks: false, idle: false };
export const NOTIFICATION_PREFERENCES_CHANGED = "tern:notification-preferences";
export const desktopNotificationsAvailable = () => isTauri() && import.meta.env.VITE_TERN_QA !== "1";

export function readNotificationPreferences(): NotificationPreferences {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<NotificationPreferences>;
    return { reminders: parsed.reminders === true, goal: parsed.goal === true, longTimer: parsed.longTimer === true, blocks: parsed.blocks === true, idle: parsed.idle === true };
  } catch { return defaults; }
}

export function writeNotificationPreferences(preferences: NotificationPreferences) {
  localStorage.setItem(key, JSON.stringify(preferences));
  window.dispatchEvent(new Event(NOTIFICATION_PREFERENCES_CHANGED));
}

export async function notifyDesktopOnce(id: string, title: string, body: string) {
  if (!desktopNotificationsAvailable()) return;
  const now = Date.now();
  const read = () => JSON.parse(localStorage.getItem(deliveredKey) ?? "{}") as Record<string, number>;
  try {
    const delivered = read();
    if (delivered[id]) return;
    for (const [entry, time] of Object.entries(delivered)) {
      if (now - time > 48 * 60 * 60_000) delete delivered[entry];
    }
    delivered[id] = now;
    localStorage.setItem(deliveredKey, JSON.stringify(delivered));
    try { await invoke("desktop_notify", { title, body }); }
    catch {
      const next = read();
      if (next[id] === now) { delete next[id]; localStorage.setItem(deliveredKey, JSON.stringify(next)); }
    }
  } catch { /* Do not repeat notifications if the local delivery log is unavailable. */ }
}

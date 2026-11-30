import { useEffect, useState } from "react";
import { useTimeEntries } from "../../hooks/useTimeEntries";
import { api } from "../../lib/api/client";
import { todayKey } from "../../lib/date";
import {
  desktopNotificationsAvailable, NOTIFICATION_PREFERENCES_CHANGED, notifyDesktopOnce, readNotificationPreferences,
} from "../../lib/desktopNotifications";
import { intervalOnDay } from "../../lib/timeTracking";
import { useTimeTracking } from "./TimeTrackingContext";

function GoalNotifications() {
  const timer = useTimeTracking();
  const day = todayKey();
  const { entries, loaded } = useTimeEntries(day, day);
  useEffect(() => {
    if (!loaded || !timer?.dailyGoalMinutes) return;
    const check = () => {
      const elapsed = entries.reduce((total, item) => total + Date.parse(item.endedAt) - Date.parse(item.startedAt), 0) / 60_000;
      const active = timer.active ? intervalOnDay(timer.active.startedAt, new Date(Date.now() + timer.offsetMs).toISOString(), day) : null;
      if (elapsed + (active ? active.end - active.start : 0) >= timer.dailyGoalMinutes) {
        void notifyDesktopOnce(`goal:${day}`, "일일 목표 달성", `오늘의 시간 목표 ${timer.dailyGoalMinutes}분을 채웠습니다.`);
      }
    };
    check();
    const handle = window.setInterval(check, 60_000);
    return () => window.clearInterval(handle);
  }, [day, entries, loaded, timer]);
  return null;
}

export function DesktopNotifications() {
  const [preferences, setPreferences] = useState(readNotificationPreferences);
  const timer = useTimeTracking();
  useEffect(() => {
    if (!desktopNotificationsAvailable()) return;
    const reread = () => setPreferences(readNotificationPreferences());
    window.addEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
    return () => window.removeEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
  }, []);
  useEffect(() => {
    if (!desktopNotificationsAvailable() || !preferences.reminders) return;
    let cancelled = false;
    const check = async () => {
      try {
        const { reminders } = await api<{ reminders: Array<{ id: string; title: string; remindAt: string }> }>("/api/desktop/reminders");
        for (const item of reminders) {
          if (cancelled) break;
          await notifyDesktopOnce(`reminder:${item.id}:${item.remindAt}`, "할 일 리마인더", item.title);
        }
      } catch { /* The next poll will retry. */ }
    };
    void check();
    const handle = window.setInterval(() => void check(), 60_000);
    return () => { cancelled = true; window.clearInterval(handle); };
  }, [preferences.reminders]);
  useEffect(() => {
    const active = timer?.active;
    if (!desktopNotificationsAvailable() || !preferences.longTimer || !active) return;
    const check = () => {
      const hours = (Date.now() + (timer?.offsetMs ?? 0) - Date.parse(active.startedAt)) / 3_600_000;
      const mark = hours >= 4 ? 4 : hours >= 2 ? 2 : 0;
      if (mark) void notifyDesktopOnce(`timer:${active.startedAt}:${mark}`, "장시간 타이머 측정", `“${active.todoTitle}” 측정이 ${mark}시간을 넘겼습니다.`);
    };
    check();
    const handle = window.setInterval(check, 60_000);
    return () => window.clearInterval(handle);
  }, [preferences.longTimer, timer?.active, timer?.offsetMs]);
  return desktopNotificationsAvailable() && preferences.goal ? <GoalNotifications /> : null;
}

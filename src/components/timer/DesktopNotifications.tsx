import { useEffect, useRef, useState } from "react";
import { useTimeEntries } from "../../hooks/useTimeEntries";
import { api } from "../../lib/api/client";
import { toDateKey, todayKey } from "../../lib/date";
import {
  desktopNotificationsAvailable, NOTIFICATION_PREFERENCES_CHANGED, notifyDesktopOnce, readNotificationPreferences,
} from "../../lib/desktopNotifications";
import { TIME_BLOCKS_CHANGED, startingBlocks } from "../../lib/timeBlock";
import { intervalOnDay } from "../../lib/timeTracking";
import type { TimeBlock } from "../../types/time";
import type { Todo } from "../../types/todo";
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

const BLOCK_REFRESH_MS = 5 * 60_000;

function BlockNotifications({ todos }: { todos: Todo[] }) {
  const todosRef = useRef(todos);
  todosRef.current = todos;
  useEffect(() => {
    let live = true;
    let blocks: TimeBlock[] = [];
    let loadedAt = 0;
    const check = async (reload = false) => {
      const now = new Date();
      const date = toDateKey(now); // blocks keep their calendar date, not the 03:00 planner day
      if (reload || now.getTime() - loadedAt >= BLOCK_REFRESH_MS || blocks.some((block) => block.date !== date)) {
        try {
          blocks = (await api<{ timeBlocks: TimeBlock[] }>(`/api/time-blocks?from=${date}&to=${date}`)).timeBlocks;
          loadedAt = now.getTime();
        } catch { /* Keep the last known blocks; the next check retries. */ }
      }
      if (!live) return;
      const closed = new Set(todosRef.current.filter((todo) => todo.completed || todo.archived).map((todo) => todo.id));
      for (const block of startingBlocks(blocks, now, closed)) {
        await notifyDesktopOnce(`block:${block.id}:${block.date}:${block.startTime}`, "계획한 시간입니다", `${block.startTime}–${block.endTime} ${block.title}`);
      }
    };
    const changed = () => void check(true);
    void check();
    window.addEventListener(TIME_BLOCKS_CHANGED, changed);
    const handle = window.setInterval(() => void check(), 30_000);
    return () => { live = false; window.removeEventListener(TIME_BLOCKS_CHANGED, changed); window.clearInterval(handle); };
  }, []);
  return null;
}

export function DesktopNotifications({ todos }: { todos: Todo[] }) {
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
  if (!desktopNotificationsAvailable()) return null;
  return <>{preferences.goal ? <GoalNotifications /> : null}{preferences.blocks ? <BlockNotifications todos={todos} /> : null}</>;
}

import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api/client";
import { markRemindersSeen, passedReminderKey, readSeenReminders, unseenReminders, type PassedReminder } from "../lib/passedReminders";
import type { Todo } from "../types/todo";

const REFRESH_MS = 5 * 60_000;
const FOCUS_THROTTLE_MS = 30_000;

export function usePassedReminders(todos: Todo[], enabled: boolean) {
  const [reminders, setReminders] = useState<PassedReminder[]>([]);
  const [seen, setSeen] = useState(() => readSeenReminders(localStorage));

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    let requestedAt = 0;
    const load = () => {
      if (document.hidden) return;
      requestedAt = Date.now();
      // Offline, or a server without this route yet: keep what is shown and try again later.
      api<{ reminders: PassedReminder[] }>("/api/reminders/passed").then((result) => { if (active) setReminders(result.reminders); }).catch(() => undefined);
    };
    const returned = () => { if (Date.now() - requestedAt >= FOCUS_THROTTLE_MS) load(); };
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    window.addEventListener("focus", returned);
    document.addEventListener("visibilitychange", returned);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [enabled]);

  const items = useMemo(() => unseenReminders(reminders, seen, todos), [reminders, seen, todos]);
  const markSeen = useCallback((targets: PassedReminder[]) => {
    const saved = markRemindersSeen(localStorage, targets.map(passedReminderKey), Date.now());
    setSeen((current) => ({ ...current, ...saved }));
  }, []);
  return { items, markSeen };
}

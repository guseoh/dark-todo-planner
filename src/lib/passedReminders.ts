import type { Todo } from "../types/todo";
import type { ReminderDelivery } from "./todoReminder";

export type PassedReminder = { id: string; todoId: string; title: string; remindAt: string; deliveryMode: ReminderDelivery };

const SEEN_KEY = "dark-todo-planner:reminders-seen";
const KEEP_SEEN_MS = 14 * 24 * 60 * 60_000; // longer than the seven days the server returns

/** A rescheduled reminder is a new one, so the time is part of the key. */
export const passedReminderKey = ({ id, remindAt }: Pick<PassedReminder, "id" | "remindAt">) => `${id}:${remindAt}`;

type SeenStorage = Pick<Storage, "getItem" | "setItem">;

export function readSeenReminders(storage: SeenStorage): Record<string, number> {
  try {
    const value: unknown = JSON.parse(storage.getItem(SEEN_KEY) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, number> : {};
  } catch { return {}; }
}

export function markRemindersSeen(storage: SeenStorage, keys: string[], now: number): Record<string, number> {
  const seen = Object.fromEntries(Object.entries(readSeenReminders(storage)).filter(([, time]) => now - time < KEEP_SEEN_MS));
  for (const key of keys) seen[key] = now;
  try { storage.setItem(SEEN_KEY, JSON.stringify(seen)); } catch { /* Seen only until the app restarts. */ }
  return seen;
}

/** What still deserves attention: not seen, and its Todo is still open. Titles follow later edits. */
export function unseenReminders(reminders: PassedReminder[], seen: Record<string, number>, todos: Pick<Todo, "id" | "title" | "completed" | "archived">[]) {
  const open = new Map(todos.filter((todo) => !todo.completed && !todo.archived).map((todo) => [todo.id, todo]));
  return reminders.flatMap((reminder) => {
    const todo = open.get(reminder.todoId);
    return todo && !seen[passedReminderKey(reminder)] ? [{ ...reminder, title: todo.title }] : [];
  });
}

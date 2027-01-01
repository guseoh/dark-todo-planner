import { describe, expect, it } from "vitest";
import { markRemindersSeen, passedReminderKey, readSeenReminders, unseenReminders, type PassedReminder } from "./passedReminders";

const reminder: PassedReminder = { id: "r1", todoId: "t1", title: "옛 제목", remindAt: "2027-01-02T06:00:00.000Z", deliveryMode: "DESKTOP" };
const todo = { id: "t1", title: "치과", completed: false, archived: false };
const now = Date.parse("2027-01-02T07:00:00.000Z");
const memory = (initial: string | null = null) => {
  let value = initial;
  return { getItem: () => value, setItem: (_key: string, next: string) => { value = next; } };
};

describe("passed reminders", () => {
  it("lists an unseen reminder under the Todo's current title", () => {
    expect(unseenReminders([reminder], {}, [todo])).toEqual([{ ...reminder, title: "치과" }]);
  });

  it("drops reminders whose Todo is completed, archived, or gone", () => {
    expect(unseenReminders([reminder], {}, [{ ...todo, completed: true }])).toEqual([]);
    expect(unseenReminders([reminder], {}, [{ ...todo, archived: true }])).toEqual([]);
    expect(unseenReminders([reminder], {}, [])).toEqual([]);
  });

  it("remembers what was seen, but shows the same Todo again after rescheduling", () => {
    const storage = memory();
    markRemindersSeen(storage, [passedReminderKey(reminder)], now);
    const seen = readSeenReminders(storage);
    expect(unseenReminders([reminder], seen, [todo])).toEqual([]);
    expect(unseenReminders([{ ...reminder, remindAt: "2027-01-02T06:30:00.000Z" }], seen, [todo])).toHaveLength(1);
  });

  it("forgets old entries and survives unreadable or full storage", () => {
    const storage = memory(JSON.stringify({ old: now - 15 * 24 * 60 * 60_000, recent: now - 60_000 }));
    expect(markRemindersSeen(storage, ["new"], now)).toEqual({ recent: now - 60_000, new: now });
    expect(readSeenReminders(memory("{broken"))).toEqual({});
    expect(readSeenReminders(memory("[1]"))).toEqual({});
    expect(markRemindersSeen({ getItem: () => null, setItem: () => { throw new Error("full"); } }, ["new"], now)).toEqual({ new: now });
  });
});

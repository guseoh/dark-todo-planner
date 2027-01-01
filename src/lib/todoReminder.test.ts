import { describe, expect, it } from "vitest";
import { reminderChanged, reminderDraft, reminderNotes, reminderStatus, toDateTimeInput, type Reminder } from "./todoReminder";

const reminder: Reminder = { remindAt: "2027-01-05T06:00:00.000Z", status: "PENDING", sentAt: null, deliveryMode: "DESKTOP" };
const before = Date.parse("2027-01-05T05:00:00.000Z");
const after = Date.parse("2027-01-05T07:00:00.000Z");

describe("reminder form", () => {
  it("starts from the saved reminder, and treats a cancelled one as none", () => {
    expect(reminderDraft(reminder, true, "on")).toEqual({ at: toDateTimeInput(reminder.remindAt), delivery: "DESKTOP" });
    expect(reminderDraft({ ...reminder, status: "CANCELLED" }, true, "on").at).toBe("");
  });
  it("defaults a new reminder to a channel that can deliver it", () => {
    expect(reminderDraft(null, true, "on").delivery).toBe("DISCORD");
    expect(reminderDraft(null, false, "off").delivery).toBe("DESKTOP");
    expect(reminderDraft(null, false, "unavailable").delivery).toBe("DISCORD");
  });
  it("ignores the channel while no time is set", () => {
    expect(reminderChanged({ at: "", delivery: "BOTH" }, { at: "", delivery: "DISCORD" })).toBe(false);
    expect(reminderChanged({ at: "2027-01-05T15:00", delivery: "BOTH" }, { at: "2027-01-05T15:00", delivery: "DISCORD" })).toBe(true);
  });
});

describe("reminder notes", () => {
  it("describes only the chosen channel", () => {
    expect(reminderNotes("DISCORD", true, "off").map(({ text }) => text).join()).not.toContain("Windows");
    expect(reminderNotes("DESKTOP", false, "on").map(({ text }) => text).join()).not.toContain("Discord");
    expect(reminderNotes("BOTH", true, "on")).toHaveLength(2);
  });
  it("offers to turn Windows notifications on only when this PC has them off", () => {
    expect(reminderNotes("DESKTOP", true, "off")[0]).toMatchObject({ warning: true, enable: true });
    expect(reminderNotes("DESKTOP", true, "unavailable")[0].enable).toBeUndefined();
  });
  it("warns when Discord cannot deliver", () => {
    expect(reminderNotes("DISCORD", false, "on")).toMatchObject([{ warning: true }]);
  });
});

describe("reminder status", () => {
  it("does not call a passed Windows reminder scheduled or delivered", () => {
    expect(reminderStatus(reminder, before)).toBe("예약됨");
    expect(reminderStatus(reminder, after)).toBe("예약 시각이 지났습니다.");
    expect(reminderStatus({ ...reminder, status: "SENT", deliveryMode: "BOTH" }, after)).toBe("Discord로 보냈습니다.");
    expect(reminderStatus({ ...reminder, status: "CANCELLED" }, after)).toBe("");
  });
});

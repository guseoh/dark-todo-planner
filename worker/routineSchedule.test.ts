import { describe, expect, it } from "vitest";
import { isRoutineDue, nextRoutineDate, parseRoutineSchedule } from "./routineSchedule";

const schedule = (value: Parameters<typeof parseRoutineSchedule>[0]) => parseRoutineSchedule(value);

describe("routine schedule", () => {
  it("keeps the weekly behaviour of routines saved before repeat rules", () => {
    const weekly = schedule({ autoRunDays: "[1,3]" });
    expect(weekly).toEqual({ autoRunDays: [1, 3], repeatKind: "WEEKLY", repeatAnchor: null, repeatMonthDay: null, paused: false });
    expect(isRoutineDue(weekly, "2027-01-04")).toBe(true);
    expect(isRoutineDue(weekly, "2027-01-05")).toBe(false);
  });

  it("runs every other Monday-based week", () => {
    const biweekly = schedule({ autoRunDays: [0, 1], repeatKind: "BIWEEKLY", repeatAnchor: "2027-01-06" });
    expect(["2027-01-04", "2027-01-10", "2027-01-11", "2027-01-17", "2027-01-18", "2026-12-21", "2026-12-28"].map((date) => isRoutineDue(biweekly, date)))
      .toEqual([true, true, false, false, true, true, false]);
  });

  it("uses the last day of shorter months", () => {
    const monthly = schedule({ repeatKind: "MONTHLY", repeatMonthDay: 31 });
    expect(["2027-01-31", "2027-02-27", "2027-02-28", "2028-02-28", "2028-02-29", "2027-04-30"].map((date) => isRoutineDue(monthly, date)))
      .toEqual([true, false, true, false, true, true]);
    expect(nextRoutineDate(monthly, "2027-02-01")).toBe("2027-02-28");
  });

  it("does nothing while paused or without a day", () => {
    expect(nextRoutineDate(schedule({ autoRunDays: [1], paused: 1 }), "2027-01-04")).toBeNull();
    expect(nextRoutineDate(schedule({}), "2027-01-04")).toBeNull();
  });

  it("falls back to weekly for incomplete backup values", () => {
    expect(schedule({ repeatKind: "MONTHLY", repeatMonthDay: 40 }).repeatKind).toBe("WEEKLY");
    expect(schedule({ repeatKind: "BIWEEKLY", repeatAnchor: "x" }).repeatKind).toBe("WEEKLY");
  });
});

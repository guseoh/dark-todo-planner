import { describe, expect, it } from "vitest";
import { describeEstimateResult, describeWorkload, parseEstimateInput, plannedBlockRange } from "./estimate";

describe("estimate input", () => {
  it("accepts an empty value and whole minutes within one day", () => {
    expect(parseEstimateInput("  ")).toEqual({ valid: true });
    expect(parseEstimateInput(" 30 ")).toEqual({ valid: true, minutes: 30 });
    expect(parseEstimateInput("1440")).toEqual({ valid: true, minutes: 1440 });
  });
  it("rejects everything else instead of guessing", () => {
    for (const value of ["0", "1441", "-5", "1.5", "1e2", "30분"]) expect(parseEstimateInput(value)).toEqual({ valid: false });
  });
});

describe("timetable drop range", () => {
  // Default window 09:00–19:00 = 360–960 minutes from 03:00.
  const drop = (point: number, estimate?: number) => plannedBlockRange(point, estimate, 360, 960);

  it("uses the estimate, or 30 minutes without one", () => {
    expect(drop(420, 90)).toEqual({ start: 420, end: 510 });
    expect(drop(420)).toEqual({ start: 420, end: 450 });
    expect(drop(420, 5)).toEqual({ start: 420, end: 435 });
  });
  it("keeps the chosen start when a long estimate runs past the visible window", () => {
    expect(drop(780, 240)).toEqual({ start: 780, end: 1020 });
  });
  it("still fits short blocks inside the window and never passes the end of the planner day", () => {
    expect(drop(960)).toEqual({ start: 930, end: 960 });
    expect(plannedBlockRange(1380, 240, 0, 1440)).toEqual({ start: 1380, end: 1440 });
  });
});

describe("today workload line", () => {
  const todo = (estimateMinutes?: number, completed = false) => ({ estimateMinutes, completed });

  it("stays hidden until something has an estimate", () => {
    expect(describeWorkload([], 240)).toBeNull();
    expect(describeWorkload([todo(), todo(undefined, true)], 240)).toBeNull();
  });
  it("counts missing estimates of open work only and never fills them in", () => {
    expect(describeWorkload([todo(150, true), todo(120), todo(), todo(undefined, true)], 0))
      .toEqual({ summary: "오늘 예상 4시간 30분 · 남은 일 2시간 · 미입력 1개", over: "" });
  });
  it("does not repeat the total when nothing is finished, nor show zero when all is done", () => {
    expect(describeWorkload([todo(60)], 0)?.summary).toBe("오늘 예상 1시간");
    expect(describeWorkload([todo(60, true)], 0)?.summary).toBe("오늘 예상 1시간");
  });
  it("mentions the daily goal only when the plan exceeds it", () => {
    expect(describeWorkload([todo(240)], 240)?.over).toBe("");
    expect(describeWorkload([todo(270)], 240)?.over).toBe("목표보다 30분 많음");
    expect(describeWorkload([todo(270)], 0)?.over).toBe("");
  });
});

describe("describeEstimateResult", () => {
  it("compares the measured time with the estimate", () => {
    expect(describeEstimateResult(60, 80)).toBe("예상 1시간 · 실제 1시간 20분 (20분 더 걸림)");
    expect(describeEstimateResult(60, 45)).toBe("예상 1시간 · 실제 45분 (15분 덜 걸림)");
    expect(describeEstimateResult(60, 60)).toBe("예상 1시간 · 실제 1시간 (예상과 같음)");
  });
  it("says nothing without an estimate or a measurement", () => {
    expect(describeEstimateResult(undefined, 30)).toBe("");
    expect(describeEstimateResult(60, 0)).toBe("");
  });
});

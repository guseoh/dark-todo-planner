import { describe, expect, it } from "vitest";
import { awayDuringTimer, checkIdle, startIdleWatch } from "./idleTime";

const minute = 60_000;
const base = Date.parse("2027-01-04T01:00:00.000Z");
const run = (checks: Array<[minutes: number, idleMinutes: number]>) => {
  let watch = startIdleWatch(base);
  return checks.map(([at, idle]) => {
    const result = checkIdle(watch, base + at * minute, idle * minute);
    watch = result.watch;
    return result.away && { from: (result.away.from - base) / minute, to: (result.away.to - base) / minute };
  });
};

describe("idle detection", () => {
  it("reports an absence once, when the user comes back", () => {
    expect(run([[1, 0], [6, 5], [12, 11], [30, 29], [31, 0], [32, 0]])).toEqual([null, null, null, null, { from: 1, to: 31 }, null]);
  });

  it("ignores short breaks", () => {
    expect(run([[1, 0], [8, 7], [9, 0]])).toEqual([null, null, null]);
  });

  it("counts from the last input before the PC slept", () => {
    expect(run([[5, 2], [65, 0]])).toEqual([null, { from: 3, to: 65 }]);
  });

  it("does not treat a check delayed by less than the limit as an absence", () => {
    expect(run([[1, 0], [10, 0]])).toEqual([null, null]);
  });

  it("only offers time the timer counted", () => {
    const away = { from: base, to: base + 30 * minute };
    expect(awayDuringTimer(away, new Date(base - minute).toISOString())).toEqual(away);
    expect(awayDuringTimer(away, new Date(base + 10 * minute).toISOString())).toEqual({ from: base + 10 * minute, to: away.to });
    expect(awayDuringTimer(away, new Date(base + 25 * minute).toISOString())).toBeNull();
  });
});

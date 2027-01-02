import { describe, expect, it } from "vitest";
import type { Goal } from "../types/goal";
import { newWeeklyGoalTitles } from "./weeklyReview";

describe("newWeeklyGoalTitles", () => {
  it("turns lines into goals without markers or repeats", () => {
    expect(newWeeklyGoalTitles("- 배포 마무리\n\n2. 문서 정리\n배포 마무리\n  3시 회의 준비  ", [])).toEqual(["배포 마무리", "문서 정리", "3시 회의 준비"]);
  });
  it("skips goals the week already has", () => {
    expect(newWeeklyGoalTitles("배포 마무리\n운동", [{ title: "배포 마무리" } as Goal])).toEqual(["운동"]);
  });
});

import { describe, expect, it } from "vitest";
import { blockFieldsAt } from "./timeBlock";

describe("blockFieldsAt", () => {
  it("lasts as long as the estimate, or 30 minutes", () => {
    expect(blockFieldsAt("2027-01-08", "15:00", 90)).toEqual({ date: "2027-01-08", startTime: "15:00", endTime: "16:30" });
    expect(blockFieldsAt("2027-01-08", "03:00")).toEqual({ date: "2027-01-08", startTime: "03:00", endTime: "03:30" });
  });
  it("keeps a late start on its day and stops before midnight", () => {
    expect(blockFieldsAt("2027-01-08", "23:45", 120)).toEqual({ date: "2027-01-08", startTime: "23:45", endTime: "23:59" });
  });
});

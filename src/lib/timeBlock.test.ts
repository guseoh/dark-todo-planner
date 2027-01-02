import { describe, expect, it } from "vitest";
import type { TimeBlock } from "../types/time";
import { blockFieldsAt, startingBlocks } from "./timeBlock";

describe("blockFieldsAt", () => {
  it("lasts as long as the estimate, or 30 minutes", () => {
    expect(blockFieldsAt("2027-01-08", "15:00", 90)).toEqual({ date: "2027-01-08", startTime: "15:00", endTime: "16:30" });
    expect(blockFieldsAt("2027-01-08", "03:00")).toEqual({ date: "2027-01-08", startTime: "03:00", endTime: "03:30" });
  });
  it("keeps a late start on its day and stops before midnight", () => {
    expect(blockFieldsAt("2027-01-08", "23:45", 120)).toEqual({ date: "2027-01-08", startTime: "23:45", endTime: "23:59" });
  });
});

describe("startingBlocks", () => {
  const block = { id: "b1", title: "치과", date: "2027-01-08", startTime: "15:00", endTime: "15:30", completed: false, todoId: "t1" } as TimeBlock;
  const at = (time: string, date = "2027-01-08") => new Date(`${date}T${time}:00`);
  it("announces a block from its start for ten minutes", () => {
    expect(startingBlocks([block], at("14:59"), new Set())).toEqual([]);
    expect(startingBlocks([block], at("15:00"), new Set())).toEqual([block]);
    expect(startingBlocks([block], at("15:09"), new Set())).toEqual([block]);
    expect(startingBlocks([block], at("15:10"), new Set())).toEqual([]);
    expect(startingBlocks([block], at("15:00", "2027-01-09"), new Set())).toEqual([]);
  });
  it("skips finished blocks and finished Todos", () => {
    expect(startingBlocks([{ ...block, completed: true }], at("15:00"), new Set())).toEqual([]);
    expect(startingBlocks([block], at("15:00"), new Set(["t1"]))).toEqual([]);
  });
});

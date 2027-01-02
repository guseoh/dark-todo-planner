import type { Goal } from "../types/goal";
import type { TimeBlock } from "../types/time";
import { clock } from "./timeBlock";

/** One goal per line, without list markers, blanks, repeats, or goals the next week already has. */
export function newWeeklyGoalTitles(text: string, existing: Goal[]): string[] {
  const seen = new Set(existing.map((goal) => goal.title.trim()));
  return text.split("\n").map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter((title) => {
    if (!title || seen.has(title)) return false;
    seen.add(title);
    return true;
  });
}

export const plannedMinutes = (blocks: TimeBlock[]) => blocks.reduce((sum, block) => sum + Math.max(0, clock(block.endTime) - clock(block.startTime)), 0);

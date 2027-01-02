import { addDays } from "date-fns";
import { PLANNER_DAY_START_HOUR, parseDateKey, toDateKey } from "./date";
import { plannedBlockRange } from "./estimate";
import { DAY_MINUTES } from "./timeTracking";

/** Sent after a block is created outside the timetable, so an open timetable can show it. */
export const TIME_BLOCKS_CHANGED = "tern:time-blocks-changed";

export const DAY_START = PLANNER_DAY_START_HOUR * 60;
export const shiftDate = (date: string, days: number) => toDateKey(addDays(parseDateKey(date), days));
export const clock = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const clockText = (value: number) => `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;

/** Planner-day column + offsets → the date and clock times stored in D1 (a block cannot cross midnight). */
export const toBlockFields = (column: string, startOffset: number, endOffset: number) => {
  let start = startOffset + DAY_START; let end = endOffset + DAY_START; let date = column;
  if (start >= DAY_MINUTES) { date = shiftDate(column, 1); start -= DAY_MINUTES; end -= DAY_MINUTES; }
  else end = Math.min(end, DAY_MINUTES - 1);
  return { date, startTime: clockText(start), endTime: clockText(Math.max(end, start + 1)) };
};

/** The block for a Todo that starts at a clock time from 03:00 on, as long as its estimate (30 minutes without one). */
export const blockFieldsAt = (date: string, startTime: string, estimateMinutes?: number) => {
  const { start, end } = plannedBlockRange(clock(startTime) - DAY_START, estimateMinutes, 0, DAY_MINUTES);
  return toBlockFields(date, start, end);
};

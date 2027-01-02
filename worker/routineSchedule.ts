export const REPEAT_KINDS = ["WEEKLY", "BIWEEKLY", "MONTHLY"] as const;
export type RepeatKind = (typeof REPEAT_KINDS)[number];
export type RoutineSchedule = {
  autoRunDays: number[];
  repeatKind: RepeatKind;
  /** Any date in a week that runs; only BIWEEKLY uses it. */
  repeatAnchor: string | null;
  /** 1–31. Shorter months use their last day; only MONTHLY uses it. */
  repeatMonthDay: number | null;
  paused: boolean;
};

const DAY_MS = 86_400_000;
const LOOKAHEAD_DAYS = 62;
const dayNumber = (date: string) => Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
/** Weeks start on Monday; 1970-01-01 was a Thursday. */
const weekNumber = (date: string) => Math.floor((dayNumber(date) + 3) / 7);

export function parseRoutineDays(value: unknown): number[] {
  try {
    const days: unknown = typeof value === "string" ? JSON.parse(value) : value;
    return Array.isArray(days) ? [...new Set(days.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))].sort() : [];
  } catch { return []; }
}

const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`));

/** Reads stored or backed-up values; anything unknown falls back to the weekly schedule every routine had before. */
export function parseRoutineSchedule(value: { autoRunDays?: unknown; repeatKind?: unknown; repeatAnchor?: unknown; repeatMonthDay?: unknown; paused?: unknown }): RoutineSchedule {
  const monthDay = Number.isInteger(value.repeatMonthDay) && Number(value.repeatMonthDay) >= 1 && Number(value.repeatMonthDay) <= 31 ? Number(value.repeatMonthDay) : null;
  const anchor = isDate(value.repeatAnchor) ? value.repeatAnchor : null;
  const kind = value.repeatKind === "MONTHLY" && monthDay ? "MONTHLY" : value.repeatKind === "BIWEEKLY" && anchor ? "BIWEEKLY" : "WEEKLY";
  return {
    autoRunDays: parseRoutineDays(value.autoRunDays),
    repeatKind: kind,
    repeatAnchor: kind === "BIWEEKLY" ? anchor : null,
    repeatMonthDay: kind === "MONTHLY" ? monthDay : null,
    paused: value.paused === true || value.paused === 1,
  };
}

export function isRoutineDue(schedule: RoutineSchedule, date: string): boolean {
  if (schedule.paused) return false;
  const day = new Date(`${date}T00:00:00Z`);
  if (schedule.repeatKind === "MONTHLY") {
    const lastDay = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate();
    return day.getUTCDate() === Math.min(schedule.repeatMonthDay ?? 0, lastDay);
  }
  if (!schedule.autoRunDays.includes(day.getUTCDay())) return false;
  return schedule.repeatKind !== "BIWEEKLY" || !schedule.repeatAnchor || (weekNumber(date) - weekNumber(schedule.repeatAnchor)) % 2 === 0;
}

export function nextRoutineDate(schedule: RoutineSchedule, from: string): string | null {
  for (let offset = 0; offset < LOOKAHEAD_DAYS; offset += 1) {
    const date = new Date((dayNumber(from) + offset) * DAY_MS).toISOString().slice(0, 10);
    if (isRoutineDue(schedule, date)) return date;
  }
  return null;
}

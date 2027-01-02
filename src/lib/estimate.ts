import type { Todo } from "../types/todo";
import { DAY_MINUTES, formatDuration } from "./timeTracking";

export const MAX_ESTIMATE_MINUTES = 1440;
export const ESTIMATE_ERROR = "1~1440 사이 정수를 입력하세요.";

/** Editor text → minutes. Empty means "no estimate"; anything else invalid is rejected, never rounded or guessed. */
export function parseEstimateInput(value: string): { valid: boolean; minutes?: number } {
  const text = value.trim();
  if (!text) return { valid: true };
  const minutes = Number(text);
  if (!/^\d+$/.test(text) || minutes < 1 || minutes > MAX_ESTIMATE_MINUTES) return { valid: false };
  return { valid: true, minutes };
}

const DEFAULT_BLOCK_MINUTES = 30;
const MIN_BLOCK_MINUTES = 15;

/**
 * Where a Todo dropped on the timetable lands, in minutes from the planner-day start.
 * A long estimate runs past the visible window (which then widens) rather than moving the start the user chose.
 */
export function plannedBlockRange(point: number, estimateMinutes: number | undefined, winStart: number, winEnd: number) {
  const duration = Math.max(MIN_BLOCK_MINUTES, estimateMinutes ?? DEFAULT_BLOCK_MINUTES);
  const latest = winEnd - Math.min(duration, DEFAULT_BLOCK_MINUTES);
  const start = Math.max(winStart, Math.min(latest, point));
  return { start, end: Math.min(DAY_MINUTES, start + duration) };
}

export const formatMinutes = (minutes: number) => formatDuration(minutes * 60_000);

/**
 * One quiet line about today's estimated work, or null when nothing has an estimate yet.
 * Missing estimates are counted, not filled in, and the goal is only mentioned when the plan exceeds it.
 */
/** One line after finishing a Todo. Nothing is claimed when either side is missing. */
export function describeEstimateResult(estimateMinutes: number | undefined, measuredMinutes: number) {
  if (!estimateMinutes || measuredMinutes <= 0) return "";
  const difference = measuredMinutes - estimateMinutes;
  const result = difference === 0 ? "예상과 같음" : `${formatMinutes(Math.abs(difference))} ${difference > 0 ? "더" : "덜"} 걸림`;
  return `예상 ${formatMinutes(estimateMinutes)} · 실제 ${formatMinutes(measuredMinutes)} (${result})`;
}

export function describeWorkload(todos: readonly Pick<Todo, "completed" | "estimateMinutes">[], goalMinutes: number) {
  let total = 0;
  let remaining = 0;
  let missing = 0;
  for (const { completed, estimateMinutes } of todos) {
    if (estimateMinutes) {
      total += estimateMinutes;
      if (!completed) remaining += estimateMinutes;
    } else if (!completed) missing += 1;
  }
  if (!total) return null;
  const over = goalMinutes > 0 ? Math.max(0, total - goalMinutes) : 0;
  return {
    summary: [
      `오늘 예상 ${formatMinutes(total)}`,
      remaining && remaining !== total ? `남은 일 ${formatMinutes(remaining)}` : "",
      missing ? `미입력 ${missing}개` : "",
    ].filter(Boolean).join(" · "),
    over: over ? `목표보다 ${formatMinutes(over)} 많음` : "",
  };
}

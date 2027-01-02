import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, jsonBody } from "../../lib/api/client";
import type { ActiveTimer, TimeEntry, TimerTarget } from "../../types/timeTracking";

type StartResponse = { activeTimer: ActiveTimer; serverNow: string; switchedFrom?: ActiveTimer; timeEntries: TimeEntry[] };
type StopResponse = { activeTimer: ActiveTimer | null; timeEntries: TimeEntry[]; capped?: boolean; discarded?: boolean; serverNow: string };

export type TimeTracking = {
  active: ActiveTimer | null;
  /** Server clock minus browser clock, so elapsed time stays right if the PC clock is off. */
  offsetMs: number;
  busy: boolean;
  /** Increments whenever stored entries change; views refetch on it. */
  version: number;
  notice: string;
  clearNotice: () => void;
  /** A bare string is a Todo id. */
  start: (target: string | TimerTarget) => Promise<boolean>;
  stop: () => Promise<boolean>;
  /** Ends the running measurement at a past time; with `resumeAt` the same target keeps running from then. */
  endAt: (endedAt: number, resumeAt?: number) => Promise<boolean>;
  pausedTitle: string | null;
  pause: () => Promise<boolean>;
  resume: () => Promise<boolean>;
  clearPause: () => void;
  reload: () => Promise<void>;
  bump: () => void;
  /** Daily goal in minutes (0 = none), stored in planner settings. */
  dailyGoalMinutes: number;
  setDailyGoalMinutes: (minutes: number) => Promise<boolean>;
};

export const TimeTrackingContext = createContext<TimeTracking | null>(null);
/** Null outside the provider (e.g. isolated component tests) — callers render nothing then. */
export const useTimeTracking = () => useContext(TimeTrackingContext);

export function useTimeTrackingController(goal: { dailyGoalMinutes: number; onChangeGoal: (minutes: number) => Promise<boolean> }): TimeTracking {
  const [active, setActive] = useState<ActiveTimer | null>(null);
  const [paused, setPaused] = useState<{ target: TimerTarget; title: string } | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState("");
  const busyRef = useRef(false);

  const reload = useCallback(async () => {
    try {
      const result = await api<{ activeTimer: ActiveTimer | null; serverNow: string }>("/api/timer");
      setActive(result.activeTimer);
      setOffsetMs(Date.parse(result.serverNow) - Date.now());
    } catch {
      /* Keep the last known state; the next focus event retries. */
    }
  }, []);

  useEffect(() => {
    void reload();
    let lastRefresh = Date.now();
    // Another device or tab may have started or stopped the timer.
    const refresh = () => {
      if (document.hidden || Date.now() - lastRefresh < 30_000) return;
      lastRefresh = Date.now();
      void reload();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [reload]);

  const run = useCallback(async (action: () => Promise<boolean>) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    try {
      return await action();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await reload();
      setNotice(error instanceof ApiError ? error.message : "시간 측정 요청에 실패했습니다. 연결을 확인하고 다시 시도하세요.");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [reload]);

  const start = useCallback((target: string | TimerTarget) => run(async () => {
    const body = typeof target === "string" ? { todoId: target } : target;
    const result = await api<StartResponse>("/api/timer/start", { method: "POST", ...jsonBody(body) });
    setActive(result.activeTimer);
    setPaused(null);
    setOffsetMs(Date.parse(result.serverNow) - Date.now());
    if (result.switchedFrom) {
      setNotice(`“${result.switchedFrom.todoTitle}” 측정을 마치고 “${result.activeTimer.todoTitle}”를 시작했습니다.`);
      setVersion((value) => value + 1);
    }
    return true;
  }), [run]);

  const stop = useCallback(() => run(async () => {
    const result = await api<StopResponse>("/api/timer/stop", { method: "POST" });
    setActive(null);
    if (result.discarded) setNotice("30초 미만의 측정은 기록하지 않았습니다.");
    else if (result.capped) setNotice("12시간을 넘겨 12시간만 기록했습니다. 실제 시간에 맞게 기록을 수정하세요.");
    setVersion((value) => value + 1);
    return true;
  }), [run]);

  const endAt = useCallback((endedAt: number, resumeAt?: number) => run(async () => {
    if (!active) return false;
    const serverTime = (time: number) => new Date(Math.max(time + offsetMs, Date.parse(active.startedAt))).toISOString();
    const result = await api<StopResponse>("/api/timer/stop", { method: "POST", ...jsonBody({
      startedAt: active.startedAt, endedAt: serverTime(endedAt), resumeAt: resumeAt === undefined ? undefined : serverTime(resumeAt),
    }) });
    setActive(result.activeTimer);
    setNotice(result.activeTimer ? "비운 시간을 빼고 계속 측정합니다." : "자리를 비우기 전까지만 기록했습니다.");
    setVersion((value) => value + 1);
    return true;
  }), [active, offsetMs, run]);

  const pause = useCallback(async () => {
    if (!active) return false;
    const target: TimerTarget | undefined = active.todoId ? { todoId: active.todoId }
      : active.projectId ? { projectId: active.projectId, categoryId: active.categoryId }
        : active.categoryId ? { categoryId: active.categoryId } : undefined;
    if (!target || !await stop()) return false;
    setPaused({ target, title: active.todoTitle });
    return true;
  }, [active, stop]);
  const resume = useCallback(async () => paused && !active ? start(paused.target) : false, [active, paused, start]);
  const clearPause = useCallback(() => setPaused(null), []);

  // The value is shared by every Todo row, so it must keep its identity between unrelated App renders.
  const goalRef = useRef(goal);
  goalRef.current = goal;
  const setDailyGoalMinutes = useCallback((minutes: number) => goalRef.current.onChangeGoal(minutes), []);
  const clearNotice = useCallback(() => setNotice(""), []);
  const bump = useCallback(() => setVersion((value) => value + 1), []);

  return useMemo(() => ({
    active, offsetMs, busy, version, notice, reload, start, stop, endAt, pause, resume, pausedTitle: paused?.title ?? null, clearPause, clearNotice, bump,
    dailyGoalMinutes: goal.dailyGoalMinutes, setDailyGoalMinutes,
  }), [active, offsetMs, busy, version, notice, reload, start, stop, endAt, pause, resume, paused, clearPause, clearNotice, bump, goal.dailyGoalMinutes, setDailyGoalMinutes]);
}

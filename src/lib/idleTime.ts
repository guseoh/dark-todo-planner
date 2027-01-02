export const IDLE_LIMIT_MS = 10 * 60_000;
const RETURNED_MS = 60_000;

export type AwayPeriod = { from: number; to: number };
export type IdleWatch = { lastCheck: number; lastInput: number; awaySince: number | null };

export const startIdleWatch = (now: number): IdleWatch => ({ lastCheck: now, lastInput: now, awaySince: null });

/**
 * One check of the time since the last keyboard or mouse input. Checks stop while the PC sleeps, so the
 * last input seen before a long gap counts as the start of the absence. `away` is set once, on return.
 */
export function checkIdle(watch: IdleWatch, now: number, idleMs: number): { watch: IdleWatch; away: AwayPeriod | null } {
  const lastInput = Math.max(0, now - idleMs);
  const slept = now - watch.lastCheck >= IDLE_LIMIT_MS;
  let awaySince = watch.awaySince;
  if (awaySince === null && idleMs >= IDLE_LIMIT_MS) awaySince = Math.min(lastInput, slept ? watch.lastInput : lastInput);
  else if (awaySince === null && slept) awaySince = watch.lastInput;
  const returned = awaySince !== null && idleMs < RETURNED_MS;
  return {
    watch: { lastCheck: now, lastInput, awaySince: returned ? null : awaySince },
    away: returned && awaySince !== null && lastInput - awaySince >= IDLE_LIMIT_MS ? { from: awaySince, to: lastInput } : null,
  };
}

/** The part of an absence that the running timer actually counted. */
export function awayDuringTimer(away: AwayPeriod, startedAt: string): AwayPeriod | null {
  const from = Math.max(away.from, Date.parse(startedAt));
  return away.to - from >= IDLE_LIMIT_MS ? { from, to: away.to } : null;
}

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { NOTIFICATION_PREFERENCES_CHANGED, desktopNotificationsAvailable, notifyDesktopOnce, readNotificationPreferences } from "../../lib/desktopNotifications";
import { awayDuringTimer, checkIdle, startIdleWatch, type AwayPeriod } from "../../lib/idleTime";
import { clockLabel, formatDuration } from "../../lib/timeTracking";
import { DAY_START } from "../../lib/timeBlock";
import { Modal } from "../common/Modal";
import type { TimeTracking } from "./TimeTrackingContext";

const CHECK_MS = 30_000;
const timeLabel = (time: number) => {
  const date = new Date(time);
  return clockLabel((date.getHours() * 60 + date.getMinutes() - DAY_START + 24 * 60) % (24 * 60));
};

export function IdleTimeDialog({ away, title, busy, onExclude, onKeep, onStop }: {
  away: AwayPeriod; title: string; busy: boolean; onExclude: () => void; onKeep: () => void; onStop: () => void;
}) {
  return (
    <Modal title="자리를 비운 시간이 있습니다" size="sm" onClose={onKeep}>
      <p className="text-sm text-ui-secondary">
        {timeLabel(away.from)}부터 {timeLabel(away.to)}까지 <strong className="text-ui-text">{formatDuration(away.to - away.from)}</strong> 동안 입력이 없었지만 “{title}” 측정은 계속됐습니다.
      </p>
      <div className="mt-4 grid gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={onExclude}>비운 시간 빼고 계속 측정</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onStop}>{timeLabel(away.from)}에 측정 끝내기</button>
        <button type="button" className="btn-secondary" disabled={busy} onClick={onKeep}>그대로 두기</button>
      </div>
    </Modal>
  );
}

/** Opt-in. Only the time since the last input is read, never what was typed or which app was used. */
export function IdleTimePrompt({ timer }: { timer: TimeTracking }) {
  const [enabled, setEnabled] = useState(() => readNotificationPreferences().idle);
  const [pending, setPending] = useState<{ away: AwayPeriod; startedAt: string } | null>(null);
  const startedAt = timer.active?.startedAt;
  const title = timer.active?.todoTitle ?? "";

  useEffect(() => {
    const reread = () => setEnabled(readNotificationPreferences().idle);
    window.addEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
    return () => window.removeEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
  }, []);

  useEffect(() => {
    if (!enabled || !startedAt || !desktopNotificationsAvailable()) return undefined;
    let live = true;
    let checking = false;
    let watch = startIdleWatch(Date.now());
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const seconds = await invoke<number>("desktop_idle_seconds");
        if (!live) return;
        const result = checkIdle(watch, Date.now(), seconds * 1000);
        watch = result.watch;
        const away = result.away && awayDuringTimer(result.away, startedAt);
        if (!away) return;
        // A second absence before answering extends the first instead of replacing it.
        setPending((current) => current?.startedAt === startedAt ? { startedAt, away: { from: current.away.from, to: away.to } } : { startedAt, away });
        void notifyDesktopOnce(`idle:${away.from}`, "자리를 비운 시간 확인", `“${title}” 측정에 ${formatDuration(away.to - away.from)} 동안의 빈 시간이 있습니다.`);
      } catch { /* An older native build has no idle command; measuring is unaffected. */ } finally { checking = false; }
    };
    const handle = window.setInterval(() => void check(), CHECK_MS);
    return () => { live = false; window.clearInterval(handle); };
  }, [enabled, startedAt, title]);

  if (!pending || pending.startedAt !== startedAt) return null;
  const { away } = pending;
  const finish = async (resume: boolean) => { if (await timer.endAt(away.from, resume ? away.to : undefined)) setPending(null); };
  return <IdleTimeDialog away={away} title={title} busy={timer.busy} onKeep={() => setPending(null)}
    onExclude={() => void finish(true)} onStop={() => void finish(false)} />;
}

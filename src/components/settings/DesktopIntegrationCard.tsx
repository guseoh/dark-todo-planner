import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { readNotificationPreferences, writeNotificationPreferences } from "../../lib/desktopNotifications";
import { updateErrorMessage } from "../../lib/desktopUpdater";

export function DesktopIntegrationCard() {
  const [autostart, setAutostart] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [settings, setSettings] = useState(readNotificationPreferences);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void invoke<boolean>("desktop_autostart").then((value) => { if (active) setAutostart(value); })
      .catch(() => { if (active) setError("Windows 시작 설정을 읽지 못했습니다."); });
    return () => { active = false; };
  }, []);
  return <section className="app-card space-y-3 p-4 sm:p-5" aria-labelledby="desktop-integration-title">
    <h3 id="desktop-integration-title" className="text-base font-semibold text-ui-text">Windows 연동</h3>
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" checked={autostart ?? false} disabled={busy || autostart === undefined} onChange={async (event) => {
        const enabled = event.target.checked;
        setBusy(true);
        setError("");
        try { setAutostart(await invoke<boolean>("desktop_autostart", { enabled })); }
        catch (cause) { setError(updateErrorMessage(cause, "Windows 시작 설정을 저장하지 못했습니다.")); }
        finally { setBusy(false); }
      }} />Windows 시작 시 트레이에서 실행
    </label>
    <fieldset className="space-y-2">
      <legend className="mb-2 text-sm font-semibold">Windows 알림</legend>
      {([["reminders", "할 일 리마인더"], ["goal", "일일 시간 목표 달성"], ["blocks", "시간표 블록 시작"], ["longTimer", "2시간·4시간 연속 측정"], ["idle", "측정 중 10분 이상 자리 비움 확인"]] as const).map(([key, label]) =>
        <label key={key} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={settings[key]} onChange={(event) => {
            const next = { ...settings, [key]: event.target.checked };
            try { writeNotificationPreferences(next); setSettings(next); setError(""); }
            catch { setError("알림 설정을 저장하지 못했습니다."); }
          }} />{label}
        </label>)}
      <p className="text-xs text-ui-muted">Tern이 실행 중일 때 표시합니다. 앱을 다시 열면 최근 24시간의 할 일 리마인더를 확인합니다. 자리 비움은 마지막 입력 시각만 확인하며, 돌아왔을 때 기록을 어떻게 할지 묻습니다.</p>
    </fieldset>
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
  </section>;
}

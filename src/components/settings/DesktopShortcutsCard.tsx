import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { updateErrorMessage } from "../../lib/desktopUpdater";

const labels = { "quick-add": "빠른 할 일 추가", "toggle-window": "창 표시 전환", "toggle-timer": "타이머 시작·정지" };
type Action = keyof typeof labels;
type Shortcut = { action: Action; shortcut: string; registered: boolean };

export function DesktopShortcutsCard() {
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [values, setValues] = useState<Partial<Record<Action, string>>>({});
  const [saving, setSaving] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const refresh = async () => {
    const result = await invoke<Shortcut[]>("desktop_shortcut_status");
    setShortcuts(result);
  };
  useEffect(() => { void refresh().catch(() => setError("전역 단축키 상태를 읽지 못했습니다.")); }, []);
  const save = async (action: Action, shortcut: string) => {
    if (saving) return;
    setSaving(action);
    setError("");
    try {
      await invoke("desktop_set_shortcut", { action, shortcut });
      await refresh();
      setValues((current) => ({ ...current, [action]: undefined }));
    } catch (cause) {
      setError(updateErrorMessage(cause, "단축키를 저장하지 못했습니다."));
    } finally { setSaving(null); }
  };
  return <section className="app-card p-4 sm:p-5" aria-labelledby="desktop-shortcuts-title">
    <h3 id="desktop-shortcuts-title" className="text-base font-semibold text-ui-text">전역 단축키</h3>
    <p className="my-2 text-xs text-ui-muted">예시 Ctrl+Shift+K. 입력을 비우고 저장하면 비활성화됩니다.</p>
    {shortcuts.map(({ action, shortcut, registered }) => <form key={action} className="my-2 flex flex-wrap items-end gap-2"
      onSubmit={(event) => { event.preventDefault(); void save(action, values[action] ?? shortcut); }}>
      <label className="min-w-36 text-sm text-ui-secondary">{labels[action]}
        <input className="field mt-1" value={values[action] ?? shortcut} maxLength={60} disabled={saving !== null}
          onChange={(event) => setValues((current) => ({ ...current, [action]: event.target.value }))} />
      </label>
      <button type="submit" className="btn-secondary" disabled={saving !== null}>저장</button>
      <span className={shortcut && !registered ? "text-xs text-danger" : "text-xs text-ui-muted"}>
        {registered ? "등록됨" : shortcut ? "등록 실패 · 충돌 확인" : "비활성"}
      </span>
    </form>)}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
  </section>;
}

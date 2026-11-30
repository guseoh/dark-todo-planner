import { invoke } from "@tauri-apps/api/core";
import { desktopUpdater, updateErrorMessage, useDesktopUpdateSnapshot } from "../../lib/desktopUpdater";
import { DesktopUpdateDetails } from "./DesktopUpdateDetails";
import { SelectField } from "../ui/SelectField";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

export function DesktopUpdateCard() {
  const { state, checking, installing, progress } = useDesktopUpdateSnapshot();
  const version = state?.installedVersion;
  const available = state?.availableVersion;
  const [versionError, setVersionError] = useState(false);
  const [closeBehavior, setCloseBehavior] = useState<"tray" | "quit">();
  const [savingCloseBehavior, setSavingCloseBehavior] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void desktopUpdater.version().then(
      () => undefined,
      () => { if (active) setVersionError(true); },
    );
    void invoke<"tray" | "quit">("desktop_close_behavior").then(
      (value) => { if (active) setCloseBehavior(value); },
      () => undefined,
    );
    return () => { active = false; };
  }, []);

  const checkForUpdate = async () => {
    setError("");
    try {
      const result = await desktopUpdater.check();
      if (!result.availableVersion) setError("현재 최신 버전입니다.");
    } catch {
      setError("업데이트 확인에 실패했습니다. 네트워크 상태를 확인해 주세요.");
    }
  };

  const installUpdate = async () => {
    if (!available || installing || checking) return;
    setError("");
    try {
      await desktopUpdater.install(available);
    } catch (cause) {
      setError(updateErrorMessage(cause, "업데이트 설치에 실패했습니다. 잠시 후 다시 시도해 주세요."));
    }
  };

  return (
    <section className="app-card p-4 sm:p-5" aria-labelledby="desktop-update-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 id="desktop-update-title" className="text-base font-semibold text-ui-text">Tern 업데이트</h3>
          {version ? (
            <>
              <p className="mt-1 text-sm text-ui-secondary">설치된 버전 {version}</p>
              <p className="mt-1 text-xs text-ui-muted">앱을 시작할 때 새 버전을 자동으로 확인합니다.</p>
            </>
          ) : (
            <p className="mt-1 text-sm text-ui-secondary" role="status">
              {versionError ? "설치된 Tern 버전을 읽을 수 없습니다." : "설치된 버전 확인 중…"}
            </p>
          )}
          {available ? <p className="mt-2 text-sm text-ui-text">새 버전 {available}이 있습니다. 작성 중인 내용을 저장한 후 설치해 주세요.</p> : null}
          <DesktopUpdateDetails state={state} progress={progress} installing={installing} />
        </div>
        <div className="flex shrink-0 gap-2 self-start">
          {available ? <button type="button" className="btn-primary" disabled={installing || checking} onClick={() => void installUpdate()}>{installing ? "설치 중…" : "업데이트 설치"}</button> : null}
          {version ? <button type="button" className="btn-secondary" disabled={checking || installing} onClick={() => void checkForUpdate()}>
            <RefreshCw size={15} aria-hidden="true" />{checking ? "확인 중…" : "업데이트 확인"}
          </button> : null}
        </div>
      </div>
      {closeBehavior ? <label className="mt-4 block max-w-xs text-sm text-ui-secondary">창 닫기 동작
        <SelectField wrapperClassName="mt-1 w-full" value={closeBehavior} disabled={savingCloseBehavior} onChange={async (event) => {
          const value = event.target.value as "tray" | "quit";
          setSavingCloseBehavior(true);
          setError("");
          try { setCloseBehavior(await invoke<"tray" | "quit">("desktop_close_behavior", { behavior: value })); }
          catch (cause) { setError(updateErrorMessage(cause, "창 설정을 저장하지 못했습니다.")); }
          finally { setSavingCloseBehavior(false); }
        }}>
          <option value="tray">트레이로 최소화</option>
          <option value="quit">앱 종료</option>
        </SelectField>
      </label> : null}
      {error ? <p className="mt-3 text-sm text-ui-secondary" role="status">{error}</p> : null}
    </section>
  );
}

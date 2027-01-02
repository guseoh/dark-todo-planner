import { api } from "../lib/api/client";
import { isTauri } from "@tauri-apps/api/core";
import { useEffect, useState, type KeyboardEvent } from "react";
import { BellRing, Check, Moon, Monitor, RefreshCw, Save, Sun } from "lucide-react";
import { readThemePreference, setThemePreference, type ThemePreference } from "../lib/theme";
import { StatCard } from "../components/common/StatCard";
import { PageHeader } from "../components/common/PageHeader";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { SelectField } from "../components/ui/SelectField";
import { CalendarExportCard } from "../components/settings/CalendarExportCard";
import { ApiTokenCard } from "../components/settings/ApiTokenCard";
import { ExternalCalendarCard } from "../components/settings/ExternalCalendarCard";
import { CalendarFeedCard } from "../components/settings/CalendarFeedCard";
import { ExportPanel } from "../components/settings/ExportPanel";
import { BackupRestoreCard } from "../components/settings/BackupRestoreCard";
import { DesktopUpdateCard } from "../components/settings/DesktopUpdateCard";
import { DesktopShortcutsCard } from "../components/settings/DesktopShortcutsCard";
import { DesktopIntegrationCard } from "../components/settings/DesktopIntegrationCard";
import { RoutinePanel } from "../components/settings/RoutinePanel";
import type { Category } from "../types/category";
import type { Goal } from "../types/goal";
import type { Memo } from "../types/memo";
import type { Project } from "../types/project";
import type { Todo } from "../types/todo";
import type { PlannerSettings, PlannerSettingsInput } from "../types/settings";

type SettingsPageProps = {
  categories: Category[];
  projects: Project[];
  stats: { total: number; completedTotal: number; archivedTotal: number };
  goals: Goal[];
  memos: Memo[];
  todos: Todo[];
  plannerSettings: PlannerSettings;
  onSavePlannerSettings: (input: PlannerSettingsInput) => Promise<PlannerSettings | undefined>;
  onTodosCreated: () => unknown | Promise<unknown>;
  apiStatus?: "online" | "offline";
};

type ReportPreview = { configured: boolean; enabled: boolean; wouldSend: boolean; payload: { embeds: Array<{ title: string; description: string; color: number; fields: Array<{ name: string; value: string; inline?: boolean }>; footer: { text: string } }> } };
const formatReportTime = (minute: number) => String(Math.floor(minute / 60)).padStart(2, "0") + ":" + String(minute % 60).padStart(2, "0");

const optionCardClass = (_enabled: boolean) => "settings-option-row";

export function SettingsPage({
  categories,
  projects,
  stats,
  goals,
  memos,
  todos,
  plannerSettings,
  onSavePlannerSettings,
  onTodosCreated,
  apiStatus = "online",
}: SettingsPageProps) {
  const connected = apiStatus === "online";
  const [themePreference, updateThemePreference] = useState<ThemePreference>(readThemePreference);
  const chooseTheme = (next: ThemePreference) => {
    setThemePreference(next);
    updateThemePreference(next);
  };
  const [draft, setDraft] = useState<PlannerSettingsInput>({
    carryOverEnabled: false,
    autoArchiveCompleted: false,
    reminderTodayEnabled: true,
    reminderOverdueEnabled: false,
    reminderDueSoonEnabled: false,
    reminderDueSoonDays: 3,
    reminderSendMinute: 1260,
    reminderSendEmpty: false,
  });
  const [section, setSection] = useState<"overview" | "automation" | "data">("overview");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [reportPreview, setReportPreview] = useState<ReportPreview | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportMessage, setReportMessage] = useState("");
  const [confirmTestReport, setConfirmTestReport] = useState(false);
  const tabs = ["overview", "automation", "data"] as const;
  const handleTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.indexOf(section);
    const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs[tabs.length - 1]
      : tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    setSection(next);
    document.getElementById(`settings-tab-${next}`)?.focus();
  };

  useEffect(() => {
    setDraft({
      carryOverEnabled: plannerSettings.carryOverEnabled,
      autoArchiveCompleted: plannerSettings.autoArchiveCompleted,
      reminderTodayEnabled: plannerSettings.reminderTodayEnabled,
      reminderOverdueEnabled: plannerSettings.reminderOverdueEnabled,
      reminderDueSoonEnabled: plannerSettings.reminderDueSoonEnabled,
      reminderDueSoonDays: plannerSettings.reminderDueSoonDays,
      reminderSendMinute: plannerSettings.reminderSendMinute ?? 1260,
      reminderSendEmpty: plannerSettings.reminderSendEmpty ?? false,
    });
  }, [plannerSettings]);

  const hasUnsavedChanges = ([
    "carryOverEnabled", "autoArchiveCompleted", "reminderTodayEnabled",
    "reminderOverdueEnabled", "reminderDueSoonEnabled", "reminderDueSoonDays", "reminderSendMinute", "reminderSendEmpty",
  ] as const).some((key) => draft[key] !== plannerSettings[key]);

  useEffect(() => { setReportPreview(null); setReportMessage(""); }, [plannerSettings]);
  const previewReport = async () => {
    if (reportBusy || hasUnsavedChanges) return;
    setReportBusy(true); setReportMessage(""); setReportPreview(null);
    try { setReportPreview(await api<ReportPreview>("/api/discord-report/preview")); }
    catch (error) { setReportMessage(error instanceof Error ? error.message : "미리보기를 불러오지 못했습니다."); }
    finally { setReportBusy(false); }
  };
  const sendTestReport = async () => {
    if (reportBusy || hasUnsavedChanges || !reportPreview?.configured) return;
    setReportBusy(true); setReportMessage(""); setConfirmTestReport(false);
    try {
      const result = await api<{ status: string }>("/api/discord-report/test", { method: "POST" });
      setReportMessage(result.status === "delivery-unknown" ? "Discord 수신 여부를 확인할 수 없습니다. 채널을 확인해 주세요. 중복 방지를 위해 오늘은 재발송하지 않습니다." : result.status === "sent-unconfirmed" ? "Discord는 발송을 수락했지만 이력 저장을 확인하지 못했습니다. 중복 방지를 위해 재발송하지 않습니다." : "테스트 발송을 완료했습니다.");
    } catch (error) { setReportMessage(error instanceof Error ? error.message : "테스트 발송에 실패했습니다."); }
    finally { setReportBusy(false); }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const result = await onSavePlannerSettings(draft);
      setMessage(result ? "운영 설정을 저장했습니다." : "운영 설정을 저장하지 못했습니다.");
    } catch {
      setMessage("운영 설정을 저장하지 못했습니다. 입력값을 유지했으니 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-shell settings-page">
      <PageHeader title="설정" description="앱 연결 상태, 자동화·알림 기준, 백업과 저장된 데이터를 관리합니다."
        meta={import.meta.env.VITE_TERN_QA === "1" ? "QA 예시 데이터" : connected ? "서버 연결됨" : "연결 확인 필요"}
      />

      <nav className="page-tabs" aria-label="설정 항목" role="tablist">
        {([
          { id: "overview", label: "앱 및 연결 정보" },
          { id: "automation", label: "자동화 · 알림" },
          { id: "data", label: "데이터 · 백업" },
        ] as const).map((item) => (
          <button key={item.id} id={`settings-tab-${item.id}`} type="button" role="tab" aria-controls={`settings-panel-${item.id}`}
            aria-selected={section === item.id} tabIndex={section === item.id ? 0 : -1}
            onKeyDown={handleTabKey} onClick={() => setSection(item.id)}
            className="page-tab flex-1 sm:flex-initial">
            {item.label}
          </button>
        ))}
      </nav>
      {message ? <p className="rounded-lg border border-ui-divider bg-ui-surface px-3 py-2 text-xs font-medium text-ui-secondary" role="status" aria-live="polite">{message}</p> : null}

      {section === "overview" ? (
      <div id="settings-panel-overview" role="tabpanel" aria-labelledby="settings-tab-overview" tabIndex={0} className="space-y-4">
      <section className="settings-appearance work-section px-1 py-4" aria-labelledby="appearance-title">
        <h3 id="appearance-title" className="text-base font-semibold text-ui-text">화면 테마</h3>
        <p className="mt-1 text-sm text-ui-secondary">시스템 테마는 Windows의 밝기 설정을 따릅니다.</p>
        <div className="settings-appearance__choices flex flex-wrap gap-2" role="group" aria-label="화면 테마 선택">
          {([
            { id: "dark", label: "다크", icon: Moon },
            { id: "light", label: "라이트", icon: Sun },
            { id: "system", label: "시스템", icon: Monitor },
          ] as const).map(({ id, label, icon: Icon }) => (
            <button type="button" key={id} aria-pressed={themePreference === id} onClick={() => chooseTheme(id)}
              className={`btn-secondary theme-choice min-w-24 gap-2 ${themePreference === id ? "theme-choice--selected" : ""}`}>
              {themePreference === id ? <Check size={15} aria-hidden="true" /> : <Icon size={15} aria-hidden="true" />}{label}
            </button>
          ))}
        </div>
      </section>
      <section className="app-card py-4" aria-labelledby="operation-info-title">
        <div className="flex flex-col gap-3 border-b border-ink-700 pb-4 sm:flex-row sm:items-start sm:justify-between">
          <div><h3 id="operation-info-title" className="text-base font-bold text-ink-100">운영 정보</h3><p className="mt-1 text-xs text-ink-400">개인 플래너의 고정 운영 기준입니다.</p></div>
          <div className={`inline-flex min-h-9 items-center gap-2 self-start text-xs font-medium ${connected ? "text-ink-300" : "text-danger"}`} role="status">
            <span className={`h-2 w-2 rounded-full ${connected ? "bg-success" : "bg-danger"}`} aria-hidden="true" />{import.meta.env.VITE_TERN_QA === "1" ? "운영 API 차단 · 예시 데이터" : connected ? "클라우드 동기화 연결됨" : "클라우드 동기화 확인 필요"}
          </div>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="border-b border-ink-700/35 px-1 py-3"><dt className="text-xs font-semibold text-ink-500">사용 모드</dt><dd className="mt-1 text-sm font-bold text-ink-100">개인 전용</dd></div>
          <div className="border-b border-ink-700/35 px-1 py-3"><dt className="text-xs font-semibold text-ink-500">저장소</dt><dd className="mt-1 text-sm font-bold text-ink-100">{import.meta.env.VITE_TERN_QA === "1" ? "QA 메모리 데이터" : "클라우드 동기화"}</dd></div>
          <div className="border-b border-ink-700/35 px-1 py-3"><dt className="text-xs font-semibold text-ink-500">하루 시작 시각</dt><dd className="mt-1 text-sm font-bold text-ink-100">오전 3시</dd></div>
          <div className="border-b border-ink-700/35 px-1 py-3"><dt className="text-xs font-semibold text-ink-500">Discord 할 일 알림</dt><dd className="mt-1 text-sm font-bold tabular-nums text-ink-100">매일 {formatReportTime(plannerSettings.reminderSendMinute ?? 1260)} 일일 리포트</dd><p className="mt-1 text-xs text-ink-400">개별 할 일 예약 알림은 별도로 동작합니다.</p></div>
        </dl>
      </section>

      {isTauri() && import.meta.env.VITE_TERN_QA !== "1" && <><DesktopUpdateCard /><DesktopShortcutsCard /><DesktopIntegrationCard /></>}
      </div>
      ) : null}

      {section === "automation" ? (
      <div id="settings-panel-automation" role="tabpanel" aria-labelledby="settings-tab-automation" tabIndex={0} className="space-y-4">
      <section className="app-card py-4" aria-labelledby="automation-settings-title">
        <div className="flex items-center gap-2"><RefreshCw size={18} className="text-accent-300" /><h3 id="automation-settings-title" className="text-base font-bold text-ink-100">할 일 자동화</h3></div>
        <p className="mt-1 text-xs text-ink-400">기본값은 꺼짐입니다. 필요한 자동화만 직접 켤 수 있습니다.</p>
        <div className="mt-3 settings-option-list">
          <label className={optionCardClass(draft.carryOverEnabled)}>
            <input type="checkbox" className="settings-toggle" checked={draft.carryOverEnabled} onChange={(event) => setDraft((current) => ({ ...current, carryOverEnabled: event.target.checked }))} />
            <span><span className="block text-sm font-bold text-ink-100">미완료 작업 자동 이월</span><span className="mt-1 block text-xs text-ink-400">지난 날짜의 미완료 작업을 앱을 열 때 오늘로 옮깁니다. 마감일은 변경하지 않습니다.</span></span>
          </label>
          <label className={optionCardClass(draft.autoArchiveCompleted)}>
            <input type="checkbox" className="settings-toggle" checked={draft.autoArchiveCompleted} onChange={(event) => setDraft((current) => ({ ...current, autoArchiveCompleted: event.target.checked }))} />
            <span><span className="block text-sm font-bold text-ink-100">완료 할 일 자동 보관</span><span className="mt-1 block text-xs text-ink-400">완료 처리된 할 일을 자동으로 보관합니다. 설정을 켠 뒤 앱을 열면 기존 완료 할 일도 정리합니다.</span></span>
          </label>
        </div>
      </section>

      <section className="app-card py-4" aria-labelledby="reminder-settings-title">
        <div className="flex items-center gap-2"><BellRing size={18} className="text-accent-300" /><h3 id="reminder-settings-title" className="text-base font-bold text-ink-100">Discord 일일 리포트</h3></div>
        <p className="mt-1 text-xs text-ink-400">한국 시간 기준 발송 시각과 알림 대상을 설정합니다. 하루 한 번 발송하며 개별 할 일 예약 알림에는 영향을 주지 않습니다.</p>
        <div className="mt-3 settings-option-list">
          <label className={optionCardClass(draft.reminderTodayEnabled)}><input type="checkbox" className="settings-toggle" checked={draft.reminderTodayEnabled} onChange={(event) => setDraft((current) => ({ ...current, reminderTodayEnabled: event.target.checked }))} /><span><span className="block text-sm font-bold text-ink-100">오늘 미완료 할 일</span><span className="mt-1 block text-xs text-ink-400">오늘 예정된 미완료 작업을 알림에 포함합니다.</span></span></label>
          <label className={optionCardClass(draft.reminderOverdueEnabled)}><input type="checkbox" className="settings-toggle" checked={draft.reminderOverdueEnabled} onChange={(event) => setDraft((current) => ({ ...current, reminderOverdueEnabled: event.target.checked }))} /><span><span className="block text-sm font-bold text-ink-100">마감 초과 할 일</span><span className="mt-1 block text-xs text-ink-400">마감일이 지난 미완료 작업도 함께 알립니다.</span></span></label>
          <label className={optionCardClass(draft.reminderDueSoonEnabled)}><input type="checkbox" className="settings-toggle" checked={draft.reminderDueSoonEnabled} onChange={(event) => setDraft((current) => ({ ...current, reminderDueSoonEnabled: event.target.checked }))} /><span><span className="block text-sm font-bold text-ink-100">곧 마감되는 할 일</span><span className="mt-1 block text-xs text-ink-400">오늘부터 지정한 기간 안에 마감되는 할 일을 포함합니다.</span></span></label>
          <label className={`settings-option-range ${draft.reminderDueSoonEnabled ? "" : "opacity-65"}`}>마감 임박 기간<input className="field mt-2" type="number" min="1" max="14" value={draft.reminderDueSoonDays} onChange={(event) => setDraft((current) => ({ ...current, reminderDueSoonDays: Math.min(14, Math.max(1, Number(event.target.value) || 1)) }))} disabled={!draft.reminderDueSoonEnabled} /><span className="mt-1 block text-xs font-normal text-ink-400">1~14일 사이에서 설정합니다.</span></label>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm text-ui-secondary">발송 시 (KST)
            <SelectField wrapperClassName="mt-1 w-full" value={Math.floor(draft.reminderSendMinute / 60)} onChange={event => setDraft(current => ({ ...current, reminderSendMinute: Number(event.target.value) * 60 + current.reminderSendMinute % 60 }))}>
              {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, "0")}시</option>)}
            </SelectField>
          </label>
          <label className="text-sm text-ui-secondary">발송 분
            <SelectField wrapperClassName="mt-1 w-full" value={draft.reminderSendMinute % 60} onChange={event => setDraft(current => ({ ...current, reminderSendMinute: Math.floor(current.reminderSendMinute / 60) * 60 + Number(event.target.value) }))}>
              {Array.from({ length: 12 }, (_, index) => index * 5).map(minute => <option key={minute} value={minute}>{String(minute).padStart(2, "0")}분</option>)}
            </SelectField>
          </label>
        </div>
        <label className={optionCardClass(draft.reminderSendEmpty)}><input type="checkbox" className="settings-toggle" checked={draft.reminderSendEmpty} onChange={event => setDraft(current => ({ ...current, reminderSendEmpty: event.target.checked }))} /><span><span className="block text-sm font-bold text-ink-100">미완료 알림 대상이 없어도 발송</span><span className="mt-1 block text-xs text-ink-400">모든 알림 대상 조건이 꺼져 있으면 발송하지 않습니다.</span></span></label>
        <div className="settings-save-row">
          <span className="text-xs text-ui-secondary" role="status">{hasUnsavedChanges ? "변경 사항이 아직 저장되지 않았습니다." : "설정이 저장되어 있습니다."}</span>
          <button type="button" className="btn-primary" onClick={() => void save()} disabled={saving || !hasUnsavedChanges}>
            <Save size={16} />{saving ? "저장 중..." : "운영 설정 저장"}
          </button>
        </div>
        <div className="mt-4 border-t border-ui-divider pt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" disabled={reportBusy || saving || hasUnsavedChanges || !connected} onClick={() => void previewReport()}>리포트 미리보기</button>
            <button type="button" className="btn-secondary" disabled={reportBusy || saving || hasUnsavedChanges || !connected || !reportPreview?.configured} onClick={() => setConfirmTestReport(true)}>테스트 발송</button>
          </div>
          <p className="text-xs text-ui-muted">저장된 설정과 현재 데이터를 사용합니다. 테스트는 하루 한 번이며 정기 발송 기록과 분리됩니다.</p>
          {reportMessage ? <p role="status" className="text-sm text-ui-secondary">{reportMessage}</p> : null}
          {reportPreview && !hasUnsavedChanges ? <div className="space-y-2">
            <p className="text-xs text-ui-secondary">{reportPreview.configured ? "Discord 채널 연결됨" : "Discord 채널 미연결"} · {!reportPreview.enabled ? "정기 알림 꺼짐" : reportPreview.wouldSend ? "현재 발송 조건 충족" : "현재 발송 조건 미충족"}</p>
            {reportPreview.payload.embeds.map((embed, index) => <article key={index} aria-label="Discord 리포트 미리보기" className="rounded-lg border border-ui-divider bg-ui-surface p-3.5">
              <h4 className="font-semibold text-ui-text">{embed.title}</h4><p className="mt-1 text-xs text-ui-muted">{embed.description}</p>
              <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">{embed.fields.map(field => <div key={field.name} className={field.inline ? "min-w-0" : "sm:col-span-2 min-w-0"}><dt className="text-xs font-semibold text-ui-secondary">{field.name}</dt><dd className="mt-1 whitespace-pre-wrap break-words text-sm text-ui-text">{field.value}</dd></div>)}</dl>
              <p className="mt-3 text-xs text-ui-muted">{embed.footer.text}</p>
            </article>)}
          </div> : null}
        </div>
      </section>

      <RoutinePanel categories={categories} projects={projects} onTodosCreated={onTodosCreated} />
      </div>
      ) : null}

      {section === "data" ? (
      <div id="settings-panel-data" role="tabpanel" aria-labelledby="settings-tab-data" tabIndex={0} className="space-y-4">
      <CalendarExportCard />
      {import.meta.env.VITE_TERN_QA !== "1" ? <CalendarFeedCard /> : null}
      <ExternalCalendarCard />
      <ApiTokenCard />
      <BackupRestoreCard onRestored={async () => { await onTodosCreated(); }} />
      <ExportPanel todos={todos} projects={projects} goals={goals} memos={memos} />

      <section aria-labelledby="data-summary-title">
        <h3 id="data-summary-title" className="mb-3 text-base font-bold text-ink-100">저장된 데이터</h3>
        <div className="grid gap-x-5 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard title="Todo" value={stats.total} description={`완료 ${stats.completedTotal} · 보관 ${stats.archivedTotal}`} />
          <StatCard title="카테고리" value={categories.length} />
          <StatCard title="메모" value={memos.length} />
          <StatCard title="목표" value={goals.length} />
        </div>
      </section>
      </div>
      ) : null}

      <ConfirmDialog
        open={confirmTestReport}
        title="Discord 테스트 리포트 발송"
        description="현재 리포트의 작업 제목과 시간 기록을 등록된 Discord 채널에 테스트로 발송할까요? 테스트 발송은 하루 한 번만 가능합니다."
        confirmLabel="테스트 발송"
        tone="primary"
        busy={reportBusy}
        onConfirm={sendTestReport}
        onCancel={() => { if (!reportBusy) setConfirmTestReport(false); }}
      />
    </div>
  );
}

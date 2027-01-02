import { FormEvent, useEffect, useMemo, useState } from "react";
import { CalendarCheck2, CalendarPlus2, Pause, Pencil, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { addDays, differenceInCalendarWeeks } from "date-fns";
import { api, jsonBody } from "../../lib/api/client";
import { parseDateKey, todayKey, toDateKey } from "../../lib/date";
import type { Category } from "../../types/category";
import type { Project } from "../../types/project";
import { Modal } from "../common/Modal";
import { ConfirmDialog } from "../common/ConfirmDialog";

type RoutineItem = {
  id?: string;
  title: string;
  priority: "LOW" | "MEDIUM" | "HIGH";
  projectId?: string | null;
  categoryId?: string | null;
  order?: number;
  estimateMinutes?: number | null;
};

type RepeatKind = "WEEKLY" | "BIWEEKLY" | "MONTHLY";

export type Routine = {
  id: string;
  name: string;
  description?: string | null;
  lastRunDate?: string | null;
  autoRunDays?: number[];
  repeatKind?: RepeatKind;
  repeatAnchor?: string | null;
  repeatMonthDay?: number | null;
  paused?: boolean;
  nextRunDate?: string | null;
  items: RoutineItem[];
  createdAt: string;
  updatedAt: string;
};

type DraftItem = {
  key: string;
  title: string;
  priority: "LOW" | "MEDIUM" | "HIGH";
  projectId: string;
  categoryId: string;
  estimateMinutes: string;
};

const newItem = (): DraftItem => ({ key: crypto.randomUUID(), title: "", priority: "MEDIUM", projectId: "", categoryId: "", estimateMinutes: "" });
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const weekOrder = [1, 2, 3, 4, 5, 6, 0];
const runsThisWeek = (anchor: string, today: string) => differenceInCalendarWeeks(parseDateKey(today), parseDateKey(anchor), { weekStartsOn: 1 }) % 2 === 0;
const scheduleLabel = (routine: Routine) => {
  if (routine.repeatKind === "MONTHLY" && routine.repeatMonthDay) return `매월 ${routine.repeatMonthDay}일`;
  const days = weekOrder.filter((day) => routine.autoRunDays?.includes(day)).map((day) => weekdays[day]).join(" ");
  return days && `${routine.repeatKind === "BIWEEKLY" ? "격주" : "매주"} ${days}`;
};
const dateLabel = (key: string) => { const date = parseDateKey(key); return `${date.getMonth() + 1}월 ${date.getDate()}일(${weekdays[date.getDay()]})`; };
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";

export function RoutinePanel({ categories, projects, onTodosCreated }: { categories: Category[]; projects: Project[]; onTodosCreated: () => unknown | Promise<unknown> }) {
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Routine | "new" | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [items, setItems] = useState<DraftItem[]>([newItem()]);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState("");
  const [autoRunDays, setAutoRunDays] = useState<number[]>([]);
  const [repeatKind, setRepeatKind] = useState<RepeatKind>("WEEKLY");
  const [startsThisWeek, setStartsThisWeek] = useState(true);
  const [monthDay, setMonthDay] = useState("1");
  const [runTarget, setRunTarget] = useState<Routine | null>(null);
  const [targetDate, setTargetDate] = useState("");
  const [message, setMessage] = useState("");
  const [confirmDeleteRoutine, setConfirmDeleteRoutine] = useState<Routine | null>(null);

  const activeProjects = useMemo(() => projects.filter((project) => !project.archived), [projects]);
  const today = todayKey();

  const load = async () => {
    setLoading(true);
    try {
      const result = await api<{ routines: Routine[] }>("/api/routines");
      setRoutines(result.routines);
    } catch (error) { setMessage(messageOf(error)); }
    finally { setLoading(false); }
  };

  useEffect(() => { void load(); }, []);

  const openCreate = () => {
    setEditing("new"); setName(""); setDescription(""); setItems([newItem()]); setMessage("");
    setAutoRunDays([]); setRepeatKind("WEEKLY"); setStartsThisWeek(true); setMonthDay("1");
  };

  const openEdit = (routine: Routine) => {
    setEditing(routine); setName(routine.name); setDescription(routine.description || "");
    setItems(routine.items.map((item) => ({
      key: item.id || crypto.randomUUID(), title: item.title, priority: item.priority,
      projectId: item.projectId || "", categoryId: item.categoryId || "",
      estimateMinutes: item.estimateMinutes ? String(item.estimateMinutes) : "",
    })));
    setAutoRunDays(routine.autoRunDays ?? []);
    setRepeatKind(routine.repeatKind ?? "WEEKLY");
    setStartsThisWeek(!routine.repeatAnchor || runsThisWeek(routine.repeatAnchor, today));
    setMonthDay(String(routine.repeatMonthDay ?? 1));
    setMessage("");
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const validItems = items.filter((item) => item.title.trim());
    if (!name.trim() || !validItems.length) return;
    setSaving(true); setMessage("");
    const body = {
      name: name.trim(), description: description.trim() || null,
      autoRunDays: repeatKind === "MONTHLY" ? [] : autoRunDays,
      repeatKind,
      repeatAnchor: repeatKind === "BIWEEKLY" ? toDateKey(addDays(parseDateKey(today), startsThisWeek ? 0 : 7)) : null,
      repeatMonthDay: repeatKind === "MONTHLY" ? Number(monthDay) : null,
      items: validItems.map((item) => ({
        title: item.title.trim(), priority: item.priority,
        projectId: item.projectId || null, categoryId: item.categoryId || null,
        estimateMinutes: item.estimateMinutes ? Number(item.estimateMinutes) : null,
      })),
    };
    try {
      const path = editing === "new" ? "/api/routines" : `/api/routines/${editing?.id}`;
      const result = await api<{ routines: Routine[] }>(path, { method: editing === "new" ? "POST" : "PUT", ...jsonBody(body) });
      setRoutines(result.routines); setEditing(null); setMessage("루틴을 저장했습니다.");
    } catch (error) { setMessage(messageOf(error)); }
    finally { setSaving(false); }
  };

  const togglePaused = async (routine: Routine) => {
    setMessage("");
    try {
      const result = await api<{ routines: Routine[] }>(`/api/routines/${routine.id}/paused`, { method: "PUT", ...jsonBody({ paused: !routine.paused }) });
      setRoutines(result.routines);
      setMessage(routine.paused ? `“${routine.name}” 자동 실행을 다시 시작했습니다.` : `“${routine.name}” 자동 실행을 멈췄습니다. 직접 실행은 계속할 수 있습니다.`);
    } catch (error) { setMessage(messageOf(error)); }
  };

  const remove = async (routine: Routine) => {
    setConfirmDeleteRoutine(null);
    setMessage("");
    try { await api(`/api/routines/${routine.id}`, { method: "DELETE" }); setRoutines((current) => current.filter((entry) => entry.id !== routine.id)); }
    catch (error) { setMessage(messageOf(error)); }
  };

  const runOnDate = async (routine: Routine) => {
    if (!targetDate || runningId) return;
    setRunningId(routine.id); setMessage("");
    try {
      const result = await api<{ todoCount: number; targetDate: string }>(`/api/routines/${routine.id}/run`, { method: "POST", ...jsonBody({ targetDate }) });
      setRoutines((current) => current.map((entry) => entry.id === routine.id
        ? { ...entry, lastRunDate: (entry.lastRunDate ?? "") > result.targetDate ? entry.lastRunDate : result.targetDate } : entry));
      setRunTarget(null);
      await Promise.resolve(onTodosCreated());
      setMessage(`“${routine.name}”에서 ${result.targetDate} 할 일 ${result.todoCount}개를 생성했습니다.`);
    } catch (error) { setMessage(messageOf(error)); }
    finally { setRunningId(""); }
  };
  const moveItem = (index: number, offset: number) => setItems((current) => {
    const adjusted = [...current];
    const next = index + offset;
    if (next < 0 || next >= adjusted.length) return current;
    [adjusted[index], adjusted[next]] = [adjusted[next], adjusted[index]];
    return adjusted;
  });

  return (
    <section className="app-card p-4 sm:p-5" aria-labelledby="routine-panel-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h3 id="routine-panel-title" className="text-base font-bold text-ink-100">루틴 묶음</h3><p className="mt-1 text-xs text-ink-400">반복해서 만드는 할 일 묶음을 저장하고 오늘 일정으로 한 번에 생성합니다.</p></div>
        <div className="flex gap-2"><button type="button" className="btn-secondary" disabled={loading} onClick={() => void load()}><RefreshCw size={15} className={loading ? "animate-spin" : ""} />새로고침</button><button type="button" className="btn-primary" onClick={openCreate}><Plus size={15} />루틴 만들기</button></div>
      </div>
      {message ? <div className="mt-3 rounded-lg border border-ink-700/70 bg-ink-950/35 px-3 py-2 text-xs font-semibold text-ink-300" aria-live="polite">{message}</div> : null}
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {routines.map((routine) => {
          const ranToday = routine.lastRunDate === today;
          const schedule = scheduleLabel(routine);
          return (
            <article key={routine.id} className="rounded-xl border border-ink-700/70 bg-ink-950/30 p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div><h4 className="text-sm font-bold text-ink-100">{routine.name}</h4>{routine.description ? <p className="mt-1 text-xs leading-5 text-ink-400">{routine.description}</p> : null}</div>
                <div className="flex flex-wrap justify-end gap-1.5">
                  {ranToday ? <span className="inline-flex items-center gap-1 rounded-full border border-success/30 bg-success/[0.07] px-2 py-0.5 text-xs font-semibold text-success"><CalendarCheck2 size={12} />오늘 생성 완료</span> : null}
                  <span className="rounded-full border border-ink-700 px-2 py-0.5 text-xs font-semibold text-ink-400">{routine.items.length}개</span>
                </div>
              </div>
              <ul className="mt-3 space-y-1.5 text-xs text-ink-400">{routine.items.slice(0, 5).map((item) => <li key={item.id || item.title} className="flex items-center justify-between gap-2"><span className="truncate">• {item.title}</span><span className="shrink-0 text-ink-500">{{ HIGH: "높음", MEDIUM: "보통", LOW: "낮음" }[item.priority]}</span></li>)}{routine.items.length > 5 ? <li className="text-ink-500">외 {routine.items.length - 5}개</li> : null}</ul>
              {ranToday ? <p className="mt-3 rounded-lg border border-success/20 bg-success/[0.05] px-3 py-2 text-xs text-success">오늘 할 일은 이미 생성됐습니다. 내일 다시 생성할 수 있습니다.</p> : null}
              {schedule ? <p className="mt-2 text-xs text-ui-muted">자동 실행 · {schedule}{routine.paused ? " · 일시 정지됨" : routine.nextRunDate ? ` · 다음 ${dateLabel(routine.nextRunDate)}` : ""}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2 border-t border-ink-800 pt-3">
                <button type="button" className="btn-primary min-h-9 px-3 py-1.5 text-xs" disabled={Boolean(runningId)} onClick={() => { setRunTarget(routine); setTargetDate(today); setMessage(""); }}>
                  {ranToday ? <CalendarCheck2 size={14} /> : <CalendarPlus2 size={14} />}
                  {runningId === routine.id ? "생성 중..." : "루틴 실행"}
                </button>
                <button type="button" className="btn-secondary min-h-9 px-3 py-1.5 text-xs" onClick={() => openEdit(routine)}><Pencil size={14} />수정</button>
                {schedule ? <button type="button" className="btn-secondary min-h-9 px-3 py-1.5 text-xs" onClick={() => void togglePaused(routine)}>{routine.paused ? <><Play size={14} />다시 시작</> : <><Pause size={14} />일시 정지</>}</button> : null}
                <button type="button" className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-ink-500 hover:bg-danger/10 hover:text-danger" onClick={() => setConfirmDeleteRoutine(routine)}><Trash2 size={14} />삭제</button>
              </div>
            </article>
          );
        })}
        {!loading && !routines.length ? <div className="rounded-xl border border-dashed border-ink-700 px-4 py-8 text-center text-sm text-ink-500 lg:col-span-2">아직 저장된 루틴이 없습니다.</div> : null}
      </div>

      {editing ? <Modal title={editing === "new" ? "루틴 만들기" : "루틴 수정"} description="항목별 프로젝트·카테고리·우선순위를 저장할 수 있습니다." onClose={() => setEditing(null)} size="lg">
        <form onSubmit={save} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm text-ink-400">이름<input className="field" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required data-modal-initial-focus /></label><label className="space-y-1 text-sm text-ink-400">설명<input className="field" value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} placeholder="출근 준비, 공부 시작 루틴..." /></label></div>
          <div className="space-y-2">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-ui-text">자동 실행</legend>
              <div className="flex flex-wrap items-center gap-2 text-xs text-ui-secondary">
                <select className="field w-auto" aria-label="반복 주기" value={repeatKind} onChange={(event) => setRepeatKind(event.target.value as RepeatKind)}>
                  <option value="WEEKLY">매주</option><option value="BIWEEKLY">격주</option><option value="MONTHLY">매월</option>
                </select>
                {repeatKind === "BIWEEKLY" ? <select className="field w-auto" aria-label="격주 시작" value={startsThisWeek ? "this" : "next"} onChange={(event) => setStartsThisWeek(event.target.value === "this")}>
                  <option value="this">이번 주부터</option><option value="next">다음 주부터</option>
                </select> : null}
                {repeatKind === "MONTHLY" ? <><select className="field w-auto" aria-label="매월 실행일" value={monthDay} onChange={(event) => setMonthDay(event.target.value)}>
                  {Array.from({ length: 31 }, (_, index) => <option key={index} value={index + 1}>{index + 1}일</option>)}
                </select>{Number(monthDay) > 28 ? <span>짧은 달에는 말일에 실행합니다.</span> : null}</> : !autoRunDays.length ? <span>요일을 고르지 않으면 직접 실행할 때만 만듭니다.</span> : null}
              </div>
              {repeatKind === "MONTHLY" ? null : <div className="flex flex-wrap gap-2">{weekOrder.map((day) => <label key={day} className="btn-secondary inline-flex items-center gap-1 text-xs">
                <input type="checkbox" checked={autoRunDays.includes(day)}
                  onChange={() => setAutoRunDays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day])} />
                {weekdays[day]}
              </label>)}</div>}
            </fieldset>
            <div className="flex items-center justify-between"><p className="text-sm font-bold text-ink-200">할 일 항목</p><button type="button" className="btn-secondary min-h-8 px-2.5 py-1 text-xs" onClick={() => setItems((current) => [...current, newItem()])}><Plus size={13} />항목 추가</button></div>
            {items.map((item, index) => <div key={item.key} className="grid gap-2 rounded-lg border border-ink-700/60 bg-ink-950/30 p-3 md:grid-cols-[minmax(0,1.6fr)_8rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
              <input className="field" value={item.title} onChange={(event) => setItems((current) => current.map((entry) => entry.key === item.key ? { ...entry, title: event.target.value } : entry))} placeholder={`항목 ${index + 1} 제목`} maxLength={240} />
              <select className="field" value={item.priority} onChange={(event) => setItems((current) => current.map((entry) => entry.key === item.key ? { ...entry, priority: event.target.value as DraftItem["priority"] } : entry))}><option value="LOW">낮음</option><option value="MEDIUM">보통</option><option value="HIGH">높음</option></select>
              <select className="field" value={item.projectId} onChange={(event) => setItems((current) => current.map((entry) => entry.key === item.key ? { ...entry, projectId: event.target.value } : entry))}><option value="">프로젝트 없음</option>{activeProjects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select>
              <select className="field" value={item.categoryId} onChange={(event) => setItems((current) => current.map((entry) => entry.key === item.key ? { ...entry, categoryId: event.target.value } : entry))}><option value="">미분류</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select>
              <button type="button" className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-ink-500 hover:bg-danger/10 hover:text-danger" disabled={items.length === 1} onClick={() => setItems((current) => current.filter((entry) => entry.key !== item.key))}><Trash2 size={15} /></button>
              <div className="flex flex-wrap items-center gap-2 md:col-span-5">
                <label className="flex items-center gap-2 text-xs">예상 시간(분)<input className="field w-24" type="number" min={1} max={1440} value={item.estimateMinutes} onChange={(event) => setItems((current) => current.map((entry) => entry.key === item.key ? { ...entry, estimateMinutes: event.target.value } : entry))} /></label>
                <button type="button" className="btn-secondary text-xs" disabled={index === 0} onClick={() => moveItem(index, -1)}>위로</button>
                <button type="button" className="btn-secondary text-xs" disabled={index === items.length - 1} onClick={() => moveItem(index, 1)}>아래로</button>
              </div>
            </div>)}
          </div>
          <div className="flex justify-end gap-2 border-t border-ink-700/60 pt-4"><button type="button" className="btn-secondary" onClick={() => setEditing(null)} disabled={saving}>취소</button><button type="submit" className="btn-primary" disabled={saving || !name.trim() || !items.some((item) => item.title.trim())}>{saving ? "저장 중..." : "저장"}</button></div>
        </form>
      </Modal> : null}
      {runTarget ? <Modal title="루틴 실행 날짜" onClose={() => { if (!runningId) setRunTarget(null); }}>
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void runOnDate(runTarget); }}>
          <div className="flex gap-2"><button type="button" className="btn-secondary" onClick={() => setTargetDate(today)}>오늘</button>
            <button type="button" className="btn-secondary" onClick={() => setTargetDate(toDateKey(addDays(parseDateKey(today), 1)))}>내일</button></div>
          <label className="block text-sm">실행일<input className="field" type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} required /></label>
          {message ? <p role="alert" className="text-xs text-danger">{message}</p> : null}
          <button type="submit" className="btn-primary" disabled={!targetDate || Boolean(runningId)}>할 일 생성</button>
        </form>
      </Modal> : null}
      <ConfirmDialog
        open={Boolean(confirmDeleteRoutine)}
        title="루틴을 삭제할까요?"
        description={confirmDeleteRoutine ? `“${confirmDeleteRoutine.name}” 루틴을 삭제합니다. 이미 생성한 할 일은 그대로 유지됩니다.` : ""}
        confirmLabel="삭제"
        tone="danger"
        onConfirm={() => { if (confirmDeleteRoutine) void remove(confirmDeleteRoutine); }}
        onCancel={() => setConfirmDeleteRoutine(null)}
      />
    </section>
  );
}

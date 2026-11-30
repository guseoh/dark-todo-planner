import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Pin, Play, Square } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, jsonBody } from "../../lib/api/client";
import { todayKey } from "../../lib/date";
import type { Todo } from "../../types/todo";
import { ElapsedClock } from "../timer/ElapsedClock";
import { useTimeTrackingController } from "../timer/TimeTrackingContext";

const MINI_CHANGED = "tern-mini-changed";
export const MAIN_CHANGED = "tern-main-changed";
export const MINI_WORKSPACE_CHANGED = MINI_CHANGED;

export function MiniPlanner() {
  const [todos, setTodos] = useState<Todo[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [onTop, setOnTop] = useState(false);
  const timer = useTimeTrackingController({ dailyGoalMinutes: 0, onChangeGoal: async () => false });

  const load = useCallback(async () => {
    try {
      const result = await api<{ todos: Todo[] }>(`/api/todos?date=${todayKey()}&completed=false&archived=false&planningState=SCHEDULED&limit=5`);
      setTodos(result.todos);
      setError("");
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setTodos([]);
        setError("Tern 기본 창에서 로그인하세요.");
      } else setError("오늘 할 일을 불러오지 못했습니다.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    const reload = () => { if (!document.hidden) { void load(); void timer.reload(); } };
    reload();
    const interval = window.setInterval(reload, 30_000);
    void listen(MAIN_CHANGED, reload).then((unlisten) => { if (active) stop = unlisten; else unlisten(); }).catch(() => {});
    document.addEventListener("visibilitychange", reload);
    return () => { active = false; stop?.(); window.clearInterval(interval); document.removeEventListener("visibilitychange", reload); };
  }, [load, timer.reload]);

  const change = async (action: () => Promise<unknown>) => {
    if (busy || timer.busy) return;
    setBusy(true);
    try {
      const result = await action();
      if (result === false) { setError("요청을 처리하지 못했습니다."); return; }
      await emitTo("main", MINI_CHANGED, null).catch(() => {});
      await load();
    } catch { setError("변경을 저장하지 못했습니다."); }
    finally { setBusy(false); }
  };

  return <main className="space-y-3 p-3 text-ui-text">
    <header className="flex items-center justify-between gap-2 border-b border-ui-divider pb-2">
      <h1 className="text-base font-semibold">Tern · 오늘</h1>
      <button type="button" className="btn-secondary text-xs" aria-pressed={onTop} onClick={async () => {
        try { await invoke("desktop_set_mini_on_top", { enabled: !onTop }); setOnTop(!onTop); }
        catch { setError("항상 위 설정을 바꾸지 못했습니다."); }
      }}><Pin size={13} />항상 위</button>
    </header>
    {timer.active ? <section className="flex items-center justify-between gap-2 rounded border border-ui-divider p-2">
      <div className="min-w-0"><p className="truncate text-sm">{timer.active.todoTitle}</p><ElapsedClock startedAt={timer.active.startedAt} offsetMs={timer.offsetMs} className="text-xs text-ui-muted" /></div>
      <button type="button" className="btn-secondary text-xs" disabled={busy || timer.busy} onClick={() => void change(timer.stop)}><Square size={13} />정지</button>
    </section> : null}
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : null}
    {!todos.length && !error ? <p className="text-sm text-ui-muted">남은 할 일이 없습니다.</p> : null}
    <ul className="space-y-1">
      {todos.map((todo) => <li key={todo.id} className="flex items-center gap-2 rounded px-1 py-1 hover:bg-ui-hover">
        <input type="checkbox" disabled={busy || timer.busy} checked={false} aria-label={`${todo.title} 완료`} onChange={() => void change(() => api(`/api/todos/${todo.id}/completion`, { method: "PUT", ...jsonBody({ completed: true }) }))} />
        <span className="min-w-0 flex-1 truncate text-sm" title={todo.title}>{todo.title}</span>
        <button type="button" className="icon-btn h-7 w-7 shrink-0" title="측정 시작" aria-label={`${todo.title} 측정 시작`} disabled={busy || timer.busy || timer.active?.todoId === todo.id}
          onClick={() => void change(() => timer.start(todo.id))}><Play size={13} /></button>
      </li>)}
    </ul>
  </main>;
}

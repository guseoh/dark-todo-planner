import { invoke, isTauri } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { addDays } from "date-fns";
import { Undo2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppContent, viewsRequiringDeferredData } from "./components/app/AppContent";
import { MAIN_CHANGED, MINI_WORKSPACE_CHANGED } from "./components/app/MiniPlanner";
import { CommandPalette } from "./components/common/CommandPalette";
import { ErrorBanner, ErrorState, LoadingState } from "./components/common/LoadingState";
import { Modal } from "./components/common/Modal";
import { TodoEditModal } from "./components/todo/TodoEditModal";
import { Header } from "./components/layout/Header";
import { PassedRemindersMenu } from "./components/layout/PassedRemindersMenu";
import { usePassedReminders } from "./hooks/usePassedReminders";
import { Sidebar, type AppView } from "./components/layout/Sidebar";
import { DayCloseModal, type DayCloseDecision } from "./components/today/DayCloseModal";
import { TodoForm } from "./components/todo/TodoForm";
import { IdleTimePrompt } from "./components/timer/IdleTimePrompt";
import { api } from "./lib/api/client";
import { describeEstimateResult } from "./lib/estimate";
import { TimeTrackingContext, useTimeTrackingController } from "./components/timer/TimeTrackingContext";
import { DesktopNotifications } from "./components/timer/DesktopNotifications";
import { TodoQuickActionsProvider, type TodoSnoozeTarget } from "./components/todo/TodoQuickActionsContext";
import { usePlannerData } from "./hooks/usePlannerData";
import { getPlannerToday, parseDateKey, todayKey, toDateKey } from "./lib/date";
import { formatDuration } from "./lib/timeTracking";
import { calendarDateFromHash, calendarModeFromHash, viewFromHash, viewHash, type CalendarMode } from "./lib/viewNavigation";
import type { Todo } from "./types/todo";
import type { TodoProjectLinkChange } from "./types/todoProjectLinks";

const TODO_UNDO_MS = 5000;
const UNDOABLE_UPDATE_FIELDS = new Set([
  "date", "dueDate", "memo", "planningState", "priority", "workflowStatus", "completed", "title",
  "categoryId", "projectId", "milestoneId", "referenceUrl", "referenceLabel", "blockReason", "unblockCondition",
]);
const undoToastClass = "flex items-center justify-between gap-3 rounded-lg border border-ui-divider bg-ui-elevated px-3 py-2.5 text-sm text-ui-text";

type PendingTodoUndo = {
  changes: { id: string; updates: Partial<Todo> }[];
  projectLinks?: TodoProjectLinkChange[];
  message: string;
  createdAt: number;
};

function App({ onLogout }: { onLogout: () => Promise<void> }) {
  const [activeView, setActiveView] = useState<AppView>(() => viewFromHash(window.location.hash));
  const [calendarMode, setCalendarMode] = useState<CalendarMode>(() => calendarModeFromHash(window.location.hash));
  const [calendarDate, setCalendarDate] = useState(() => calendarDateFromHash(window.location.hash));
  const [allProjectId, setAllProjectId] = useState(() => new URLSearchParams(window.location.hash.split("?")[1]).get("project") || "");
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [miniError, setMiniError] = useState("");

  const [showCommandPalette, setShowCommandPalette] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen("tern-open-quick-add", () => {
      setShowCommandPalette(false);
      setShowQuickAdd(true);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  const [searchTodoId, setSearchTodoId] = useState<string | null>(null);
  const [searchMemoId, setSearchMemoId] = useState<string | null>(null);
  const [searchProjectId, setSearchProjectId] = useState<string | null>(null);
  const [showTodoShortcuts, setShowTodoShortcuts] = useState(false);
  const [showDayClose, setShowDayClose] = useState(false);
  const [pendingTodoUndo, setPendingTodoUndo] = useState<PendingTodoUndo | null>(null);
  const undoInProgress = useRef(false);
  const todoUndoTimerRef = useRef<number | null>(null);
  const lastPlannerDayRef = useRef(getPlannerToday());
  const planner = usePlannerData();
  const timeTracking = useTimeTrackingController({
    dailyGoalMinutes: planner.plannerSettings.dailyGoalMinutes,
    onChangeGoal: (minutes) => planner.patchPlannerPreferences({ dailyGoalMinutes: minutes }),
  });
  const { active: activeTimer, stop: stopTimer, notice: timerNotice, clearNotice: clearTimerNotice } = timeTracking;
  const desktop = isTauri() && import.meta.env.VITE_TERN_QA !== "1";
  useEffect(() => {
    if (desktop) void emitTo("mini", MAIN_CHANGED, null).catch(() => {});
  }, [activeTimer, desktop, planner.allTodos]);
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    let stop: (() => void) | undefined;
    void listen(MINI_WORKSPACE_CHANGED, () => {
      void planner.loadTodos().catch(() => {});
      void timeTracking.reload();
    }).then((unlisten) => { if (alive) stop = unlisten; else unlisten(); }).catch(() => {});
    return () => { alive = false; stop?.(); };
  }, [desktop, planner.loadTodos, timeTracking.reload]);
  const timerShortcut = useRef({ start: timeTracking.start, stop: stopTimer, active: activeTimer, today: planner.getTodayTodos });
  timerShortcut.current = { start: timeTracking.start, stop: stopTimer, active: activeTimer, today: planner.getTodayTodos };
  useEffect(() => {
    if (!isTauri() || import.meta.env.VITE_TERN_QA === "1") return;
    let disposed = false;
    const unlisteners: Array<() => void> = [];
    const register = (event: string, handler: () => void) => {
      void listen(event, handler).then((stop) => { if (disposed) stop(); else unlisteners.push(stop); }).catch(() => {});
    };
    register("tern-stop-timer", () => { if (timerShortcut.current.active) void timerShortcut.current.stop(); });
    register("tern-toggle-timer", () => {
      const timer = timerShortcut.current;
      if (timer.active) { void timer.stop(); return; }
      const selectedId = document.activeElement?.closest<HTMLElement>("[data-todo-row]")?.dataset.todoRow;
      const available = timer.today().filter((todo) => !todo.archived && !todo.completed);
      const selected = available.find((todo) => todo.id === selectedId) ?? available[0];
      if (selected) void timer.start(selected.id);
    });
    return () => { disposed = true; unlisteners.forEach((stop) => stop()); };
  }, []);
  useEffect(() => {
    if (!isTauri() || import.meta.env.VITE_TERN_QA === "1") return;
    const sync = () => void invoke("desktop_sync_tray_state", {
      activeTitle: activeTimer?.todoTitle ?? null,
      elapsedLabel: activeTimer ? formatDuration(Date.now() + timeTracking.offsetMs - Date.parse(activeTimer.startedAt)) : null,
      remainingTodayCount: planner.stats.todayActive,
    }).catch(() => {});
    sync();
    const timer = activeTimer ? window.setInterval(sync, 60_000) : undefined;
    return () => { if (timer !== undefined) window.clearInterval(timer); };
  }, [activeTimer, timeTracking.offsetMs, planner.stats.todayActive]);
  useEffect(() => () => {
    if (isTauri() && import.meta.env.VITE_TERN_QA !== "1") void invoke("desktop_sync_tray_state", {
      activeTitle: null, elapsedLabel: null, remainingTodayCount: null,
    }).catch(() => {});
  }, []);
  useEffect(() => {
    if (!timerNotice) return;
    const timeout = window.setTimeout(clearTimerNotice, 7000);
    return () => window.clearTimeout(timeout);
  }, [timerNotice, clearTimerNotice]);

  useEffect(() => {
    // pushState doesn't emit popstate: clicks update state immediately, while
    // Back/Forward or manually edited hashes restore the selected view.
    const syncLocation = () => {
      if (window.location.hash === "#/inbox") window.history.replaceState(window.history.state, "", "#/all");
      const next = viewFromHash(window.location.hash);
      setSearchMemoId(null);
      setSearchProjectId(null);
      setSearchTodoId(null);
      setActiveView(next);
      setCalendarMode(calendarModeFromHash(window.location.hash));
      setCalendarDate(next === "calendar" ? calendarDateFromHash(window.location.hash) : undefined);
      setAllProjectId(next === "all" ? new URLSearchParams(window.location.hash.split("?")[1]).get("project") || "" : "");
    };
    syncLocation(); // Normalize old Inbox bookmarks on initial load.
    window.addEventListener("popstate", syncLocation);
    window.addEventListener("hashchange", syncLocation);
    return () => {
      window.removeEventListener("popstate", syncLocation);
      window.removeEventListener("hashchange", syncLocation);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (event.shiftKey) {
        setShowCommandPalette(false);
        setShowQuickAdd(true);
        return;
      }
      setShowQuickAdd(false);
      setShowCommandPalette(true);
      void planner.ensureDeferredData().catch(() => undefined);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [planner.ensureDeferredData]);

  useEffect(() => {
    const handleTodoNavigation = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (!(event.target instanceof Element) || event.target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])")) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const rows = Array.from(document.querySelectorAll<HTMLElement>("main [data-todo-row]"))
        .filter((row) => row.getClientRects().length > 0);
      if (!rows.length) return;
      const key = event.key.toLowerCase();
      if (key === "?") {
        setShowTodoShortcuts(true);
      } else if (key === "j" || key === "k") {
        const current = rows.findIndex((row) => row.contains(document.activeElement));
        const index = current < 0 ? (key === "j" ? 0 : rows.length - 1)
          : Math.max(0, Math.min(rows.length - 1, current + (key === "j" ? 1 : -1)));
        rows[index].focus();
      } else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", handleTodoNavigation);
    return () => window.removeEventListener("keydown", handleTodoNavigation);
  }, []);

  useEffect(() => {
    if (!viewsRequiringDeferredData.has(activeView)) return;
    void planner.ensureDeferredData().catch(() => undefined);
  }, [activeView, planner.ensureDeferredData]);

  useEffect(() => {
    if (activeView !== "today") return;
    void planner.loadGoals().catch(() => undefined);
  }, [activeView, planner.loadGoals]);

  // A tab can remain open across the 03:00 planner-day boundary.
  // Refresh views and stats on the next minute or when the tab becomes visible.
  useEffect(() => {
    let interval: number | undefined;
    let lastRefreshAt = Date.now();
    const refreshIfDayChanged = () => {
      if (document.visibilityState === "hidden") return;
      const nextDay = getPlannerToday();
      if (nextDay === lastPlannerDayRef.current) return;
      lastPlannerDayRef.current = nextDay;
      lastRefreshAt = Date.now();
      void planner.loadAll().catch(() => undefined);
    };
    const revalidate = () => {
      if (document.hidden) return;
      refreshIfDayChanged();
      if (Date.now() - lastRefreshAt < 30_000) return;
      lastRefreshAt = Date.now();
      void planner.loadTodos().catch(() => undefined);
    };
    const visibilityChanged = () => {
      window.clearInterval(interval);
      if (document.hidden) return;
      revalidate();
      interval = window.setInterval(refreshIfDayChanged, 60_000);
    };
    visibilityChanged();
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("focus", revalidate);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("focus", revalidate);
    };
  }, [planner.loadAll, planner.loadTodos]);

  useEffect(() => () => {
    if (todoUndoTimerRef.current !== null) window.clearTimeout(todoUndoTimerRef.current);
  }, []);

  const scheduleTodoUndoExpiry = useCallback(() => {
    if (todoUndoTimerRef.current !== null) window.clearTimeout(todoUndoTimerRef.current);
    todoUndoTimerRef.current = window.setTimeout(() => {
      todoUndoTimerRef.current = null;
      setPendingTodoUndo(null);
    }, TODO_UNDO_MS);
  }, []);
  const registerTodoUndo = useCallback((changes: PendingTodoUndo["changes"], message: string, projectLinks?: TodoProjectLinkChange[]) => {
    if (!changes.length && !projectLinks?.length) return;
    setPendingTodoUndo({ changes, projectLinks, message, createdAt: Date.now() });
    scheduleTodoUndoExpiry();
  }, [scheduleTodoUndoExpiry]);

  /** Adds "estimate vs. measured" to the message of a Todo that was just completed, if it is still shown. */
  const reportEstimate = async (todo: Todo, stopping?: Promise<unknown>) => {
    if (!todo.estimateMinutes) return;
    try {
      await stopping;
      const { minutes } = await api<{ minutes: number }>(`/api/time-summary/todos/${todo.id}`);
      const result = describeEstimateResult(todo.estimateMinutes, minutes);
      if (result) setPendingTodoUndo((current) => current?.changes.length === 1 && current.changes[0].id === todo.id && ["completed", "workflowStatus"].some((key) => key in current.changes[0].updates)
        ? { ...current, message: `“${todo.title}” 완료 · ${result}` } : current);
    } catch { /* The comparison is extra; completing the Todo already succeeded. */ }
  };

  const navigateToView = (view: AppView, mode: CalendarMode = "month", projectId = "") => {
    const target = viewHash(view, mode) + (view === "all" && projectId ? `?project=${encodeURIComponent(projectId)}`
      : view === "calendar" && calendarDate ? `?date=${calendarDate}` : "");
    if (window.location.hash !== target) {
      window.history.pushState({ view, mode }, "", target);
    }
    setActiveView(view);
    setAllProjectId(view === "all" ? projectId : "");
    if (view === "calendar") setCalendarMode(mode);
  };

  const changeCalendarMode = (mode: CalendarMode) => navigateToView("calendar", mode);
  const changeCalendarDate = (date: string) => {
    setCalendarDate(date);
    window.history.replaceState(window.history.state, "", `${viewHash("calendar", calendarMode)}?date=${date}`);
  };

  const changeView = (view: AppView) => {
    setSearchMemoId(null);
    setSearchProjectId(null);
    setSearchTodoId(null);
    navigateToView(view);
  };

  const passedReminders = usePassedReminders(planner.allTodos, !planner.connectionError);

  const clearOpenedSearchTarget = useCallback((kind: "메모" | "프로젝트") => {
    if (kind === "메모") setSearchMemoId(null);
    else setSearchProjectId(null);
  }, []);

  const openSearchResult = (kind: "Todo" | "메모" | "프로젝트", id: string) => {
    if (kind === "Todo") {
      setSearchTodoId(id);
      return;
    }
    setSearchTodoId(null);
    setSearchMemoId(kind === "메모" ? id : null);
    setSearchProjectId(kind === "프로젝트" ? id : null);
    navigateToView(kind === "메모" ? "memo" : "projects");
  };

  const openQuickAdd = () => {
    setShowCommandPalette(false);
    setShowQuickAdd(true);
  };

  const openSearch = () => {
    setShowQuickAdd(false);
    setShowCommandPalette(true);
    void planner.ensureDeferredData().catch(() => undefined);
  };

  const toggleTodoWithUndo: typeof planner.toggleTodo = async (id) => {
    const before = planner.allTodos.find((todo) => todo.id === id);
    if (!before) return false;
    const completed = !before.completed;
    const toggled = await planner.toggleTodo(id);
    if (!toggled) return false;
    // Finishing the Todo that is being timed ends its measurement.
    const stopping = completed && activeTimer?.todoId === id ? stopTimer() : undefined;
    registerTodoUndo([{ id, updates: { completed: before.completed, workflowStatus: before.workflowStatus } }], completed ? `“${before.title}”을 완료 처리했습니다.` : `“${before.title}”을 미완료로 되돌렸습니다.`);
    if (completed) void reportEstimate(before, stopping);
    return true;
  };

  const updateTodoWithUndo: typeof planner.updateTodo = async (id, updates) => {
    const before = planner.allTodos.find((todo) => todo.id === id);
    const updated = await planner.updateTodo(id, updates);
    if (!before || !updated) return updated;
    const updateRecord = updates as Record<string, unknown>;
    const beforeRecord = before as unknown as Record<string, unknown>;
    const changedKeys = Object.keys(updateRecord).filter((key) => updateRecord[key] !== beforeRecord[key]);
    if (!changedKeys.length || !changedKeys.every((key) => UNDOABLE_UPDATE_FIELDS.has(key))) return updated;
    const message = changedKeys.length === 1 && changedKeys[0] === "priority"
      ? `“${before.title}”의 우선순위를 변경했습니다.`
      : changedKeys.some((key) => key === "workflowStatus" || key === "completed")
        ? `“${before.title}”의 상태를 변경했습니다.`
        : `“${before.title}”의 작업 정보를 변경했습니다.`;
    registerTodoUndo([{ id, updates: Object.fromEntries(changedKeys.map((key) => [key, beforeRecord[key]])) }], message);
    if (!before.completed && updated.completed) void reportEstimate(updated);
    return updated;
  };

  const bulkUpdateWithUndo: typeof planner.bulkUpdateTodos = async (ids, action) => {
    const targetIds = new Set(ids);
    const changes = planner.allTodos.filter(({ id }) => targetIds.has(id)).map((todo) => {
      let updates: Partial<Todo>;
      switch (action.type) {
        case "DATE": updates = { date: todo.date, planningState: todo.planningState }; break;
        case "PRIORITY": updates = { priority: todo.priority }; break;
        case "WORKFLOW_STATUS": updates = { workflowStatus: todo.workflowStatus, completed: todo.completed }; break;
        case "PROJECT": updates = { projectId: todo.projectId, milestoneId: todo.milestoneId, parentTodoId: todo.parentTodoId }; break;
      }
      return { id: todo.id, updates };
    });
    const success = await planner.bulkUpdateTodos(ids, action);
    if (success) registerTodoUndo(changes, `할 일 ${changes.length}개를 변경했습니다.`);
    return success;
  };

  const snoozeTodo = async (todo: Todo, target: TodoSnoozeTarget) => {
    const updated = target.type === "SOMEDAY"
      ? await updateTodoWithUndo(todo.id, { planningState: "SOMEDAY" })
      : await updateTodoWithUndo(todo.id, { date: target.date, planningState: "SCHEDULED" });
    return Boolean(updated);
  };

  const detachTodoWithUndo = async (id: string, projectId: string, includeChildren: boolean) => {
    const changes = await planner.detachTodo(id, projectId, includeChildren);
    if (!changes) return false;
    const count = changes.filter(({ before, after }) => before.projectId !== after.projectId).length;
    registerTodoUndo([], `작업 ${count}개를 프로젝트에서 제외했습니다.`, changes);
    return true;
  };

  const undoTodoAction = async () => {
    const pending = pendingTodoUndo;
    if (!pending || undoInProgress.current) return;
    undoInProgress.current = true;
    try {
      if (pending.projectLinks) {
        const restored = await planner.restoreTodoProjectLinks(pending.projectLinks);
        setPendingTodoUndo((current) => current !== pending ? current
          : restored ? null : { ...pending, message: "프로젝트 연결을 복구하지 못했습니다." });
        return;
      }
      const results = await Promise.all(pending.changes.map(async (change) =>
        await planner.updateTodo(change.id, change.updates) ? null : change));
      const failed = results.filter((change): change is NonNullable<typeof change> => change !== null);
      setPendingTodoUndo((current) => {
        if (current !== pending) return current;
        return failed.length ? { ...pending, changes: failed, message: "일부 작업을 복구하지 못했습니다." } : null;
      });
    } finally {
      undoInProgress.current = false;
    }
  };

  const pendingDelete = planner.pendingTodoDelete;
  const showDeleteUndo = pendingDelete && (!pendingTodoUndo || pendingDelete.createdAt >= pendingTodoUndo.createdAt);
  const latestTodoActionAt = Math.max(pendingDelete?.createdAt ?? 0, pendingTodoUndo?.createdAt ?? 0);
  const pendingMemo = planner.pendingMemoDelete;
  const showMemoUndo = pendingMemo && pendingMemo.createdAt >= latestTodoActionAt;
  const showUpdateUndo = pendingTodoUndo && !showDeleteUndo && !showMemoUndo;
  const deleteUndoVisible = Boolean(showDeleteUndo && !showMemoUndo);
  const { setDeleteUndoPaused } = planner;
  useEffect(() => {
    if (!deleteUndoVisible) setDeleteUndoPaused(false);
    if (pendingTodoUndo && !showUpdateUndo && todoUndoTimerRef.current === null) scheduleTodoUndoExpiry();
  }, [deleteUndoVisible, pendingTodoUndo, showUpdateUndo, setDeleteUndoPaused, scheduleTodoUndoExpiry]);

  const todayOpenTodos = planner.getTodayTodos().filter((todo) => !todo.completed && !todo.archived);
  const searchTodo = searchTodoId ? planner.allTodos.find((todo) => todo.id === searchTodoId) || null : null;

  const applyDayClose = async (decisions: Record<string, DayCloseDecision>, expectedDate: string) => {
    if (todayKey() !== expectedDate) return { ok: false, message: "플래너 날짜가 바뀌었습니다. 오늘 정리를 다시 열어 주세요." };
    const tomorrow = toDateKey(addDays(parseDateKey(expectedDate), 1));
    let failed = 0;
    for (const todo of todayOpenTodos) {
      const decision = decisions[todo.id] || "KEEP";
      if (decision === "KEEP") continue;
      const updated = decision === "TOMORROW"
        ? await planner.updateTodo(todo.id, { date: tomorrow, planningState: "SCHEDULED" })
        : await planner.updateTodo(todo.id, { planningState: "SOMEDAY" });
      if (!updated) failed += 1;
    }
    return failed ? { ok: false, message: `${failed}개 할 일을 반영하지 못했습니다. 남은 항목을 확인한 뒤 다시 시도해주세요.` } : { ok: true };
  };

  return (
    <TimeTrackingContext.Provider value={timeTracking}>
    <DesktopNotifications todos={planner.allTodos} />
    <IdleTimePrompt timer={timeTracking} />
    <TodoQuickActionsProvider updateTodo={updateTodoWithUndo} addTodo={planner.addTodo} snoozeTodo={snoozeTodo} projects={planner.projects} categories={planner.categories}>
      <div className="min-h-screen pb-20 sm:pb-0">
        <Header storageStatus={planner.connectionError ? "offline" : "server"} onLogout={onLogout} onQuickAdd={openQuickAdd} onSearch={openSearch} activeView={activeView}
          reminders={<PassedRemindersMenu items={passedReminders.items} onSeen={passedReminders.markSeen} onOpen={(id) => openSearchResult("Todo", id)} activeView={activeView} />}
          onOpenMini={desktop ? () => {
            setMiniError("");
            void invoke("desktop_open_mini").catch(() => setMiniError("미니 창을 열지 못했습니다."));
          } : undefined} />
        {miniError ? <p role="alert" className="px-4 py-2 text-xs text-danger">{miniError}</p> : null}

        <div className="flex w-full items-start">
          <Sidebar activeView={activeView} onChangeView={changeView} onSearch={openSearch} />
          <main className="min-w-0 flex-1 space-y-4 px-3 py-3 sm:px-4 lg:px-5">
            {planner.loading && !planner.loadedOnce ? <LoadingState /> : null}
            {!planner.loading && planner.initialLoadError ? <ErrorState message={planner.initialLoadError} onRetry={planner.loadAll} /> : null}
            {planner.loadedOnce ? (
              <>
                {planner.backgroundOrOperationError ? <ErrorBanner message={planner.backgroundOrOperationError} onRetry={planner.loadAll} /> : null}
                <AppContent activeView={activeView} calendarMode={calendarMode} calendarDate={calendarDate ?? todayKey()} onCalendarDateChange={changeCalendarDate} onCalendarModeChange={changeCalendarMode} planner={planner} onToggleTodo={toggleTodoWithUndo} onUpdateTodo={updateTodoWithUndo} onBulkUpdateTodos={bulkUpdateWithUndo} focusedMemoId={searchMemoId} focusedProjectId={searchProjectId} onFocusedItemOpened={clearOpenedSearchTarget} onOpenDayClose={() => setShowDayClose(true)} onDetachTodo={detachTodoWithUndo} onOpenProjectTodos={(id) => navigateToView("all", "month", id)} onOpenMemo={(id) => openSearchResult("메모", id)} onOpenProject={(id) => openSearchResult("프로젝트", id)} onOpenTodo={(id) => setSearchTodoId(id)} allProjectId={allProjectId} />
              </>
            ) : null}
          </main>
        </div>

        {showCommandPalette ? <CommandPalette onClose={() => setShowCommandPalette(false)} onNavigate={changeView} onQuickAdd={openQuickAdd} onNewMemo={() => { setSearchMemoId("__new_memo__"); setSearchTodoId(null); setSearchProjectId(null); navigateToView("memo"); }} onWeek={() => navigateToView("calendar", "week")} onStartTodo={timeTracking.busy || timeTracking.active ? undefined : (id) => { void timeTracking.start(id); }} onDayClose={() => setShowDayClose(true)} onStopTimer={timeTracking.active && !timeTracking.busy ? () => { void timeTracking.stop(); } : undefined} onOpenItem={openSearchResult} todos={planner.allTodos} memos={planner.memos} projects={planner.projects} /> : null}

        {showQuickAdd ? (
          <Modal title="빠른 할 일 추가" description="Ctrl+Shift+K · 다음주 금요일 · 오후 3시 · 30분 · !high · @프로젝트 · +카테고리 · due:내일 같은 빠른 문법을 사용할 수 있습니다." onClose={() => setShowQuickAdd(false)}>
            <TodoForm compact submitLabel="할 일 추가" categories={planner.categories} projects={planner.activeProjects} onAdd={async (input) => { const created = await planner.addTodo(input); if (created) setShowQuickAdd(false); return created; }} />
          </Modal>
        ) : null}

        {searchTodo ? <TodoEditModal todo={searchTodo} categories={planner.categories} projects={planner.activeProjects} onClose={() => setSearchTodoId(null)} onSave={updateTodoWithUndo} /> : null}

        {showDayClose ? <DayCloseModal recordTodos={planner.allTodos} todos={todayOpenTodos} completedCount={planner.getTodayTodos().filter((todo) => todo.completed && !todo.archived).length} onClose={() => setShowDayClose(false)} onApply={applyDayClose} /> : null}
        {showTodoShortcuts ? (
          <Modal title="할 일 단축키" closeOnBackdrop onClose={() => setShowTodoShortcuts(false)}>
            <h3 className="mb-2 text-sm font-semibold text-ui-text">전역 단축키</h3>
            <dl className="mb-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt>Ctrl+K</dt><dd>검색 및 명령</dd>
              <dt>Ctrl+Shift+K</dt><dd>빠른 할 일 추가</dd>
              <dt>Ctrl+B</dt><dd>왼쪽 사이드바 전환</dd>
              <dt>Ctrl+Shift+B</dt><dd>오른쪽 사이드바 전환</dd>
            </dl>
            <h3 className="mb-2 text-sm font-semibold text-ui-text">할 일 목록</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt>j / k</dt><dd>다음 / 이전 할 일 선택</dd>
              <dt>x</dt><dd>완료 상태 전환</dd>
              <dt>t</dt><dd>오늘로 이동</dd>
              <dt>e</dt><dd>수정</dd>
              <dt>Delete</dt><dd>삭제</dd>
              <dt>s</dt><dd>이 할 일의 시간 측정 시작 / 정지</dd>
            </dl>
          </Modal>
        ) : null}

        {timerNotice ? (
          <div className="fixed bottom-20 left-1/2 z-[90] w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 lg:bottom-4" role="status" aria-live="polite">
            <div className={undoToastClass}><p className="min-w-0">{timerNotice}</p><button type="button" className="btn-secondary shrink-0 px-2.5 text-xs" onClick={clearTimerNotice}>확인</button></div>
          </div>
        ) : null}

        {pendingTodoUndo || pendingDelete || planner.pendingMemoDelete ? (
          <div className="fixed bottom-20 right-4 z-[90] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2 lg:bottom-4" aria-live="polite">
            {deleteUndoVisible && pendingDelete ? <div className={undoToastClass}><p className="min-w-0">“{pendingDelete.label}” 휴지통으로 이동</p><button type="button" className="btn-secondary shrink-0 px-2.5 text-xs" onFocus={() => setDeleteUndoPaused(true)} onBlur={() => setDeleteUndoPaused(false)} onClick={planner.undoDeleteTodo}><Undo2 size={14} />되돌리기</button></div> : null}
            {showUpdateUndo ? <div className={undoToastClass}><p className="min-w-0">{pendingTodoUndo.message}</p><button type="button" className="btn-secondary shrink-0 px-2.5 text-xs" onFocus={() => {
              if (todoUndoTimerRef.current !== null) window.clearTimeout(todoUndoTimerRef.current);
              todoUndoTimerRef.current = null;
            }} onBlur={scheduleTodoUndoExpiry} onClick={() => void undoTodoAction()}><Undo2 size={14} />되돌리기</button></div> : null}
            {showMemoUndo ? <div className={undoToastClass}><p className="min-w-0">“{pendingMemo.label}” 메모 삭제 대기</p><button type="button" className="btn-secondary shrink-0 px-2.5 text-xs" onClick={planner.undoDeleteMemo}><Undo2 size={14} />되돌리기</button></div> : null}
          </div>
        ) : null}
      </div>
    </TodoQuickActionsProvider>
    </TimeTrackingContext.Provider>
  );
}

export default App;

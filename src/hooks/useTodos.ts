import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Category } from "../types/category";
import type { Todo, TodoBulkAction, TodoFilters, TodoInput } from "../types/todo";
import type { TodoProjectLinkChange } from "../types/todoProjectLinks";
import { api, apiAllPages, jsonBody } from "../lib/api/client";
import { registerPendingDeletes } from "../lib/desktopSafety";
import { getMonthGrid, getPlannerToday, getWeekDays, todayKey, toDateKey } from "../lib/date";
import {
  flushTodoMutationQueue,
  listTodoMutations,
  OFFLINE_TODO_SYNC_REQUEST,
  OFFLINE_TODO_DISCARDED,
  queueTodoMutation,
  shouldQueueTodoMutation,
  type QueuedTodoMutation,
} from "../lib/offlineTodoQueue";
import { TIME_BLOCKS_CHANGED, blockFieldsAt } from "../lib/timeBlock";
import { calculateRate, priorityRank, sortTodosByOrder, todoOccursOnDate } from "../lib/todo";
import { replayQueuedTodoMutations } from "../lib/offlineTodoOverlay";
import {
  dedupeTodosById,
  getDuplicateTodoIds,
  getOverdueIncompleteTodos as selectOverdueIncompleteTodos,
  importSelectedOverdueTodos,
  type OverdueTodoImportMode,
  type OverdueTodoImportResult,
} from "../lib/todoRecovery";

const DELETE_UNDO_MS = 5000;
const BULK_TRASH_CHUNK_SIZE = 50;

export const defaultFilters: TodoFilters = {
  query: "",
  status: "ALL",
  workflowStatus: "ALL",
  priority: "ALL",
  categoryId: "",
  projectId: "",
  planningState: "ALL",
  archived: "ACTIVE",
  duplicatesOnly: false,
  date: "",
  sort: "DATE_ASC",
};

export type PendingTodoDelete = {
  id: string;
  label: string;
  createdAt: number;
};

const getMessage = (error: unknown) => (error instanceof Error ? error.message : "Todo 요청 처리 중 오류가 발생했습니다.");
export type TodoCompletionPayload = Pick<Todo, "id" | "completed" | "workflowStatus" | "updatedAt">;
export const mergeCompletionTodo = (base: Todo, completion: TodoCompletionPayload): Todo => ({
  ...base,
  ...completion,
});

/** Pure list filter and sort shared by `useTodos` and unit tests. */
export const selectFilteredTodos = (
  sourceTodos: Todo[],
  archivedTodos: Todo[],
  allTodos: Todo[],
  duplicateTodoIds: ReadonlySet<string>,
  filters: TodoFilters,
): Todo[] => {
  let result = filters.archived === "ARCHIVED" ? archivedTodos : filters.archived === "ALL" ? allTodos : sourceTodos;
  const keyword = filters.query.trim().toLowerCase();
  if (keyword) result = result.filter((todo) => `${todo.title} ${todo.memo || ""} ${todo.category?.name || ""}`.toLowerCase().includes(keyword));
  if (filters.status === "ACTIVE") result = result.filter((todo) => !todo.completed);
  if (filters.status === "COMPLETED") result = result.filter((todo) => todo.completed);
  if (filters.workflowStatus !== "ALL") result = result.filter((todo) => (todo.workflowStatus || (todo.completed ? "DONE" : "TODO")) === filters.workflowStatus);
  if (filters.priority !== "ALL") result = result.filter((todo) => todo.priority === filters.priority);
  if (filters.projectId === "unassigned") result = result.filter((todo) => !todo.projectId);
  else if (filters.projectId) result = result.filter((todo) => todo.projectId === filters.projectId);
  if (filters.categoryId === "uncategorized") result = result.filter((todo) => !todo.categoryId);
  else if (filters.categoryId) result = result.filter((todo) => todo.categoryId === filters.categoryId);
  if (filters.duplicatesOnly) result = result.filter((todo) => duplicateTodoIds.has(todo.id));
  if (filters.planningState && filters.planningState !== "ALL") result = result.filter((todo) => todo.planningState === filters.planningState);
  if (filters.date) result = result.filter((todo) => todoOccursOnDate(todo, filters.date));
  return [...result].sort((a, b) => {
    if (filters.sort === "OLDEST") return a.createdAt.localeCompare(b.createdAt);
    if (filters.sort === "PRIORITY") return priorityRank[b.priority] - priorityRank[a.priority];
    if (filters.sort === "DATE_ASC") return a.date.localeCompare(b.date);
    return b.createdAt.localeCompare(a.createdAt);
  });
};
export const toTodoRequestBody = (todo: Todo | (Partial<Todo> & TodoInput)) => {
  const { id, userId, createdAt, updatedAt, category, startTime, endTime, ...body } = todo;
  void id; void userId; void createdAt; void updatedAt; void category; void startTime; void endTime;
  // JSON drops undefined and the server keeps an omitted estimate, so clearing it has to be explicit.
  return { ...body, estimateMinutes: todo.estimateMinutes ?? null };
};

/**
 * Puts a new Todo on the timetable and returns an error message, or "". It never throws: the Todo is already
 * saved, so a failure here must not make the form keep the draft and create it twice.
 */
export const savePlannedStart = async (todo: Todo, startTime: string, queued: boolean): Promise<string> => {
  try {
    // Blocks have no offline queue, and the server does not know a queued Todo yet.
    if (queued) throw new Error("offline");
    await api("/api/time-blocks", { method: "POST", ...jsonBody({
      title: todo.title.slice(0, 200), todoId: todo.id, ...blockFieldsAt(todo.date, startTime, todo.estimateMinutes),
    }) });
    window.dispatchEvent(new Event(TIME_BLOCKS_CHANGED));
    return "";
  } catch {
    return `"${todo.title}" 할 일은 저장했지만 ${startTime} 시간표에는 넣지 못했습니다. 주간 시간표에서 끌어 놓아 주세요.`;
  }
};

type QueueMutationInput = Pick<QueuedTodoMutation, "kind" | "method" | "path" | "body">;

const runQueueableMutation = async <T>(mutation: QueueMutationInput, request: () => Promise<T>) => {
  if (shouldQueueTodoMutation()) {
    await queueTodoMutation(mutation);
    return { queued: true as const, data: undefined };
  }
  try {
    return { queued: false as const, data: await request() };
  } catch (error) {
    if (!shouldQueueTodoMutation(error)) throw error;
    await queueTodoMutation(mutation);
    return { queued: true as const, data: undefined };
  }
};

const createOptimisticTodo = (id: string, input: TodoInput): Todo => {
  const now = new Date().toISOString();
  const planningState = input.planningState || "SCHEDULED";
  const workflowStatus = input.workflowStatus || "TODO";
  return {
    id,
    title: input.title,
    categoryId: input.categoryId,
    projectId: input.projectId,
    milestoneId: input.milestoneId,
    parentTodoId: input.parentTodoId,
    memo: input.memo,
    referenceUrl: input.referenceUrl,
    referenceLabel: input.referenceUrl ? input.referenceLabel : undefined,
    date: input.date || todayKey(),
    dueDate: input.dueDate,
    estimateMinutes: input.estimateMinutes,
    planningState,
    workflowStatus,
    priority: input.priority || "MEDIUM",
    completed: workflowStatus === "DONE",
    createdAt: now,
    updatedAt: now,
    archived: false,
  };
};

const applyOptimisticUpdates = (existing: Todo, updates: Partial<Omit<Todo, "id" | "createdAt">>): Todo => {
  const next: Todo = { ...existing, ...updates, updatedAt: new Date().toISOString() };
  if (updates.workflowStatus !== undefined && updates.completed === undefined) next.completed = updates.workflowStatus === "DONE";
  if (updates.completed !== undefined && updates.workflowStatus === undefined) {
    next.workflowStatus = updates.completed ? "DONE" : existing.workflowStatus === "DONE" ? "TODO" : existing.workflowStatus;
  }
  if (updates.archived === true && !existing.archived) next.archivedAt = next.updatedAt;
  if (updates.archived === false) next.archivedAt = undefined;
  if (updates.categoryId !== undefined && updates.categoryId !== existing.categoryId) next.category = undefined;
  return next;
};

export function useTodos() {
  const [allTodos, setAllTodos] = useState<Todo[]>([]);
  const allTodosRef = useRef(allTodos);
  allTodosRef.current = allTodos;
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<PendingTodoDelete | null>(null);
  const deleteTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pausedDeleteIdRef = useRef<string | null>(null);
  const deletedSnapshotsRef = useRef(new Map<string, Todo>());
  // Drag/status edits are shown immediately. Keep in-flight changes visible if
  // a background reload races with the server write, and serialize edits to
  // the same Todo so an older response cannot overwrite a newer drag.
  const pendingUpdateRef = useRef(new Map<string, Todo>());
  const updateSerialRef = useRef(new Map<string, number>());
  const updateWriteRef = useRef(new Map<string, Promise<Todo>>());

  const loadTodos = useCallback(async () => {
    setLoading(true);
    try {
      const pendingIds = new Set(deletedSnapshotsRef.current.keys());
      const loaded = dedupeTodosById(await apiAllPages<Todo>("/api/todos?archived=all", "todos"))
        .filter((todo) => !pendingIds.has(todo.id))
        .map((todo) => ({
          ...todo,
          planningState: todo.planningState || "SCHEDULED",
          workflowStatus: todo.workflowStatus || (todo.completed ? "DONE" : "TODO"),
        }));
      // The network snapshot can lag behind IndexedDB mutations awaiting replay.
      // Keep pending and FAILED edits visible rather than overwriting them with stale server state.
      const visible = replayQueuedTodoMutations(loaded, await listTodoMutations()).map((todo) =>
        pendingUpdateRef.current.get(todo.id) ?? todo
      );
      const ordered = sortTodosByOrder(visible);
      setAllTodos(ordered);
      setError("");
      return ordered;
    } catch (err) {
      setError(getMessage(err));
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    let syncing = false;
    const sync = async () => {
      if (syncing) return;
      syncing = true;
      try {
        const result = await flushTodoMutationQueue();
        if (active && result.flushed > 0) await loadTodos();
      } catch {
        // Queue state is surfaced by OfflineSyncIndicator. Keep queued mutations intact.
      } finally {
        syncing = false;
      }
    };
    const handleSyncRequest = () => { void sync(); };
    const handleDiscard = () => { void loadTodos().catch(() => {}); };
    window.addEventListener(OFFLINE_TODO_SYNC_REQUEST, handleSyncRequest);
    window.addEventListener(OFFLINE_TODO_DISCARDED, handleDiscard);
    if (navigator.onLine) void sync();
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_TODO_SYNC_REQUEST, handleSyncRequest);
      window.removeEventListener(OFFLINE_TODO_DISCARDED, handleDiscard);
    };
  }, [loadTodos]);

  const todos = useMemo(() => allTodos.filter((todo) => !todo.archived), [allTodos]);
  const archivedTodos = useMemo(() => allTodos.filter((todo) => todo.archived), [allTodos]);
  const inboxTodos = useMemo(() => todos.filter((todo) => todo.planningState === "INBOX"), [todos]);
  const duplicateTodoIds = useMemo(() => getDuplicateTodoIds(allTodos), [allTodos]);

  const addTodo = useCallback(async (input: TodoInput) => {
    setSaving(true);
    try {
      const clientId = crypto.randomUUID();
      const optimistic = createOptimisticTodo(clientId, input);
      const body = toTodoRequestBody(optimistic);
      const mutation: QueueMutationInput = { kind: "CREATE", method: "PUT", path: `/api/offline/todos/${clientId}`, body };
      const result = await runQueueableMutation<{ todo: Todo }>(mutation, () => api<{ todo: Todo }>(mutation.path, { method: "PUT", ...jsonBody(body) }));
      const todo = result.queued ? optimistic : result.data!.todo;
      // Same order the server returns on reload, so a new Todo does not jump position later.
      setAllTodos((current) => sortTodosByOrder([todo, ...current.filter((item) => item.id !== todo.id)]));
      setError("");
      if (input.plannedStart && todo.planningState === "SCHEDULED") setError(await savePlannedStart(todo, input.plannedStart, result.queued));
      return todo;
    } catch (err) {
      setError(getMessage(err));
      return undefined;
    } finally {
      setSaving(false);
    }
  }, []);

  const updateTodo = useCallback(async (id: string, updates: Partial<Omit<Todo, "id" | "createdAt">>, completionOnly = false) => {
    const allTodos = allTodosRef.current;
    const existing = pendingUpdateRef.current.get(id) ?? allTodos.find((todo) => todo.id === id);
    if (!existing) return undefined;

    if (Object.prototype.hasOwnProperty.call(updates, "projectId") && updates.projectId !== existing.projectId && (existing.parentTodoId || allTodos.some(item => item.parentTodoId === id))) { setError("상·하위 작업 연결을 정리한 후 프로젝트를 이동하세요."); return undefined; }
    const serial = (updateSerialRef.current.get(id) ?? 0) + 1;
    updateSerialRef.current.set(id, serial);
    const optimistic = applyOptimisticUpdates(existing, updates);
    // Only the atomic workflow transition used by the board is safe to render
    // optimistically. Scheduling/metadata edits may change the active list
    // filter while an edit modal is open: rendering those before persistence
    // would unmount the editor and lose its failed-save retry UI.
    const instantWorkflowMove = updates.workflowStatus !== undefined
      && Object.keys(updates).every((key) => key === "workflowStatus" || key === "completed");
    if (instantWorkflowMove) {
      pendingUpdateRef.current.set(id, optimistic);
      setAllTodos((current) => current.map((item) => item.id === id ? optimistic : item));
    }
    setSaving(true);
    const isLatest = () => updateSerialRef.current.get(id) === serial;
    let previous = existing;

    try {
      const previousWrite = updateWriteRef.current.get(id) ?? Promise.resolve(existing);
      const request = previousWrite.then(async (base) => {
        previous = base;
        const next = applyOptimisticUpdates(base, updates);
        const body = completionOnly ? { completed: next.completed } : toTodoRequestBody(next);
        const path = `/api/todos/${id}${completionOnly ? "/completion" : ""}`;
        const mutation: QueueMutationInput = { kind: "UPDATE", method: "PUT", path, body };
        const result = await runQueueableMutation<{ todo: Todo | TodoCompletionPayload }>(mutation,
          () => api<{ todo: Todo | TodoCompletionPayload }>(path, { method: "PUT", ...jsonBody(body) }));
        if (result.queued) return next;
        return completionOnly
          ? mergeCompletionTodo(next, result.data!.todo)
          : result.data!.todo as Todo;
      });
      // Serialize writes for the same item. A rejected request does not block
      // subsequent saves; the latest edit still wins in the local UI.
      updateWriteRef.current.set(id, request.catch(() => previous));
      const todo = await request;
      if (isLatest()) {
        pendingUpdateRef.current.delete(id);
        allTodosRef.current = allTodosRef.current.map((item) => item.id === id ? todo : item);
        setAllTodos((current) => current.map((item) => item.id === id ? todo : item));
      }
      setError("");
      return todo;
    } catch (err) {
      if (isLatest()) {
        pendingUpdateRef.current.delete(id);
        allTodosRef.current = allTodosRef.current.map((item) => item.id === id ? previous : item);
        setAllTodos((current) => current.map((item) => item.id === id ? previous : item));
      }
      setError(getMessage(err));
      return undefined;
    } finally {
      if (isLatest()) updateWriteRef.current.delete(id);
      setSaving(false);
    }
  }, []);

  const applyProjectLinkChange = useCallback(async (path: string, payload: object) => {
    try {
      if (shouldQueueTodoMutation()) throw new Error("프로젝트 연결 변경은 온라인 상태에서만 가능합니다.");
      const { changes } = await api<{ changes: TodoProjectLinkChange[] }>(path, { method: "POST", ...jsonBody(payload) });
      const byId = new Map(changes.map(({ id, after }) => [id, after]));
      setAllTodos((current) => current.map((todo) => {
        const links = byId.get(todo.id);
        if (!links) return todo;
        return { ...todo, projectId: links.projectId ?? undefined, milestoneId: links.milestoneId ?? undefined, parentTodoId: links.parentTodoId ?? undefined };
      }));
      setError("");
      return changes;
    } catch (err) {
      setError(getMessage(err));
      return undefined;
    }
  }, []);

  const detachTodo = (id: string, projectId: string, includeChildren: boolean) =>
    applyProjectLinkChange(`/api/todos/${encodeURIComponent(id)}/detach-project`, { projectId, includeChildren });
  const restoreTodoProjectLinks = (changes: TodoProjectLinkChange[]) =>
    applyProjectLinkChange("/api/todos/restore-project-links", { changes });

  const finalizeDelete = useCallback(async (id: string) => {
    const snapshot = deletedSnapshotsRef.current.get(id);
    deleteTimersRef.current.delete(id);
    try {
      const mutation: QueueMutationInput = { kind: "TRASH", method: "POST", path: `/api/todos/${id}/trash` };
      await runQueueableMutation(mutation, () => api(mutation.path, { method: "POST" }));
      deletedSnapshotsRef.current.delete(id);
      setError("");
    } catch (err) {
      if (snapshot) setAllTodos((current) => current.some((todo) => todo.id === id) ? current : [snapshot, ...current]);
      deletedSnapshotsRef.current.delete(id);
      setError(getMessage(err));
    } finally {
      setPendingDelete((current) => (current?.id === id ? null : current));
    }
  }, []);

  useEffect(() => registerPendingDeletes(async () => {
    const ids = [...deleteTimersRef.current].map(([id, timer]) => {
      clearTimeout(timer);
      return id;
    });
    const paused = pausedDeleteIdRef.current;
    pausedDeleteIdRef.current = null;
    if (paused && !ids.includes(paused)) ids.push(paused);
    await Promise.all(ids.map(finalizeDelete));
  }), [finalizeDelete]);

  const deleteTodo = useCallback((id: string) => {
    const todo = allTodos.find((item) => item.id === id);
    if (!todo) return;
    const paused = pausedDeleteIdRef.current;
    if (paused && paused !== id) {
      pausedDeleteIdRef.current = null;
      deleteTimersRef.current.set(paused, setTimeout(() => void finalizeDelete(paused), DELETE_UNDO_MS));
    }
    const existingTimer = deleteTimersRef.current.get(id);
    if (existingTimer) clearTimeout(existingTimer);
    deletedSnapshotsRef.current.set(id, todo);
    setAllTodos((current) => current.filter((item) => item.id !== id));
    setPendingDelete({ id, label: todo.title, createdAt: Date.now() });
    const timer = setTimeout(() => void finalizeDelete(id), DELETE_UNDO_MS);
    deleteTimersRef.current.set(id, timer);
  }, [allTodos, finalizeDelete]);

  const undoDeleteTodo = useCallback(() => {
    const pending = pendingDelete;
    if (!pending) return;
    const timer = deleteTimersRef.current.get(pending.id);
    if (timer) clearTimeout(timer);
    deleteTimersRef.current.delete(pending.id);
    if (pausedDeleteIdRef.current === pending.id) pausedDeleteIdRef.current = null;
    const snapshot = deletedSnapshotsRef.current.get(pending.id);
    deletedSnapshotsRef.current.delete(pending.id);
    if (snapshot) setAllTodos((current) => current.some((todo) => todo.id === snapshot.id) ? current : [snapshot, ...current]);
    setPendingDelete(null);
  }, [pendingDelete]);

  const setDeleteUndoPaused = useCallback((paused: boolean) => {
    if (!pendingDelete) return;
    const { id } = pendingDelete;
    const timer = deleteTimersRef.current.get(id);
    if (paused && timer) {
      clearTimeout(timer);
      deleteTimersRef.current.delete(id);
      pausedDeleteIdRef.current = id;
    } else if (!paused && pausedDeleteIdRef.current === id) {
      pausedDeleteIdRef.current = null;
      deleteTimersRef.current.set(id, setTimeout(() => void finalizeDelete(id), DELETE_UNDO_MS));
    }
  }, [pendingDelete, finalizeDelete]);

  const deleteTodos = useCallback(async (ids: string[]) => {
    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    if (!uniqueIds.length) return true;
    for (const id of uniqueIds) {
      const timer = deleteTimersRef.current.get(id);
      if (timer) clearTimeout(timer);
      deleteTimersRef.current.delete(id);
      if (pausedDeleteIdRef.current === id) pausedDeleteIdRef.current = null;
      deletedSnapshotsRef.current.delete(id);
    }
    setPendingDelete((current) => current && uniqueIds.includes(current.id) ? null : current);
    const previous = allTodos;
    const targetIds = new Set(uniqueIds);
    setSaving(true);
    try {
      // Keep data visible until the server confirms. Otherwise an optimistic
      // removal prunes the modal selection even when the request fails.
      // Destructive bulk actions require server acknowledgement. Offline queuing would
      // otherwise claim "deleted" while the items are still present on the server.
      if (shouldQueueTodoMutation()) throw new Error("일괄 삭제는 온라인 상태에서만 가능합니다. 연결을 확인한 뒤 다시 시도해주세요.");
      for (let index = 0; index < uniqueIds.length; index += BULK_TRASH_CHUNK_SIZE) {
        const chunk = uniqueIds.slice(index, index + BULK_TRASH_CHUNK_SIZE);
        const response = await api<{ ok: boolean; trashed: number }>("/api/todos/bulk-trash", {
          method: "POST", ...jsonBody({ ids: chunk }),
        });
        if (!response.ok || response.trashed !== chunk.length) {
          throw new Error("일부 Todo가 처리되지 않았습니다. 최신 목록을 확인한 뒤 다시 시도해주세요.");
        }
      }
      setAllTodos((current) => current.filter((todo) => !targetIds.has(todo.id)));
      setError("");
      return true;
    } catch (err) {
      try {
        await loadTodos();
      } catch {
        setAllTodos(previous);
      }
      setError(getMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  }, [allTodos, loadTodos]);

  const bulkUpdateTodos = useCallback(async (ids: string[], action: TodoBulkAction) => {
    const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    if (!uniqueIds.length) return true;
    const previous = allTodos;
    const targetIds = new Set(uniqueIds);
    if (action.type === "PROJECT" && allTodos.some(todo => (targetIds.has(todo.id) && Boolean(todo.parentTodoId)) || Boolean(todo.parentTodoId && targetIds.has(todo.parentTodoId)))) { setError("상·하위 작업이 연결된 Todo는 일괄 프로젝트 이동할 수 없습니다."); return false; }
    setAllTodos((current) => current.map((todo) => {
      if (!targetIds.has(todo.id)) return todo;
      if (action.type === "PROJECT") return { ...todo, projectId: action.value || undefined, milestoneId: undefined, parentTodoId: undefined, updatedAt: new Date().toISOString() };
      if (action.type === "DATE") return { ...todo, date: action.value, planningState: "SCHEDULED", updatedAt: new Date().toISOString() };
      if (action.type === "WORKFLOW_STATUS") return { ...todo, workflowStatus: action.value, completed: action.value === "DONE", updatedAt: new Date().toISOString() };
      return { ...todo, priority: action.value, updatedAt: new Date().toISOString() };
    }));
    setSaving(true);
    try {
      const body = { ids: uniqueIds, action };
      const mutation: QueueMutationInput = { kind: "BULK_UPDATE", method: "POST", path: "/api/todos/bulk-update", body };
      await runQueueableMutation(mutation, () => api(mutation.path, { method: "POST", ...jsonBody(body) }));
      setError("");
      return true;
    } catch (err) {
      setAllTodos(previous);
      setError(getMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  }, [allTodos]);

  // Reorder only the visible subset; retain the relative position of every other Todo.
  // Normalize all saved order values in one request so category/date views stay consistent.
  // Reorder may run right after another save (e.g. a board drop that also changes the lane).
  // Read the latest list instead of the render this callback was created in, and only touch
  // sort orders, so it can never overwrite a status change that landed in between.
  // Reorder requests are sent one at a time, so a quick second reorder can never reach the
  // server before the first one and leave the older order stored.
  const reorderChainRef = useRef<Promise<unknown>>(Promise.resolve());
  const reorderTodos = useCallback(async (visibleIds: string[]): Promise<boolean> => {
    if (new Set(visibleIds).size !== visibleIds.length || visibleIds.length < 2) return false;
    const latest = allTodosRef.current;
    const ordered = [...latest].sort((a, b) =>
      (a.order ?? 0) - (b.order ?? 0) || b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
    const target = new Set(visibleIds);
    if (ordered.filter((todo) => target.has(todo.id)).length !== visibleIds.length) return false;

    let nextIndex = 0;
    const ids = ordered.map((todo) => target.has(todo.id) ? visibleIds[nextIndex++] : todo.id);
    const previousOrder = new Map(latest.map((todo) => [todo.id, todo.order]));
    const nextOrder = new Map(ids.map((id, index) => [id, index]));
    // Lists render in array order, so the array is re-sorted along with the new order values.
    setAllTodos((current) => sortTodosByOrder(current.map((todo) => nextOrder.has(todo.id) ? { ...todo, order: nextOrder.get(todo.id) } : todo)));
    setSaving(true);
    try {
      if (shouldQueueTodoMutation()) throw new Error("순서 변경은 온라인에서만 저장할 수 있습니다.");
      const request = reorderChainRef.current.then(() => api("/api/todos/reorder", { method: "PATCH", ...jsonBody({ ids }) }));
      reorderChainRef.current = request.catch(() => undefined);
      await request;
      setError("");
      return true;
    } catch (err) {
      setAllTodos((current) => sortTodosByOrder(current.map((todo) => previousOrder.has(todo.id) ? { ...todo, order: previousOrder.get(todo.id) } : todo)));
      setError(getMessage(err));
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const toggleTodo = useCallback(async (id: string) => {
    const existing = pendingUpdateRef.current.get(id) ?? allTodosRef.current.find((todo) => todo.id === id);
    if (!existing) return false;

    const completed = !existing.completed;
    const workflowStatus = completed ? "DONE" as const : "TODO" as const;
    return Boolean(await updateTodo(id, { completed, workflowStatus }, true));
  }, [updateTodo]);

  const archiveTodo = useCallback(async (id: string) => {
    await updateTodo(id, { archived: true });
  }, [updateTodo]);

  const unarchiveTodo = useCallback(async (id: string) => {
    await updateTodo(id, { archived: false });
  }, [updateTodo]);

  const syncCategory = useCallback((category: Category) => {
    setAllTodos((current) => current.map((todo) => (todo.categoryId === category.id ? { ...todo, category } : todo)));
  }, []);

  const removeCategoryFromTodos = useCallback((categoryId: string, mode: "moveTodos" | "deleteTodos" = "moveTodos") => {
    setAllTodos((current) => mode === "deleteTodos"
      ? current.filter((todo) => todo.categoryId !== categoryId)
      : current.map((todo) => todo.categoryId === categoryId ? { ...todo, categoryId: undefined, category: undefined } : todo));
  }, []);

  const getTodosByDate = useCallback((date: string) => todos.filter((todo) => todoOccursOnDate(todo, date)), [todos]);
  const getTodayTodos = useCallback(() => getTodosByDate(todayKey()), [getTodosByDate]);
  const getOverdueIncompleteTodos = useCallback(() => selectOverdueIncompleteTodos(todos, getPlannerToday()), [todos]);
  const getWeekTodos = useCallback(() => {
    const days = getWeekDays().map(toDateKey);
    return todos.filter((todo) => days.some((day) => todoOccursOnDate(todo, day)));
  }, [todos]);

  const bringOverdueTodosToToday = useCallback(async (selectedIds: ReadonlySet<string>, mode: OverdueTodoImportMode): Promise<OverdueTodoImportResult> => {
    const today = getPlannerToday();
    return importSelectedOverdueTodos({
      overdueTodos: getOverdueIncompleteTodos(), selectedIds, todayTodos: getTodosByDate(today), mode,
      copyTodo: async (todo) => Boolean(await addTodo({
        title: todo.title, memo: todo.memo, categoryId: todo.categoryId, projectId: todo.projectId, milestoneId: todo.milestoneId,
        date: today, dueDate: todo.dueDate, estimateMinutes: todo.estimateMinutes, planningState: "SCHEDULED", priority: todo.priority,
      })),
      moveTodo: async (todo) => Boolean(await updateTodo(todo.id, { date: today, planningState: "SCHEDULED" })),
    });
  }, [addTodo, getOverdueIncompleteTodos, getTodosByDate, updateTodo]);

  const getMonthTodos = useCallback(() => {
    const days = getMonthGrid().map(toDateKey);
    return todos.filter((todo) => days.some((day) => todoOccursOnDate(todo, day)));
  }, [todos]);

  const filterTodos = useCallback(
    (filters: TodoFilters) => selectFilteredTodos(todos, archivedTodos, allTodos, duplicateTodoIds, filters),
    [allTodos, archivedTodos, duplicateTodoIds, todos],
  );

  const stats = useMemo(() => {
    const todayTodos = getTodayTodos(); const weekTodos = getWeekTodos(); const monthTodos = getMonthTodos();
    return {
      todayTotal: todayTodos.length, todayCompleted: todayTodos.filter((todo) => todo.completed).length, todayActive: todayTodos.filter((todo) => !todo.completed).length,
      todayRate: calculateRate(todayTodos), weekTotal: weekTodos.length, weekRate: calculateRate(weekTodos), monthTotal: monthTodos.length,
      total: todos.length, completedTotal: todos.filter((todo) => todo.completed).length, archivedTotal: archivedTodos.length, inboxTotal: inboxTodos.length,
    };
  }, [archivedTodos.length, getMonthTodos, getTodayTodos, getWeekTodos, inboxTodos.length, todos]);

  return {
    allTodos, todos, archivedTodos, inboxTodos, duplicateTodoIds, stats, loading, saving, error, pendingDelete,
    loadTodos, addTodo, updateTodo, reorderTodos, deleteTodo, undoDeleteTodo, setDeleteUndoPaused, deleteTodos, bulkUpdateTodos, toggleTodo, archiveTodo, unarchiveTodo, detachTodo, restoreTodoProjectLinks,
    syncCategory, removeCategoryFromTodos, getTodosByDate, getTodayTodos, getOverdueIncompleteTodos, getWeekTodos, getMonthTodos, filterTodos, bringOverdueTodosToToday,
  };
}

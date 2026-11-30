import { ApiError, api, jsonBody } from "./api/client";

const DB_NAME = "dark-todo-planner-offline";
const DB_VERSION = 1;
const STORE_NAME = "todo_mutations";
const MAX_QUEUE_SIZE = 250;

export const OFFLINE_TODO_QUEUE_CHANGED = "offline-todo-queue:changed";
export const OFFLINE_TODO_SYNC_REQUEST = "offline-todo-queue:sync-request";
export const OFFLINE_TODO_SYNCED = "offline-todo-queue:synced";
export const OFFLINE_TODO_DISCARDED = "offline-todo-queue:discarded";

export type TodoMutationKind = "CREATE" | "UPDATE" | "BULK_UPDATE" | "TRASH" | "BULK_TRASH";
export type TodoMutationState = "PENDING" | "FAILED";

export type QueuedTodoMutation = {
  id?: number;
  kind: TodoMutationKind;
  method: "POST" | "PUT";
  path: string;
  body?: unknown;
  createdAt: string;
  attempts: number;
  state: TodoMutationState;
  lastError?: string;
  nextAttemptAt?: number;
};

export type OfflineTodoQueueSummary = {
  pending: number;
  failed: number;
  total: number;
  firstError?: string;
};

export type OfflineTodoFlushResult = {
  flushed: number;
  remaining: number;
  blocked: boolean;
};

const emptySummary = (): OfflineTodoQueueSummary => ({ pending: 0, failed: 0, total: 0 });

const supportsIndexedDb = () => typeof indexedDB !== "undefined";

const emit = (name: string) => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(name));
};

const openDb = () => new Promise<IDBDatabase>((resolve, reject) => {
  if (!supportsIndexedDb()) {
    reject(new Error("이 브라우저에서는 오프라인 저장소를 사용할 수 없습니다."));
    return;
  }
  const request = indexedDB.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    const db = request.result;
    if (!db.objectStoreNames.contains(STORE_NAME)) {
      const store = db.createObjectStore(STORE_NAME, { keyPath: "id", autoIncrement: true });
      store.createIndex("state", "state", { unique: false });
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error("오프라인 저장소를 열지 못했습니다."));
});

const withStore = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) => {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, mode);
      let response: T;
      const request = run(transaction.objectStore(STORE_NAME));
      request.onsuccess = () => { response = request.result; };
      request.onerror = () => reject(request.error || new Error("오프라인 저장소 요청에 실패했습니다."));
      // IDBRequest success does not mean the write transaction was committed.
      // Do not acknowledge a queued mutation until its IndexedDB transaction completes.
      transaction.oncomplete = () => resolve(response);
      transaction.onerror = () => reject(transaction.error || new Error("오프라인 저장소 트랜잭션에 실패했습니다."));
      transaction.onabort = () => reject(transaction.error || new Error("오프라인 저장소 작업이 중단되었습니다."));
    });
  } finally {
    db.close();
  }
};

export const listTodoMutations = async (): Promise<QueuedTodoMutation[]> => {
  if (!supportsIndexedDb()) return [];
  const values = await withStore<QueuedTodoMutation[]>("readonly", (store) => store.getAll());
  return values.sort((a, b) => (a.id || 0) - (b.id || 0));
};

export const summarizeTodoMutations = (mutations: QueuedTodoMutation[]): OfflineTodoQueueSummary => ({
  pending: mutations.filter((mutation) => mutation.state === "PENDING").length,
  failed: mutations.filter((mutation) => mutation.state === "FAILED").length,
  total: mutations.length,
  firstError: mutations.find((mutation) => mutation.state === "FAILED")?.lastError,
});

export const getOfflineTodoQueueSummary = async () => {
  try {
    return summarizeTodoMutations(await listTodoMutations());
  } catch {
    return emptySummary();
  }
};

export async function queueTodoMutation(input: Pick<QueuedTodoMutation, "kind" | "method" | "path" | "body">) {
  const mutation: QueuedTodoMutation = {
    ...input,
    createdAt: new Date().toISOString(),
    attempts: 0,
    state: "PENDING",
  };
  let id: number | undefined;
  let limitReached = false;
  await withStore<QueuedTodoMutation[]>("readwrite", (store) => {
    const read = store.getAll();
    read.addEventListener("success", () => {
      const existing = read.result as QueuedTodoMutation[];
      const identifiers = todoMutationIds(mutation);
      const todoId = identifiers.length === 1 ? identifiers[0] : undefined;
      const chain = todoId ? existing.filter((queued) => todoMutationIds(queued).includes(todoId)) : [];
      const tail = chain[chain.length - 1];
      const touchesOtherTodo = todoId && existing.some((queued) => {
        const body = queued.body as { parentTodoId?: unknown } | undefined;
        return body?.parentTodoId === todoId;
      });
      if (!activeFlush && input.kind === "TRASH" && tail && chain[0]?.kind === "CREATE" && !touchesOtherTodo
        && chain.every((queued) => queued.attempts === 0 && todoMutationIds(queued).length === 1 && (queued.kind === "CREATE" || queued.kind === "UPDATE"))) {
        chain.forEach((queued) => { if (queued.id !== undefined) store.delete(queued.id); });
      } else if (!activeFlush && input.kind === "UPDATE" && tail?.kind === "UPDATE" && tail.path === input.path && tail.state === "PENDING" && tail.attempts === 0) {
        id = tail.id;
        store.put({ ...mutation, id });
      } else if (existing.length >= MAX_QUEUE_SIZE) {
        limitReached = true;
      } else {
        const added = store.add(mutation);
        added.onsuccess = () => { id = Number(added.result); };
      }
    });
    return read;
  });
  if (limitReached) throw new Error(`오프라인 변경은 최대 ${MAX_QUEUE_SIZE}개까지 보관할 수 있습니다. 먼저 온라인에서 동기화해주세요.`);
  emit(OFFLINE_TODO_QUEUE_CHANGED);
  return { ...mutation, id };
}

const deleteMutation = async (id: number) => {
  await withStore<undefined>("readwrite", (store) => store.delete(id) as IDBRequest<undefined>);
};

const updateMutation = async (mutation: QueuedTodoMutation) => {
  await withStore<IDBValidKey>("readwrite", (store) => store.put(mutation));
};

export async function retryFailedTodoMutations(id?: number) {
  const mutations = await listTodoMutations();
  let changed = 0;
  for (const mutation of mutations) {
    if (!mutation.id || mutation.state !== "FAILED" || (id !== undefined && mutation.id !== id)) continue;
    mutation.state = "PENDING";
    mutation.lastError = undefined;
    mutation.attempts = 0;
    mutation.nextAttemptAt = undefined;
    await updateMutation(mutation);
    changed += 1;
  }
  if (changed > 0) emit(OFFLINE_TODO_QUEUE_CHANGED);
  return changed;
}

export async function discardFailedTodoMutation(id: number) {
  const mutation = (await listTodoMutations()).find((item) => item.id === id && item.state === "FAILED");
  if (!mutation) return false;
  await deleteMutation(id);
  emit(OFFLINE_TODO_QUEUE_CHANGED);
  emit(OFFLINE_TODO_DISCARDED);
  return true;
}

export function todoMutationIds(mutation: QueuedTodoMutation): string[] {
  if (mutation.kind === "BULK_TRASH" || mutation.kind === "BULK_UPDATE") {
    const ids = (mutation.body as { ids?: unknown } | undefined)?.ids;
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  }
  const match = mutation.path.match(/^\/api\/(?:offline\/)?todos\/([^/]+)(?:\/|$)/);
  return match ? [match[1]] : [];
}

export const isRetryableTodoMutationError = (error: unknown) =>
  !(error instanceof ApiError) || error.status >= 500 || error.status === 429 || error.status === 401 || error.status === 403;

const isAlreadyApplied = (mutation: QueuedTodoMutation, error: ApiError) =>
  error.status === 404 && (mutation.kind === "TRASH" || mutation.kind === "BULK_TRASH");

const sendMutation = async (mutation: QueuedTodoMutation) => {
  await api(mutation.path, {
    method: mutation.method,
    ...(mutation.body === undefined ? {} : jsonBody(mutation.body)),
  });
};

let activeFlush: Promise<OfflineTodoFlushResult> | null = null;
let scheduledRetry: ReturnType<typeof setTimeout> | undefined;
const retryDelays = [5000, 15000, 45000];
export function flushTodoMutationQueue(): Promise<OfflineTodoFlushResult> {
  if (activeFlush) return activeFlush;
  activeFlush = flushOnce().finally(() => { activeFlush = null; });
  return activeFlush;
}

async function flushOnce(): Promise<OfflineTodoFlushResult> {
  clearTimeout(scheduledRetry);
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const summary = await getOfflineTodoQueueSummary();
    return { flushed: 0, remaining: summary.total, blocked: false };
  }

  const mutations = await listTodoMutations();
  const held = new Set<string>();
  let retryAt = Infinity;
  let flushed = 0;
  let blocked = false;
  for (const mutation of mutations) {
    if (!mutation.id) continue;
    const ids = todoMutationIds(mutation);
    const parent = (mutation.body as { parentTodoId?: unknown } | undefined)?.parentTodoId;
    if (mutation.state === "FAILED" || ids.some((id) => held.has(id)) || (typeof parent === "string" && held.has(parent))) {
      ids.forEach((id) => held.add(id));
      blocked ||= mutation.state === "FAILED";
      continue;
    }
    if (mutation.nextAttemptAt && mutation.nextAttemptAt > Date.now()) {
      retryAt = Math.min(retryAt, mutation.nextAttemptAt);
      ids.forEach((id) => held.add(id));
      continue;
    }
    try {
      await sendMutation(mutation);
      await deleteMutation(mutation.id);
      flushed += 1;
      emit(OFFLINE_TODO_QUEUE_CHANGED);
    } catch (error) {
      if (error instanceof ApiError && isAlreadyApplied(mutation, error)) {
        await deleteMutation(mutation.id);
        flushed += 1;
        emit(OFFLINE_TODO_QUEUE_CHANGED);
        continue;
      }
      if (!isRetryableTodoMutationError(error) && error instanceof ApiError) {
        mutation.state = "FAILED";
        mutation.attempts += 1;
        mutation.lastError = error.message;
        await updateMutation(mutation);
        emit(OFFLINE_TODO_QUEUE_CHANGED);
        ids.forEach((id) => held.add(id));
        blocked = true;
        continue;
      }
      mutation.attempts += 1;
      mutation.lastError = error instanceof Error ? error.message : "네트워크 동기화에 실패했습니다.";
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) break;
      const wait = retryDelays[Math.min(mutation.attempts - 1, retryDelays.length - 1)];
      const retryAfter = error instanceof ApiError ? (error.retryAfter ?? 0) * 1000 : 0;
      mutation.nextAttemptAt = Date.now() + Math.max(wait, retryAfter);
      retryAt = Math.min(retryAt, mutation.nextAttemptAt);
      await updateMutation(mutation);
      emit(OFFLINE_TODO_QUEUE_CHANGED);
      ids.forEach((id) => held.add(id));
      if (!(error instanceof ApiError)) break;
    }
  }

  if (flushed > 0) emit(OFFLINE_TODO_SYNCED);
  if (Number.isFinite(retryAt)) scheduledRetry = setTimeout(requestOfflineTodoSync, Math.max(0, retryAt - Date.now()));
  return { flushed, remaining: mutations.length - flushed, blocked };
}

export const requestOfflineTodoSync = () => emit(OFFLINE_TODO_SYNC_REQUEST);

export const shouldQueueTodoMutation = (error?: unknown) => {
  if (typeof navigator !== "undefined" && !navigator.onLine) return true;
  return Boolean(error && !(error instanceof ApiError));
};

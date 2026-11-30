import { CloudOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import {
  getOfflineTodoQueueSummary,
  listTodoMutations,
  discardFailedTodoMutation,
  OFFLINE_TODO_QUEUE_CHANGED,
  requestOfflineTodoSync,
  retryFailedTodoMutations,
  type OfflineTodoQueueSummary,
  type QueuedTodoMutation,
} from "../../lib/offlineTodoQueue";
import { Modal } from "./Modal";

const emptySummary: OfflineTodoQueueSummary = { pending: 0, failed: 0, total: 0 };

export function OfflineSyncIndicator() {
  const [summary, setSummary] = useState<OfflineTodoQueueSummary>(emptySummary);
  const [online, setOnline] = useState(() => typeof navigator === "undefined" ? true : navigator.onLine);
  const [retrying, setRetrying] = useState(false);
  const [open, setOpen] = useState(false);
  const [failedItems, setFailedItems] = useState<QueuedTodoMutation[]>([]);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    let active = true;
    const refresh = () => {
      if (!active) return;
      setOnline(navigator.onLine);
      void getOfflineTodoQueueSummary().then((next) => { if (active) setSummary(next); });
    };
    const handleOnline = () => { refresh(); requestOfflineTodoSync(); };
    const handleOffline = () => refresh();
    refresh();
    window.addEventListener(OFFLINE_TODO_QUEUE_CHANGED, refresh);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      active = false;
      window.removeEventListener(OFFLINE_TODO_QUEUE_CHANGED, refresh);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const refresh = () => void listTodoMutations().then((items) => {
      if (active) setFailedItems(items.filter((item) => item.state === "FAILED"));
    }).catch(() => { if (active) setActionError("실패한 변경을 읽지 못했습니다."); });
    refresh();
    window.addEventListener(OFFLINE_TODO_QUEUE_CHANGED, refresh);
    return () => { active = false; window.removeEventListener(OFFLINE_TODO_QUEUE_CHANGED, refresh); };
  }, [open]);

  if (online && summary.total === 0 && !open) return null;

  const failed = summary.failed > 0;
  const message = failed
    ? `Todo 동기화 확인 필요 · 실패 ${summary.failed}개${summary.pending ? ` · 대기 ${summary.pending}개` : ""}`
    : online
      ? `Todo 변경 ${summary.pending}개 동기화 대기`
      : summary.pending > 0
        ? `오프라인 · Todo 변경 ${summary.pending}개 저장됨`
        : "오프라인 · Todo 변경은 연결 복구 후 동기화됩니다.";

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      if (summary.failed > 0) await retryFailedTodoMutations();
      requestOfflineTodoSync();
    } finally {
      setRetrying(false);
    }
  };

  const changeItem = async (id: number, discard: boolean) => {
    if (retrying) return;
    setRetrying(true);
    setActionError("");
    try {
      if (discard) await discardFailedTodoMutation(id);
      else await retryFailedTodoMutations(id);
      requestOfflineTodoSync();
    } catch { setActionError("오프라인 변경을 수정하지 못했습니다."); }
    finally { setRetrying(false); }
  };

  return (<>
    <div className="fixed bottom-20 left-4 z-[95] w-[min(26rem,calc(100vw-2rem))] rounded-lg border border-ink-600 bg-ink-900/96 px-3 py-2.5 shadow-2xl backdrop-blur-xl lg:bottom-12" role="status" aria-live="polite">
      <div className="flex items-start gap-2.5">
        {failed ? <TriangleAlert size={17} className="mt-0.5 shrink-0 text-warning" /> : <CloudOff size={17} className="mt-0.5 shrink-0 text-ink-300" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink-100">{message}</p>
          {failed && summary.firstError ? <p className="mt-1 break-words text-xs text-ink-400">{summary.firstError}</p> : null}
          {!online ? <p className="mt-1 text-xs text-ink-500">온라인으로 돌아오면 생성 순서대로 자동 동기화합니다.</p> : null}
          {failed ? <button type="button" className="mt-1 text-xs underline" onClick={() => setOpen(true)}>실패한 변경 보기</button> : null}
        </div>
        {online && summary.total > 0 ? (
          <button type="button" className="btn-secondary shrink-0 px-2.5 text-xs" onClick={() => void retry()} disabled={retrying}>
            <RefreshCw size={14} />{retrying ? "재시도 중" : "다시 동기화"}
          </button>
        ) : null}
      </div>
    </div>
    {open ? <Modal portal title="실패한 할 일 변경" onClose={() => { if (!retrying) setOpen(false); }}>
      {failedItems.length ? <ul className="space-y-2">
        {failedItems.map((item) => <li key={item.id} className="rounded border border-ui-divider p-2 text-xs">
          <p className="break-words">{item.lastError || "서버에 반영하지 못했습니다."}</p>
          <p className="mt-1 text-ui-muted">{new Date(item.createdAt).toLocaleString("ko-KR")}</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn-secondary" disabled={!online || retrying} onClick={() => item.id !== undefined && void changeItem(item.id, false)}>재시도</button>
            <button type="button" className="btn-secondary text-danger" disabled={retrying} onClick={() => item.id !== undefined && void changeItem(item.id, true)}>폐기</button>
          </div>
        </li>)}
      </ul> : <p className="text-sm text-ui-muted">실패한 변경이 없습니다.</p>}
      {actionError ? <p role="alert" className="mt-2 text-xs text-danger">{actionError}</p> : null}
    </Modal> : null}
  </>);
}

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RotateCcw, Search, SearchCheck, Trash2 } from "lucide-react";
import { EmptyState } from "../components/common/EmptyState";
import { Modal } from "../components/common/Modal";
import { ConfirmDialog } from "../components/common/ConfirmDialog";
import { api } from "../lib/api/client";
import type { TodoRestorePreview, TodoTrashEntry } from "../types/trash";

const refLabel = (ref: { requested: string | null; restored: string | null }) => {
  if (!ref.requested) return "연결 없음";
  return ref.restored ? "기존 연결 복원" : "연결 해제 후 복원";
};

const countLabel = (value: { requested: number; restored: number }) =>
  value.requested ? `${value.restored}/${value.requested}개 복원` : "연결 없음";

export function TrashPage({ onRestored, onOpenTodo }: { onRestored: () => Promise<void>; onOpenTodo: (id: string) => void }) {
  const [items, setItems] = useState<TodoTrashEntry[]>([]);
  const [preview, setPreview] = useState<TodoRestorePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [restoredTodo, setRestoredTodo] = useState<{ id: string; title: string } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [bulkAction, setBulkAction] = useState<"restore" | "delete" | null>(null);
  const [bulkResult, setBulkResult] = useState("");
  const [pendingPermanentDelete, setPendingPermanentDelete] = useState<TodoTrashEntry | null>(null);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const normalizedQuery = query.trim().toLocaleLowerCase("ko-KR");
  const visibleItems = items.filter((item) => !normalizedQuery || item.title.toLocaleLowerCase("ko-KR").includes(normalizedQuery));

  const loadTrash = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ trashTodos: TodoTrashEntry[] }>("/api/trash/todos");
      setItems(result.trashTodos);
      const available = new Set(result.trashTodos.map((item) => item.id));
      setSelected((current) => new Set([...current].filter((id) => available.has(id))));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "휴지통을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadTrash(); }, [loadTrash]);

  const openPreview = async (id: string) => {
    setWorking(true);
    try {
      const result = await api<{ preview: TodoRestorePreview }>(`/api/trash/todos/${id}/preview`);
      setPreview(result.preview);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "복원 상태를 확인하지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const restore = async () => {
    if (!preview?.restorable) return;
    setWorking(true);
    try {
      const result = await api<{ todoId: string }>(`/api/trash/todos/${preview.id}/restore`, { method: "POST" });
      setPreview(null);
      await Promise.all([loadTrash(), onRestored()]);
      setRestoredTodo({ id: result.todoId, title: preview.title });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Todo를 복원하지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const confirmRemovePermanently = async () => {
    if (!pendingPermanentDelete) return;
    const item = pendingPermanentDelete;
    setWorking(true);
    try {
      await api(`/api/trash/todos/${item.id}`, { method: "DELETE" });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setPendingPermanentDelete(null);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "휴지통 항목을 삭제하지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const confirmEmptyAllTrash = async () => {
    if (!items.length) return;
    setWorking(true);
    try {
      await api("/api/trash/todos", { method: "DELETE" });
      setItems([]);
      setSelected(new Set());
      setConfirmEmptyTrash(false);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "휴지통을 비우지 못했습니다.");
    } finally {
      setWorking(false);
    }
  };

  const processSelection = async () => {
    if (!bulkAction || working) return;
    const ids = items.filter((item) => selected.has(item.id)).map((item) => item.id);
    setWorking(true);
    setError("");
    const succeeded = new Set<string>();
    try {
      for (const id of ids) {
        try {
          const path = `/api/trash/todos/${encodeURIComponent(id)}`;
          await api(bulkAction === "restore" ? `${path}/restore` : path, { method: bulkAction === "restore" ? "POST" : "DELETE" });
          succeeded.add(id);
        } catch { /* Preserve failed rows for individual review. */ }
      }
      await loadTrash();
      if (bulkAction === "restore" && succeeded.size) await onRestored();
      setBulkResult(`${succeeded.size}/${ids.length}개를 ${bulkAction === "restore" ? "복원" : "영구 삭제"}했습니다.`);
      if (succeeded.size < ids.length) setError("일부 항목을 처리하지 못했습니다. 남은 항목을 확인하세요.");
    } catch { setError("처리 후 최신 목록을 불러오지 못했습니다."); }
    finally { setBulkAction(null); setWorking(false); }
  };

  return (
    <div className="page-shell trash-page">
      {restoredTodo ? <div className="mb-3 flex flex-wrap items-center gap-2 text-sm" role="status">
        <span>“{restoredTodo.title}”을 복원했습니다.</span>
        <button type="button" className="btn-secondary text-xs" onClick={() => onOpenTodo(restoredTodo.id)}>복원한 Todo 열기</button>
      </div> : null}
      <section className="page-header sm:items-end">
        <div>
          <h1 className="text-[23px] font-semibold tracking-tight text-ink-100">휴지통</h1>
          <p className="mt-1 text-sm text-ink-400">삭제된 Todo를 복원하기 전에 어떤 연결이 돌아오는지 미리 확인합니다.</p>
        </div>
        <button type="button" className="btn-danger min-h-10" onClick={() => setConfirmEmptyTrash(true)} disabled={!items.length || working}>
          <Trash2 size={16} />
          휴지통 비우기
        </button>
      </section>

      {error ? <div className="rounded-lg border border-danger/40 bg-danger/[0.08] px-3 py-2 text-sm text-danger" role="alert">{error}</div> : null}
      {bulkResult ? <p role="status" className="py-2 text-sm text-ui-secondary">{bulkResult}</p> : null}

      {items.length > 0 ? (
        <div className="trash-toolbar flex flex-wrap items-center gap-3 border-b border-ui-divider py-2.5">
          <label className="relative min-w-[12rem] flex-1 sm:max-w-sm">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ui-muted" aria-hidden="true" />
            <input className="field min-h-9 pl-9" type="search" aria-label="휴지통 검색" placeholder="삭제된 Todo 검색" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <span className="text-xs tabular-nums text-ui-muted" role="status">표시 {visibleItems.length}/{items.length}개</span>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={visibleItems.length > 0 && visibleItems.every((item) => selected.has(item.id))}
            disabled={working || !visibleItems.length} onChange={(event) => {
              const checked = event.target.checked;
              setSelected((current) => {
                const next = new Set(current);
                for (const item of visibleItems) { if (checked) next.add(item.id); else next.delete(item.id); }
                return next;
              });
            }} />표시 항목 선택</label>
          {selected.size ? <>
            <button type="button" className="btn-secondary text-xs" disabled={working} onClick={() => setBulkAction("restore")}>선택 {selected.size}개 복원</button>
            <button type="button" className="btn-danger text-xs" disabled={working} onClick={() => setBulkAction("delete")}>선택 영구 삭제</button>
          </> : null}
        </div>
      ) : null}

      {loading ? <div className="border-t border-ui-divider py-8 text-left text-sm text-ui-muted">휴지통을 불러오는 중...</div> : items.length ? (
        <section className="trash-list divide-y divide-ui-divider border-t border-ui-divider">
          {visibleItems.map((item) => (
            <div key={item.id} className="trash-row flex flex-col gap-3 px-1 py-3 transition-colors hover:bg-ui-hover sm:flex-row sm:items-center">
              <input type="checkbox" aria-label={`${item.title} 선택`} disabled={working} checked={selected.has(item.id)} onChange={(event) => {
                const checked = event.target.checked;
                setSelected((current) => { const next = new Set(current); if (checked) next.add(item.id); else next.delete(item.id); return next; });
              }} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-semibold text-ui-text">{item.title}</p>
                <p className="mt-1 text-xs text-ink-500">삭제 {new Date(item.deletedAt).toLocaleString("ko-KR", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
              </div>
              <div className="trash-row__actions flex gap-2">
                <button type="button" className="btn-secondary min-h-9 px-3 py-1 text-xs" onClick={() => void openPreview(item.id)} disabled={working}>
                  <SearchCheck size={14} />
                  복원 검토
                </button>
                <button type="button" className="btn-danger trash-row__delete min-h-9 px-3 py-1 text-xs" onClick={() => setPendingPermanentDelete(item)} disabled={working}>
                  <Trash2 size={14} />
                  영구 삭제
                </button>
              </div>
            </div>
          ))}
          {visibleItems.length === 0 ? <p className="px-1 py-10 text-sm text-ui-muted" role="status">검색 조건에 맞는 삭제된 Todo가 없습니다.</p> : null}
        </section>
      ) : <EmptyState title="휴지통이 비어 있습니다." description="삭제 후 실행 취소 시간이 지나면 Todo가 이곳으로 이동합니다." />}

      {bulkAction ? <Modal title={bulkAction === "restore" ? "선택한 할 일 복원" : "선택한 할 일 영구 삭제"}
        description={bulkAction === "restore" ? "복원 가능한 연결만 복구합니다. 연결을 먼저 확인하려면 항목의 복원 검토를 사용하세요." : "선택한 할 일을 삭제하면 복구할 수 없습니다."}
        onClose={() => { if (!working) setBulkAction(null); }}>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" disabled={working} onClick={() => setBulkAction(null)}>취소</button>
          <button type="button" className={bulkAction === "restore" ? "btn-primary" : "btn-danger"} disabled={working}
            onClick={() => void processSelection()}>{working ? "처리 중…" : bulkAction === "restore" ? `${selected.size}개 복원` : `${selected.size}개 영구 삭제`}</button>
        </div>
      </Modal> : null}
      {preview ? (
        <Modal title="Todo 복원 미리보기" description="현재 데이터 상태를 기준으로 실제 복원 가능한 연결만 보여줍니다." onClose={() => setPreview(null)} size="lg">
          <div className="space-y-4">
            <div className="border-b border-ink-700/45 pb-3">
              <p className="font-bold text-ink-100">{preview.title}</p>
              {preview.originalDate ? <p className="mt-1 text-xs text-ui-secondary">기존 예정일 {preview.originalDate}</p> : null}
            </div>

            <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              <div className="border-b border-ink-700/35 py-2.5"><p className="text-xs font-semibold text-ink-500">카테고리</p><p className="mt-1 text-sm text-ink-200">{refLabel(preview.refs.category)}</p></div>
              <div className="border-b border-ink-700/35 py-2.5"><p className="text-xs font-semibold text-ink-500">프로젝트</p><p className="mt-1 text-sm text-ink-200">{preview.projectName ? preview.projectName + " · " : ""}{refLabel(preview.refs.project)}</p></div>
              <div className="border-b border-ink-700/35 py-2.5"><p className="text-xs font-semibold text-ink-500">마일스톤</p><p className="mt-1 text-sm text-ink-200">{refLabel(preview.refs.milestone)}</p></div>
              <div className="border-b border-ink-700/35 py-2.5"><p className="text-xs font-semibold text-ink-500">상위 Todo</p><p className="mt-1 text-sm text-ink-200">{refLabel(preview.refs.parentTodo)}</p></div>
            </div>

            <div>
              <p className="text-sm font-bold text-ink-100">연결 데이터</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3">
                <div className="border-b border-ink-700/35 py-2.5"><dt className="text-xs text-ink-500">하위 Todo</dt><dd className="mt-1 text-sm font-semibold text-ink-200">{countLabel(preview.links.children)}</dd></div>
                <div className="border-b border-ink-700/35 py-2.5"><dt className="text-xs text-ink-500">메모</dt><dd className="mt-1 text-sm font-semibold text-ink-200">{countLabel(preview.links.memos)}</dd></div>
                <div className="border-b border-ink-700/35 py-2.5"><dt className="text-xs text-ink-500">Time Block</dt><dd className="mt-1 text-sm font-semibold text-ink-200">{countLabel(preview.links.timeBlocks)}</dd></div>
                <div className="border-b border-ink-700/35 py-2.5"><dt className="text-xs text-ink-500">집중 기록</dt><dd className="mt-1 text-sm font-semibold text-ink-200">{countLabel(preview.links.focusSessions)}</dd></div>
                <div className="border-b border-ink-700/35 py-2.5"><dt className="text-xs text-ink-500">오늘 계획</dt><dd className="mt-1 text-sm font-semibold text-ink-200">{countLabel(preview.links.dailyPlans)}</dd></div>
              </dl>
            </div>

            {preview.warnings.length ? (
              <div className="rounded-lg border border-warning/35 bg-warning/[0.06] px-3 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-warning"><AlertTriangle size={14} />복원 시 변경되는 항목</div>
                <ul className="mt-1.5 space-y-1 text-xs text-warning/90">{preview.warnings.map((warning) => <li key={warning}>• {warning}</li>)}</ul>
              </div>
            ) : <p className="rounded-lg border border-success/30 bg-success/[0.06] px-3 py-2 text-xs text-ui-secondary">기존 연결을 그대로 복원할 수 있습니다.</p>}

            <div className="flex justify-end gap-2 border-t border-ink-700 pt-4">
              <button type="button" className="btn-secondary" onClick={() => setPreview(null)} disabled={working}>취소</button>
              <button type="button" className="btn-primary" onClick={() => void restore()} disabled={!preview.restorable || working}><RotateCcw size={16} />{working ? "복원 중..." : "이 상태로 복원"}</button>
            </div>
          </div>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingPermanentDelete)}
        title="영구 삭제"
        description={pendingPermanentDelete ? `“${pendingPermanentDelete.title}”을(를) 영구 삭제할까요? 삭제한 항목은 되돌릴 수 없습니다.` : ""}
        confirmLabel="영구 삭제"
        tone="danger"
        busy={working}
        onConfirm={confirmRemovePermanently}
        onCancel={() => { if (!working) setPendingPermanentDelete(null); }}
      />

      <ConfirmDialog
        open={confirmEmptyTrash}
        title="휴지통 비우기"
        description={`휴지통의 Todo ${items.length}개를 모두 영구 삭제할까요? 이 작업은 되돌릴 수 없습니다.`}
        confirmLabel="모두 영구 삭제"
        tone="danger"
        busy={working}
        onConfirm={confirmEmptyAllTrash}
        onCancel={() => { if (!working) setConfirmEmptyTrash(false); }}
      />
    </div>
  );
}

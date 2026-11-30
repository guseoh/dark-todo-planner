import { TodoForm } from "../components/todo/TodoForm";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Activity, CalendarDays, Flag, FolderKanban, ListChecks, Settings2, Trash2, X } from "lucide-react";
import { defaultFilters } from "../hooks/useTodos";
import { todayKey } from "../lib/date";
import { groupSelectionState, invertSelection, selectionGroups, toggleGroupSelection } from "../lib/selection";
import { workflowStatusLabels } from "../lib/todoLabels";
import type { Category } from "../types/category";
import type { Project } from "../types/project";
import type { Todo, TodoBulkAction, TodoFilters, TodoInput, TodoPriority, TodoWorkflowStatus } from "../types/todo";
import { TodoFilter } from "../components/todo/TodoFilter";
import { PageHeader } from "../components/common/PageHeader";
import { GroupedTodoList } from "../components/todo/GroupedTodoList";
import { SelectField } from "../components/ui/SelectField";

type AllTodosPageProps = {
  initialProjectId?: string;
  allTodos: Todo[];
  filterTodos: (filters: TodoFilters) => Todo[];
  categories?: Category[];
  projects: Project[];
  duplicateTodoIds: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onDeleteMany: (ids: string[]) => Promise<boolean>;
  onBulkUpdate: (ids: string[], action: TodoBulkAction) => Promise<boolean>;
  onUpdate: (id: string, updates: Partial<Omit<Todo, "id" | "createdAt">>) => void;
  onUnarchive: (id: string) => void;
  onAddTodo: (todo: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onAddCategory: (input: { name: string; description?: string; color?: string; icon?: string }) => void | Promise<void>;
  onUpdateCategory: (id: string, input: Partial<Category>) => void | Promise<void>;
  onDeleteCategory: (id: string, mode: "moveTodos" | "deleteTodos") => void | Promise<void>;
};

// Session-local view preferences; never retain destructive multi-selection.
let lastGeneralFilters: TodoFilters | undefined;
const listScroll = new Map<string, number>();

export function AllTodosPage({
  initialProjectId = "", allTodos, filterTodos, categories = [], projects, duplicateTodoIds, onToggle, onDelete, onDeleteMany, onBulkUpdate,
  onUpdate, onUnarchive, onAddTodo, onAddCategory, onUpdateCategory, onDeleteCategory,
}: AllTodosPageProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let node: HTMLElement | null = pageRef.current?.parentElement ?? null;
    while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) node = node.parentElement;
    const scroller = node ?? document.scrollingElement;
    if (!scroller) return;
    const key = initialProjectId || "general";
    const eventTarget = scroller === document.scrollingElement ? window : scroller;
    const capture = () => { listScroll.set(key, scroller.scrollTop); if (listScroll.size > 30) listScroll.delete(listScroll.keys().next().value!); };
    const top = listScroll.get(key) ?? 0;
    const frame = requestAnimationFrame(() => { scroller.scrollTop = top; eventTarget.addEventListener("scroll", capture, { passive: true }); });
    return () => { cancelAnimationFrame(frame); eventTarget.removeEventListener("scroll", capture); };
  }, [initialProjectId]);
  const [filters, setFilters] = useState<TodoFilters>(() => initialProjectId ? { ...defaultFilters, status: "ALL", projectId: initialProjectId } : { ...(lastGeneralFilters ?? { ...defaultFilters, status: "ACTIVE" }) });
  useEffect(() => { if (!initialProjectId) lastGeneralFilters = { ...filters }; }, [filters, initialProjectId]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [projectValue, setProjectValue] = useState("");
  const [dateValue, setDateValue] = useState(todayKey());
  const [workflowValue, setWorkflowValue] = useState<TodoWorkflowStatus>("TODO");
  const [priorityValue, setPriorityValue] = useState<TodoPriority>("MEDIUM");
  const filteredTodos = useMemo(() => filterTodos(filters), [filterTodos, filters]);
  const unplannedCount = allTodos.filter((todo) => !todo.archived && todo.planningState === "INBOX").length;
  const showingUnplanned = filters.planningState === "INBOX";

  const toggleSelectionMode = () => {
    if (deleting || updating) return;
    const next = !selectionMode;
    setSelectionMode(next);
    if (!next) setSelectedIds(new Set());
    setActionError("");
    setActionMessage("");
  };

  const toggleSelected = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setActionError("");
    setActionMessage("");
  };

  const toggleGroup = (ids: readonly string[]) => {
    setSelectedIds((current) => toggleGroupSelection(current, ids));
    setActionError("");
    setActionMessage("");
  };

  const invertShown = () => {
    setSelectedIds((current) => invertSelection(filteredTodos.map((todo) => todo.id), current));
    setActionError("");
    setActionMessage("");
  };

  const groups = useMemo(() => selectionGroups(filteredTodos, selectedIds), [filteredTodos, selectedIds]);

  const selectTodos = (todos: Todo[]) => {
    setSelectedIds(new Set(todos.map((todo) => todo.id)));
    setActionError("");
    setActionMessage("");
  };

  const applyBulkAction = async (action: TodoBulkAction, label: string) => {
    const ids = [...selectedIds];
    if (!ids.length) return;
    setUpdating(true);
    setActionError("");
    setActionMessage("");
    const updated = await onBulkUpdate(ids, action);
    setUpdating(false);
    if (!updated) {
      setActionError("선택한 Todo를 변경하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    setActionMessage(`${ids.length}개 Todo의 ${label} 변경을 반영했습니다.`);
  };

  const deleteIds = async (rawIds: string[], label: string) => {
    const ids = Array.from(new Set(rawIds.map((id) => id.trim()).filter(Boolean)));
    if (!ids.length) return;
    if (!window.confirm(`${label} ${ids.length}개를 휴지통으로 이동할까요? 휴지통에서 복원할 수 있습니다.`)) return;
    setDeleting(true);
    setActionError("");
    setActionMessage("");
    const deleted = await onDeleteMany(ids);
    setDeleting(false);
    if (!deleted) {
      setActionError("Todo를 휴지통으로 이동하지 못했습니다. 잠시 후 다시 시도해주세요.");
      return;
    }
    const removedIds = new Set(ids);
    setSelectedIds((current) => new Set([...current].filter((id) => !removedIds.has(id))));
    setActionMessage(`${ids.length}개 Todo를 휴지통으로 이동했습니다.`);
  };

  return (
    <div ref={pageRef} className="page-shell all-todos-page">
      <PageHeader title="전체 할 일" description="검색하고, 필요한 작업을 골라 정리합니다."
        meta={`검색 결과 ${filteredTodos.length}개`}
        actions={
          <button
            type="button"
            className={`btn-secondary ${selectionMode ? "border-accent-500/45 bg-accent-500/10 text-accent-200" : ""}`}
            onClick={toggleSelectionMode}
            disabled={allTodos.length === 0 || deleting || updating}
          >
            {selectionMode ? <X size={15} /> : <ListChecks size={15} />}
            {selectionMode ? "선택 종료" : "선택 작업"}
          </button>
        }
      />

      {!selectionMode ? <TodoForm key={filters.projectId} compact collapsible categories={categories} projects={projects.filter((project) => !project.archived)} defaultProjectId={projects.some(project => !project.archived && project.id === filters.projectId) ? filters.projectId : undefined} onAdd={onAddTodo} /> : null}

      {unplannedCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-divider py-2.5">
          <p className="text-sm text-ui-secondary">기존 미계획 Todo <strong className="font-semibold text-ui-text">{unplannedCount}개</strong> · 일정을 지정하기 전까지 그대로 보관됩니다.</p>
          <button type="button" className="btn-secondary min-h-9 text-xs" aria-pressed={showingUnplanned} onClick={() => { setSelectedIds(new Set()); setFilters((current) => ({
            ...current, planningState: showingUnplanned ? "ALL" : "INBOX", status: "ALL", archived: "ACTIVE",
          })); }}>{showingUnplanned ? "전체 보기" : `미계획 ${unplannedCount}개 보기`}</button>
        </div>
      ) : null}
      <div className="relative z-10 border-b border-ui-divider bg-ui-canvas py-2 lg:sticky lg:top-14">
        <TodoFilter filters={filters} onChange={(next) => { setFilters(next); setSelectedIds(new Set()); }} categories={categories} projects={projects} />
      </div>

      {selectionMode ? (
        <section className="app-card py-3 sm:py-4" aria-label="Todo 선택 작업 도구">
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="relative pl-3">
              <span aria-hidden="true" className="absolute inset-y-0 left-0 w-0.5 rounded-full bg-accent-500" />
              <p className="text-sm font-bold text-ink-100">{selectedIds.size}개 선택됨</p>
              <p className="mt-0.5 text-[11px] text-ink-500">선택 범위는 현재 검색 결과입니다.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className="btn-secondary px-2.5 text-xs" onClick={() => selectTodos(filteredTodos)} disabled={!filteredTodos.length || deleting || updating}>현재 결과 {filteredTodos.length}개 선택</button>
              <button type="button" className="btn-secondary px-2.5 text-xs" onClick={invertShown} disabled={!filteredTodos.length || deleting || updating}>선택 반전</button>
              <button type="button" className="btn-secondary px-2.5 text-xs" onClick={() => setSelectedIds(new Set())} disabled={!selectedIds.size || deleting || updating}>선택 해제</button>
            </div>
          </div>

          {groups.length > 1 ? (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-ink-700/55 pt-3" role="group" aria-label="그룹별 선택">
              <span className="mr-1 text-xs text-ink-500">그룹별 선택·제외</span>
              {groups.map((group) => {
                const name = group.categoryId ? categories.find(({ id }) => id === group.categoryId)?.name ?? "카테고리" : "미분류";
                return (
                  <button key={group.key} type="button" className="selection-chip" aria-pressed={groupSelectionState(group.ids, selectedIds) === "all"}
                    data-state={groupSelectionState(group.ids, selectedIds)} disabled={deleting || updating}
                    title={groupSelectionState(group.ids, selectedIds) === "all" ? `${name} 그룹 선택 해제` : `${name} 그룹 전체 선택`}
                    onClick={() => toggleGroup(group.ids)}>
                    {name} <span className="tabular-nums">{group.selected}/{group.ids.length}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap gap-2 border-t border-ink-700/55 pt-3">
            <button type="button" className="btn-danger" onClick={() => void deleteIds([...selectedIds], "선택한 Todo")} disabled={!selectedIds.size || deleting || updating}>
              <Trash2 size={15} />{deleting ? "이동 중..." : `선택 ${selectedIds.size}개 삭제`}
            </button>
          </div>

          <details className="mt-3 border-l-2 border-danger/50 bg-transparent">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-xs font-semibold text-danger hover:bg-danger/[0.06]">
              <Trash2 size={14} />위험 작업 · 여러 Todo를 휴지통으로 이동
            </summary>
            <div className="flex flex-wrap items-center gap-2 border-t border-danger/20 px-3 py-3">
              <p className="mr-auto text-xs text-ink-400">휴지통에서 복원할 수 있습니다. 실행 전에 대상 개수를 확인하세요.</p>
              <button type="button" className="btn-secondary hover:border-danger/60 hover:text-danger" onClick={() => void deleteIds(filteredTodos.map((todo) => todo.id), "현재 결과 Todo")} disabled={!filteredTodos.length || deleting || updating}>
                현재 결과 {filteredTodos.length}개를 휴지통으로
              </button>
              <button type="button" className="btn-secondary hover:border-danger/60 hover:text-danger" onClick={() => void deleteIds(allTodos.map((todo) => todo.id), "전체 할 일")} disabled={!allTodos.length || deleting || updating}>
                전체 {allTodos.length}개를 휴지통으로
              </button>
            </div>
          </details>

          <details className="mt-3 border-t border-ui-divider bg-transparent">
            <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm font-semibold text-ink-300 hover:bg-ink-800/45 hover:text-ink-100">
              <Settings2 size={15} className="text-accent-300" />선택 항목 일괄 변경
            </summary>
            <div className="grid gap-2 border-t border-ink-700/50 p-3 md:grid-cols-2 2xl:grid-cols-4">
              <label className="space-y-1 text-xs font-semibold text-ink-400">
                <span className="inline-flex items-center gap-1.5"><FolderKanban size={13} />프로젝트</span>
                <div className="flex gap-1.5"><SelectField wrapperClassName="flex-1" value={projectValue} onChange={(event) => setProjectValue(event.target.value)}><option value="">프로젝트 없음</option>{projects.filter((project) => !project.archived).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</SelectField><button type="button" className="btn-secondary shrink-0 px-2.5" disabled={!selectedIds.size || updating || deleting} onClick={() => void applyBulkAction({ type: "PROJECT", value: projectValue || null }, "프로젝트")}>적용</button></div>
              </label>
              <label className="space-y-1 text-xs font-semibold text-ink-400">
                <span className="inline-flex items-center gap-1.5"><CalendarDays size={13} />실행일</span>
                <div className="flex gap-1.5"><input className="field" type="date" value={dateValue} onChange={(event) => setDateValue(event.target.value)} /><button type="button" className="btn-secondary shrink-0 px-2.5" disabled={!selectedIds.size || !dateValue || updating || deleting} onClick={() => void applyBulkAction({ type: "DATE", value: dateValue }, "실행일")}>적용</button></div>
              </label>
              <label className="space-y-1 text-xs font-semibold text-ink-400">
                <span className="inline-flex items-center gap-1.5"><Activity size={13} />작업 상태</span>
                <div className="flex gap-1.5"><SelectField wrapperClassName="flex-1" value={workflowValue} onChange={(event) => setWorkflowValue(event.target.value as TodoWorkflowStatus)}>{(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"] as const).map((status) => <option key={status} value={status}>{workflowStatusLabels[status]}</option>)}</SelectField><button type="button" className="btn-secondary shrink-0 px-2.5" disabled={!selectedIds.size || updating || deleting} onClick={() => void applyBulkAction({ type: "WORKFLOW_STATUS", value: workflowValue }, "작업 상태")}>적용</button></div>
              </label>
              <label className="space-y-1 text-xs font-semibold text-ink-400">
                <span className="inline-flex items-center gap-1.5"><Flag size={13} />우선순위</span>
                <div className="flex gap-1.5"><SelectField wrapperClassName="flex-1" value={priorityValue} onChange={(event) => setPriorityValue(event.target.value as TodoPriority)}><option value="LOW">낮음</option><option value="MEDIUM">보통</option><option value="HIGH">높음</option></SelectField><button type="button" className="btn-secondary shrink-0 px-2.5" disabled={!selectedIds.size || updating || deleting} onClick={() => void applyBulkAction({ type: "PRIORITY", value: priorityValue }, "우선순위")}>적용</button></div>
              </label>
            </div>
          </details>

          {actionMessage ? <p className="mt-3 rounded-md border border-success/30 bg-success/[0.08] px-3 py-2 text-xs font-semibold text-success" role="status">{actionMessage}</p> : null}
          {actionError ? <p className="mt-3 rounded-md border border-danger/40 bg-danger/[0.08] px-3 py-2 text-xs font-semibold text-danger" role="alert">{actionError}</p> : null}
        </section>
      ) : null}

      <GroupedTodoList
        todos={filteredTodos}
        categories={categories}
        projects={projects}
        duplicateTodoIds={duplicateTodoIds}
        onAddTodo={onAddTodo}
        onToggle={onToggle}
        onDelete={onDelete}
        onUpdate={onUpdate}
        onUnarchive={onUnarchive}
        onAddCategory={onAddCategory}
        onUpdateCategory={onUpdateCategory}
        onDeleteCategory={onDeleteCategory}
        emptyTitle="조건에 맞는 Todo가 없습니다."
        emptyDescription="검색·필터를 바꾸거나 새로운 Todo를 추가해보세요."
        layout="list"
        preserveOrder
        showCategoryCreator={false}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        onSelectTodo={toggleSelected}
        onToggleGroupSelection={toggleGroup}
      />
    </div>
  );
}

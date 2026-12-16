import { useState } from "react";
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import type { Category } from "../../types/category";
import type { Project } from "../../types/project";
import type { Todo, TodoInput } from "../../types/todo";
import { CategoryHeader } from "../category/CategoryHeader";
import { EmptyState } from "../common/EmptyState";
import { Modal } from "../common/Modal";
import { InlineTodoAdd } from "./InlineTodoAdd";
import { TodoRow } from "./TodoRow";
import { groupSelectionState } from "../../lib/selection";

export type TodoGroup = {
  category: Category | null;
  todos: Todo[];
  totalCount: number;
  completedCount: number;
  completionRate: number;
};

type CategoryTodoGroupProps = {
  group: TodoGroup;
  projects?: Project[];
  duplicateTodoIds?: ReadonlySet<string>;
  collapsed: boolean;
  defaultDate?: string;
  showDate?: boolean;
  onToggleCollapse: () => void;
  onStartEditCategory: (category: Category) => void;
  onDeleteCategory: (id: string, mode: "moveTodos" | "deleteTodos") => void | Promise<void>;
  onAddTodo: (todo: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onArchive?: (id: string) => void;
  onUnarchive?: (id: string) => void;
  onEditTodo: (todo: Todo) => void;
  variant?: "card" | "plain";
  dragHandle?: ReactNode;
  dragging?: boolean;
  selectionMode?: boolean;
  selectedIds?: ReadonlySet<string>;
  onSelectTodo?: (id: string) => void;
  /** Selects or clears every Todo of this group at once (selection mode only). */
  onToggleGroupSelection?: (ids: string[]) => void;
};

export function CategoryTodoGroup({
  group,
  projects = [],
  duplicateTodoIds = new Set<string>(),
  collapsed,
  defaultDate,
  showDate = true,
  onToggleCollapse,
  onStartEditCategory,
  onDeleteCategory,
  onAddTodo,
  onToggle,
  onDelete,
  onArchive,
  onUnarchive,
  onEditTodo,
  variant = "card",
  dragHandle,
  dragging = false,
  selectionMode = false,
  selectedIds = new Set<string>(),
  onSelectTodo,
  onToggleGroupSelection,
}: CategoryTodoGroupProps) {
  const [adding, setAdding] = useState(false);
  const [showAllTodos, setShowAllTodos] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingCategory, setDeletingCategory] = useState(false);
  const categoryId = group.category?.id;
  const visibleTodos = selectionMode || showAllTodos ? group.todos : group.todos.slice(0, 5);
  const hiddenTodoCount = selectionMode ? 0 : Math.max(group.todos.length - visibleTodos.length, 0);

  const handleDeleteCategory = () => {
    if (!group.category) return;
    setConfirmDeleteOpen(true);
  };

  const runDeleteCategory = async (mode: "moveTodos" | "deleteTodos") => {
    if (!group.category || deletingCategory) return;
    setDeletingCategory(true);
    try {
      await onDeleteCategory(group.category.id, mode);
      setConfirmDeleteOpen(false);
    } finally {
      setDeletingCategory(false);
    }
  };

  return (
    <section className={`${variant === "card" ? "app-card space-y-2 p-3" : "space-y-2"} ${dragging ? "opacity-80 ring-2 ring-accent-400/45" : ""}`}>
      <CategoryHeader
        category={group.category}
        totalCount={group.totalCount}
        completedCount={group.completedCount}
        completionRate={group.completionRate}
        collapsed={collapsed}
        onToggleCollapse={onToggleCollapse}
        onAddTodo={selectionMode ? undefined : () => {
          if (collapsed) onToggleCollapse();
          setAdding(true);
        }}
        onEdit={!selectionMode && group.category ? () => onStartEditCategory(group.category as Category) : undefined}
        onDelete={!selectionMode && group.category ? handleDeleteCategory : undefined}
        dragHandle={selectionMode ? undefined : dragHandle}
      />

      {!collapsed ? (
        <div className={variant === "card" ? "border-l border-ink-700/70 pl-2.5 lg:max-w-4xl" : "pl-1"}>
          {selectionMode && onToggleGroupSelection && group.todos.length ? (() => {
            const ids = group.todos.map((todo) => todo.id);
            const state = groupSelectionState(ids, selectedIds);
            const name = group.category?.name ?? "미분류";
            return (
              <label className="group-select">
                <input type="checkbox" className="h-4 w-4 accent-accent-500" checked={state === "all"}
                  ref={(element) => { if (element) element.indeterminate = state === "some"; }}
                  onChange={() => onToggleGroupSelection(ids)} aria-label={`${name} 그룹 전체 선택`} />
                <span>{name} 그룹 전체</span>
                <span className="tabular-nums text-ink-500">{ids.filter((id) => selectedIds.has(id)).length}/{ids.length}</span>
              </label>
            );
          })() : null}
          <div className="space-y-1">
            {group.todos.length ? (
              visibleTodos.map((todo) => (
                <TodoRow
                  key={todo.id}
                  todo={todo}
                  duplicateCandidate={duplicateTodoIds.has(todo.id)}
                  onToggle={onToggle}
                  onDelete={onDelete}
                  onEdit={onEditTodo}
                  onArchive={onArchive}
                  onUnarchive={onUnarchive}
                  showDate={showDate}
                  showCategoryBadge={false}
                  projectName={todo.projectId ? projects.find((project) => project.id === todo.projectId)?.name : undefined}
                  selectionMode={selectionMode}
                  selected={selectedIds.has(todo.id)}
                  onSelect={onSelectTodo}
                />
              ))
            ) : (
              <EmptyState
                title={group.category ? "이 카테고리에 Todo가 없습니다." : "미분류 Todo가 없습니다."}
                description={group.category ? "첫 번째 Todo를 추가해보세요." : "카테고리를 정하지 않은 Todo가 이곳에 표시됩니다."}
              />
            )}

            {hiddenTodoCount ? (
              <button type="button" className="list-fold-toggle" aria-expanded={false} onClick={() => setShowAllTodos(true)}>
                <span>+{hiddenTodoCount}개 더보기</span>
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            ) : showAllTodos && group.todos.length > 5 && !selectionMode ? (
              <button type="button" className="list-fold-toggle" aria-expanded={true} onClick={() => setShowAllTodos(false)}>
                <span>접기</span>
                <ChevronDown size={14} className="rotate-180 transition-transform" aria-hidden="true" />
              </button>
            ) : null}

            {!selectionMode ? (
              adding ? (
                <InlineTodoAdd categoryId={categoryId} defaultDate={defaultDate} onAdd={(todo) => onAddTodo(todo)} onCancel={() => setAdding(false)} />
              ) : (
                <button type="button" className="flex min-h-8 w-full items-center rounded-md border border-dashed border-ink-700/70 px-3 text-xs font-semibold text-ink-500 transition hover:border-accent-500/55 hover:bg-ink-900/60 hover:text-ink-100" onClick={() => setAdding(true)}>
                  + 할 일 추가
                </button>
              )
            ) : null}
          </div>
        </div>
      ) : null}
      {confirmDeleteOpen && group.category ? (
        <Modal
          title={`“${group.category.name}” 카테고리를 삭제할까요?`}
          description="이 카테고리에 속한 할 일을 미분류로 남길지, 함께 삭제할지 선택해 주세요."
          onClose={() => { if (!deletingCategory) setConfirmDeleteOpen(false); }}
          size="md"
          closeOnBackdrop={!deletingCategory}
        >
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button type="button" className="btn-secondary" disabled={deletingCategory} onClick={() => setConfirmDeleteOpen(false)}>취소</button>
            <button type="button" className="btn-secondary" disabled={deletingCategory} onClick={() => { void runDeleteCategory("moveTodos"); }}>
              할 일은 미분류로 남기기
            </button>
            <button type="button" className="btn-danger" disabled={deletingCategory} onClick={() => { void runDeleteCategory("deleteTodos"); }}>
              {deletingCategory ? "삭제 중..." : "할 일도 함께 삭제"}
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}

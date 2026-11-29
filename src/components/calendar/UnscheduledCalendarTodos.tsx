import type { Todo } from "../../types/todo";

export function UnscheduledCalendarTodos({ todos, onAssign }: { todos: Todo[]; onAssign: (todo: Todo) => Promise<boolean> }) {
  const unscheduled = todos.filter((todo) => !todo.completed && !todo.archived && (todo.planningState === "SOMEDAY" || todo.planningState === "WAITING"));
  return (
    <details className="calendar-unscheduled">
      <summary className="mb-2 cursor-pointer text-[13px] font-semibold">날짜 미정 ({unscheduled.length})</summary>
      {unscheduled.length ? <ul className="space-y-1">
        {unscheduled.map((todo) => <li key={todo.id} draggable onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", todo.id);
        }} className="flex cursor-grab items-center justify-between gap-2 rounded-md bg-ui-surface px-2 py-1.5 text-xs">
          <span className="min-w-0 truncate" title={todo.title}>{todo.title}</span>
          <button type="button" className="btn-secondary shrink-0 text-xs" onClick={() => void onAssign(todo)}>선택 날짜에 배정</button>
        </li>)}
      </ul> : <p className="text-xs text-ui-muted">날짜 미정 작업이 없습니다.</p>}
    </details>
  );
}

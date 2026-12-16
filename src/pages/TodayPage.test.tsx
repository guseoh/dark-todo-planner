import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { addDays } from "date-fns";
import { parseDateKey, todayKey, toDateKey } from "../lib/date";
import type { Todo } from "../types/todo";
import { TodayPage } from "./TodayPage";

const overdue: Todo = {
  id: "late", title: "지난 작업", date: "2020-01-02", planningState: "SCHEDULED", workflowStatus: "TODO",
  priority: "MEDIUM", completed: false, archived: false,
  createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "2020-01-01T00:00:00.000Z",
};
const noop = () => undefined;
const props = {
  todayTodos: [], candidateTodos: [], overdueTodos: [overdue],
  rail: { todos: [], goals: [], dueSoonDays: 3, onAddGoal: noop, onUpdateGoal: noop, onToggleGoal: noop, onDeleteGoal: noop, onReload: async () => undefined },
  onMoveOverdue: async () => true, onPlanTodoToToday: async () => true,
  stats: { todayTotal: 0, todayCompleted: 0, todayActive: 0, todayRate: 0, weekTotal: 0, weekRate: 0 },
  onAdd: noop, onToggle: noop, onDelete: noop, onDeleteMany: () => true, onUpdate: noop, onReorderTodos: async () => true,
  onAddCategory: noop, onUpdateCategory: noop, onDeleteCategory: noop, onReorderCategories: noop,
  onBringOverdueTodos: async () => ({ total: 1, success: 1, skipped: 0, failed: 0, mode: "move" as const }),
} as unknown as Parameters<typeof TodayPage>[0];

describe("Today page overdue work", () => {
  beforeAll(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key), clear: () => store.clear(), key: () => null, length: 0,
    });
  });

  it("surfaces unfinished past-dated work instead of hiding it", () => {
    const html = renderToStaticMarkup(<TodayPage {...props} />);
    expect(html).toContain("today-overdue-notice");
    expect(html).toContain("1개</strong>가 아직 끝나지 않았습니다");
    expect(html).toContain("오늘 계획하기, 지난 일정 1개");
  });

  it("defaults to a focused 1-column layout and opens the side rail when expanded is stored", () => {
    localStorage.removeItem("dark-todo-planner:today-right-sidebar");
    const focused = renderToStaticMarkup(<TodayPage {...props} />);
    expect(focused).toContain('data-rail-docked="false"');
    expect(focused).toContain("오른쪽 사이드바 펼치기");
    expect(focused).toMatch(/id="today-right-sidebar"[^>]*hidden/);
    localStorage.setItem("dark-todo-planner:today-right-sidebar", "expanded");
    try {
      const expanded = renderToStaticMarkup(<TodayPage {...props} />);
      expect(expanded).toContain('data-rail-docked="true"');
      expect(expanded).toContain('id="today-right-sidebar"');
      expect(expanded).toContain("주간 목표");
    } finally { localStorage.removeItem("dark-todo-planner:today-right-sidebar"); }
  });

  it("shows nothing extra when there is no overdue work", () => {
    const html = renderToStaticMarkup(<TodayPage {...props} overdueTodos={[]} />);
    expect(html).not.toContain("today-overdue-notice");
  });

  it("warns for unfinished overdue and imminent deadlines using the configured window", () => {
    const today = todayKey();
    const deadline = (days: number) => toDateKey(addDays(parseDateKey(today), days));
    const html = renderToStaticMarkup(<TodayPage {...props} overdueTodos={[]} rail={{ ...props.rail, dueSoonDays: 1 }}
      todayTodos={[
        { ...overdue, id: "past", date: today, dueDate: deadline(-1) },
        { ...overdue, id: "soon", date: today, dueDate: deadline(1), memo: "메모 미리보기" },
        { ...overdue, id: "later", date: today, dueDate: deadline(2) },
        { ...overdue, id: "done", date: today, dueDate: today, completed: true, workflowStatus: "DONE" },
      ]} />);
    expect(html.match(/todo-row__deadline/g)).toHaveLength(2);
    expect(html).toContain("todo-row__deadline shrink-0 font-medium text-danger");
    expect(html).toContain("todo-row__deadline shrink-0 font-medium text-warning");
    expect(html).toContain('title="메모 미리보기"');
  });
});

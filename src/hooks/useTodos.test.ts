import { describe, expect, it } from "vitest";
import { compareTodoOrder } from "../lib/todo";
import type { Todo } from "../types/todo";
import { defaultFilters, mergeCompletionTodo, selectFilteredTodos } from "./useTodos";

const sampleTodo: Todo = {
  id: "todo-1",
  title: "할 일 완료 크래시 수정",
  memo: "메모 유지 확인",
  categoryId: "cat-1",
  projectId: "proj-1",
  category: {
    id: "cat-1",
    userId: "user-1",
    name: "개발",
    color: "#79a7f7",
    order: 0,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
  },
  date: "2026-11-30",
  dueDate: "2026-12-01",
  planningState: "SCHEDULED",
  workflowStatus: "TODO",
  priority: "HIGH",
  completed: false,
  archived: false,
  order: 0,
  createdAt: "2026-11-30T01:00:00.000Z",
  updatedAt: "2026-11-30T01:00:00.000Z",
};

const secondTodo: Todo = {
  ...sampleTodo,
  id: "todo-2",
  title: "후속 작업",
  date: "2026-12-02",
  priority: "LOW",
  order: 1,
  createdAt: "2026-11-30T02:00:00.000Z",
};

describe("mergeCompletionTodo", () => {
  it("preserves existing Todo fields when /completion returns only four fields", () => {
    const merged = mergeCompletionTodo(sampleTodo, {
      id: "todo-1",
      completed: true,
      workflowStatus: "DONE",
      updatedAt: "2026-11-30T06:00:00.000Z",
    });

    expect(merged).toEqual({
      ...sampleTodo,
      completed: true,
      workflowStatus: "DONE",
      updatedAt: "2026-11-30T06:00:00.000Z",
    });

    for (const sort of ["DATE_ASC", "OLDEST", "NEWEST", "PRIORITY"] as const) {
      expect(() => selectFilteredTodos([merged, secondTodo], [], [merged, secondTodo], new Set(), { ...defaultFilters, sort })).not.toThrow();
    }
    expect(() => compareTodoOrder(merged, secondTodo)).not.toThrow();
  });

  it("restores incomplete state without dropping scheduling or category fields", () => {
    const completedTodo: Todo = { ...sampleTodo, completed: true, workflowStatus: "DONE" };
    const merged = mergeCompletionTodo(completedTodo, {
      id: "todo-1",
      completed: false,
      workflowStatus: "TODO",
      updatedAt: "2026-11-30T07:00:00.000Z",
    });

    expect(merged.completed).toBe(false);
    expect(merged.workflowStatus).toBe("TODO");
    expect(merged.title).toBe(sampleTodo.title);
    expect(merged.date).toBe(sampleTodo.date);
    expect(merged.createdAt).toBe(sampleTodo.createdAt);
    expect(merged.category).toEqual(sampleTodo.category);
  });
});

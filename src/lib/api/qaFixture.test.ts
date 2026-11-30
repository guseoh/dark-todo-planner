import { describe, expect, it, vi } from "vitest";
import { createQaFetch } from "./qaFixture";
const request = (method: string, body?: unknown) => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
describe("isolated QA fixture", () => {
  it("does not forward requests or unknown writes", async () => {
    const qaFetch = createQaFetch();
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      expect((await qaFetch("https://example.com/api/todos")).status).toBe(403);
      expect((await qaFetch("/api/unknown", { method: "POST" })).status).toBe(501);
      expect((await qaFetch("/api/unknown")).status).toBe(501);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
  it("creates, completes, trashes and restores a fixture Todo", async () => {
    const qaFetch = createQaFetch();
    expect(await (await qaFetch("/api/auth/session")).json()).toEqual({ authenticated: true, username: "QA fixture" });
    const created = await qaFetch("/api/offline/todos/test-id", request("PUT", { title: "QA 새 작업", workflowStatus: "TODO" }));
    expect(created.status).toBe(201);
    const completion = await (await qaFetch("/api/todos/test-id/completion", request("PUT", { completed: true }))).json();
    expect(Object.keys(completion.todo).sort()).toEqual(["completed", "id", "updatedAt", "workflowStatus"]);
    expect(completion.todo).toMatchObject({ id: "test-id", completed: true, workflowStatus: "DONE" });
    expect((await (await qaFetch("/api/todos/test-id")).json()).todo).toMatchObject({ id: "test-id", title: "QA 새 작업", completed: true });
    const deleted = await (await qaFetch("/api/todos/test-id/trash", request("POST"))).json();
    expect((await qaFetch("/api/todos/test-id")).status).toBe(404);
    expect((await (await qaFetch("/api/trash/todos/" + deleted.trashId + "/restore", request("POST"))).json()).todoId).toBe("test-id");
    expect((await (await qaFetch("/api/todos/test-id")).json()).todo.title).toBe("QA 새 작업");
    expect((await createQaFetch()("/api/todos/test-id")).status).toBe(404);
  });
  it("creates and links memo without mutating scratchpad", async () => {
    const qaFetch = createQaFetch();
    const before = await (await qaFetch("/api/scratchpad")).json();
    const created = await (await qaFetch("/api/memos", request("POST", { content: "copied" }))).json();
    const linked = await (await qaFetch("/api/memos/" + created.memo.id + "/links", request("PUT", { todoIds: ["qa-todo-1"], projectIds: ["qa-project"] }))).json();
    expect(linked.memo.todoIds).toEqual(["qa-todo-1"]);
    expect(await (await qaFetch("/api/scratchpad")).json()).toEqual(before);
  });
  it("simulates a single running timer and splits at 03:00 KST", async () => {
    let now = Date.parse("2026-11-24T17:50:00Z");
    const qaFetch = createQaFetch(() => now);
    await qaFetch("/api/timer/start", request("POST", { todoId: "qa-todo-1" }));
    now += 20 * 60_000;
    const stopped = await (await qaFetch("/api/timer/stop", request("POST"))).json();
    expect(stopped.timeEntries.map((entry: { plannerDate: string; durationMinutes: number }) => [entry.plannerDate, entry.durationMinutes])).toEqual([["2026-11-24", 10], ["2026-11-25", 10]]);
    expect(stopped.activeTimer).toBeNull();
  });
  it("records manual project and Todo time with their target identifiers", async () => {
    const qaFetch = createQaFetch(() => Date.parse("2026-11-24T12:00:00Z"));
    const times = { startedAt: "2026-11-24T09:00:00Z", endedAt: "2026-11-24T10:00:00Z" };
    const project = await (await qaFetch("/api/time-entries", request("POST", { ...times, projectId: "qa-project" }))).json();
    expect(project.timeEntries[0]).toMatchObject({ projectId: "qa-project", title: "QA 프로젝트" });
    const todo = await (await qaFetch("/api/time-entries", request("POST", { ...times, todoId: "qa-todo-1" }))).json();
    expect(todo.timeEntries[0]).toMatchObject({ todoId: "qa-todo-1", projectId: "qa-project", categoryId: "qa-study" });
  });
  it("provides GitHub sample rows without network", async () => {
    const qaFetch = createQaFetch();
    expect((await (await qaFetch("/api/github/repositories/qa-example/demo/pulls?state=open")).json()).items[0].number).toBe(12);
    expect((await qaFetch("/api/github/repositories/real/repo/pulls")).status).toBe(501);
  });
});

describe("V4 QA workflow regression", () => {
  it("rejects separate project movement without dropping a child link", async () => {
    const qaFetch = createQaFetch();
    const created = await qaFetch("/api/offline/todos/child", request("PUT", { title: "child", projectId: "qa-project", parentTodoId: "qa-todo-1" }));
    expect(created.status).toBe(201);
    expect((await qaFetch("/api/todos/qa-todo-1", request("PUT", { title: "parent", projectId: null }))).status).toBe(400);
    expect((await (await qaFetch("/api/todos/child")).json()).todo.parentTodoId).toBe("qa-todo-1");
  });
  it("loads review and CI details without querying real repositories", async () => {
    const qaFetch = createQaFetch();
    const response = await qaFetch("/api/github/repositories/qa-example/demo/pulls/12/details");
    expect(response.status).toBe(200);
    const detail = await response.json();
    expect(detail.reviews[0].state).toBe("APPROVED");
    expect(detail.checks[0].conclusion).toBe("success");
  });
});

describe("QA project time summary", () => {
  it("counts Todo and manual project measurements and respects the requested range", async () => {
    const qaFetch = createQaFetch(() => Date.parse("2026-11-24T12:00:00Z"));
    const times = { startedAt: "2026-11-24T09:00:00Z", endedAt: "2026-11-24T10:00:00Z" };
    expect((await qaFetch("/api/time-entries", request("POST", { ...times, projectId: "qa-project" }))).status).toBe(201);
    const todoTimes = { startedAt: "2026-11-24T10:00:00Z", endedAt: "2026-11-24T10:30:00Z" };
    expect((await qaFetch("/api/time-entries", request("POST", { ...todoTimes, todoId: "qa-todo-1" }))).status).toBe(201);
    const summary = await (await qaFetch("/api/time-summary?from=2026-11-24&to=2026-11-24")).json();
    expect(summary).toEqual({ byProject: [{ projectId: "qa-project", minutes: 90 }], totalMinutes: 90 });
    expect(await (await qaFetch("/api/time-summary?from=2026-11-25&to=2026-11-25")).json()).toEqual({ byProject: [], totalMinutes: 0 });
  });
});

describe("Phase 2 entity defaults", () => {
  it("inherits project category on creation and keeps existing Todo classification", async () => {
    const qaFetch = createQaFetch();
    const created = await (await qaFetch("/api/offline/todos/phase2", request("PUT", { title: "new", projectId: "qa-project" }))).json();
    expect(created.todo.categoryId).toBe("qa-study");
    const edited = await (await qaFetch("/api/todos/phase2", request("PUT", { title: "edited", projectId: "qa-project", categoryId: null }))).json();
    expect(edited.todo.categoryId).toBeUndefined();
  });
  it("persists icons and project category through legacy updates", async () => {
    const qaFetch = createQaFetch();
    const project = await (await qaFetch("/api/projects/qa-project", request("PUT", { name: "updated" }))).json();
    expect(project.project).toMatchObject({ defaultCategoryId: "qa-study", icon: "lucide:Folder" });
    const memo = await (await qaFetch("/api/memos", request("POST", { content: "new memo", icon: "lucide:BookOpen" }))).json();
    const edited = await (await qaFetch("/api/memos/" + memo.memo.id, request("PUT", { content: "updated" }))).json();
    expect(edited.memo.icon).toBe("lucide:BookOpen");
  });
});

describe("integrated QA report isolation", () => {
  it("reflects fixture Todo completion and never sends externally", async () => {
    const qaFetch = createQaFetch(() => Date.parse("2026-11-29T12:00:00Z"));
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      await qaFetch("/api/planner-settings", request("PUT", { reminderTodayEnabled: true }));
      const before = await (await qaFetch("/api/discord-report/preview")).json();
      expect(before.configured).toBe(false);
      expect(before.payload.embeds[0].fields[0].value).toContain("0/2 완료");
      await qaFetch("/api/todos/qa-todo-1/completion", request("PUT", { completed: true }));
      const after = await (await qaFetch("/api/discord-report/preview")).json();
      expect(after.payload.embeds[0].fields[0].value).toContain("1/2 완료 · 50%");
      expect((await qaFetch("/api/discord-report/test", request("POST"))).status).toBe(409);
      expect(spy).not.toHaveBeenCalled();
    } finally { spy.mockRestore(); }
  });
});

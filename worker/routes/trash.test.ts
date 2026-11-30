import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { Bindings, Variables } from "../types";
import { trashRoutes } from "./trash";

describe("Todo trash restore", () => {
  it.each([
    { fields: { block_reason: "Waiting for review", unblock_condition: "Review approved" }, expected: ["Waiting for review", "Review approved"] },
    { fields: {}, expected: [null, null] },
  ])("restores blocking details from the trash snapshot ($expected)", async ({ fields, expected }) => {
    const batch = vi.fn(async (_statements: unknown[]) => []);
    const db = {
      prepare(sql: string) {
        return {
          bind(...bindings: unknown[]) {
            return {
              sql,
              bindings,
              first: async () => sql.includes("FROM todo_trash") ? {
                id: "trash-1",
                originalTodoId: "todo-1",
                title: "Blocked task",
                payloadJson: JSON.stringify({
                  todo: { title: "Blocked task", date: "2026-11-30", workflow_status: "BLOCKED", ...fields },
                }),
              } : null,
            };
          },
        };
      },
      batch,
    } as unknown as D1Database;
    const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
    app.use("*", async (context, next) => { context.set("userId", "user-1"); await next(); });
    app.route("/", trashRoutes);

    const response = await app.request("/trash/todos/trash-1/restore", { method: "POST" }, { DB: db });

    expect(response.status).toBe(200);
    expect(batch).toHaveBeenCalledOnce();
    const [insert] = batch.mock.calls[0][0] as Array<{ sql: string; bindings: unknown[] }>;
    const columns = insert.sql.match(/INSERT INTO todos \(([^)]+)\)/)?.[1].split(",").map((column) => column.trim()) ?? [];
    expect(columns).toHaveLength(insert.bindings.length);
    expect(columns).toEqual(expect.arrayContaining(["block_reason", "unblock_condition"]));
    expect(["block_reason", "unblock_condition"].map((column) => insert.bindings[columns.indexOf(column)])).toEqual(expected);
  });
});

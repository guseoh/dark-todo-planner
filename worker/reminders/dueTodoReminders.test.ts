import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../types";
import { runDueTodoReminders } from "./incompleteTodoReminder";

const run = async (status: number) => {
  const updates: string[] = [];
  const DB = { prepare: (sql: string) => ({ bind: () => ({
    all: async () => ({ results: [{ id: "r1", todoId: "t1", title: "치과" }] }),
    run: async () => { updates.push(sql); return { meta: { changes: 1 } }; },
  }) }) };
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status })));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const result = await runDueTodoReminders({ DB, DISCORD_WEBHOOK_URL: "https://discord.test/webhook" } as unknown as Bindings);
  return { result, updates: updates.slice(1) }; // the first update claims the reminder
};

describe("due Todo reminders", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it("leaves a rejected reminder pending so the app can list it as passed", async () => {
    expect(await run(404)).toEqual({ result: { sent: 0, failed: 1 }, updates: [] });
  });

  it("marks a delivered reminder as sent", async () => {
    const { result, updates } = await run(204);
    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toContain("status = 'SENT'");
  });

  it("releases the claim when Discord asks to slow down", async () => {
    const { result, updates } = await run(429);
    expect(result.failed).toBe(1);
    expect(updates[0]).toContain("claim_token = NULL");
  });
});

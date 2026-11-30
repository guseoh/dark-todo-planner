import { describe, expect, it, vi } from "vitest";
import { USER_ID } from "../auth";
import {
  buildDiscordReminderPayload,
  buildDailyReport,
  createDiscordSender,
  DiscordDeliveryUnknown,
  isReportDue,
  normalizeReportMinute,
  createD1NotificationStore,
  executeIncompleteTodoReminder,
  getReminderPlannerDate,
  loadReminderTodos,
  selectIncompleteTodoReminderTargets,
  type ReminderTodo,
} from "./incompleteTodoReminder";

const todo = (id: string, overrides: Partial<ReminderTodo> = {}): ReminderTodo => ({
  id,
  title: `Todo ${id}`,
  date: "2026-07-28",
  completed: false,
  archived: false,
  repeat: "NONE",
  ...overrides,
});

const createStore = () => {
  const claims = new Map<string, string>();
  return {
    claim: vi.fn(async (plannerDate: string, provider: "discord" | "discord-test") => {
      const key = `${plannerDate}:${provider}`;
      if (claims.has(key)) return null;
      const id = `claim-${claims.size + 1}`;
      claims.set(key, id);
      return id;
    }),
    markSent: vi.fn(async () => true),
    release: vi.fn(async (claimId: string) => {
      const entry = [...claims.entries()].find(([, id]) => id === claimId);
      if (entry) claims.delete(entry[0]);
    }),
  };
};

type DbCall = {
  sql: string;
  bindings: unknown[];
  operation: "run" | "all";
};

const createD1Mock = (runChanges: number[] = []) => {
  const calls: DbCall[] = [];
  let runIndex = 0;
  const db = {
    prepare(sql: string) {
      return {
        bind(...bindings: unknown[]) {
          return {
            async run() {
              calls.push({ sql, bindings, operation: "run" });
              const changes = runChanges[runIndex] ?? 0;
              runIndex += 1;
              return { meta: { changes } };
            },
            async all() {
              calls.push({ sql, bindings, operation: "all" });
              return { results: [] };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  return { db, calls };
};

describe("reminder planner date", () => {
  it("uses the Korean planner day boundary at 3 AM", () => {
    expect(getReminderPlannerDate(new Date("2026-07-27T17:59:00Z"))).toBe("2026-07-27");
    expect(getReminderPlannerDate(new Date("2026-07-27T18:01:00Z"))).toBe("2026-07-28");
  });
});

describe("incomplete Todo reminder targets", () => {
  it("includes only today non-repeating Todos", () => {
    const targets = selectIncompleteTodoReminderTargets(
      [
        todo("overdue", { date: "2026-07-27" }),
        todo("today"),
      ],
      "2026-07-28",
    );

    expect(targets.map(({ id }) => id)).toEqual(["today"]);
  });

  it("excludes completed, archived, and future Todos", () => {
    const targets = selectIncompleteTodoReminderTargets(
      [
        todo("completed", { completed: true }),
        todo("archived", { archived: true }),
        todo("future", { date: "2026-07-29" }),
      ],
      "2026-07-28",
    );

    expect(targets).toEqual([]);
  });

  it("includes repeating Todos only when they occur on planner today", () => {
    const targets = selectIncompleteTodoReminderTargets(
      [
        todo("weekly-today", { date: "2026-07-21", repeat: "WEEKLY" }),
        todo("weekly-other-day", { date: "2026-07-20", repeat: "WEEKLY" }),
        todo("weekday", { date: "2026-07-01", repeat: "WEEKDAY" }),
        todo("weekend", { date: "2026-07-01", repeat: "WEEKEND" }),
      ],
      "2026-07-28",
    );

    expect(targets.map(({ id }) => id)).toEqual(["weekly-today", "weekday"]);
  });
});

describe("Discord reminder payload", () => {
  it("shows at most five titles and summarizes the rest", () => {
    const payload = buildDiscordReminderPayload(
      Array.from({ length: 7 }, (_, index) => todo(String(index + 1))),
      "2026-07-28",
    );

    expect(payload.content).toContain("오늘 미완료 Todo 알림");
    expect(payload.content.match(/^• Todo/gm)).toHaveLength(5);
    expect(payload.content).toContain("• 외 2개");
  });

  it("sanitizes mentions and disables allowed mentions", () => {
    const payload = buildDiscordReminderPayload(
      [todo("mention", { title: "@everyone <@123456> 확인" })],
      "2026-07-28",
    );

    expect(payload.content).not.toContain("@everyone");
    expect(payload.content).not.toContain("<@123456>");
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });
});

describe("D1 reminder storage", () => {
  it("cleans only older pending claims and preserves the current planner date claim", async () => {
    const { db, calls } = createD1Mock([0, 1]);
    const store = createD1NotificationStore(db);

    const claimId = await store.claim("2026-07-28", "discord", new Date("2026-07-28T12:00:00Z"));

    expect(claimId).not.toBeNull();
    expect(calls[0].sql).toContain("planner_date < ?");
    expect(calls[0].sql).not.toContain("updated_at <");
    expect(calls[0].bindings).toEqual(["2026-07-28", "discord"]);
  });

  it("loads reminder Todos only for the single user and binds the planner date second", async () => {
    const { db, calls } = createD1Mock();

    await loadReminderTodos(db, "2026-07-28");

    expect(calls[0].operation).toBe("all");
    expect(calls[0].sql).toContain("user_id = ?");
    expect(calls[0].bindings).toEqual([USER_ID, "2026-07-28"]);
  });
});

describe("reminder execution", () => {
  it("does not claim or send when there are no incomplete Todos", async () => {
    const store = createStore();
    const send = vi.fn(async () => undefined);

    const result = await executeIncompleteTodoReminder({
      webhookUrl: "configured",
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [],
      store,
      send,
    });

    expect(result).toEqual({ status: "no-todos", count: 0 });
    expect(store.claim).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("skips safely when the webhook Secret is missing", async () => {
    const loadTodos = vi.fn(async () => [todo("one")]);
    const logInfo = vi.fn();

    const result = await executeIncompleteTodoReminder({
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos,
      store: createStore(),
      send: vi.fn(),
      logInfo,
    });

    expect(result).toEqual({ status: "missing-secret", count: 0 });
    expect(loadTodos).not.toHaveBeenCalled();
    expect(logInfo).toHaveBeenCalledWith(expect.not.stringContaining("https://"));
  });

  it("sends only once for the same planner date and provider", async () => {
    const store = createStore();
    const send = vi.fn(async () => undefined);
    const input = {
      webhookUrl: "configured",
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("one")],
      store,
      send,
    };

    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "sent", count: 1 });
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "duplicate", count: 1 });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("releases a failed webhook claim so the same day can be retried", async () => {
    const store = createStore();
    const send = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(undefined);
    const input = {
      webhookUrl: "configured",
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("one")],
      store,
      send,
      logError: vi.fn(),
    };

    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "failed", count: 1 });
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "sent", count: 1 });
    expect(store.release).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("keeps the claim when Discord sent successfully but markSent throws", async () => {
    const store = createStore();
    store.markSent.mockRejectedValueOnce(new Error("D1 unavailable"));
    const send = vi.fn(async () => undefined);
    const logError = vi.fn();
    const input = {
      webhookUrl: "configured",
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("one")],
      store,
      send,
      logError,
    };

    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "sent-unconfirmed", count: 1 });
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "duplicate", count: 1 });
    expect(store.release).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
    expect(logError).toHaveBeenCalledWith(expect.not.stringContaining("https://"));
  });

  it("keeps the claim when markSent updates no row", async () => {
    const store = createStore();
    store.markSent.mockResolvedValueOnce(false);

    const result = await executeIncompleteTodoReminder({
      webhookUrl: "configured",
      plannerDate: "2026-07-28",
      now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("one")],
      store,
      send: vi.fn(async () => undefined),
      logError: vi.fn(),
    });

    expect(result).toEqual({ status: "sent-unconfirmed", count: 1 });
    expect(store.release).not.toHaveBeenCalled();
  });
});

describe("daily Discord report", () => {
  it("catches up after the configured slot until the planner day rolls over", () => {
    expect(isReportDue(new Date("2026-07-28T12:00:00Z"))).toBe(true);
    expect(isReportDue(new Date("2026-07-28T12:05:00Z"))).toBe(true);
    expect(isReportDue(new Date("2026-07-28T17:59:00Z"))).toBe(true);
    expect(isReportDue(new Date("2026-07-28T18:00:00Z"))).toBe(false);
    expect(isReportDue(new Date("2026-07-28T15:05:00Z"), 5)).toBe(true);
    expect(getReminderPlannerDate(new Date("2026-07-28T15:05:00Z"))).toBe("2026-07-28");
    expect(normalizeReportMinute(1261)).toBe(1260);
    expect(normalizeReportMinute(0)).toBe(0);
  });
  it("separates today's scheduled progress from additional reminder targets and respects auto archive", () => {
    const rows = [
      todo("completed", { completed: true, archived: true, categoryName: "개발", projectName: "Tern" }),
      todo("pending", { title: "@everyone **제목**", categoryName: "개발", projectName: "Tern" }),
      todo("inbox", { planningState: "INBOX" }),
      todo("past", { date: "2026-07-27", dueDate: "2026-07-27" }),
      todo("archived", { archived: true }),
    ];
    const settings = { reminderTodayEnabled: true, reminderOverdueEnabled: true, reminderDueSoonEnabled: false, reminderDueSoonDays: 3 };
    const targets = selectIncompleteTodoReminderTargets(rows, "2026-07-28", settings);
    expect(targets.map(row => row.id)).toEqual(["pending", "past"]);
    const payload = buildDailyReport(rows, targets, "2026-07-28", 90, 120);
    const fields = payload.embeds![0].fields;
    expect(fields[0].value).toContain("1/2 완료 · 50%");
    expect(fields[1].value).toContain("1시간 30분 / 목표 2시간 0분 · 75%");
    expect(fields[2].name).toContain("2개");
    expect(fields[3].value).toContain("Tern · 1/2");
    expect(fields[4].value).toContain("개발 · 1/2");
    expect(JSON.stringify(payload)).not.toContain("@everyone");
    expect(payload.allowed_mentions).toEqual({ parse: [] });
  });
  it("bounds field sizes, reports no scheduled work without inventing a completion rate", () => {
    const rows = Array.from({ length: 20 }, (_, i) => todo(String(i), { title: "⚡".repeat(300), projectName: i + "*".repeat(300), categoryName: i + "@".repeat(300) }));
    const payload = buildDailyReport(rows, rows, "2026-07-28", 0, 0);
    expect(payload.embeds![0].fields.every(field => field.value.length <= 1024)).toBe(true);
    expect(payload.embeds![0].fields[2].value).toContain("외 15개");
    expect(buildDailyReport([], [], "2026-07-28", 0, 0).embeds![0].fields[0].value).toContain("예정 없음");
  });
  it("allows a no-pending report only when enabled and keeps deduplication", async () => {
    const store = createStore();
    const send = vi.fn(async () => undefined);
    const input = {
      webhookUrl: "configured", plannerDate: "2026-07-28", now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("done", { completed: true })], store, send,
      settings: { reminderTodayEnabled: true, reminderOverdueEnabled: false, reminderDueSoonEnabled: false, reminderDueSoonDays: 3, reminderSendEmpty: true },
      buildReport: async (targets: ReminderTodo[], todos: ReminderTodo[]) => buildDailyReport(todos, targets, "2026-07-28", 0, 0),
    };
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "sent", count: 0 });
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "duplicate", count: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await executeIncompleteTodoReminder({ ...input, settings: { ...input.settings, reminderTodayEnabled: false } })).toEqual({ status: "disabled", count: 0 });
  });
  it("separates scheduled and test claims", async () => {
    const store = createStore();
    expect(await store.claim("2026-07-28", "discord-test")).not.toBeNull();
    expect(await store.claim("2026-07-28", "discord")).not.toBeNull();
    expect(await store.claim("2026-07-28", "discord-test")).toBeNull();
  });
});

describe("uncertain Discord delivery", () => {
  it("retains the claim on an ambiguous response, without claiming success", async () => {
    const store = createStore();
    const send = vi.fn(async () => { throw new DiscordDeliveryUnknown(); });
    const input = { webhookUrl: "configured", plannerDate: "2026-07-28", now: new Date("2026-07-28T12:00:00Z"),
      loadTodos: async () => [todo("pending")], store, send, logError: vi.fn() };
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "delivery-unknown", count: 1 });
    expect(await executeIncompleteTodoReminder(input)).toEqual({ status: "duplicate", count: 1 });
    expect(store.release).not.toHaveBeenCalled();
    expect(store.markSent).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("classifies network errors and upstream failures without leaking the webhook", async () => {
    const payload = buildDiscordReminderPayload([todo("pending")], "2026-07-28");
    const send = createDiscordSender("https://example.invalid/private-webhook");
    const spy = vi.spyOn(globalThis, "fetch");
    try {
      spy.mockRejectedValueOnce(new Error("https://example.invalid/private-webhook"));
      await expect(send(payload)).rejects.toBeInstanceOf(DiscordDeliveryUnknown);
      spy.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(send(payload)).rejects.toBeInstanceOf(DiscordDeliveryUnknown);
      spy.mockResolvedValueOnce(new Response(null, { status: 429 }));
      await expect(send(payload)).rejects.toThrow("Discord notification rejected.");
      spy.mockResolvedValueOnce(new Response(null, { status: 204 }));
      await expect(send(payload)).resolves.toBeUndefined();
    } finally { spy.mockRestore(); }
  });
});

import { Hono } from "hono";
import { z } from "zod";
import { buildCalendarIcs, type CalendarTimeBlock, type CalendarTodo } from "../calendarIcs";
import { getReminderPlannerDate } from "../reminders/incompleteTodoReminder";
import type { Bindings, Variables } from "../types";

export const calendarRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 366;
const tokenPattern = /^[0-9a-f]{64}$/;
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const tokenHash = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
const planDateOffset = (key: string, offset: number) => new Date(dateNumber(key) + offset * 86_400_000).toISOString().slice(0, 10);

const dateNumber = (value: string) => {
  if (!DATE_PATTERN.test(value)) return Number.NaN;
  const [year, month, day] = value.split("-").map(Number);
  const date = Date.UTC(year, month - 1, day);
  const parsed = new Date(date);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return Number.NaN;
  return date;
};

async function calendarEntries(db: D1Database, userId: string, from: string, to: string, includeFeedFields = false) {
  const [todoResult, timeBlockResult] = await Promise.all([
    db.prepare(`
      SELECT t.id, t.title, t.memo, t.reference_url AS referenceUrl, t.reference_label AS referenceLabel,
             t.date, t.due_date AS dueDate, t.priority, t.planning_state AS planningState,
             t.updated_at AS updatedAt, p.name AS projectName, category.name AS categoryName
      FROM todos t
      LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
      LEFT JOIN categories category ON category.id = t.category_id AND category.user_id = t.user_id
      WHERE t.user_id = ? AND t.archived = 0 AND t.completed = 0
        AND ((t.planning_state = 'SCHEDULED' AND t.date BETWEEN ? AND ?) OR (? AND t.due_date BETWEEN ? AND ?))
      ORDER BY t.date ASC, t.sort_order ASC, t.created_at ASC
    `).bind(userId, from, to, Number(includeFeedFields), from, to).all<CalendarTodo & { planningState: string }>(),
    db.prepare(`
      SELECT block.id, block.todo_id AS todoId, block.title, block.date,
             block.start_time AS startTime, block.end_time AS endTime, block.updated_at AS updatedAt,
             todo.title AS todoTitle, todo.reference_url AS referenceUrl
      FROM time_blocks block
      LEFT JOIN todos todo ON todo.id = block.todo_id AND todo.user_id = ?
      WHERE block.user_id = ? AND block.date BETWEEN ? AND ?
      ORDER BY block.date ASC, block.start_time ASC, block.created_at ASC
    `).bind(userId, userId, from, to).all<CalendarTimeBlock>(),
  ]);
  return {
    todos: todoResult.results.filter((todo) => todo.planningState === "SCHEDULED" && todo.date >= from && todo.date <= to)
      .map((todo) => includeFeedFields ? todo : { ...todo, priority: undefined }),
    timeBlocks: timeBlockResult.results,
    deadlines: includeFeedFields ? todoResult.results.filter((todo) => todo.dueDate && todo.dueDate >= from && todo.dueDate <= to) : [],
  };
}

calendarRoutes.get("/calendar/export.ics", async (c) => {
  const from = c.req.query("from") || "";
  const to = c.req.query("to") || "";
  const fromMs = dateNumber(from);
  const toMs = dateNumber(to);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    return c.json({ message: "내보낼 시작일과 종료일을 YYYY-MM-DD 형식으로 지정해 주세요." }, 400);
  }
  if (toMs < fromMs) return c.json({ message: "종료일은 시작일보다 빠를 수 없습니다." }, 400);
  const rangeDays = Math.floor((toMs - fromMs) / 86_400_000) + 1;
  if (rangeDays > MAX_RANGE_DAYS) return c.json({ message: "Calendar 내보내기는 최대 366일까지 지원합니다." }, 400);

  const ics = buildCalendarIcs(await calendarEntries(c.env.DB, c.get("userId"), from, to));
  return new Response(ics, {
    status: 200,
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": `attachment; filename="dark-todo-calendar-${from}_${to}.ics"`,
      "cache-control": "no-store",
    },
  });
});

calendarRoutes.get("/calendar/feed", async (c) => {
  const feed = await c.env.DB.prepare("SELECT rotated_at AS rotatedAt, include_time_entries AS includeTimeEntries FROM user_calendar_feeds WHERE user_id = ?")
    .bind(c.get("userId")).first<{ rotatedAt: string; includeTimeEntries: number }>();
  return c.json({ feed: feed ? { ...feed, includeTimeEntries: Boolean(feed.includeTimeEntries) } : null });
});

calendarRoutes.post("/calendar/feed", async (c) => {
  const { includeTimeEntries } = z.object({ includeTimeEntries: z.boolean().default(false) }).parse(await c.req.json());
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const now = new Date().toISOString();
  await c.env.DB.prepare(`INSERT INTO user_calendar_feeds (user_id, token_hash, include_time_entries, created_at, rotated_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash,
    include_time_entries = excluded.include_time_entries, rotated_at = excluded.rotated_at`)
    .bind(c.get("userId"), await tokenHash(token), Number(includeTimeEntries), now, now).run();
  const url = new URL(`/api/calendar/feed/${token}.ics`, c.req.url).href;
  return c.json({ url, feed: { rotatedAt: now, includeTimeEntries } }, 201);
});

calendarRoutes.delete("/calendar/feed", async (c) => {
  await c.env.DB.prepare("DELETE FROM user_calendar_feeds WHERE user_id = ?").bind(c.get("userId")).run();
  return c.json({ ok: true });
});

calendarRoutes.get("/calendar/feed/:filename", async (c) => {
  const filename = c.req.param("filename");
  const token = filename.endsWith(".ics") ? filename.slice(0, -4) : "";
  if (!tokenPattern.test(token)) return c.notFound();
  const feed = await c.env.DB.prepare("SELECT user_id AS userId, include_time_entries AS includeTimeEntries FROM user_calendar_feeds WHERE token_hash = ?")
    .bind(await tokenHash(token)).first<{ userId: string; includeTimeEntries: number }>();
  if (!feed) return c.notFound();
  const today = getReminderPlannerDate(new Date());
  const from = planDateOffset(today, -30);
  const to = planDateOffset(today, 335);
  const [entries, measured] = await Promise.all([
    calendarEntries(c.env.DB, feed.userId, from, to, true),
    feed.includeTimeEntries ? c.env.DB.prepare(`SELECT id, COALESCE(todo_title, '시간 기록') AS title,
      started_at AS startedAt, ended_at AS endedAt FROM focus_sessions
      WHERE user_id = ? AND mode = 'FOCUS' AND planner_date BETWEEN ? AND ? ORDER BY started_at LIMIT 2000`)
      .bind(feed.userId, from, today).all<{ id: string; title: string; startedAt: string; endedAt: string }>() : null,
  ]);
  return new Response(buildCalendarIcs({ ...entries, measuredEntries: measured?.results }), {
    headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" },
  });
});

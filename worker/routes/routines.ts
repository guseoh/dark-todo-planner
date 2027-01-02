import { Hono } from "hono";
import { routinePauseSchema, routineRunSchema, routineTemplateSchema } from "../step4Validation";
import { getReminderPlannerDate } from "../reminders/incompleteTodoReminder";
import { isRoutineDue, nextRoutineDate, parseRoutineDays, parseRoutineSchedule, type RoutineSchedule } from "../routineSchedule";
import type { Bindings, Variables } from "../types";
import { newId, nowIso } from "../utils";

export const routineRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

type RoutineItemRow = {
  routineId: string;
  routineName: string;
  routineDescription: string | null;
  routineCreatedAt: string;
  routineUpdatedAt: string;
  lastRunDate: string | null;
  autoRunDays: string | null;
  repeatKind: string;
  repeatAnchor: string | null;
  repeatMonthDay: number | null;
  paused: number;
  itemId: string | null;
  title: string | null;
  priority: "LOW" | "MEDIUM" | "HIGH" | null;
  projectId: string | null;
  categoryId: string | null;
  sortOrder: number | null;
  estimateMinutes: number | null;
};

const encodedRoutineDays = (value: unknown) => {
  const days = parseRoutineDays(value);
  return days.length ? JSON.stringify(days) : null;
};

const repeatColumns = (input: Parameters<typeof parseRoutineSchedule>[0]) => {
  const { repeatKind, repeatAnchor, repeatMonthDay } = parseRoutineSchedule(input);
  return [repeatKind, repeatAnchor, repeatMonthDay] as const;
};

const listRoutines = async (db: D1Database, userId: string) => {
  const result = await db.prepare(`
    SELECT r.id AS routineId, r.name AS routineName, r.description AS routineDescription,
      r.created_at AS routineCreatedAt, r.updated_at AS routineUpdatedAt, r.auto_run_days AS autoRunDays,
      r.repeat_kind AS repeatKind, r.repeat_anchor AS repeatAnchor, r.repeat_month_day AS repeatMonthDay, r.paused,
      (SELECT MAX(rr.target_date) FROM routine_runs rr WHERE rr.routine_id = r.id) AS lastRunDate,
      i.id AS itemId, i.title, i.priority,
      i.project_id AS projectId, i.category_id AS categoryId, i.sort_order AS sortOrder, i.estimate_minutes AS estimateMinutes
    FROM routine_templates r
    LEFT JOIN routine_template_items i ON i.routine_id = r.id
    WHERE r.user_id = ?
    ORDER BY r.updated_at DESC, i.sort_order ASC, i.created_at ASC
  `).bind(userId).all<RoutineItemRow>();
  const today = getReminderPlannerDate(new Date());
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const map = new Map<string, RoutineSchedule & { id: string; name: string; description: string | null; lastRunDate: string | null; nextRunDate: string | null; createdAt: string; updatedAt: string; items: unknown[] }>();
  for (const row of result.results) {
    const schedule = parseRoutineSchedule(row);
    const routine = map.get(row.routineId) || {
      id: row.routineId,
      name: row.routineName,
      description: row.routineDescription,
      lastRunDate: row.lastRunDate,
      ...schedule,
      nextRunDate: nextRoutineDate(schedule, row.lastRunDate === today ? tomorrow : today),
      createdAt: row.routineCreatedAt,
      updatedAt: row.routineUpdatedAt,
      items: [],
    };
    if (row.itemId && row.title && row.priority) routine.items.push({
      id: row.itemId,
      title: row.title,
      priority: row.priority,
      projectId: row.projectId,
      categoryId: row.categoryId,
      estimateMinutes: row.estimateMinutes,
      order: row.sortOrder ?? routine.items.length,
    });
    map.set(row.routineId, routine);
  }
  return [...map.values()];
};

const findRoutine = (db: D1Database, userId: string, id: string) => db.prepare("SELECT id FROM routine_templates WHERE id = ? AND user_id = ? LIMIT 1").bind(id, userId).first<{ id: string }>();

const normalizedId = (value: string | null | undefined) => value?.trim() || null;

const ensureReferences = async (db: D1Database, userId: string, items: Array<{ projectId?: string | null; categoryId?: string | null }>) => {
  const projectIds = [...new Set(items.map((item) => normalizedId(item.projectId)).filter((value): value is string => Boolean(value)))];
  const categoryIds = [...new Set(items.map((item) => normalizedId(item.categoryId)).filter((value): value is string => Boolean(value)))];
  if (projectIds.length) {
    const placeholders = projectIds.map(() => "?").join(",");
    const found = await db.prepare(`SELECT id FROM projects WHERE user_id = ? AND id IN (${placeholders})`).bind(userId, ...projectIds).all<{ id: string }>();
    if (found.results.length !== projectIds.length) throw new Error("ROUTINE_PROJECT_NOT_FOUND");
  }
  if (categoryIds.length) {
    const placeholders = categoryIds.map(() => "?").join(",");
    const found = await db.prepare(`SELECT id FROM categories WHERE user_id = ? AND id IN (${placeholders})`).bind(userId, ...categoryIds).all<{ id: string }>();
    if (found.results.length !== categoryIds.length) throw new Error("ROUTINE_CATEGORY_NOT_FOUND");
  }
};

routineRoutes.get("/routines", async (c) => c.json({ routines: await listRoutines(c.env.DB, c.get("userId")) }));

routineRoutes.post("/routines", async (c) => {
  const input = routineTemplateSchema.parse(await c.req.json());
  const userId = c.get("userId");
  try { await ensureReferences(c.env.DB, userId, input.items); } catch { return c.json({ message: "루틴 항목의 프로젝트 또는 카테고리를 찾을 수 없습니다." }, 400); }
  const id = newId();
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO routine_templates (id, user_id, name, description, auto_run_days, repeat_kind, repeat_anchor, repeat_month_day, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(id, userId, input.name, input.description?.trim() || null, encodedRoutineDays(input.autoRunDays), ...repeatColumns(input), now, now),
    ...input.items.map((item, index) => c.env.DB.prepare(`
      INSERT INTO routine_template_items (id, routine_id, title, priority, project_id, category_id, sort_order, created_at, updated_at, estimate_minutes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(newId(), id, item.title, item.priority, normalizedId(item.projectId), normalizedId(item.categoryId), index, now, now, item.estimateMinutes ?? null)),
  ]);
  return c.json({ routines: await listRoutines(c.env.DB, userId) }, 201);
});

routineRoutes.put("/routines/:id", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  if (!await findRoutine(c.env.DB, userId, id)) return c.json({ message: "루틴을 찾을 수 없습니다." }, 404);
  const input = routineTemplateSchema.parse(await c.req.json());
  try { await ensureReferences(c.env.DB, userId, input.items); } catch { return c.json({ message: "루틴 항목의 프로젝트 또는 카테고리를 찾을 수 없습니다." }, 400); }
  const now = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE routine_templates SET name = ?, description = ?, auto_run_days = CASE WHEN ? THEN ? ELSE auto_run_days END, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(input.name, input.description?.trim() || null, Number(input.autoRunDays !== undefined), encodedRoutineDays(input.autoRunDays), now, id, userId),
    // Apps released before repeat rules do not send them, so their edits keep the stored rule.
    ...(input.repeatKind ? [c.env.DB.prepare("UPDATE routine_templates SET repeat_kind = ?, repeat_anchor = ?, repeat_month_day = ? WHERE id = ? AND user_id = ?").bind(...repeatColumns(input), id, userId)] : []),
    c.env.DB.prepare("DELETE FROM routine_template_items WHERE routine_id = ?").bind(id),
    ...input.items.map((item, index) => c.env.DB.prepare(`
      INSERT INTO routine_template_items (id, routine_id, title, priority, project_id, category_id, sort_order, created_at, updated_at, estimate_minutes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(newId(), id, item.title, item.priority, normalizedId(item.projectId), normalizedId(item.categoryId), index, now, now, item.estimateMinutes ?? null)),
  ]);
  return c.json({ routines: await listRoutines(c.env.DB, userId) });
});

/** Pausing only stops automatic runs; a paused routine can still be run by hand. */
routineRoutes.put("/routines/:id/paused", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  const { paused } = routinePauseSchema.parse(await c.req.json());
  const result = await c.env.DB.prepare("UPDATE routine_templates SET paused = ? WHERE id = ? AND user_id = ?").bind(Number(paused), id, userId).run();
  if (result.meta.changes !== 1) return c.json({ message: "루틴을 찾을 수 없습니다." }, 404);
  return c.json({ routines: await listRoutines(c.env.DB, userId) });
});

routineRoutes.delete("/routines/:id", async (c) => {
  const id = c.req.param("id");
  const userId = c.get("userId");
  if (!await findRoutine(c.env.DB, userId, id)) return c.json({ message: "루틴을 찾을 수 없습니다." }, 404);
  await c.env.DB.prepare("DELETE FROM routine_templates WHERE id = ? AND user_id = ?").bind(id, userId).run();
  return c.json({ ok: true });
});

export async function runRoutine(db: D1Database, userId: string, id: string, targetDate: string) {
  if (!await findRoutine(db, userId, id)) return "missing" as const;
  const existing = await db.prepare("SELECT id FROM routine_runs WHERE routine_id = ? AND target_date = ? LIMIT 1").bind(id, targetDate).first<{ id: string }>();
  if (existing) return "duplicate" as const;
  const items = await db.prepare(`
    SELECT i.title, i.priority, i.project_id AS projectId, i.estimate_minutes AS estimateMinutes,
      COALESCE(i.category_id, c.id) AS categoryId
    FROM routine_template_items i
    LEFT JOIN projects p ON p.id = i.project_id AND p.user_id = ?
    LEFT JOIN categories c ON c.id = p.default_category_id AND c.user_id = p.user_id
    WHERE i.routine_id = ? ORDER BY i.sort_order ASC, i.created_at ASC
  `).bind(userId, id).all<{ title: string; priority: "LOW" | "MEDIUM" | "HIGH"; projectId: string | null; categoryId: string | null; estimateMinutes: number | null }>();
  if (!items.results.length) return "empty" as const;
  const now = nowIso();
  const runId = newId();
  try {
    await db.batch([
      db.prepare("INSERT INTO routine_runs (id, routine_id, target_date, created_at) VALUES (?, ?, ?, ?)").bind(runId, id, targetDate, now),
      ...items.results.map((item) => db.prepare(`
        INSERT INTO todos (
          id, user_id, category_id, project_id, milestone_id, parent_todo_id, title, memo, reference_url, reference_label,
          date, due_date, start_time, end_time, estimate_minutes, planning_state, workflow_status, priority, completed,
          archived, archived_at, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, NULL, ?, NULL, NULL, NULL, ?, 'SCHEDULED', 'TODO', ?, 0, 0, NULL,
          (SELECT COALESCE(MAX(sort_order), -1) + 1 FROM todos WHERE user_id = ?), ?, ?)
      `).bind(newId(), userId, item.categoryId, item.projectId, item.title, targetDate, item.estimateMinutes, item.priority, userId, now, now)),
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (message.includes("UNIQUE") && message.includes("routine_runs")) return "duplicate" as const;
    throw error;
  }
  return { created: true, runId, todoCount: items.results.length, targetDate } as const;
}

export async function runScheduledRoutines(db: D1Database, userId: string, targetDate: string) {
  const scheduled = await db.prepare(`
    SELECT r.id, r.auto_run_days AS autoRunDays, r.repeat_kind AS repeatKind, r.repeat_anchor AS repeatAnchor,
      r.repeat_month_day AS repeatMonthDay, r.paused FROM routine_templates r
    WHERE r.user_id = ? AND r.paused = 0 AND (r.auto_run_days IS NOT NULL OR r.repeat_kind = 'MONTHLY')
      AND EXISTS (SELECT 1 FROM routine_template_items i WHERE i.routine_id = r.id)
      AND NOT EXISTS (SELECT 1 FROM routine_runs rr WHERE rr.routine_id = r.id AND rr.target_date = ?)
    ORDER BY r.id
  `).bind(userId, targetDate).all<Pick<RoutineItemRow, "autoRunDays" | "repeatKind" | "repeatAnchor" | "repeatMonthDay" | "paused"> & { id: string }>();
  for (const routine of scheduled.results.filter((item) => isRoutineDue(parseRoutineSchedule(item), targetDate)).slice(0, 8)) {
    try { await runRoutine(db, userId, routine.id, targetDate); }
    catch { console.error("[routine] Could not create a scheduled routine."); }
  }
}

routineRoutes.post("/routines/:id/run", async (c) => {
  const { targetDate } = routineRunSchema.parse(await c.req.json());
  const result = await runRoutine(c.env.DB, c.get("userId"), c.req.param("id"), targetDate);
  if (result === "missing") return c.json({ message: "루틴을 찾을 수 없습니다." }, 404);
  if (result === "duplicate") return c.json({ message: "이 루틴은 해당 날짜에 이미 생성했습니다." }, 409);
  if (result === "empty") return c.json({ message: "루틴에 생성할 항목이 없습니다." }, 409);
  return c.json(result, 201);
});

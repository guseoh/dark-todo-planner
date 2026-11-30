import { Hono } from "hono";
import { z } from "zod";
import type { Bindings, Variables } from "../types";
import { nowIso } from "../utils";

type AppEnv = { Bindings: Bindings; Variables: Variables };
export const workspacePreferenceRoutes = new Hono<AppEnv>();

const identifier = z.string().min(1).max(128);
const savedView = z.object({
  id: identifier, name: z.string().trim().min(1).max(48),
  filters: z.object({
    query: z.string().max(500), status: z.enum(["ALL", "ACTIVE", "COMPLETED"]),
    workflowStatus: z.enum(["ALL", "TODO", "IN_PROGRESS", "BLOCKED", "DONE"]),
    priority: z.enum(["ALL", "LOW", "MEDIUM", "HIGH"]),
    categoryId: z.string().max(128), projectId: z.string().max(128),
    planningState: z.enum(["ALL", "INBOX", "SCHEDULED", "SOMEDAY", "WAITING"]),
    archived: z.enum(["ACTIVE", "ARCHIVED", "ALL"]), duplicatesOnly: z.boolean(),
    date: z.string().max(10), sort: z.enum(["NEWEST", "OLDEST", "PRIORITY", "DATE_ASC"]),
  }),
});
const template = z.object({
  id: identifier, title: z.string().trim().min(1).max(200), memo: z.string().max(2000),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]), projectId: identifier.optional(), categoryId: identifier.optional(),
});

const collections = [
  { path: "/saved-views", table: "saved_views", column: "query_json", schema: savedView, max: 12 },
  { path: "/task-templates", table: "task_templates", column: "todo_json", schema: template, max: 30 },
] as const;

for (const collection of collections) {
  const { path, table, column, schema, max } = collection;
  const list = async (db: D1Database, userId: string) => {
    const { results } = await db.prepare(`SELECT id, name, ${column} AS value FROM ${table} WHERE user_id = ? ORDER BY updated_at DESC, id`)
      .bind(userId).all<{ id: string; name: string; value: string }>();
    return results.flatMap((row) => {
      try {
        const value: unknown = JSON.parse(row.value);
        const input = column === "query_json" ? { id: row.id, name: row.name, filters: value } : { ...(value as object), id: row.id };
        const parsed = schema.safeParse(input);
        return parsed.success ? [parsed.data] : [];
      } catch { return []; }
    });
  };
  const write = (db: D1Database, userId: string, item: z.infer<typeof savedView> | z.infer<typeof template>, onlyImport: boolean) => {
    const name = "name" in item ? item.name : item.title;
    const serialized = JSON.stringify("filters" in item ? item.filters : item);
    const now = nowIso();
    const conflict = onlyImport ? "ON CONFLICT DO NOTHING"
      : `ON CONFLICT(id) DO UPDATE SET name = excluded.name, ${column} = excluded.${column}, updated_at = excluded.updated_at WHERE ${table}.user_id = excluded.user_id`;
    return db.prepare(`INSERT INTO ${table} (id, user_id, name, ${column}, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM ${table} WHERE user_id = ? AND id = ?)
        OR (SELECT COUNT(*) FROM ${table} WHERE user_id = ?) < ?
      ${conflict}`).bind(item.id, userId, name, serialized, now, now, userId, item.id, userId, max);
  };

  workspacePreferenceRoutes.get(path, async (c) => c.json({ items: await list(c.env.DB, c.get("userId")) }));
  workspacePreferenceRoutes.post(`${path}/import`, async (c) => {
    const { items } = z.object({ items: z.array(schema).max(max) }).parse(await c.req.json());
    const { DB } = c.env;
    const userId = c.get("userId");
    if (items.length) await DB.batch(items.map((item) => write(DB, userId, item, true)));
    return c.json({ items: await list(DB, userId) });
  });
  workspacePreferenceRoutes.put(`${path}/:id`, async (c) => {
    const item = schema.parse(await c.req.json());
    if (item.id !== c.req.param("id")) return c.json({ message: "잘못된 항목 ID입니다." }, 400);
    const userId = c.get("userId");
    try {
      const result = await write(c.env.DB, userId, item, false).run();
      if (result.meta.changes !== 1) return c.json({ message: `최대 ${max}개를 저장할 수 있습니다.` }, 409);
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE")) return c.json({ message: "이미 같은 이름으로 저장된 보기가 있습니다." }, 409);
      throw error;
    }
    return c.json({ items: await list(c.env.DB, userId) });
  });
  workspacePreferenceRoutes.delete(`${path}/:id`, async (c) => {
    await c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).bind(c.req.param("id"), c.get("userId")).run();
    return c.json({ items: await list(c.env.DB, c.get("userId")) });
  });
}

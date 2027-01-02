import { Hono } from "hono";
import { z } from "zod";
import { ExternalCalendarError, fetchCalendar, openUrl, parseCalendarUrl, sealUrl } from "../externalCalendar";
import type { Bindings, Variables } from "../types";
import { newId, nowIso } from "../utils";

export const externalCalendarRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const MAX_CALENDARS = 5;
const inputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  url: z.string().trim().min(1).max(2000),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
});

/** The stored address is never returned, only its host. */
const list = async (db: D1Database, userId: string) => (await db.prepare(
  "SELECT id, name, color, host FROM external_calendars WHERE user_id = ? ORDER BY created_at, id",
).bind(userId).all<{ id: string; name: string; color: string; host: string }>()).results;

externalCalendarRoutes.get("/external-calendars", async (c) => c.json({ calendars: await list(c.env.DB, c.get("userId")) }));

externalCalendarRoutes.post("/external-calendars", async (c) => {
  const input = inputSchema.parse(await c.req.json());
  const userId = c.get("userId");
  if ((await list(c.env.DB, userId)).length >= MAX_CALENDARS) return c.json({ message: `캘린더는 ${MAX_CALENDARS}개까지 등록할 수 있습니다.` }, 400);
  try {
    const url = parseCalendarUrl(input.url);
    await fetchCalendar(url);
    await c.env.DB.prepare("INSERT INTO external_calendars (id, user_id, name, color, host, url_sealed, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(newId(), userId, input.name, input.color, url.hostname, await sealUrl(url.href, c.env.SESSION_SECRET), nowIso()).run();
  } catch (error) {
    if (error instanceof ExternalCalendarError) return c.json({ message: error.message }, 400);
    throw error;
  }
  return c.json({ calendars: await list(c.env.DB, userId) }, 201);
});

externalCalendarRoutes.delete("/external-calendars/:id", async (c) => {
  const userId = c.get("userId");
  await c.env.DB.prepare("DELETE FROM external_calendars WHERE id = ? AND user_id = ?").bind(c.req.param("id"), userId).run();
  return c.json({ calendars: await list(c.env.DB, userId) });
});

/** The client parses the calendar: recurring events would use up the Worker's CPU limit. Nothing is stored. */
externalCalendarRoutes.get("/external-calendars/:id/ics", async (c) => {
  const row = await c.env.DB.prepare("SELECT url_sealed AS sealed FROM external_calendars WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), c.get("userId")).first<{ sealed: string }>();
  if (!row) return c.json({ message: "캘린더를 찾을 수 없습니다." }, 404);
  try {
    return c.json({ ics: await fetchCalendar(parseCalendarUrl(await openUrl(row.sealed, c.env.SESSION_SECRET))) });
  } catch (error) {
    if (error instanceof ExternalCalendarError) return c.json({ message: error.message }, 502);
    throw error;
  }
});

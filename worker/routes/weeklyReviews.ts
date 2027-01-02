import { Hono } from "hono";
import { z } from "zod";
import type { Bindings, Variables } from "../types";
import { newId, nowIso, optional } from "../utils";

export const weeklyReviewRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const note = z.string().max(4000);
const inputSchema = z.object({ wins: note, blockers: note, nextFocus: note });
const weekSchema = z.iso.date().refine((date) => new Date(`${date}T00:00:00Z`).getUTCDay() === 1, { message: "주 시작일은 월요일이어야 합니다." });

const readReview = (db: D1Database, userId: string, week: string) => db.prepare(`
  SELECT week_start_date AS weekStartDate, COALESCE(wins, '') AS wins, COALESCE(blockers, '') AS blockers,
    COALESCE(next_focus, '') AS nextFocus, updated_at AS updatedAt
  FROM weekly_reviews WHERE user_id = ? AND week_start_date = ?
`).bind(userId, week).first();

weeklyReviewRoutes.get("/weekly-reviews/:week", async (c) => {
  const week = weekSchema.parse(c.req.param("week"));
  return c.json({ weeklyReview: await readReview(c.env.DB, c.get("userId"), week) });
});

/** `lessons` from older reviews is left untouched because this screen does not show it. */
weeklyReviewRoutes.put("/weekly-reviews/:week", async (c) => {
  const week = weekSchema.parse(c.req.param("week"));
  const input = inputSchema.parse(await c.req.json());
  const userId = c.get("userId");
  const now = nowIso();
  await c.env.DB.prepare(`
    INSERT INTO weekly_reviews (id, user_id, week_start_date, wins, blockers, next_focus, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, week_start_date) DO UPDATE SET wins = excluded.wins, blockers = excluded.blockers, next_focus = excluded.next_focus, updated_at = excluded.updated_at
  `).bind(newId(), userId, week, optional(input.wins), optional(input.blockers), optional(input.nextFocus), now, now).run();
  return c.json({ weeklyReview: await readReview(c.env.DB, userId, week) });
});

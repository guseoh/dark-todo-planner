import { and, eq } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { categories, projects } from "./db/schema";

/** Only new Todos inherit; explicit category IDs always win. Never rewrite existing Todos. */
export async function inheritProjectCategory(db: DrizzleD1Database, userId: string, input: { projectId?: string | null; categoryId?: string | null }) {
  if (input.categoryId || !input.projectId) return input.categoryId || null;
  const [row] = await db.select({ id: categories.id }).from(projects)
    .innerJoin(categories, and(eq(categories.id, projects.defaultCategoryId), eq(categories.userId, userId)))
    .where(and(eq(projects.id, input.projectId), eq(projects.userId, userId))).limit(1);
  return row?.id ?? null;
}

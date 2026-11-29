import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { users } from "./schema";

export const plannerSettings = sqliteTable("planner_settings", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }).unique(),
  carryOverEnabled: integer("carry_over_enabled", { mode: "boolean" }).notNull().default(false),
  autoArchiveCompleted: integer("auto_archive_completed", { mode: "boolean" }).notNull().default(false),
  reminderTodayEnabled: integer("reminder_today_enabled", { mode: "boolean" }).notNull().default(true),
  reminderOverdueEnabled: integer("reminder_overdue_enabled", { mode: "boolean" }).notNull().default(false),
  reminderDueSoonEnabled: integer("reminder_due_soon_enabled", { mode: "boolean" }).notNull().default(false),
  reminderDueSoonDays: integer("reminder_due_soon_days").notNull().default(3),
  reminderSendMinute: integer("reminder_send_minute").notNull().default(1260),
  reminderSendEmpty: integer("reminder_send_empty", { mode: "boolean" }).notNull().default(false),
  /** Daily time-tracking goal in minutes; 0 means no goal. */
  dailyGoalMinutes: integer("daily_goal_minutes").notNull().default(0),
  /** Kanban WIP limits as JSON: { [projectId]: { [workflowStatus]: limit } }. */
  wipLimitsJson: text("wip_limits_json").notNull().default("{}"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

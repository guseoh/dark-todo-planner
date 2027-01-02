ALTER TABLE routine_templates ADD COLUMN repeat_kind TEXT NOT NULL DEFAULT 'WEEKLY';
--> statement-breakpoint
ALTER TABLE routine_templates ADD COLUMN repeat_anchor TEXT;
--> statement-breakpoint
ALTER TABLE routine_templates ADD COLUMN repeat_month_day INTEGER;
--> statement-breakpoint
ALTER TABLE routine_templates ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;

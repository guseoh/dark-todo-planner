import { z } from "zod";
import { REPEAT_KINDS } from "./routineSchedule";

const optionalId = z.union([z.string().trim().min(1).max(120), z.literal(""), z.null()]).optional();

export const routineItemSchema = z.object({
  title: z.string().trim().min(1).max(240),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"),
  projectId: optionalId,
  categoryId: optionalId,
  estimateMinutes: z.number().int().min(1).max(1440).nullable().optional(),
});

export const routineTemplateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).nullable().optional(),
  items: z.array(routineItemSchema).min(1).max(30),
  autoRunDays: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
  repeatKind: z.enum(REPEAT_KINDS).optional(),
  repeatAnchor: z.iso.date().nullable().optional(),
  repeatMonthDay: z.number().int().min(1).max(31).nullable().optional(),
}).refine((value) => value.repeatKind !== "BIWEEKLY" || value.repeatAnchor, { path: ["repeatAnchor"], message: "격주 루틴의 시작 주가 필요합니다." })
  .refine((value) => value.repeatKind !== "MONTHLY" || value.repeatMonthDay, { path: ["repeatMonthDay"], message: "매월 실행할 날짜가 필요합니다." });

export const routinePauseSchema = z.object({ paused: z.boolean() });

export const routineRunSchema = z.object({
  targetDate: z.iso.date(),
});

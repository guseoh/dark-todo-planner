import { z } from "zod";

export const tagsSchema = z.array(z.string()).optional().default([]).transform((values) => Array.from(new Set(values.map((value) => value.trim().replace(/^#/, "")).filter(Boolean))));
const optionalHttpUrl = z.string().trim().max(2048).url().refine((value) => {
  try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; }
}, "http 또는 https 링크만 사용할 수 있습니다.").nullable().optional();

export const todoInputSchema = z.object({
  categoryId: z.string().nullable().optional(), projectId: z.string().nullable().optional(), milestoneId: z.string().nullable().optional(), parentTodoId: z.string().nullable().optional(),
  title: z.string().trim().min(1), memo: z.string().optional().nullable(),
  blockReason: z.string().trim().max(1000).optional().nullable(), unblockCondition: z.string().trim().max(1000).optional().nullable(),
  date: z.string().min(1), dueDate: z.string().optional().nullable(),
  startTime: z.string().optional().nullable(), endTime: z.string().optional().nullable(),
  /** Omitted = keep the stored value on update (older app versions do not send it); null = clear. */
  estimateMinutes: z.number().int().min(1).max(1440).nullable().optional(),
  referenceUrl: optionalHttpUrl, referenceLabel: z.string().trim().max(80).optional().nullable(),
  planningState: z.enum(["INBOX", "SCHEDULED", "SOMEDAY", "WAITING"]).default("SCHEDULED"), workflowStatus: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]).default("TODO"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).default("MEDIUM"), completed: z.boolean().optional(),
  archived: z.boolean().optional(), order: z.number().int().optional(),
});
export const bulkTodoUpdateSchema = z.object({
  ids: z.array(z.string()).max(4000),
  action: z.discriminatedUnion("type", [
    z.object({ type: z.literal("PROJECT"), value: z.string().nullable() }),
    z.object({ type: z.literal("DATE"), value: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
    z.object({ type: z.literal("WORKFLOW_STATUS"), value: z.enum(["TODO", "IN_PROGRESS", "BLOCKED", "DONE"]) }),
    z.object({ type: z.literal("PRIORITY"), value: z.enum(["LOW", "MEDIUM", "HIGH"]) }),
  ]),
});
export const categoryInputSchema = z.object({ name: z.string().trim().min(1), description: z.string().optional().nullable(), color: z.string().optional().nullable(), icon: z.string().optional().nullable(), order: z.number().int().optional() });
export const projectInputSchema = z.object({
  defaultCategoryId: z.string().min(1).nullable().optional(),
  name: z.string().trim().min(1), description: z.string().optional().nullable(), status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "DONE"]).default("ACTIVE"),
  color: z.string().optional().nullable(), icon: z.string().optional().nullable(), startDate: z.string().optional().nullable(), targetDate: z.string().optional().nullable(), archived: z.boolean().optional(), order: z.number().int().optional(),
});
export const milestoneInputSchema = z.object({
  projectId: z.string().min(1), title: z.string().trim().min(1), description: z.string().optional().nullable(), targetDate: z.string().optional().nullable(),
  status: z.enum(["TODO", "IN_PROGRESS", "DONE"]).default("TODO"), order: z.number().int().optional(),
});
export const projectDecisionInputSchema = z.object({
  projectId: z.string().min(1), title: z.string().trim().min(1).max(120), decision: z.string().trim().min(1).max(5000),
  rationale: z.string().trim().max(5000).optional().nullable(), decidedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
export const reflectionInputSchema = z.object({ date: z.string().min(1), type: z.enum(["DAILY", "WEEKLY", "MONTHLY"]), content: z.string().optional().nullable(), sections: z.array(z.object({ id: z.string(), title: z.string(), content: z.string().default(""), order: z.number().int() })).default([]) });
export const goalInputSchema = z.object({ title: z.string().trim().min(1), description: z.string().optional().nullable(), type: z.enum(["DAILY", "WEEKLY", "MONTHLY"]).default("DAILY"), targetDate: z.string().optional().nullable(), weekStartDate: z.string().optional().nullable(), weekEndDate: z.string().optional().nullable(), month: z.string().optional().nullable(), dueDate: z.string().optional().nullable(), progress: z.coerce.number().int().min(0).max(100).default(0), completed: z.boolean().optional() });
export const memoInputSchema = z.object({ icon: z.string().optional().nullable(), title: z.string().optional().nullable(), content: z.string().trim().min(1), color: z.string().optional().nullable(), pinned: z.boolean().optional() });
export const memoLinksInputSchema = z.object({ todoIds: z.array(z.string()).max(40).default([]), projectIds: z.array(z.string()).max(40).default([]) });
export const topicInputSchema = z.object({ title: z.string().trim().min(1), memo: z.string().optional().nullable(), status: z.enum(["IDEA", "WRITING", "DONE"]).default("IDEA"), tags: tagsSchema, icon: z.string().optional().nullable() });
export const topicLinkInputSchema = z.object({ title: z.string().optional().nullable(), url: z.string().url(), description: z.string().optional().nullable() });
export const musicLinkInputSchema = z.object({ title: z.string().trim().min(1), url: z.string().url(), provider: z.enum(["YOUTUBE", "YOUTUBE_MUSIC", "MELON", "SPOTIFY", "ETC"]).optional().default("ETC"), memo: z.string().optional().nullable() });

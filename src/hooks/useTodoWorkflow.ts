import { useEffect, useState } from "react";
import { api } from "../lib/api/client";
import type { Reminder } from "../lib/todoReminder";

export type RelatedTodo = { id: string; title: string; completed: number | boolean; workflowStatus: string };
export type Activity = { id: string; action: "CREATED" | "UPDATED"; createdAt: string; changes: { before?: Record<string, unknown>; after?: Record<string, unknown> } };
export type Workflow = { blockers: RelatedTodo[]; dependents: RelatedTodo[]; activity: Activity[]; reminder: Reminder | null; reminderDeliveryConfigured: boolean };

/** Reminder, dependencies and history of the Todo being edited, loaded once for the whole dialog. */
export function useTodoWorkflow(todoId?: string) {
  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    setWorkflow(null);
    setLoadError("");
    if (!todoId) return undefined;
    let active = true;
    api<Workflow>(`/api/todos/${todoId}/workflow`)
      .then((next) => { if (active) setWorkflow(next); })
      .catch((cause: unknown) => { if (active) setLoadError(cause instanceof Error ? cause.message : "작업 정보를 불러오지 못했습니다."); });
    return () => { active = false; };
  }, [todoId]);

  const reload = async () => { if (todoId) setWorkflow(await api<Workflow>(`/api/todos/${todoId}/workflow`)); };
  const setReminder = (reminder: Reminder | null) => setWorkflow((current) => current && { ...current, reminder });
  return { workflow, loadError, reload, setReminder };
}

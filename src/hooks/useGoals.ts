import { useCallback, useMemo, useState } from "react";
import type { Goal } from "../types/goal";
import { api, apiAllPages, jsonBody } from "../lib/api/client";

const getMessage = (error: unknown) => (error instanceof Error ? error.message : "목표 요청 처리 중 오류가 발생했습니다.");
const clampProgress = (value?: number) => Math.min(100, Math.max(0, Math.round(value || 0)));

const normalizeGoalInput = (input: Partial<Goal> & { title: string }) => ({
  ...input,
  progress: clampProgress(input.progress),
});

// The first load, the deferred load and the Today rail all ask for goals at about the same time.
let goalsInFlight: Promise<Goal[]> | null = null;
export const clearGoalsCache = () => { goalsInFlight = null; };
const fetchGoals = () => {
  if (!goalsInFlight) {
    const pending = apiAllPages<Goal>("/api/goals", "goals").finally(() => { if (goalsInFlight === pending) goalsInFlight = null; });
    goalsInFlight = pending;
  }
  return goalsInFlight;
};

export function useGoals() {
  const [goals, setGoals] = useState<Goal[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const loadGoals = useCallback(async () => {
    setLoading(true);
    try {
      const goals = await fetchGoals();
      setGoals(goals);
      setError("");
      return goals;
    } catch (err) {
      setError(getMessage(err));
      throw err;
    } finally {
      setLoading(false);
    }
  }, []);

  const addGoal = useCallback(async (input: Partial<Goal> & { title: string }) => {
    setSaving(true);
    try {
      const result = await api<{ goal: Goal }>("/api/goals", { method: "POST", ...jsonBody(normalizeGoalInput(input)) });
      setGoals((current) => [result.goal, ...current]);
      setError("");
      return result.goal;
    } catch (err) {
      setError(getMessage(err));
      return undefined;
    } finally {
      setSaving(false);
    }
  }, []);

  const updateGoal = useCallback(async (id: string, input: Partial<Goal>) => {
    const existing = goals.find((goal) => goal.id === id);
    if (!existing) return undefined;
    setSaving(true);
    try {
      const result = await api<{ goal: Goal }>(`/api/goals/${id}`, {
        method: "PUT",
        ...jsonBody(normalizeGoalInput({ ...existing, ...input })),
      });
      setGoals((current) => current.map((goal) => (goal.id === id ? result.goal : goal)));
      setError("");
      return result.goal;
    } catch (err) {
      setError(getMessage(err));
      return undefined;
    } finally {
      setSaving(false);
    }
  }, [goals]);

  const toggleGoal = useCallback(async (id: string) => {
    try {
      const result = await api<{ goal: Goal }>(`/api/goals/${id}/toggle`, { method: "PATCH" });
      setGoals((current) => current.map((goal) => (goal.id === id ? result.goal : goal)));
      setError("");
      return true;
    } catch (err) {
      setError(getMessage(err));
      return false;
    }
  }, []);

  const deleteGoal = useCallback(async (id: string) => {
    try {
      await api(`/api/goals/${id}`, { method: "DELETE" });
      setGoals((current) => current.filter((goal) => goal.id !== id));
      setError("");
      return true;
    } catch (err) {
      setError(getMessage(err));
      return false;
    }
  }, []);

  const nearestGoal = useMemo(
    () => [...goals].filter((goal) => !goal.completed).sort((a, b) => (a.dueDate || a.targetDate || "").localeCompare(b.dueDate || b.targetDate || ""))[0],
    [goals],
  );

  return {
    goals,
    nearestGoal,
    loading,
    saving,
    error,
    loadGoals,
    addGoal,
    updateGoal,
    toggleGoal,
    deleteGoal,
  };
}

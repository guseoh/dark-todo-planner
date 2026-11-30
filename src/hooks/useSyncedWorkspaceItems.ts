import { useCallback, useEffect, useRef, useState } from "react";
import { api, jsonBody } from "../lib/api/client";

export function useSyncedWorkspaceItems<T extends { id: string }>(path: string, legacyKey: string, readLegacy: () => T[], enabled = true) {
  const migrationKey = `${legacyKey}:synced`;
  const migrated = useCallback(() => {
    try { return localStorage.getItem(migrationKey) === "1"; } catch { return false; }
  }, [migrationKey]);
  const reader = useRef(readLegacy);
  reader.current = readLegacy;
  const [items, setItems] = useState(() => migrated() ? [] : readLegacy());
  const [error, setError] = useState("");
  const revision = useRef(0);
  const mutation = useRef(false);
  const refresh = useCallback(async () => {
    if (mutation.current) return;
    const current = ++revision.current;
    try {
      const legacy = migrated() ? [] : reader.current();
      const result = legacy.length
        ? await api<{ items: T[] }>(`${path}/import`, { method: "POST", ...jsonBody({ items: legacy }) })
        : await api<{ items: T[] }>(path);
      if (current !== revision.current) return;
      try { localStorage.setItem(migrationKey, "1"); } catch { /* Repeated imports are idempotent. */ }
      setItems(result.items);
      setError("");
    } catch (cause) {
      if (current === revision.current) setError(cause instanceof Error ? cause.message : "서버에서 저장 목록을 불러오지 못했습니다.");
    }
  }, [migrated, migrationKey, path]);
  useEffect(() => { if (enabled) void refresh(); }, [enabled, refresh]);
  const change = async (method: "PUT" | "DELETE", id: string, body?: T) => {
    if (mutation.current) return false;
    mutation.current = true;
    revision.current++;
    try {
      const result = await api<{ items: T[] }>(`${path}/${encodeURIComponent(id)}`, { method, ...(body ? jsonBody(body) : {}) });
      setItems(result.items);
      setError("");
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "서버에 변경을 저장하지 못했습니다.");
      return false;
    } finally { mutation.current = false; }
  };
  return { items, error, refresh, change };
}

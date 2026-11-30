import { invoke } from "@tauri-apps/api/core";
import { useSyncExternalStore } from "react";
import { beginMaintenance, flushPendingDeletes } from "./desktopSafety";
import { listTodoMutations } from "./offlineTodoQueue";

export type UpdateState = {
  installedVersion: string;
  availableVersion: string | null;
  releaseNotes?: string | null;
  publishedAt?: string | null;
};
export type UpdateProgress = { downloaded: number; total: number | null };
type UpdateSnapshot = { state: UpdateState | null; checking: boolean; installing: boolean; progress: UpdateProgress | null };
type Command = (args: { checkNow: boolean; install: boolean; expectedVersion: string | null }) => Promise<UpdateState>;

// Both React entry points use the same coordinator. Native Rust independently
// enforces exclusive access and the approved version even if IPC is called directly.
export function createDesktopUpdater(command: Command, pending: () => Promise<unknown[]>, prepare: () => (() => void) | Promise<() => void> = () => () => {}) {
  let checking: Promise<UpdateState> | null = null;
  let installing: Promise<UpdateState> | null = null;
  let snapshot: UpdateSnapshot = { state: null, checking: false, installing: false, progress: null };
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<UpdateSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  };
  return {
    snapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    showProgress(progress: UpdateProgress) {
      if (snapshot.installing) publish({ progress });
    },
    async version() {
      const result = await command({ checkNow: false, install: false, expectedVersion: null });
      if (!snapshot.state) publish({ state: result });
      return result;
    },
    check(): Promise<UpdateState> {
      if (installing) return Promise.reject(new Error("업데이트 설치가 진행 중입니다."));
      if (checking) return checking;
      publish({ checking: true });
      checking = Promise.resolve().then(() => command({ checkNow: true, install: false, expectedVersion: null }))
        .then((state) => { publish({ state }); return state; })
        .finally(() => { checking = null; publish({ checking: false }); });
      return checking;
    },
    install(expectedVersion: string): Promise<UpdateState> {
      if (!expectedVersion) return Promise.reject(new Error("업데이트 버전을 먼저 확인해 주세요."));
      if (checking || installing) return Promise.reject(new Error("다른 업데이트 작업이 진행 중입니다."));
      publish({ installing: true, progress: null });
      installing = Promise.resolve().then(async () => {
        // Fail closed on a storage read error. Never delete or flush pending work
        // as a side effect of updating. Other editor drafts still need user review.
        const release = await prepare();
        try {
        let mutations: unknown[];
        try { mutations = await pending(); }
        catch { throw new Error("오프라인 저장소를 확인하지 못했습니다. 저장 상태를 확인한 후 다시 시도해 주세요."); }
        if (mutations.length) throw new Error("동기화되지 않은 Todo 변경이 있습니다. 먼저 동기화를 완료해 주세요.");
        const result = await command({ checkNow: true, install: true, expectedVersion });
        publish({ state: { ...result, availableVersion: null } });
        return result;
        } finally { release(); }
      }).finally(() => { installing = null; publish({ installing: false, progress: null }); });
      return installing;
    },
  };
}

export const desktopUpdater = createDesktopUpdater(
  (args) => invoke<UpdateState>("desktop_update", args),
  async () => {
    if (typeof indexedDB === "undefined") throw new Error("IndexedDB unavailable");
    return listTodoMutations();
  },
  async () => {
    await flushPendingDeletes();
    return beginMaintenance();
  },
);

export function useDesktopUpdateSnapshot() {
  return useSyncExternalStore(desktopUpdater.subscribe, desktopUpdater.snapshot, desktopUpdater.snapshot);
}

export const updateErrorMessage = (cause: unknown, fallback: string) =>
  cause instanceof Error ? cause.message : typeof cause === "string" ? cause : fallback;

import { FormEvent, ReactNode, useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CalendarCheck2 } from "lucide-react";
import { api, ApiError, jsonBody } from "../../lib/api/client";
import { clearBootstrap, discardSnapshot, startBootstrap } from "../../lib/api/bootstrap";
import { indexedDbSnapshotStore, type Snapshot } from "../../lib/api/snapshot";
import { OfflinePlannerView } from "./OfflinePlannerView";
import { clearGoalsCache } from "../../hooks/useGoals";
import { clearGithubActivityCache } from "../../hooks/useGithubActivity";

type Session = { authenticated: boolean; username?: string };
const OFFLINE_MAX_AGE_MS = 24 * 60 * 60_000;
const isDesktop = () => isTauri() && import.meta.env.VITE_TERN_QA !== "1";
const getNativeSessionScope = () => isDesktop()
  ? invoke<string | null>("desktop_session_scope").catch(() => null)
  : Promise.resolve(null);
const isConnectivityFailure = (cause: unknown) => cause === "API 서버 연결에 실패했습니다."
  || (cause instanceof DOMException && cause.name === "TimeoutError");

const clearPlannerSession = () => {
  clearBootstrap();
  clearGoalsCache();
  clearGithubActivityCache();
  return discardSnapshot();
};
export function AuthGate({ children }: { children: (logout: () => Promise<void>) => ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [offlineSnapshot, setOfflineSnapshot] = useState<Snapshot | null>(null);

  useEffect(() => {
    if (!isTauri() || session?.authenticated !== false) return;
    let active = true;
    let stop: (() => void) | undefined;
    void listen("tern-open-quick-add", () => setError("빠른 할 일 추가를 사용하려면 먼저 로그인하세요."))
      .then((unlisten) => { if (active) stop = unlisten; else unlisten(); }).catch(() => {});
    return () => { active = false; stop?.(); };
  }, [session?.authenticated]);

  useEffect(() => {
    let active = true;
    let expired = false;
    const expire = () => {
      expired = true;
      void clearPlannerSession();
      setOfflineSnapshot(null);
      setSessionError(false);
      setSession({ authenticated: false });
    };
    window.addEventListener("auth:unauthorized", expire);
    // Prefetch local data without mounting the planner until the session is verified.
    const cachedSnapshot = indexedDbSnapshotStore.read();
    setSessionError(false);
    api<Session>("/api/auth/session", { signal: AbortSignal.timeout(8000) }).then(async (next) => {
      if (!active || expired) return;
      if (!next.authenticated) {
        await clearPlannerSession();
      } else {
        const sessionScope = await getNativeSessionScope();
        if (!active || expired) return;
        void startBootstrap(undefined, undefined, undefined, { sessionScope: sessionScope ?? undefined, cachedSnapshot });
      }
      if (active && !expired) { setOfflineSnapshot(null); setSession(next); }
    }).catch(async (cause) => {
      if (!active || expired) return;
      if (cause instanceof ApiError && cause.status === 401) {
        await clearPlannerSession();
        if (active && !expired) { setOfflineSnapshot(null); setSession({ authenticated: false }); }
      } else {
        const [snapshot, scope] = isDesktop() && isConnectivityFailure(cause)
          ? await Promise.all([cachedSnapshot, getNativeSessionScope()]) : [null, null];
        if (!active || expired) return;
        const age = snapshot ? Date.now() - snapshot.savedAt : Infinity;
        if (snapshot && scope && snapshot.sessionScope === scope && age >= 0 && age < OFFLINE_MAX_AGE_MS) {
          setOfflineSnapshot(snapshot);
        } else {
          setOfflineSnapshot(null);
          setSessionError(true);
        }
      }
    });
    return () => { active = false; window.removeEventListener("auth:unauthorized", expire); };
  }, [attempt]);

  useEffect(() => {
    if ((!sessionError && !offlineSnapshot) || session) return;
    const retry = () => setAttempt(n => n + 1);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [sessionError, session, offlineSnapshot]);

  useEffect(() => {
    if (!offlineSnapshot) return;
    const expiry = window.setTimeout(() => {
      setOfflineSnapshot(null);
      setSessionError(true);
    }, Math.max(0, offlineSnapshot.savedAt + OFFLINE_MAX_AGE_MS - Date.now()));
    return () => window.clearTimeout(expiry);
  }, [offlineSnapshot]);

  const login = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError("");
    try {
      const next = await api<Session>("/api/auth/login", { method: "POST", ...jsonBody({ username, password }) });
      setPassword("");
      setLogoutError("");
      const sessionScope = await getNativeSessionScope();
      await discardSnapshot();
      void startBootstrap(undefined, undefined, undefined, { sessionScope: sessionScope ?? undefined });
      setSession(next);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "로그인에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  if (!session && offlineSnapshot) return <OfflinePlannerView snapshot={offlineSnapshot} onRetry={() => setAttempt((value) => value + 1)} />;
  const logout = async () => {
    setLogoutError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      await clearPlannerSession();
      setSession({ authenticated: false });
    } catch (cause) {
      const message = cause instanceof ApiError ? cause.message : "서버에 연결하지 못했습니다.";
      setLogoutError(`로그아웃에 실패했습니다. 현재 세션이 아직 유효할 수 있습니다. ${message}`);
    }
  };

  if (!session) return <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-ink-300">{sessionError ? <><p role="alert">서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.</p><button className="btn-secondary" onClick={() => setAttempt((n) => n + 1)}>다시 확인</button></> : "인증 상태 확인 중..."}</div>;
  if (session.authenticated) {
    return <>
      {logoutError ? <div role="alert" aria-live="assertive" className="fixed right-4 top-20 z-50 max-w-md rounded-lg border border-danger/50 bg-ink-950 px-4 py-3 text-sm font-semibold text-danger shadow-2xl">{logoutError}</div> : null}
      {children(logout)}
    </>;
  }
  return <main className="flex min-h-screen items-center justify-center px-4"><form onSubmit={login} className="w-full max-w-sm space-y-6 border-t border-ui-divider bg-transparent px-3 py-8"><div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-[4px] bg-ui-selected text-ui-text"><CalendarCheck2 size={22} /></div><div><h1 className="text-xl font-bold text-ink-100">Tern</h1><p className="text-sm text-ink-400">개인 계정으로 로그인하세요.</p></div></div><label className="block text-sm font-semibold text-ink-200">사용자명<input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} className="field mt-2 min-h-11" required /></label><label className="block text-sm font-semibold text-ink-200">비밀번호<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} className="field mt-2 min-h-11" required /></label>{error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}<button disabled={submitting} className="btn-primary min-h-11 w-full">{submitting ? "로그인 중..." : "로그인"}</button></form></main>;
}

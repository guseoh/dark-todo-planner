import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, GitPullRequest, CircleDot, RefreshCw } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Modal } from "../common/Modal";
import { api, ApiError } from "../../lib/api/client";
import type { Project } from "../../types/project";
import type { Todo, TodoInput } from "../../types/todo";

function GithubLink({ url, label }: { url: string; label?: string }) {
  const [error, setError] = useState("");
  if (!isTauri()) return <a className="btn-secondary text-xs" href={url} target="_blank" rel="noreferrer"><ExternalLink size={14} />{label}</a>;
  return <span className="inline-flex flex-col gap-1"><button type="button" className="btn-secondary text-xs" aria-label={label ?? "GitHub 원본 열기"} onClick={() => { setError(""); void invoke("desktop_open_github", { url }).catch(() => setError("외부 브라우저를 열지 못했습니다.")); }}><ExternalLink size={14} />{label}</button>{error ? <span role="alert" className="text-xs text-danger">{error}</span> : null}</span>;
}
type Kind = "issues" | "pulls";
type Item = { number: number; title: string; url: string; state: "OPEN" | "CLOSED" | "DRAFT" | "MERGED"; author: string; updatedAt: string };
type Result = { items: Item[]; fetchedAt: string; limited: boolean; authenticated?: boolean };
export function githubRepoFromUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "github.com" || url.port || url.username || url.password || url.search || url.hash) return;
    const match = url.pathname.match(/^\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_.-]{1,100})\/?$/);
    if (match && match[2] !== "." && match[2] !== "..") return `${match[1]}/${match[2]}`;
  } catch { /* invalid resource URL */ }
}

export function ProjectGithubPanel({ project, todos, kind, onAdd, onUpdate, onConnect }: {
  project: Project; todos: Todo[]; kind: Kind;
  onAdd: (input: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onUpdate: (id: string, updates: Partial<Omit<Todo, "id" | "createdAt">>) => Promise<Todo | undefined> | Todo | undefined;
  onConnect: () => void;
}) {
  const repos = useMemo(() => [...new Set((project.resources ?? []).flatMap(resource => {
    const repo = githubRepoFromUrl(resource.url); return repo ? [repo] : [];
  }))], [project.resources]);
  const [chosen, setChosen] = useState("");
  const repo = repos.includes(chosen) ? chosen : repos[0];
  const [state, setState] = useState("open");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [detailItem, setDetailItem] = useState<Item | null>(null);
  const [snapshot, setSnapshot] = useState<{ key: string; result: Result } | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadedKey, setLoadedKey] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState<string | undefined>();
  const [retryAfter, setRetryAfter] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const applyingRef = useRef(false);
  const [actionError, setActionError] = useState("");
  const [linkNumber, setLinkNumber] = useState<number | null>(null);
  const [todoId, setTodoId] = useState("");
  const key = `${repo ?? ""}:${kind}:${state}:${page}`;
  const result = snapshot?.key === key ? snapshot.result : null;
  useEffect(() => {
    setSnapshot(previous => previous?.key === key ? previous : null); setLoadedKey(""); setError(""); setErrorCode(undefined); setRetryAfter(undefined);
    setLoading(Boolean(repo));
    setLinkNumber(null); setTodoId(""); setActionError(""); setDetailItem(null);
    if (!repo) return;
    const controller = new AbortController();
    const [owner, name] = repo.split("/");
    void api<Result>(`/api/github/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${kind}?state=${state}&page=${page}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) { setSnapshot({ key, result: data }); setLoadedKey(key); } })
      .catch(cause => {
        if (controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "조회 실패");
        if (cause instanceof ApiError) {
          setErrorCode(cause.code);
          setRetryAfter(cause.retryAfter);
          // Do not keep authenticated data if access may have been revoked.
          if (cause.status === 401 || ["AUTHENTICATION_FAILED", "ACCESS_DENIED", "REPOSITORY_NOT_FOUND"].includes(cause.code ?? "")) {
            setSnapshot(previous => previous?.result.authenticated ? null : previous);
          }
        }
        setLoadedKey(key);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [repo, kind, state, page, refresh, key]);
  const linked = (item: Item) => todos.find(todo => todo.referenceUrl?.toLowerCase() === item.url.toLowerCase());
  const apply = async (item: Item, existing?: string) => {
    if (applyingRef.current || project.archived || linked(item)) return;
    applyingRef.current = true;
    setBusy(true); setActionError("");
    try {
      const reference = { referenceUrl: item.url, referenceLabel: `GitHub #${item.number}` };
      const target = todos.find(todo => todo.id === existing && !todo.referenceUrl && !todo.archived);
      const saved = existing ? (target ? await onUpdate(existing, reference) : undefined)
        : await onAdd({ title: `#${item.number} ${item.title}`.slice(0, 200), projectId: project.id, planningState: "INBOX", ...reference });
      if (!saved) throw new Error("Todo를 연결하지 못했습니다.");
      setLinkNumber(null); setTodoId("");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "Todo 연결 실패"); }
    finally { applyingRef.current = false; setBusy(false); }
  };
  if (!repo) return <section className="space-y-3 py-4"><p className="text-sm text-ui-muted">자료 링크에 GitHub 저장소 주소(https://github.com/owner/repo)를 추가하세요.</p><button type="button" className="btn-secondary" onClick={onConnect}>저장소 연결</button></section>;
  const visible = result ? result.items.filter(item => `${item.title} #${item.number} ${item.author}`.toLowerCase().includes(query.trim().toLowerCase())) : [];
  return <section className="space-y-2 py-3" aria-label={kind === "issues" ? "GitHub Issues" : "GitHub Pull Requests"}>
    <div className="flex flex-wrap items-center gap-2">
      <select className="field w-auto min-h-8 text-xs" aria-label="저장소" value={repo} onChange={event => { setChosen(event.target.value); setPage(1); }}>{repos.map(name => <option key={name}>{name}</option>)}</select>
      <input className="field min-w-32 flex-1 min-h-8 text-xs" aria-label="GitHub 작업 검색" placeholder="제목, 번호, 작성자 검색" value={query} onChange={event => setQuery(event.target.value)} />
      <select className="field min-h-8 w-auto text-xs" aria-label="GitHub 상태" value={state} onChange={event => { setState(event.target.value); setPage(1); }}><option value="open">열림</option><option value="closed">종료</option><option value="all">전체</option></select>
      <button type="button" className="btn-secondary text-xs" disabled={loading} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} />새로고침</button>
    </div>
    <p className="text-xs text-ui-muted">{result?.authenticated ? "인증된 읽기 전용 조회" : "공개 읽기 전용 조회"} · 페이지당 최대 100개 · 현재 페이지 검색{result?.limited ? " · 더 많은 항목이 있습니다" : ""}{result ? ` · 조회 ${new Date(result.fetchedAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}${result.authenticated ? "" : " (최대 90초 캐시)"}` : ""}</p>
    {error && loadedKey === key ? <p role="alert" className="text-xs text-danger">{error}{errorCode ? ` (${errorCode})` : ""}{retryAfter !== undefined ? ` · 다시 시도 가능까지 약 ${retryAfter}초` : ""}</p> : null}
    {loading || loadedKey !== key ? <p role="status" className="text-xs text-ui-muted">{result ? "GitHub 새로고침 중…" : "GitHub 조회 중…"}</p> : null}
    {error && loadedKey === key && result ? <p className="text-xs text-ui-muted">이전 조회 결과입니다. 최신 상태는 확인되지 않았습니다.</p> : null}
    {actionError ? <p role="alert" className="text-xs text-danger">{actionError}</p> : null}
    {visible.map(item => { const todo = linked(item); return <div key={item.number} className="border-t border-ui-divider py-3">
      <div className="flex flex-wrap items-center gap-2">
        {kind === "pulls" ? <GitPullRequest size={16} /> : <CircleDot size={16} />}
        <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{item.title}</p><p className="text-xs text-ui-muted">#{item.number} · {item.state} · {item.author}</p></div>
        {todo ? <span className="text-xs text-ui-muted">연결됨 · {todo.title}</span> : !project.archived ? <>
          <button className="btn-secondary text-xs" type="button" disabled={busy} onClick={() => void apply(item)}>Todo 생성</button>
          <button className="btn-secondary text-xs" type="button" disabled={busy} onClick={() => { setLinkNumber(item.number); setTodoId(""); }}>기존 Todo 연결</button>
        </> : null}
        {kind === "pulls" ? <button type="button" className="btn-secondary text-xs" onClick={() => setDetailItem(item)}>리뷰 · CI</button> : null}
        <GithubLink url={item.url} />
      </div>
      {linkNumber === item.number && !todo ? <div className="mt-2 flex gap-2">
        <select className="field min-w-0 flex-1" aria-label="연결할 Todo" value={todoId} onChange={event => setTodoId(event.target.value)}><option value="">연결할 Todo 선택</option>{todos.filter(todo => !todo.referenceUrl && !todo.archived).map(todo => <option key={todo.id} value={todo.id}>{todo.title}</option>)}</select>
        <button className="btn-secondary" type="button" disabled={!todoId || busy} onClick={() => void apply(item, todoId)}>연결</button>
        <button className="btn-secondary" type="button" onClick={() => setLinkNumber(null)}>취소</button>
      </div> : null}
    </div>; })}
    <div className="flex items-center justify-end gap-2"><button type="button" className="btn-secondary text-xs" disabled={page <= 1} onClick={() => setPage(value => value - 1)}>이전</button><span className="text-xs text-ui-muted">{page} 페이지</span><button type="button" className="btn-secondary text-xs" disabled={loadedKey !== key || !result?.limited || page >= 20} onClick={() => setPage(value => value + 1)}>다음</button></div>
    {detailItem && loadedKey === key && kind === "pulls" ? <PullRequestDetails repo={repo} item={detailItem} onClose={() => setDetailItem(null)} /> : null}
    {loadedKey === key && result && !visible.length ? <p className="py-4 text-xs text-ui-muted">조회된 항목이 없습니다.</p> : null}
  </section>;
}

type PullDetails = {
  reviews: { user: string; state: string }[];
  requestedReviewers: string[];
  checks: { name: string; status: string; conclusion: string | null }[];
  commitStatus: string | null;
  headSha: string;
  mergeable: boolean | null;
  truncated: boolean;
  fetchedAt: string;
};
function PullRequestDetails({ repo, item, onClose }: { repo: string; item: Item; onClose: () => void }) {
  const [data, setData] = useState<PullDetails | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const path = repo.split("/").map(encodeURIComponent).join("/");
    setLoading(true);
    setError("");
    void api<PullDetails>(`/api/github/repositories/${path}/pulls/${item.number}/details${refresh ? "?refresh=1" : ""}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "조회 실패"); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [repo, item.number, refresh]);
  return <Modal title={`PR #${item.number} · 리뷰 및 CI`} description={item.title} onClose={onClose}>
    {error ? <p role="alert" className="text-xs text-danger">{error}</p> : !data ? <p role="status" className="text-sm text-ui-muted">GitHub 상세 조회 중…</p> : <div className="space-y-4">
      <p className="text-xs text-ui-muted">HEAD {data.headSha.slice(0, 7)} · {data.mergeable === null ? "병합 가능 여부 미확인" : data.mergeable ? "충돌 없음" : "병합 가능 여부 확인 필요"} · 브랜치 보호 규칙은 별도 확인</p>
      <section><h3 className="text-sm font-semibold">리뷰</h3><p className="text-xs text-ui-muted">리뷰 요청: {data.requestedReviewers.join(", ") || "없음"}</p>
        {data.reviews.length ? data.reviews.map(review => <div className="flex justify-between border-b border-ui-divider py-2 text-xs" key={review.user}><span>{review.user}</span><span>{review.state}</span></div>) : <p className="py-2 text-xs text-ui-muted">조회된 승인·변경 요청 없음</p>}
      </section>
      <section><h3 className="text-sm font-semibold">CI · 체크</h3><p className="text-xs text-ui-muted">커밋 상태: {data.commitStatus ?? "미확인"}</p>
        {data.checks.length ? data.checks.map((check, index) => <div className="flex justify-between gap-3 border-b border-ui-divider py-2 text-xs" key={index}><span>{check.name}</span><span>{check.conclusion ?? check.status}</span></div>) : <p className="py-2 text-xs text-ui-muted">조회된 체크 없음</p>}
      </section>
      {data.truncated ? <p className="text-xs text-warning">일부 데이터만 조회되었습니다. 전체 판정은 GitHub 원본에서 확인하세요.</p> : null}
      <p className="text-xs text-ui-muted">조회 결과는 병합 승인 여부가 아니며 자동 병합·승인을 수행하지 않습니다.</p>
    </div>}
    <div className="mt-4 flex justify-end gap-2">
      <button type="button" className="btn-secondary text-xs" disabled={loading} onClick={() => setRefresh((value) => value + 1)}>새로고침</button>
      <GithubLink url={item.url} label="GitHub에서 열기" />
    </div>
  </Modal>;
}

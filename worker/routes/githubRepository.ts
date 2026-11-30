import { Hono } from "hono";
import type { Bindings, Variables } from "../types";

export type GithubItem = { number: number; title: string; url: string; state: "OPEN" | "CLOSED" | "DRAFT" | "MERGED"; author: string; updatedAt: string };
const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const repoPattern = /^[A-Za-z0-9_.-]{1,100}$/;
export function githubListUrl(owner: string, repo: string, kind: string, state: string, page = 1): URL | null {
  if (!ownerPattern.test(owner) || !repoPattern.test(repo) || repo === "." || repo === ".."
      || !["issues", "pulls"].includes(kind) || !["open", "closed", "all"].includes(state)) return null;
  if (!Number.isSafeInteger(page) || page < 1 || page > 20) return null;
  const url = new URL(`https://api.github.com/repos/${owner}/${repo}/${kind}`);
  url.searchParams.set("state", state);
  url.searchParams.set("sort", "updated");
  url.searchParams.set("direction", "desc");
  url.searchParams.set("per_page", "100");
  url.searchParams.set("page", String(page));
  return url;
}

export function normalizeGithubItems(value: unknown, owner: string, repo: string, kind: "issues" | "pulls"): GithubItem[] {
  if (!Array.isArray(value)) throw new Error("Invalid GitHub response");
  return value.flatMap((item): GithubItem[] => {
    if (!item || typeof item !== "object" || !Number.isSafeInteger(item.number) || item.number <= 0 || typeof item.title !== "string") return [];
    if (kind === "issues" && item.pull_request) return [];
    const state = item.state === "closed" ? (kind === "pulls" && item.merged_at ? "MERGED" : "CLOSED")
      : item.state === "open" ? (kind === "pulls" && item.draft ? "DRAFT" : "OPEN") : null;
    if (!state) return [];
    return [{ number: item.number, title: item.title.slice(0, 300), state,
      url: `https://github.com/${owner}/${repo}/${kind === "pulls" ? "pull" : "issues"}/${item.number}`,
      author: typeof item.user?.login === "string" ? item.user.login : "",
      updatedAt: typeof item.updated_at === "string" ? item.updated_at : "" }];
  }).slice(0, 100);
}

export function repositoryCredential(env: Pick<Bindings, "GITHUB_REPOSITORY_TOKEN" | "GITHUB_REPOSITORY_ALLOWLIST">, owner: string, repo: string): string | undefined {
  const allowed = (env.GITHUB_REPOSITORY_ALLOWLIST ?? "").split(",").map(item => item.trim().toLowerCase());
  const token = env.GITHUB_REPOSITORY_TOKEN?.trim();
  return token && allowed.includes(`${owner}/${repo}`.toLowerCase()) ? token : undefined;
}
export function githubReadHeaders(url: URL, token?: string): Headers {
  if (url.origin !== "https://api.github.com" || !url.pathname.startsWith("/repos/") || url.username || url.password) throw new Error("Invalid GitHub origin");
  const headers = new Headers({ Accept: "application/vnd.github+json", "User-Agent": "Tern-Repository-Reader", "X-GitHub-Api-Version": "2022-11-28" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}
type GithubFailureCode = "INVALID_REPOSITORY" | "AUTHENTICATION_FAILED" | "ACCESS_DENIED" | "REPOSITORY_NOT_FOUND" | "RATE_LIMITED" | "TIMEOUT" | "NETWORK_ERROR" | "UPSTREAM_ERROR";

class GithubFailure extends Error {
  constructor(readonly code: GithubFailureCode, message: string, readonly status: 400 | 429 | 502 | 503 | 504, readonly retryAfter?: number) { super(message); }
  payload() { return { code: this.code, message: this.message, ...(this.retryAfter !== undefined ? { retryAfter: this.retryAfter } : {}) }; }
}

export function classifyGithubResponse(status: number, headers: Headers, now = Date.now()): GithubFailure {
  const retry = headers.get("Retry-After");
  const reset = headers.get("X-RateLimit-Reset");
  const remaining = headers.get("X-RateLimit-Remaining");
  const rateLimited = status === 429 || (status === 403 && (remaining === "0" || retry !== null));
  if (rateLimited) {
    const seconds = retry !== null ? (/^\d+$/.test(retry) ? Number(retry) : Math.ceil((Date.parse(retry) - now) / 1000)) : remaining === "0" && reset !== null ? Math.ceil(Number(reset) - now / 1000) : NaN;
    return new GithubFailure("RATE_LIMITED", "GitHub API 요청 한도를 초과했습니다. 잠시 후 다시 시도하세요.", 429, Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined);
  }
  // Never forward upstream 401: the app reserves 401 for its own session expiry.
  if (status === 401) return new GithubFailure("AUTHENTICATION_FAILED", "GitHub 인증 정보가 유효하지 않습니다. Worker 토큰을 확인하세요.", 502);
  if (status === 403) return new GithubFailure("ACCESS_DENIED", "GitHub 읽기 권한 또는 요청 제한을 확인하세요.", 502);
  if (status === 404) return new GithubFailure("REPOSITORY_NOT_FOUND", "GitHub 저장소 또는 항목이 없거나 읽기 권한이 없습니다. 주소·허용 목록·권한을 확인하세요.", 502);
  return new GithubFailure("UPSTREAM_ERROR", "GitHub 응답을 처리하지 못했습니다. 잠시 후 다시 시도하세요.", 502);
}

function githubFailure(cause: unknown): GithubFailure {
  if (cause instanceof GithubFailure) return cause;
  return new GithubFailure("UPSTREAM_ERROR", "GitHub 응답을 처리하지 못했습니다. 잠시 후 다시 시도하세요.", 502);
}

async function githubFetch(url: URL, token?: string): Promise<Response> {
  const signal = AbortSignal.timeout(10_000);
  let response: Response;
  try {
    response = await fetch(url, { headers: githubReadHeaders(url, token), redirect: "error", signal });
  } catch {
    throw signal.aborted
      ? new GithubFailure("TIMEOUT", "GitHub 서버 응답 시간이 초과되었습니다.", 504)
      : new GithubFailure("NETWORK_ERROR", "GitHub 서버에 연결하지 못했습니다.", 503);
  }
  if (!response.ok) throw classifyGithubResponse(response.status, response.headers);
  return response;
}

type Result = { items: GithubItem[]; fetchedAt: string; limited: boolean; authenticated: boolean };
const cache = new Map<string, { expires: number; data: Result }>();
const inFlight = new Map<string, Promise<Result>>();
const TTL = 90_000;
let authenticatedLists = 0;
let authenticatedDetails = 0;
export const githubRepositoryRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();
githubRepositoryRoutes.get("/github/repositories/:owner/:repo/:kind", async (c) => {
  const { owner, repo, kind } = c.req.param();
  const url = githubListUrl(owner, repo, kind, c.req.query("state") ?? "open", Number(c.req.query("page") ?? 1));
  if (!url) return c.json({ code: "INVALID_REPOSITORY", message: "저장소 또는 조회 조건이 올바르지 않습니다." }, 400);
  const token = repositoryCredential(c.env, owner, repo);
  const key = url.toString();
  const hit = token ? undefined : cache.get(key);
  if (hit && hit.expires > Date.now()) return c.json(hit.data);
  try {
    // Authenticated data is never retained in shared caches or shared in-flight promises.
    let request = token ? undefined : inFlight.get(key);
    if (!request) {
      if (inFlight.size + authenticatedLists >= 8) return c.json({ code: "RATE_LIMITED", message: "GitHub 조회가 많습니다. 잠시 후 다시 시도하세요." }, 429);
      if (token) authenticatedLists += 1;
      request = (async () => {
        const response = await githubFetch(url, token);
        const data: Result = { items: normalizeGithubItems(await response.json(), owner, repo, kind as "issues" | "pulls"), fetchedAt: new Date().toISOString(), limited: Boolean(response.headers.get("Link")?.includes('rel="next"')), authenticated: Boolean(token) };
        if (!token) { if (cache.size >= 100) cache.delete(cache.keys().next().value!); cache.set(key, { expires: Date.now() + TTL, data }); }
        return data;
      })().finally(() => { if (token) authenticatedLists -= 1; else inFlight.delete(key); });
      if (!token) inFlight.set(key, request);
    }
    return c.json(await request);
  } catch (cause) {
    const failure = githubFailure(cause);
    return c.json(failure.payload(), failure.status);
  }
});

type PRDetails = {
  reviews: Array<{ user: string; state: string }>;
  requestedReviewers: string[];
  checks: Array<{ name: string; status: string; conclusion: string | null }>;
  commitStatus: string | null;
  headSha: string;
  mergeable: boolean | null;
  truncated: boolean;
  fetchedAt: string;
};
const detailsCache = new Map<string, { expires: number; data: PRDetails }>();
const detailsInFlight = new Map<string, Promise<PRDetails>>();
export function normalizeReviewStates(value: unknown): PRDetails["reviews"] {
  if (!Array.isArray(value)) throw new Error("Invalid reviews");
  const byUser = new Map<string, { user: string; state: string; order: number }>();
  for (const row of value) {
    if (typeof row?.user?.login !== "string" || !["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(row.state)) continue;
    const order = Number.isSafeInteger(row.id) ? row.id : 0;
    const existing = byUser.get(row.user.login);
    if (!existing || order >= existing.order) byUser.set(row.user.login, { user: row.user.login, state: row.state, order });
  }
  return [...byUser.values()].map(({ user, state }) => ({ user, state }));
}
async function githubJson(url: URL, token?: string) {
  const response = await githubFetch(url, token);
  return { body: await response.json() as any, limited: Boolean(response.headers.get("Link")?.includes('rel="next"')) };
}
githubRepositoryRoutes.get("/github/repositories/:owner/:repo/pulls/:number/details", async (c) => {
  const { owner, repo, number } = c.req.param();
  const root = githubListUrl(owner, repo, "pulls", "all");
  if (!root || !/^[1-9][0-9]{0,9}$/.test(number)) return c.json({ code: "INVALID_REPOSITORY", message: "잘못된 PR 번호입니다." }, 400);
  const url = new URL(root.pathname + "/" + number, root.origin);
  const token = repositoryCredential(c.env, owner, repo);
  const key = url.toString();
  const hit = token ? undefined : detailsCache.get(key);
  if (hit && hit.expires > Date.now() && c.req.query("refresh") !== "1") return c.json(hit.data);
  try {
    let request = token ? undefined : detailsInFlight.get(key);
    if (!request) {
      if (detailsInFlight.size + authenticatedDetails >= 3) return c.json({ code: "RATE_LIMITED", message: "GitHub 조회가 많습니다. 잠시 후 다시 시도하세요." }, 429);
      if (token) authenticatedDetails += 1;
      request = (async () => {
        const { body: pr } = await githubJson(url, token);
        const headSha = pr?.head?.sha;
        if (typeof headSha !== "string" || !/^[0-9a-f]{40}$/i.test(headSha)) throw new Error("Invalid head SHA");
        const reviewsUrl = new URL(url.pathname + "/reviews?per_page=100", root.origin);
        const commitsPath = `/repos/${owner}/${repo}/commits/${headSha}`;
        const [reviews, checks, status] = await Promise.all([
          githubJson(reviewsUrl, token),
          githubJson(new URL(commitsPath + "/check-runs?per_page=100", root.origin), token),
          githubJson(new URL(commitsPath + "/status?per_page=100", root.origin), token),
        ]);
        if (!Array.isArray(checks.body?.check_runs) || !Array.isArray(reviews.body)) throw new Error("Invalid details");
        const data: PRDetails = {
          reviews: normalizeReviewStates(reviews.body),
          requestedReviewers: Array.isArray(pr.requested_reviewers) ? pr.requested_reviewers.flatMap((item: any) => typeof item?.login === "string" ? [item.login] : []) : [],
          checks: checks.body.check_runs.flatMap((item: any) => typeof item?.name === "string" && typeof item?.status === "string" ? [{ name: item.name, status: item.status, conclusion: typeof item.conclusion === "string" ? item.conclusion : null }] : []),
          commitStatus: typeof status.body?.state === "string" ? status.body.state : null,
          headSha,
          mergeable: typeof pr.mergeable === "boolean" ? pr.mergeable : null,
          truncated: reviews.limited || checks.limited || status.limited,
          fetchedAt: new Date().toISOString(),
        };
        if (!token) { if (detailsCache.size >= 50) detailsCache.delete(detailsCache.keys().next().value!); detailsCache.set(key, { expires: Date.now() + TTL, data }); }
        return data;
      })().finally(() => { if (token) authenticatedDetails -= 1; else detailsInFlight.delete(key); });
      if (!token) detailsInFlight.set(key, request);
    }
    return c.json(await request);
  } catch (cause) {
    const failure = githubFailure(cause);
    return c.json(failure.payload(), failure.status);
  }
});

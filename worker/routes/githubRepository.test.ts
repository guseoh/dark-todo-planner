import { afterEach, describe, expect, it, vi } from "vitest";
import type { Bindings } from "../types";
import { githubListUrl, normalizeGithubItems, normalizeReviewStates, repositoryCredential, githubReadHeaders, classifyGithubResponse, githubRepositoryRoutes } from "./githubRepository";
describe("GitHub repository reader", () => {
  it("restricts upstream host, route and query", () => {
    expect(githubListUrl("owner", "repo", "pulls", "all")?.hostname).toBe("api.github.com");
    for (const repo of ["..", "../secret", "x/y", "https://evil.test", "%2f"]) expect(githubListUrl("owner", repo, "issues", "open")).toBeNull();
    expect(githubListUrl("owner", "repo", "actions", "all")).toBeNull();
    expect(githubListUrl("owner", "repo", "issues", "anything")).toBeNull();
  });
  it("excludes PRs from issue list and derives safe links and PR states", () => {
    const base = { number: 1, title: "example", state: "open", html_url: "https://evil.test" };
    expect(normalizeGithubItems([{ ...base, pull_request: {} }], "owner", "repo", "issues")).toEqual([]);
    expect(normalizeGithubItems([base], "owner", "repo", "issues")[0].url).toBe("https://github.com/owner/repo/issues/1");
    expect(normalizeGithubItems([{ ...base, state: "closed", merged_at: "2026-01-01" }], "owner", "repo", "pulls")[0].state).toBe("MERGED");
    expect(normalizeGithubItems([{ ...base, draft: true }], "owner", "repo", "pulls")[0].state).toBe("DRAFT");
  });
});

describe("PR review state", () => {
  it("keeps latest substantive review per reviewer, ignoring comments", () => {
    expect(normalizeReviewStates([
      { id: 1, user: { login: "a" }, state: "CHANGES_REQUESTED" },
      { id: 2, user: { login: "b" }, state: "APPROVED" },
      { id: 3, user: { login: "a" }, state: "APPROVED" },
      { id: 4, user: { login: "a" }, state: "COMMENTED" },
    ])).toEqual([{ user: "a", state: "APPROVED" }, { user: "b", state: "APPROVED" }]);
  });
  it("bounds pagination", () => {
    expect(githubListUrl("owner", "repo", "pulls", "all", 2)?.searchParams.get("page")).toBe("2");
    expect(githubListUrl("owner", "repo", "pulls", "all", 21)).toBeNull();
  });
});

describe("repository authentication", () => {
  const env = { GITHUB_REPOSITORY_TOKEN: "test-only", GITHUB_REPOSITORY_ALLOWLIST: "Owner/private, other/repo" };
  it("uses credentials only for exact allowed repositories", () => {
    expect(repositoryCredential(env, "owner", "PRIVATE")).toBe("test-only");
    expect(repositoryCredential(env, "owner", "private2")).toBeUndefined();
    expect(repositoryCredential({ ...env, GITHUB_REPOSITORY_ALLOWLIST: "owner/*" }, "owner", "private")).toBeUndefined();
    expect(repositoryCredential({ GITHUB_REPOSITORY_TOKEN: "test-only" }, "owner", "private")).toBeUndefined();
  });
  it("refuses foreign origin and never adds a token for public reads", () => {
    const url = githubListUrl("owner", "private", "pulls", "open")!;
    expect(githubReadHeaders(url).has("Authorization")).toBe(false);
    expect(githubReadHeaders(url, "test-only").get("Authorization")).toBe("Bearer test-only");
    expect(() => githubReadHeaders(new URL("https://evil.example/repos/a/b"), "test-only")).toThrow();
  });
});

describe("GitHub upstream error classification", () => {
  it("does not expire the Tern session on upstream authentication failure", () => {
    expect(classifyGithubResponse(401, new Headers())).toMatchObject({ code: "AUTHENTICATION_FAILED", status: 502 });
    expect(classifyGithubResponse(404, new Headers())).toMatchObject({ code: "REPOSITORY_NOT_FOUND", status: 502 });
  });
  it("distinguishes rate limits from permission failures and handles retry headers", () => {
    expect(classifyGithubResponse(403, new Headers())).toMatchObject({ code: "ACCESS_DENIED" });
    expect(classifyGithubResponse(403, new Headers({ "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": "120" }), 100_000)).toMatchObject({ code: "RATE_LIMITED", status: 429, retryAfter: 20 });
    expect(classifyGithubResponse(403, new Headers({ "Retry-After": "30" }))).toMatchObject({ code: "RATE_LIMITED", retryAfter: 30 });
    expect(classifyGithubResponse(429, new Headers({ "Retry-After": "invalid" })).retryAfter).toBeUndefined();
    expect(classifyGithubResponse(500, new Headers())).toMatchObject({ code: "UPSTREAM_ERROR", status: 502 });
  });
});

describe("GitHub route upstream errors", () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = {} as Bindings;
  it("returns a safe code without leaking upstream responses or returning Tern 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream private details", { status: 401 })));
    const response = await githubRepositoryRoutes.request("/github/repositories/testowner/auth-error/issues", {}, env);
    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body).toMatchObject({ code: "AUTHENTICATION_FAILED" });
    expect(JSON.stringify(body)).not.toContain("upstream private details");
  });
  it("uses the same classification for PR details", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 429, headers: { "Retry-After": "60" } })));
    const response = await githubRepositoryRoutes.request("/github/repositories/testowner/rate-error/pulls/1/details", {}, env);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ code: "RATE_LIMITED", retryAfter: 60 });
  });
  it("handles rejected network requests without exposing raw errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("sensitive upstream detail"); }));
    const response = await githubRepositoryRoutes.request("/github/repositories/testowner/network-error/issues", {}, env);
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ code: "NETWORK_ERROR" });
    expect(JSON.stringify(body)).not.toContain("sensitive upstream detail");
  });
});

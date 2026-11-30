import { Hono } from "hono";
import { fetchGithubActivity, type GithubActivity } from "../githubActivity";
import type { Bindings, Variables } from "../types";

export const activityRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// The only upstream username is the owner's public profile; no SSRF surface.
let cache: { data: GithubActivity; expires: number } | null = null;
let inFlight: { login: string; request: Promise<GithubActivity> } | null = null;
const TTL_MS = 60 * 60 * 1000;

activityRoutes.get("/activity/github", async (c) => {
  const now = Date.now();
  const login = c.env.GITHUB_ACTIVITY_LOGIN ?? "";
  if (cache?.data.username === login && cache.expires > now) return c.json(cache.data);
  try {
    if (inFlight?.login !== login) {
      const request = fetchGithubActivity(login, c.env.GITHUB_ACTIVITY_TOKEN)
        .then((data) => {
          if (inFlight?.request === request) cache = { data, expires: Date.now() + TTL_MS };
          return data;
        }).finally(() => { if (inFlight?.request === request) inFlight = null; });
      inFlight = { login, request };
    }
    return c.json(await inFlight.request);
  } catch {
    if (cache?.data.username === login) return c.json({ ...cache.data, stale: true });
    return c.json({ message: "GitHub 활동을 가져올 수 없습니다. 잠시 후 다시 시도해 주세요." }, 503);
  }
});

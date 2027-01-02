import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { z, ZodError } from "zod";
import {
  clearSessionCookie,
  constantTimeTextEqual,
  createSessionToken,
  requireAuth,
  SESSION_COOKIE,
  USER_ID,
  setSessionCookie,
  verifyPassword,
  verifySessionToken,
} from "./auth";
import { backupV9ExportMiddleware, backupV9ImportMiddleware } from "./backupMiddleware";
import { atomicBackupRoutes } from "./atomicBackupImport";
import { requireSafeFullBackupImport } from "./backupRestoreGuard";
import { todoReferenceTrashRestoreMiddleware } from "./referenceLinkMiddleware";
import { getReminderPlannerDate, runDiscordIncompleteTodoReminder, runDueTodoReminders } from "./reminders/incompleteTodoReminder";
import { runPlannerAutomations } from "./plannerAutomation";
import { backupRoutes } from "./routes/backup";
import { activityRoutes } from "./routes/activity";
import { externalCalendarRoutes } from "./routes/externalCalendars";
import { githubRepositoryRoutes } from "./routes/githubRepository";
import { calendarRoutes } from "./routes/calendar";
import { contentRoutes } from "./routes/content";
import { MCP_PATH, mcpRoutes } from "./routes/mcp";
import { offlineTodoRoutes } from "./routes/offlineTodos";
import { dailyPlanRoutes } from "./routes/planning";
import { projectDeleteRoutes } from "./routes/projectDelete";
import { projectDuplicateRoutes } from "./routes/projectDuplicate";
import { projectRoutes } from "./routes/projects";
import { reflectionRoutes } from "./routes/reflections";
import { routineRoutes, runScheduledRoutines } from "./routes/routines";
import { scratchpadRoutes } from "./routes/scratchpad";
import { settingsRoutes } from "./routes/settings";
import { timeBlockRoutes } from "./routes/time";
import { timeTrackingRoutes } from "./routes/timeTracking";
import { todoBulkCopyRoutes } from "./routes/todoBulkCopy";
import { todoCompletionRoutes } from "./routes/todoCompletion";
import { todoRoutes } from "./routes/todos";
import { todoWorkflowRoutes } from "./routes/todoWorkflow";
import { trashRoutes } from "./routes/trash";
import { weeklyReviewRoutes } from "./routes/weeklyReviews";
import { workspacePreferenceRoutes } from "./routes/workspacePreferences";
import {
  clientIdentifier,
  enforceSameOriginMutations,
  preventApiCaching,
  SAFE_METHODS,
  securityHeaders,
  tooManyRequests,
} from "./security";
import { step4BackupExportMiddleware, step4BackupImportMiddleware } from "./step4BackupMiddleware";
import type { Bindings, Variables } from "./types";

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const loginSchema = z.object({ username: z.string().min(1).max(256), password: z.string().min(1).max(1024) });
const PUBLIC_API_PATHS = new Set(["/api/health", "/api/auth/login", "/api/auth/logout", "/api/auth/session"]);
const isPublicApiPath = (path: string) => PUBLIC_API_PATHS.has(path) || path.startsWith("/api/auth/");

app.use("*", securityHeaders);
// Server-Timing lets the browser (and `dtpPerf()` in the console) tell server time from network time.
app.use("/api/*", async (c, next) => {
  const started = performance.now();
  await next();
  c.res.headers.append("Server-Timing", `app;dur=${Math.round(performance.now() - started)}`);
});
app.use("/api/*", preventApiCaching);
app.use("/api/*", enforceSameOriginMutations);
app.use("/api/*", async (c, next) => {
  // The MCP endpoint checks its own limited token instead of the session.
  if (c.req.path === MCP_PATH || PUBLIC_API_PATHS.has(c.req.path) || (c.req.method === "GET" && /^\/api\/calendar\/feed\/[0-9a-f]{64}\.ics$/.test(c.req.path))) return next();
  return requireAuth(c, next);
});
app.use("/api/*", async (c, next) => {
  if (SAFE_METHODS.has(c.req.method) || c.req.path === MCP_PATH || isPublicApiPath(c.req.path)) return next();
  const { success } = await c.env.MUTATION_RATE_LIMITER.limit({ key: c.get("userId") });
  if (!success) return tooManyRequests(c);
  return next();
});
app.use("/api/trash/todos/*", todoReferenceTrashRestoreMiddleware);

// The only caller is the authenticated GET bootstrap handler below.
const bootstrapReads = new Hono<{ Bindings: Bindings; Variables: Variables }>();
bootstrapReads.use("/api/*", async (c, next) => {
  c.set("userId", USER_ID);
  await next();
});
bootstrapReads.route("/api", todoRoutes);
bootstrapReads.route("/api", projectRoutes);
bootstrapReads.route("/api", contentRoutes);
bootstrapReads.route("/api", settingsRoutes);
bootstrapReads.route("/api", timeTrackingRoutes);
bootstrapReads.route("/api", routineRoutes);

/**
 * First-screen data in one round trip. The existing list handlers run in-process (no new queries to
 * keep in sync), so the browser skips the per-request network and auth cost of ~9 separate calls.
 */
app.get("/api/bootstrap", async (c) => {
  const date = c.req.query("date");
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return c.json({ message: "date 쿼리가 필요합니다." }, 400);
  const paths = [
    "/api/categories?limit=100", "/api/todos?archived=all&limit=100", "/api/projects?archived=all&limit=100",
    "/api/planner-settings", "/api/timer", "/api/goals?limit=100", "/api/routines",
    "/api/memos?limit=100", "/api/milestones?limit=100", "/api/project-decisions?limit=100",
    `/api/time-entries?from=${date}&to=${date}`,
  ];
  const entries = await Promise.all(paths.map(async (path) => {
    const response = await bootstrapReads.request(path, undefined, c.env, c.executionCtx);
    if (!response.ok) return undefined;
    const data = await response.json() as Record<string, unknown>;
    if (path === "/api/todos?archived=all&limit=100" && Array.isArray(data.todos)) {
      let cursor = data.nextCursor;
      for (let page = 1; page < 10 && typeof cursor === "string" && cursor; page++) {
        const next = await bootstrapReads.request(`${path}&cursor=${encodeURIComponent(cursor)}`, undefined, c.env, c.executionCtx);
        if (!next.ok) break;
        const result = await next.json() as { todos?: unknown[]; nextCursor?: string };
        if (!Array.isArray(result.todos)) break;
        data.todos.push(...result.todos);
        cursor = result.nextCursor;
      }
      data.nextCursor = cursor;
    }
    return [path, data] as const;
  }));
  return c.json({ data: Object.fromEntries(entries.filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))) });
});

app.get("/api/health", async (c) => {
  const started = performance.now();
  await c.env.DB.prepare("SELECT 1").first();
  c.header("Server-Timing", `db;dur=${Math.round(performance.now() - started)}`);
  return c.json({ status: "ok", database: "connected" });
});

app.post("/api/auth/login", async (c) => {
  const { success } = await c.env.LOGIN_RATE_LIMITER.limit({ key: clientIdentifier(c.req.raw) });
  if (!success) return tooManyRequests(c);
  if (!c.env.AUTH_USERNAME || !c.env.AUTH_PASSWORD_HASH || !c.env.SESSION_SECRET || c.env.SESSION_SECRET.length < 32) {
    return c.json({ message: "인증 Secret이 올바르게 설정되지 않았습니다." }, 503);
  }

  const input = loginSchema.parse(await c.req.json());
  const validPassword = await verifyPassword(input.password, c.env.AUTH_PASSWORD_HASH);
  const validUsername = constantTimeTextEqual(input.username, c.env.AUTH_USERNAME);
  if (!validUsername || !validPassword) return c.json({ message: "사용자명 또는 비밀번호가 올바르지 않습니다." }, 401);

  setSessionCookie(c, await createSessionToken(c.env.SESSION_SECRET, c.env.AUTH_PASSWORD_HASH));
  return c.json({ authenticated: true, username: c.env.AUTH_USERNAME });
});

app.post("/api/auth/logout", (c) => {
  clearSessionCookie(c);
  return c.json({ authenticated: false });
});

app.get("/api/auth/session", async (c) => {
  const authenticated = await verifySessionToken(
    getCookie(c, SESSION_COOKIE),
    c.env.SESSION_SECRET || "",
    c.env.AUTH_PASSWORD_HASH || "",
  );
  return c.json(authenticated ? { authenticated: true, username: c.env.AUTH_USERNAME } : { authenticated: false }, authenticated ? 200 : 401);
});

// Full JSON replacement is blocked before any middleware can mutate D1.
app.use("/api/backup/import", requireSafeFullBackupImport);
app.use("/api/backup/export", step4BackupExportMiddleware);
app.use("/api/migrate/local-storage", step4BackupImportMiddleware);
app.use("/api/backup/export", backupV9ExportMiddleware);
app.use("/api/migrate/local-storage", backupV9ImportMiddleware);

app.route("/api", activityRoutes);
app.route("/api", githubRepositoryRoutes);
app.route("/api", todoCompletionRoutes);
app.route("/api", todoRoutes);
app.route("/api", todoWorkflowRoutes);
app.route("/api", todoBulkCopyRoutes);
app.route("/api", offlineTodoRoutes);
app.route("/api", projectRoutes);
app.route("/api", projectDeleteRoutes);
app.route("/api", projectDuplicateRoutes);
app.route("/api", contentRoutes);
app.route("/api", calendarRoutes);
app.route("/api", externalCalendarRoutes);
app.route("/api", dailyPlanRoutes);
app.route("/api", timeBlockRoutes);
app.route("/api", timeTrackingRoutes);
app.route("/api", reflectionRoutes);
app.route("/api", settingsRoutes);
app.route("/api", routineRoutes);
app.route("/api", scratchpadRoutes);
app.route("/api", trashRoutes);
app.route("/api", weeklyReviewRoutes);
app.route("/api", workspacePreferenceRoutes);
app.route("/api", mcpRoutes);
app.route("/api", atomicBackupRoutes);
app.route("/api", backupRoutes);

app.notFound((c) => c.json({ message: "API 경로를 찾을 수 없습니다." }, 404));
app.onError((error, c) => {
  if (error instanceof ZodError) return c.json({ message: "입력값이 올바르지 않습니다.", issues: error.issues }, 400);
  if (error instanceof SyntaxError) return c.json({ message: "JSON 요청 본문이 올바르지 않습니다." }, 400);
  console.error(error);
  return c.json({ message: "서버 오류가 발생했습니다." }, 500);
});

export default {
  fetch: (request: Request, env: Bindings, executionContext: ExecutionContext) => app.fetch(request, env, executionContext),
  scheduled: (controller: ScheduledController, env: Bindings, executionContext: ExecutionContext) => {
    if (controller.cron === "*/5 * * * *") {
      const now = new Date(controller.scheduledTime);
      executionContext.waitUntil((async () => {
        const date = getReminderPlannerDate(now);
        const settings = await env.DB.prepare(`SELECT carry_over_enabled AS carryOverEnabled, auto_archive_completed AS autoArchiveCompleted
          FROM planner_settings WHERE user_id = ?`).bind(USER_ID).first<{ carryOverEnabled: number; autoArchiveCompleted: number }>();
        if (settings) await runPlannerAutomations(env, USER_ID, date, {
          carryOverEnabled: Boolean(settings.carryOverEnabled), autoArchiveCompleted: Boolean(settings.autoArchiveCompleted),
        });
        await runScheduledRoutines(env.DB, USER_ID, date);
        await Promise.all([runDiscordIncompleteTodoReminder(env, now), runDueTodoReminders(env, now)]);
      })());
    }
  },
} satisfies ExportedHandler<Bindings>;

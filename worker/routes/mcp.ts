import { Hono } from "hono";
import { z } from "zod";
import { authenticateToken, createToken, hashToken } from "../apiTokens";
import { handleMcpMessage, type McpTool, type McpToolResult } from "../mcpProtocol";
import { getReminderPlannerDate } from "../reminders/incompleteTodoReminder";
import { clientIdentifier, tooManyRequests } from "../security";
import type { Bindings, Variables } from "../types";
import { newId, nowIso } from "../utils";
import { todoRoutes } from "./todos";

export const MCP_PATH = "/api/mcp";
export const mcpRoutes = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const MAX_BODY = 64 * 1024;
const MAX_TOKENS = 10;

const addTodoSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).describe("What to do"),
  date: z.iso.date().optional().describe("Day to do it, YYYY-MM-DD. Defaults to the current planner day."),
  dueDate: z.iso.date().optional().describe("Deadline, YYYY-MM-DD"),
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  estimateMinutes: z.number().int().min(1).max(1440).optional(),
  memo: z.string().max(2000).optional(),
});

const readTool: McpTool = {
  name: "list_today_todos", title: "오늘 할 일 보기",
  description: "Lists the Todos scheduled for the current planner day with their completion state, priority, deadline, and estimate.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, openWorldHint: false },
};
const addTool: McpTool = {
  name: "add_todo", title: "할 일 추가",
  description: "Adds one Todo. Existing Todos cannot be changed or deleted.",
  inputSchema: z.toJSONSchema(addTodoSchema, { io: "input" }) as Record<string, unknown>,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
};

/** Reuses the app's own Todo handlers in-process so validation and defaults stay in one place. */
async function todoApi<T>(env: Bindings, userId: string, path: string, init?: RequestInit) {
  const internal = new Hono<{ Bindings: Bindings; Variables: Variables }>();
  internal.use("*", async (c, next) => { c.set("userId", userId); await next(); });
  internal.route("/", todoRoutes);
  const response = await internal.request(path, init, env);
  if (!response.ok) throw new Error(`Todo request failed: ${response.status}`);
  return await response.json() as T;
}

type TodoItem = { id: string; title: string; date: string; completed: boolean; priority: string; dueDate?: string | null; estimateMinutes?: number | null };
const summary = ({ id, title, date, completed, priority, dueDate, estimateMinutes }: TodoItem) =>
  ({ id, title, date, completed, priority, ...(dueDate ? { dueDate } : {}), ...(estimateMinutes ? { estimateMinutes } : {}) });

async function callTool(env: Bindings, userId: string, name: string, args: Record<string, unknown>): Promise<McpToolResult> {
  const today = getReminderPlannerDate(new Date());
  if (name === readTool.name) {
    const { todos, nextCursor } = await todoApi<{ todos: TodoItem[]; nextCursor?: string }>(env, userId, `/todos?date=${today}&planningState=SCHEDULED&archived=false&limit=100`);
    const structured = { date: today, todos: todos.map(summary), truncated: Boolean(nextCursor) };
    return { text: JSON.stringify(structured), structured };
  }
  const input = addTodoSchema.safeParse(args);
  if (!input.success) return { isError: true, text: input.error.issues.map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`).join("\n") };
  const { todo } = await todoApi<{ todo: TodoItem }>(env, userId, "/todos", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input.data, date: input.data.date ?? today }),
  });
  const structured = { todo: summary(todo) };
  return { text: JSON.stringify(structured), structured };
}

mcpRoutes.post("/mcp", async (c) => {
  // Limited by address first so a wrong token cannot be tried without end, then by token.
  if (!(await c.env.MUTATION_RATE_LIMITER.limit({ key: `mcp-ip:${clientIdentifier(c.req.raw)}` })).success) return tooManyRequests(c);
  const identity = await authenticateToken(c);
  if (!identity) {
    c.header("WWW-Authenticate", "Bearer");
    return c.json({ message: "유효한 연결 토큰이 필요합니다." }, 401);
  }
  if (Number(c.req.header("Content-Length") ?? 0) > MAX_BODY) return c.json({ message: "요청이 너무 큽니다." }, 413);
  const raw = await c.req.text();
  if (raw.length > MAX_BODY) return c.json({ message: "요청이 너무 큽니다." }, 413);
  const reply = await handleMcpMessage(raw, (name) => c.req.header(name), {
    tools: identity.scope === "ADD" ? [readTool, addTool] : [readTool],
    call: async (name, args) => {
      try { return await callTool(c.env, identity.userId, name, args); } catch (error) {
        console.error("[mcp] Tool failed.", error instanceof Error ? error.message : "");
        return { isError: true, text: "Tern could not complete the request." };
      }
    },
  });
  return reply.body ? c.json(reply.body, reply.status as 200) : c.body(null, 202);
});
mcpRoutes.on(["GET", "DELETE"], "/mcp", (c) => { c.header("Allow", "POST"); return c.json({ message: "POST 요청만 지원합니다." }, 405); });

// Token management uses the signed-in session like every other route, never a token.
const tokenInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scope: z.enum(["READ", "ADD"]),
  days: z.union([z.literal(30), z.literal(90), z.literal(365)]),
});
const listTokens = async (db: D1Database, userId: string) => (await db.prepare(`
  SELECT id, name, scope, created_at AS createdAt, expires_at AS expiresAt, last_used_at AS lastUsedAt
  FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC, id
`).bind(userId).all()).results;

mcpRoutes.get("/api-tokens", async (c) => c.json({ tokens: await listTokens(c.env.DB, c.get("userId")) }));

mcpRoutes.post("/api-tokens", async (c) => {
  const input = tokenInputSchema.parse(await c.req.json());
  const userId = c.get("userId");
  if ((await listTokens(c.env.DB, userId)).length >= MAX_TOKENS) return c.json({ message: `토큰은 ${MAX_TOKENS}개까지 만들 수 있습니다. 쓰지 않는 토큰을 폐기해 주세요.` }, 400);
  const token = createToken();
  const now = nowIso();
  await c.env.DB.prepare("INSERT INTO api_tokens (id, user_id, name, token_hash, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(newId(), userId, input.name, await hashToken(token), input.scope, now, new Date(Date.parse(now) + input.days * 86_400_000).toISOString()).run();
  return c.json({ token, url: new URL(MCP_PATH, c.req.url).href, tokens: await listTokens(c.env.DB, userId) }, 201);
});

mcpRoutes.delete("/api-tokens/:id", async (c) => {
  const userId = c.get("userId");
  await c.env.DB.prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?").bind(c.req.param("id"), userId).run();
  return c.json({ tokens: await listTokens(c.env.DB, userId) });
});

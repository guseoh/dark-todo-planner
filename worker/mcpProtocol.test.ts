import { describe, expect, it, vi } from "vitest";
import { bearerToken, createToken, hashToken } from "./apiTokens";
import { handleMcpMessage, type McpTool } from "./mcpProtocol";

const tool: McpTool = { name: "list_today_todos", title: "오늘", description: "", inputSchema: { type: "object" }, annotations: {} };
const META = "io.modelcontextprotocol/";
const send = async (message: unknown, headers: Record<string, string> = {}, call = vi.fn(async () => ({ text: "ok" }))) => {
  const reply = await handleMcpMessage(typeof message === "string" ? message : JSON.stringify(message), (name) => headers[name], { tools: [tool], call });
  return { ...reply, body: reply.body as any, call };
};
const modern = (method: string, params: object = {}, headers: Record<string, string> = {}) => send(
  { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: { [`${META}protocolVersion`]: "2026-07-28", [`${META}clientCapabilities`]: {} } } },
  { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": method, ...headers });

describe("MCP with per-request metadata", () => {
  it("answers discovery, listing, and calls", async () => {
    const discovery = await modern("server/discover");
    expect(discovery.body.result).toMatchObject({ resultType: "complete", capabilities: { tools: {} }, cacheScope: "private" });
    expect(discovery.body.result.supportedVersions).toContain("2026-07-28");
    expect((await modern("tools/list")).body.result.tools).toEqual([tool]);
    const called = await modern("tools/call", { name: tool.name }, { "Mcp-Name": `=?base64?${btoa(tool.name)}?=` });
    expect(called.status).toBe(200);
    expect(called.body.result).toMatchObject({ resultType: "complete", isError: false, content: [{ type: "text", text: "ok" }] });
  });

  it("rejects mismatched headers before running a tool", async () => {
    const result = await modern("tools/call", { name: tool.name }, { "Mcp-Name": "other" });
    expect([result.status, result.body.error.code]).toEqual([400, -32020]);
    expect(result.call).not.toHaveBeenCalled();
    expect((await modern("tools/list", {}, { "Mcp-Method": "tools/call" })).body.error.code).toBe(-32020);
    expect((await modern("tools/list", {}, { "MCP-Protocol-Version": "2025-11-25" })).body.error.code).toBe(-32020);
  });

  it("names the supported versions and unknown methods", async () => {
    const future = await send({ jsonrpc: "2.0", id: "a", method: "tools/list", params: { _meta: { [`${META}protocolVersion`]: "2099-01-01" } } }, { "MCP-Protocol-Version": "2099-01-01" });
    expect([future.status, future.body.error.code, future.body.id]).toEqual([400, -32022, "a"]);
    expect(future.body.error.data.supported).toContain("2025-11-25");
    const unknown = await modern("resources/list");
    expect([unknown.status, unknown.body.error.code]).toEqual([404, -32601]);
    expect((await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "MCP-Protocol-Version": "2026-07-28" })).body.error.code).toBe(-32602);
  });
});

describe("MCP with a handshake", () => {
  it("negotiates a version and serves plain results", async () => {
    const initialize = (protocolVersion: string) => send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion, capabilities: {} } });
    expect((await initialize("2025-06-18")).body.result.protocolVersion).toBe("2025-06-18");
    expect((await initialize("2024-11-05")).body.result.protocolVersion).toBe("2025-11-25");
    expect(await send({ jsonrpc: "2.0", method: "notifications/initialized" })).toMatchObject({ status: 202, body: null });
    const list = await send({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { "MCP-Protocol-Version": "2025-06-18" });
    expect(list.body.result).toEqual({ tools: [tool] });
    expect((await send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "delete_everything" } })).body.error.code).toBe(-32602);
  });

  it("rejects malformed messages", async () => {
    expect((await send("{")).body.error.code).toBe(-32700);
    expect((await send([{ jsonrpc: "2.0", id: 1, method: "ping" }])).body.error.code).toBe(-32600);
    expect((await send({ jsonrpc: "2.0", id: null, method: "ping" })).status).toBe(400);
  });
});

describe("connection tokens", () => {
  it("accepts only well-formed bearer tokens", async () => {
    const token = createToken();
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    for (const header of [undefined, "", token, `Basic ${token}`, `Bearer ${token}x`, "Bearer tern_"]) expect(bearerToken(header)).toBeNull();
    expect(await hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashToken(token)).not.toContain(token.slice(5, 20));
  });
});

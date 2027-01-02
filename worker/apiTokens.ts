import type { Context } from "hono";
import type { Bindings, Variables } from "./types";

export type TokenScope = "READ" | "ADD";
export type TokenIdentity = { id: string; userId: string; scope: TokenScope };

const TOKEN_PATTERN = /^tern_[0-9a-f]{64}$/;
const USED_WRITE_INTERVAL_MS = 60 * 60_000;
const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const createToken = () => `tern_${hex(crypto.getRandomValues(new Uint8Array(32)))}`;
/** The token is 256 random bits, so a plain SHA-256 is enough; only the hash is stored. */
export const hashToken = async (token: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));

export const bearerToken = (header: string | undefined) => {
  const value = /^Bearer +(\S+)$/i.exec(header?.trim() ?? "")?.[1] ?? "";
  return TOKEN_PATTERN.test(value) ? value : null;
};

/** Only the MCP endpoint calls this. Every other API route accepts the signed-in session alone. */
export async function authenticateToken(c: Context<{ Bindings: Bindings; Variables: Variables }>): Promise<TokenIdentity | null> {
  const token = bearerToken(c.req.header("Authorization"));
  if (!token) return null;
  const now = new Date().toISOString();
  const row = await c.env.DB.prepare("SELECT id, user_id AS userId, scope, last_used_at AS lastUsedAt FROM api_tokens WHERE token_hash = ? AND expires_at > ?")
    .bind(await hashToken(token), now).first<TokenIdentity & { lastUsedAt: string | null }>();
  if (!row) return null;
  if (!row.lastUsedAt || Date.parse(now) - Date.parse(row.lastUsedAt) >= USED_WRITE_INTERVAL_MS) {
    await c.env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").bind(now, row.id).run();
  }
  return { id: row.id, userId: row.userId, scope: row.scope === "ADD" ? "ADD" : "READ" };
}

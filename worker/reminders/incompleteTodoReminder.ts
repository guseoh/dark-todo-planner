import { USER_ID } from "../auth";
import type { Bindings } from "../types";
import { finalizeRange } from "../timeSplit";

export type ReminderTodo = {
  id: string;
  title: string;
  date: string;
  dueDate?: string | null;
  completed: boolean;
  archived: boolean;
  projectName?: string | null;
  categoryName?: string | null;
  planningState?: string;
  repeat: "NONE" | "DAILY" | "WEEKLY" | "MONTHLY" | "WEEKDAY" | "WEEKEND";
};

export type ReminderSettings = {
  reminderTodayEnabled: boolean;
  reminderOverdueEnabled: boolean;
  reminderDueSoonEnabled: boolean;
  reminderDueSoonDays: number;
  reminderSendMinute?: number;
  reminderSendEmpty?: boolean;
  dailyGoalMinutes?: number;
};

export type DiscordReminderPayload = {
  content: string;
  allowed_mentions: { parse: [] };
  embeds?: Array<{ title: string; description: string; color: number; fields: Array<{ name: string; value: string; inline?: boolean }>; footer: { text: string } }>;
};

type NotificationProvider = "discord" | "discord-test";
type NotificationStore = {
  claim: (plannerDate: string, provider: NotificationProvider, now: Date) => Promise<string | null>;
  markSent: (claimId: string, now: Date) => Promise<boolean>;
  release: (claimId: string) => Promise<void>;
};

type ReminderDependencies = {
  webhookUrl?: string;
  plannerDate: string;
  now: Date;
  loadTodos: (plannerDate: string) => Promise<ReminderTodo[]>;
  store: NotificationStore;
  send: (payload: DiscordReminderPayload) => Promise<void>;
  settings?: ReminderSettings;
  buildReport?: (targets: ReminderTodo[], todos: ReminderTodo[]) => Promise<DiscordReminderPayload>;
  logInfo?: (message: string) => void;
  logError?: (message: string) => void;
};

export type ReminderRunResult =
  | { status: "missing-secret" | "disabled" | "no-todos" | "duplicate" | "failed"; count: number }
  | { status: "sent" | "sent-unconfirmed" | "delivery-unknown"; count: number };

/** A timeout or uncertain upstream response may mean Discord already accepted the request. */
export class DiscordDeliveryUnknown extends Error {}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const PLANNER_DAY_START_HOUR = 3;
const MAX_TITLES = 5;
const MAX_TITLE_LENGTH = 80;

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  reminderTodayEnabled: true,
  reminderOverdueEnabled: false,
  reminderDueSoonEnabled: false,
  reminderDueSoonDays: 3,
  reminderSendMinute: 21 * 60,
  reminderSendEmpty: false,
  dailyGoalMinutes: 0,
};

const parseDateKey = (dateKey: string) => new Date(`${dateKey}T00:00:00Z`);
const addDateDays = (dateKey: string, days: number) => {
  const date = parseDateKey(dateKey);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export function getReminderPlannerDate(now: Date): string {
  const koreaTime = new Date(now.getTime() + KST_OFFSET_MS);
  if (koreaTime.getUTCHours() < PLANNER_DAY_START_HOUR) koreaTime.setUTCDate(koreaTime.getUTCDate() - 1);
  return [koreaTime.getUTCFullYear(), String(koreaTime.getUTCMonth() + 1).padStart(2, "0"), String(koreaTime.getUTCDate()).padStart(2, "0")].join("-");
}

export function reminderTodoOccursOnDate(todo: ReminderTodo, plannerDate: string): boolean {
  if (todo.repeat === "NONE") return todo.date === plannerDate;
  if (todo.date > plannerDate) return false;
  const base = parseDateKey(todo.date);
  const target = parseDateKey(plannerDate);
  const targetDay = target.getUTCDay();
  if (todo.repeat === "DAILY") return true;
  if (todo.repeat === "WEEKLY") return base.getUTCDay() === targetDay;
  if (todo.repeat === "MONTHLY") return base.getUTCDate() === target.getUTCDate();
  if (todo.repeat === "WEEKDAY") return targetDay >= 1 && targetDay <= 5;
  return targetDay === 0 || targetDay === 6;
}

export function selectIncompleteTodoReminderTargets(
  todos: ReminderTodo[],
  plannerDate: string,
  settings: ReminderSettings = DEFAULT_REMINDER_SETTINGS,
): ReminderTodo[] {
  const dueSoonEnd = addDateDays(plannerDate, Math.max(1, settings.reminderDueSoonDays));
  return todos.filter((todo) => {
    if (todo.archived || todo.completed) return false;
    const todayTarget = settings.reminderTodayEnabled && (!todo.planningState || todo.planningState === "SCHEDULED") && reminderTodoOccursOnDate(todo, plannerDate);
    const overdueTarget = settings.reminderOverdueEnabled && Boolean(todo.dueDate) && todo.dueDate! < plannerDate;
    const dueSoonTarget = settings.reminderDueSoonEnabled && Boolean(todo.dueDate) && todo.dueDate! >= plannerDate && todo.dueDate! <= dueSoonEnd;
    return todayTarget || overdueTarget || dueSoonTarget;
  });
}

const sanitizeTitle = (title: string) => {
  const safe = title.trim().replaceAll("@", "＠").replace(/\s+/g, " ");
  const characters = Array.from(safe);
  return characters.length > MAX_TITLE_LENGTH ? `${characters.slice(0, MAX_TITLE_LENGTH - 1).join("")}…` : safe;
};

export function buildDiscordReminderPayload(
  todos: ReminderTodo[],
  plannerDate: string,
  heading = "📌 오늘 미완료 Todo 알림",
): DiscordReminderPayload {
  const visible = todos.slice(0, MAX_TITLES);
  const remaining = Math.max(todos.length - visible.length, 0);
  const lines = [heading, `${plannerDate} 기준 ${todos.length}개`, ...visible.map((todo) => `• ${sanitizeTitle(todo.title) || "제목 없음"}`)];
  if (remaining) lines.push(`• 외 ${remaining}개`);
  return { content: lines.join("\n"), allowed_mentions: { parse: [] } };
}

export async function executeIncompleteTodoReminder({
  webhookUrl,
  plannerDate,
  now,
  loadTodos,
  store,
  send,
  settings = DEFAULT_REMINDER_SETTINGS,
  buildReport,
  logInfo = console.info,
  logError = console.error,
}: ReminderDependencies): Promise<ReminderRunResult> {
  if (!webhookUrl) {
    logInfo("[reminder] Discord webhook is not configured; skipping.");
    return { status: "missing-secret", count: 0 };
  }
  if (!settings.reminderTodayEnabled && !settings.reminderOverdueEnabled && !settings.reminderDueSoonEnabled) return { status: "disabled", count: 0 };
  const todos = await loadTodos(plannerDate);
  const targets = selectIncompleteTodoReminderTargets(todos, plannerDate, settings);
  if (!targets.length && !settings.reminderSendEmpty) return { status: "no-todos", count: 0 };
  const payload = buildReport ? await buildReport(targets, todos) : buildDiscordReminderPayload(targets, plannerDate, settings.reminderOverdueEnabled || settings.reminderDueSoonEnabled ? "📌 Todo 리마인더" : undefined);
  const claimId = await store.claim(plannerDate, "discord", now);
  if (!claimId) return { status: "duplicate", count: targets.length };
  try {
    await send(payload);
  } catch (error) {
    if (error instanceof DiscordDeliveryUnknown) {
      logError("[reminder] Discord delivery is uncertain; claim retained to prevent duplicate delivery.");
      return { status: "delivery-unknown", count: targets.length };
    }
    try { await store.release(claimId); } catch { logError("[reminder] Discord notification failed and its delivery claim could not be released."); }
    logError("[reminder] Discord notification failed; it can be retried when the claim is released.");
    return { status: "failed", count: targets.length };
  }
  try {
    const recorded = await store.markSent(claimId, now);
    if (recorded) return { status: "sent", count: targets.length };
  } catch {
    // Webhook succeeded. Keep claim to suppress duplicate delivery.
  }
  logError("[reminder] Discord notification was sent, but delivery confirmation was not recorded; retries are suppressed for this planner date.");
  return { status: "sent-unconfirmed", count: targets.length };
}

export const createD1NotificationStore = (db: D1Database): NotificationStore => ({
  async claim(plannerDate, provider, now) {
    const nowIso = now.toISOString();
    await db.prepare("DELETE FROM notification_send_records WHERE planner_date < ? AND provider = ? AND status = 'PENDING'").bind(plannerDate, provider).run();
    const id = crypto.randomUUID();
    const result = await db.prepare("INSERT OR IGNORE INTO notification_send_records (id, planner_date, provider, status, sent_at, created_at, updated_at) VALUES (?, ?, ?, 'PENDING', NULL, ?, ?)").bind(id, plannerDate, provider, nowIso, nowIso).run();
    return result.meta.changes === 1 ? id : null;
  },
  async markSent(claimId, now) {
    const sentAt = now.toISOString();
    const result = await db.prepare("UPDATE notification_send_records SET status = 'SENT', sent_at = ?, updated_at = ? WHERE id = ? AND status = 'PENDING'").bind(sentAt, sentAt, claimId).run();
    return result.meta.changes === 1;
  },
  async release(claimId) { await db.prepare("DELETE FROM notification_send_records WHERE id = ? AND status = 'PENDING'").bind(claimId).run(); },
});

export const loadReminderTodos = async (db: D1Database, plannerDate: string): Promise<ReminderTodo[]> => {
  const result = await db.prepare("SELECT id, title, date, due_date AS dueDate, completed, archived, repeat FROM todos WHERE user_id = ? AND archived = 0 AND completed = 0 AND date <= ? ORDER BY date ASC, created_at ASC, id ASC").bind(USER_ID, plannerDate).all<ReminderTodo>();
  return result.results;
};

/** Catch up within the current planner day; each planner date has one delivery claim. */
export function isReportDue(now: Date, sendMinute = 21 * 60): boolean {
  const korea = new Date(now.getTime() + KST_OFFSET_MS);
  const minute = korea.getUTCHours() * 60 + korea.getUTCMinutes();
  const plannerMinute = (clockMinute: number) => (clockMinute + 1440 - PLANNER_DAY_START_HOUR * 60) % 1440;
  return Number.isInteger(sendMinute) && sendMinute >= 0 && sendMinute < 1440 && sendMinute % 5 === 0
    && plannerMinute(minute) >= plannerMinute(sendMinute);
}

export function normalizeReportMinute(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1440 && value % 5 === 0 ? value : 21 * 60;
}

const safeLabel = (value: string) => sanitizeTitle(value)
  .replace(/[<>]/g, character => character === "<" ? "＜" : "＞")
  .replace(/[\\`*_~|\[\]()]/g, character => "\\" + character)
  .slice(0, 160);
const duration = (minutes: number) => `${Math.floor(minutes / 60)}시간 ${minutes % 60}분`;
const grouped = (todos: ReminderTodo[], key: "projectName" | "categoryName", fallback: string) => {
  const counts = new Map<string, { done: number; total: number }>();
  for (const todo of todos) {
    const name = todo[key] || fallback;
    const count = counts.get(name) ?? { done: 0, total: 0 };
    count.total++;
    if (todo.completed) count.done++;
    counts.set(name, count);
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]));
  const lines = sorted.slice(0, 5).map(([name, count]) => `• ${safeLabel(name)} · ${count.done}/${count.total}`);
  if (sorted.length > 5) lines.push(`• 외 ${sorted.length - 5}개 그룹`);
  return lines.join("\n") || "오늘 예정 작업 없음";
};

export function buildDailyReport(todos: ReminderTodo[], targets: ReminderTodo[], plannerDate: string, minutes: number, goalMinutes: number, test = false): DiscordReminderPayload {
  const today = todos.filter(todo => (!todo.planningState || todo.planningState === "SCHEDULED")
    && (!todo.archived || (todo.completed && todo.date === plannerDate))
    && reminderTodoOccursOnDate(todo, plannerDate));
  const completed = today.filter(todo => todo.completed).length;
  const rate = today.length ? Math.round(completed * 100 / today.length) : null;
  const pendingLines = targets.slice(0, MAX_TITLES).map(todo => `• ${safeLabel(todo.title) || "제목 없음"}`);
  if (targets.length > MAX_TITLES) pendingLines.push(`• 외 ${targets.length - MAX_TITLES}개`);
  const goal = goalMinutes > 0 ? ` / 목표 ${duration(goalMinutes)} · ${Math.round(minutes * 100 / goalMinutes)}%` : " · 목표 미설정";
  return {
    content: test ? "🧪 Tern 테스트 발송" : "📋 Tern 일일 리포트",
    allowed_mentions: { parse: [] },
    embeds: [{
      title: test ? "테스트 · 일일 리포트" : "오늘의 작업 리포트",
      description: `${plannerDate} · 한국 시간 · 하루 기준 오전 3시`,
      color: targets.length ? 0xE5B66D : 0x67BE9B,
      fields: [
        { name: "오늘 예정 작업", value: `${completed}/${today.length} 완료 · ${rate === null ? "예정 없음" : rate + "%"}\n미완료 ${today.length - completed}개`, inline: true },
        { name: "측정 시간", value: duration(minutes) + goal, inline: true },
        { name: `알림 대상 미완료 · ${targets.length}개`, value: pendingLines.join("\n") || "알림 대상 없음" },
        { name: "프로젝트별 완료 / 예정", value: grouped(today, "projectName", "프로젝트 없음"), inline: true },
        { name: "카테고리별 완료 / 예정", value: grouped(today, "categoryName", "미분류"), inline: true },
      ],
      footer: { text: test ? "테스트 발송 · 정기 리포트와 별도" : "Tern · 발송 시점의 일정 및 시간 기록" },
    }],
  };
}

const loadReportTodos = async (db: D1Database, plannerDate: string, dueSoonDays: number): Promise<ReminderTodo[]> => {
  const dueEnd = addDateDays(plannerDate, Math.max(1, dueSoonDays));
  const result = await db.prepare(`SELECT t.id, t.title, t.date, t.due_date AS dueDate, t.completed, t.archived, t.repeat,
    t.planning_state AS planningState, p.name AS projectName, c.name AS categoryName
    FROM todos t LEFT JOIN projects p ON p.id = t.project_id AND p.user_id = t.user_id
    LEFT JOIN categories c ON c.id = t.category_id AND c.user_id = t.user_id
    WHERE t.user_id = ? AND ((t.archived = 0 AND t.completed = 0 AND (t.date <= ? OR t.due_date <= ?))
      OR (t.completed = 1 AND (t.date = ? OR (t.archived = 0 AND t.repeat != 'NONE' AND t.date <= ?))))
    ORDER BY t.date ASC, t.created_at ASC, t.id ASC`).bind(USER_ID, plannerDate, dueEnd, plannerDate, plannerDate).all<ReminderTodo>();
  return result.results;
};

const loadReminderSettings = async (db: D1Database): Promise<ReminderSettings> => {
  const row = await db.prepare("SELECT reminder_today_enabled AS reminderTodayEnabled, reminder_overdue_enabled AS reminderOverdueEnabled, reminder_due_soon_enabled AS reminderDueSoonEnabled, reminder_due_soon_days AS reminderDueSoonDays, reminder_send_minute AS reminderSendMinute, reminder_send_empty AS reminderSendEmpty, daily_goal_minutes AS dailyGoalMinutes FROM planner_settings WHERE user_id = ? LIMIT 1").bind(USER_ID).first<ReminderSettings>();
  return row ? { ...DEFAULT_REMINDER_SETTINGS, ...row } : DEFAULT_REMINDER_SETTINGS;
};

async function reportMinutes(db: D1Database, date: string, now: Date): Promise<number> {
  const [stored, active] = await db.batch<{ minutes?: number; startedAt?: string }>([
    db.prepare("SELECT COALESCE(SUM(duration_minutes),0) AS minutes FROM focus_sessions WHERE user_id = ? AND mode = 'FOCUS' AND planner_date = ?").bind(USER_ID, date),
    db.prepare("SELECT started_at AS startedAt FROM active_timers WHERE user_id = ?").bind(USER_ID),
  ]);
  const minutes = Number(stored.results[0]?.minutes ?? 0);
  const start = active.results[0]?.startedAt;
  const startMs = typeof start === "string" ? Date.parse(start) : NaN;
  const running = Number.isFinite(startMs)
    ? finalizeRange(startMs, now.getTime()).segments.filter(segment => segment.plannerDate === date).reduce((sum, segment) => sum + segment.durationMinutes, 0)
    : 0;
  return Math.max(0, minutes) + running;
}

export const createDiscordSender = (webhookUrl: string) => async (payload: DiscordReminderPayload) => {
  let response: Response;
  try {
    response = await fetch(webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), redirect: "error", signal: AbortSignal.timeout(10_000) });
  } catch {
    throw new DiscordDeliveryUnknown("Discord delivery could not be confirmed.");
  }
  if (response.status >= 500 || response.status === 408) throw new DiscordDeliveryUnknown("Discord delivery could not be confirmed.");
  if (!response.ok) throw new Error("Discord notification rejected.");
};

/** Authenticated preview reads the same report as the scheduled job; never sends. */
export async function previewDailyReport(env: Bindings, now = new Date()) {
  const plannerDate = getReminderPlannerDate(now);
  const settings = await loadReminderSettings(env.DB);
  const todos = await loadReportTodos(env.DB, plannerDate, settings.reminderDueSoonDays);
  const targets = selectIncompleteTodoReminderTargets(todos, plannerDate, settings);
  const payload = buildDailyReport(todos, targets, plannerDate, await reportMinutes(env.DB, plannerDate, now), settings.dailyGoalMinutes ?? 0);
  const enabled = Boolean(settings.reminderTodayEnabled || settings.reminderOverdueEnabled || settings.reminderDueSoonEnabled);
  return { configured: Boolean(env.DISCORD_WEBHOOK_URL), enabled, wouldSend: enabled && (targets.length > 0 || Boolean(settings.reminderSendEmpty)), payload };
}

/** Test uses a separate per-day claim, never consumes the scheduled report claim. */
export async function sendTestDailyReport(env: Bindings, now = new Date()): Promise<ReminderRunResult> {
  if (!env.DISCORD_WEBHOOK_URL) return { status: "missing-secret", count: 0 };
  const { payload } = await previewDailyReport(env, now);
  const store = createD1NotificationStore(env.DB);
  const claim = await store.claim(getReminderPlannerDate(now), "discord-test", now);
  if (!claim) return { status: "duplicate", count: 0 };
  payload.content = "🧪 Tern 테스트 발송";
  if (payload.embeds?.[0]) {
    payload.embeds[0].title = "테스트 · 일일 리포트";
    payload.embeds[0].footer.text = "테스트 발송 · 정기 리포트와 별도";
  }
  try { await createDiscordSender(env.DISCORD_WEBHOOK_URL)(payload); }
  catch (error) {
    if (error instanceof DiscordDeliveryUnknown) return { status: "delivery-unknown", count: 0 };
    try { await store.release(claim); } catch { console.error("[reminder] Test claim release failed."); }
    return { status: "failed", count: 0 };
  }
  try { if (await store.markSent(claim, now)) return { status: "sent", count: 0 }; } catch { /* Keep claim to avoid duplicates. */ }
  return { status: "sent-unconfirmed", count: 0 };
}

export async function runDiscordIncompleteTodoReminder(env: Bindings, now = new Date()): Promise<ReminderRunResult> {
  if (!env.DISCORD_WEBHOOK_URL) return { status: "missing-secret", count: 0 };
  const plannerDate = getReminderPlannerDate(now);
  const settings = await loadReminderSettings(env.DB);
  if (!isReportDue(now, normalizeReportMinute(settings.reminderSendMinute))) return { status: "disabled", count: 0 };
  return executeIncompleteTodoReminder({
    webhookUrl: env.DISCORD_WEBHOOK_URL,
    plannerDate,
    now,
    settings,
    loadTodos: (date) => loadReportTodos(env.DB, date, settings.reminderDueSoonDays),
    buildReport: async (targets, todos) => buildDailyReport(todos, targets, plannerDate, await reportMinutes(env.DB, plannerDate, now), settings.dailyGoalMinutes ?? 0),
    store: createD1NotificationStore(env.DB),
    send: createDiscordSender(env.DISCORD_WEBHOOK_URL),
  });
}

export async function runDueTodoReminders(env: Bindings, now = new Date()): Promise<{ sent: number; failed: number }> {
  if (!env.DISCORD_WEBHOOK_URL) return { sent: 0, failed: 0 };
  const nowIso = now.toISOString();
  const due = await env.DB.prepare(`SELECT r.id, r.todo_id AS todoId, t.title
    FROM todo_reminders r JOIN todos t ON t.id = r.todo_id
    WHERE r.user_id = ? AND r.status = 'PENDING' AND r.remind_at <= ?
      AND r.delivery_mode IN ('DISCORD', 'BOTH')
      AND t.completed = 0 AND t.archived = 0
      AND r.claim_token IS NULL
    ORDER BY r.remind_at ASC LIMIT 25`).bind(USER_ID, nowIso).all<{ id: string; todoId: string; title: string }>();
  let sent = 0, failed = 0;
  for (const reminder of due.results || []) {
    const token = crypto.randomUUID();
    const claim = await env.DB.prepare(`UPDATE todo_reminders SET claim_token = ?, claimed_at = ?, updated_at = ?
      WHERE id = ? AND user_id = ? AND status = 'PENDING' AND remind_at <= ?
        AND delivery_mode IN ('DISCORD', 'BOTH')
        AND claim_token IS NULL
        AND EXISTS (SELECT 1 FROM todos WHERE id = todo_reminders.todo_id AND completed = 0 AND archived = 0)`)
      .bind(token, nowIso, nowIso, reminder.id, USER_ID, nowIso).run();
    if (claim.meta.changes !== 1) continue;
    try {
      const payload = { content: `🔔 Todo 알림\n${sanitizeTitle(reminder.title) || "제목 없음"}`, allowed_mentions: { parse: [] } };
      const response = await fetch(env.DISCORD_WEBHOOK_URL, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000), redirect: "error",
      });
      if (response.status === 429) {
        await env.DB.prepare(`UPDATE todo_reminders SET claim_token = NULL, claimed_at = NULL, updated_at = ?
          WHERE id = ? AND status = 'PENDING' AND claim_token = ?`).bind(nowIso, reminder.id, token).run();
        failed++;
        continue;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        await env.DB.prepare(`UPDATE todo_reminders SET status = 'CANCELLED', claim_token = NULL, claimed_at = NULL, updated_at = ?
          WHERE id = ? AND status = 'PENDING' AND delivery_mode = 'DISCORD' AND claim_token = ?`).bind(nowIso, reminder.id, token).run();
        failed++;
        continue;
      }
      if (!response.ok) throw new Error("Discord notification failed.");
      const updated = await env.DB.prepare(`UPDATE todo_reminders SET status = 'SENT', sent_at = ?, claim_token = NULL, claimed_at = NULL, updated_at = ?
        WHERE id = ? AND status = 'PENDING' AND claim_token = ?`).bind(nowIso, nowIso, reminder.id, token).run();
      if (updated.meta.changes === 1) sent++;
    } catch {
      failed++;
      // Keep the claim if Discord may already have delivered the message, including
      // when marking it sent fails. Saving a new reminder explicitly clears it.
      console.error("[todo-reminder] Delivery could not be confirmed; automatic retry is disabled.");
    }
  }
  return { sent, failed };
}

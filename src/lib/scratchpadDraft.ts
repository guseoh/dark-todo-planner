import { formatKoreanDate } from "./date";

export const SCRATCHPAD_DRAFT_KEY = "dark-todo-planner:scratchpad-recovery";

export type ScratchpadDraft = { content: string; savedAt: number };

export function formatScratchpadDateHeading(date: string) {
  return `${date} (${formatKoreanDate(date, "EEE")})`;
}

export function formatScratchpadDateDivider(date: string) {
  return `\n### ${formatScratchpadDateHeading(date)}\n\n\n---\n`;
}

export function buildSourceDateDivider(content: string, cursorPos: number, date: string) {
  const before = content.slice(0, cursorPos);
  const after = content.slice(cursorPos);
  const leading = before.length === 0 || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const bodyPrefix = `${leading}### ${formatScratchpadDateHeading(date)}\n\n`;
  const trailing = `${after && !after.startsWith("\n") ? "\n" : ""}`;
  const insertion = `${bodyPrefix}\n---\n${trailing}`;
  return {
    nextContent: `${before}${insertion}${after}`,
    nextCursor: before.length + bodyPrefix.length,
  };
}

export function parseScratchpadDraft(raw: string | null): ScratchpadDraft | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const draft = value as Record<string, unknown>;
    if (typeof draft.content !== "string" || draft.content.length > 2_000_000) return null;
    if (typeof draft.savedAt !== "number" || !Number.isFinite(draft.savedAt) || draft.savedAt <= 0) return null;
    return { content: draft.content, savedAt: draft.savedAt };
  } catch {
    return null;
  }
}

export const isScratchpadRecoveryNeeded = (draft: ScratchpadDraft | null, serverContent: string) =>
  draft !== null && draft.content !== serverContent;

export type ReminderDelivery = "DISCORD" | "DESKTOP" | "BOTH";
export type Reminder = { remindAt: string; status: "PENDING" | "SENT" | "CANCELLED"; sentAt: string | null; deliveryMode?: ReminderDelivery };
/** Whether this PC shows Windows notifications: only the installed app can, and only when the setting is on. */
export type DesktopReminderState = "unavailable" | "off" | "on";
export type ReminderDraft = { at: string; delivery: ReminderDelivery };

export const REMINDER_PAST_ERROR = "알림은 지금 이후 시각으로 정하세요.";

/** ISO time → the local value a datetime-local input uses. */
export const toDateTimeInput = (value?: string) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

/** What the form starts from. A cancelled reminder is no reminder; a new one defaults to a channel that can deliver. */
export const reminderDraft = (reminder: Reminder | null, discordConfigured: boolean, desktop: DesktopReminderState): ReminderDraft => ({
  at: reminder && reminder.status !== "CANCELLED" ? toDateTimeInput(reminder.remindAt) : "",
  delivery: reminder?.deliveryMode ?? (!discordConfigured && desktop !== "unavailable" ? "DESKTOP" : "DISCORD"),
});

export const reminderChanged = (draft: ReminderDraft, saved: ReminderDraft) =>
  draft.at !== saved.at || Boolean(draft.at) && draft.delivery !== saved.delivery;

/** How the chosen channel behaves, and what stops it. `enable` marks the note that can be fixed on the spot. */
export function reminderNotes(delivery: ReminderDelivery, discordConfigured: boolean, desktop: DesktopReminderState) {
  const notes: Array<{ text: string; warning: boolean; enable?: boolean }> = [];
  if (delivery !== "DISCORD") {
    notes.push(desktop === "on" ? { warning: false, text: "Windows: Tern이 실행 중일 때 표시합니다. 꺼져 있었다면 24시간 안에 다시 열 때 표시합니다." }
      : desktop === "off" ? { warning: true, enable: true, text: "이 PC의 할 일 알림이 꺼져 있어 Windows에 표시되지 않습니다." }
        : { warning: false, text: "Windows 알림은 설치한 Tern 앱에서만 표시됩니다." });
  }
  if (delivery !== "DESKTOP") {
    notes.push(discordConfigured ? { warning: false, text: "Discord: 정한 시각부터 몇 분 안에 한 번 보냅니다." }
      : { warning: true, text: "Discord 웹훅이 설정되지 않아 Discord로는 보내지 않습니다." });
  }
  return notes;
}

/** Windows delivery is never recorded on the server, so a passed time is only reported as passed. */
export function reminderStatus(reminder: Reminder | null, now: number) {
  if (!reminder || reminder.status === "CANCELLED") return "";
  if (reminder.status === "SENT") return "Discord로 보냈습니다.";
  if (Date.parse(reminder.remindAt) > now) return "예약됨";
  return reminder.deliveryMode === "DESKTOP" ? "예약 시각이 지났습니다." : "예약 시각이 지났습니다. Discord 전달은 아직 확인되지 않았습니다.";
}

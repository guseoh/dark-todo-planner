import { useEffect, useState, type RefObject } from "react";
import {
  desktopNotificationsAvailable, NOTIFICATION_PREFERENCES_CHANGED, readNotificationPreferences, writeNotificationPreferences,
} from "../../lib/desktopNotifications";
import { reminderNotes, type DesktopReminderState, type ReminderDelivery, type ReminderDraft } from "../../lib/todoReminder";

const readDesktopState = (): DesktopReminderState =>
  !desktopNotificationsAvailable() ? "unavailable" : readNotificationPreferences().reminders ? "on" : "off";

export function useDesktopReminderState() {
  const [state, setState] = useState(readDesktopState);
  useEffect(() => {
    const reread = () => setState(readDesktopState());
    window.addEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
    return () => window.removeEventListener(NOTIFICATION_PREFERENCES_CHANGED, reread);
  }, []);
  return state;
}

type Props = {
  inputRef: RefObject<HTMLInputElement>;
  draft: ReminderDraft;
  onChange: (draft: ReminderDraft) => void;
  desktop: DesktopReminderState;
  discordConfigured: boolean;
  /** The saved reminder is not known yet, so a time typed now would be overwritten. */
  loading: boolean;
  /** Why the field cannot be used right now, or "". */
  unavailable: string;
  status: string;
  error: string;
};

/** Saved together with the rest of the dialog, so there is no second save button to miss. */
export function TodoReminderField({ inputRef, draft, onChange, desktop, discordConfigured, loading, unavailable, status, error }: Props) {
  const [enableError, setEnableError] = useState("");
  const disabled = loading || Boolean(unavailable);
  const message = error || enableError;
  return (
    <div className="space-y-1 sm:col-span-2" role="group" aria-label="알림">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-xs font-medium text-ui-muted">알림<input ref={inputRef} className="field w-56" type="datetime-local" value={draft.at}
          onChange={(event) => onChange({ ...draft, at: event.target.value })} disabled={disabled} aria-label="알림 시각"
          aria-invalid={Boolean(error)} aria-describedby={message ? "todo-edit-reminder-error" : undefined} /></label>
        {draft.at ? <>
          <select className="field w-auto" aria-label="알림 전달 방식" value={draft.delivery} disabled={disabled}
            onChange={(event) => onChange({ ...draft, delivery: event.target.value as ReminderDelivery })}>
            <option value="DISCORD">Discord</option><option value="DESKTOP">Windows</option><option value="BOTH">Windows와 Discord</option>
          </select>
          <button type="button" className="btn-secondary min-h-9 px-3 py-1 text-xs" disabled={disabled} onClick={() => onChange({ ...draft, at: "" })}>알림 지우기</button>
        </> : null}
        {status ? <span className="text-xs text-ui-muted">{status}</span> : null}
      </div>
      {message ? <p id="todo-edit-reminder-error" role="alert" className="text-xs font-semibold text-danger">{message}</p> : null}
      {unavailable ? <p className="text-xs text-ui-muted">{unavailable}</p> : null}
      {draft.at && !unavailable ? reminderNotes(draft.delivery, discordConfigured, desktop).map(({ text, warning, enable }) => (
        <p key={text} className={`flex flex-wrap items-center gap-2 text-xs ${warning ? "text-warning" : "text-ui-muted"}`}>
          {text}
          {enable ? <button type="button" className="btn-secondary min-h-8 px-2.5 py-1 text-xs" onClick={() => {
            try { writeNotificationPreferences({ ...readNotificationPreferences(), reminders: true }); setEnableError(""); }
            catch { setEnableError("알림 설정을 저장하지 못했습니다."); }
          }}>이 PC에서 켜기</button> : null}
        </p>
      )) : null}
    </div>
  );
}

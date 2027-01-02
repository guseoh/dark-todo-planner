import { Bell, X } from "lucide-react";
import { useRef } from "react";
import { useDismissibleDetails } from "../../hooks/useDismissibleDetails";
import { formatKoreanDate } from "../../lib/date";
import { passedReminderKey, type PassedReminder } from "../../lib/passedReminders";

type Props = {
  items: PassedReminder[];
  onOpen: (todoId: string) => void;
  onSeen: (items: PassedReminder[]) => void;
  activeView?: string;
};

/** Reminders whose time passed while nobody may have been looking. Hidden when there is nothing to check. */
export function PassedRemindersMenu({ items, onOpen, onSeen, activeView }: Props) {
  const menuRef = useRef<HTMLDetailsElement>(null);
  useDismissibleDetails(menuRef, activeView);
  if (!items.length) return null;
  return (
    <details ref={menuRef} className="relative">
      <summary className="ui-icon-button ui-icon-button--neutral h-8 cursor-pointer list-none gap-1 px-2 text-warning" aria-label={`지나간 알림 ${items.length}개`} title="지나간 알림">
        <Bell size={15} aria-hidden="true" /><span className="text-xs font-semibold tabular-nums" aria-hidden="true">{items.length}</span>
      </summary>
      <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-lg border border-ui-divider bg-ui-elevated p-1.5 shadow-xl" role="group" aria-label="지나간 알림 목록">
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <p className="text-xs font-semibold text-ui-text">지나간 알림 <span className="font-normal text-ui-muted">최근 7일 · 미완료</span></p>
          <button type="button" className="text-xs text-ui-muted hover:text-ui-text" onClick={() => onSeen(items)}>모두 확인</button>
        </div>
        <ul className="max-h-80 overflow-y-auto">
          {items.map((item) => (
            <li key={passedReminderKey(item)} className="flex items-center rounded-md hover:bg-ui-hover">
              <button type="button" className="min-w-0 flex-1 px-2 py-2 text-left" onClick={() => {
                if (menuRef.current) menuRef.current.open = false;
                onSeen([item]);
                onOpen(item.todoId);
              }}>
                <span className="block truncate text-sm text-ui-text">{item.title}</span>
                <span className="block text-xs tabular-nums text-ui-muted">
                  {formatKoreanDate(new Date(item.remindAt), "M월 d일 (E) HH:mm")}{item.deliveryMode === "DISCORD" ? " · Discord 전달 미확인" : ""}
                </span>
              </button>
              <button type="button" className="ui-icon-button ui-icon-button--neutral h-8 w-8 shrink-0" aria-label={`${item.title} 알림 확인`} title="목록에서 지우기" onClick={() => onSeen([item])}><X size={14} /></button>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

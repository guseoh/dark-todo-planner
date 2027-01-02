import { useEffect, useMemo, useState } from "react";
import { addDays } from "date-fns";
import { useTimeEntries } from "../../hooks/useTimeEntries";
import { api, jsonBody } from "../../lib/api/client";
import { formatKoreanDate, parseDateKey, toDateKey } from "../../lib/date";
import { formatMinutes } from "../../lib/estimate";
import { formatDuration, totalMs, totalsByCategory } from "../../lib/timeTracking";
import { newWeeklyGoalTitles, plannedMinutes } from "../../lib/weeklyReview";
import type { Category } from "../../types/category";
import type { Goal } from "../../types/goal";
import type { TimeBlock } from "../../types/time";
import type { Todo } from "../../types/todo";
import { ConfirmDialog } from "../common/ConfirmDialog";
import { Modal } from "../common/Modal";

type Notes = { wins: string; blockers: string; nextFocus: string };
const empty: Notes = { wins: "", blockers: "", nextFocus: "" };
const messageOf = (error: unknown) => error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";

type Props = {
  dates: string[];
  todos: Todo[];
  goals: Goal[];
  categories: Category[];
  onMoveTodo: (todo: Todo, date: string) => Promise<boolean>;
  onAddGoal: (input: Partial<Goal> & { title: string }) => Promise<Goal | undefined>;
  onClose: () => void;
};

/** Looks back at one week, then turns what is left into next week's plan. */
export function WeeklyReviewModal({ dates, todos, goals, categories, onMoveTodo, onAddGoal, onClose }: Props) {
  const weekStart = dates[0];
  const weekEnd = dates[6];
  const nextStart = toDateKey(addDays(parseDateKey(weekStart), 7));
  const nextEnd = toDateKey(addDays(parseDateKey(weekStart), 13));
  const { entries, loaded, error: entriesError } = useTimeEntries(weekStart, weekEnd);
  const [planned, setPlanned] = useState<number | null>(null);
  const [saved, setSaved] = useState<Notes | null>(null);
  const [notes, setNotes] = useState<Notes>(empty);
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState("");
  const [message, setMessage] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    let live = true;
    void api<{ weeklyReview: Notes | null }>(`/api/weekly-reviews/${weekStart}`).then(({ weeklyReview }) => {
      if (!live) return;
      const loadedNotes = weeklyReview ? { wins: weeklyReview.wins, blockers: weeklyReview.blockers, nextFocus: weeklyReview.nextFocus } : empty;
      setSaved(loadedNotes);
      setNotes(loadedNotes);
    }).catch((error) => { if (live) setMessage(`리뷰를 불러오지 못했습니다. ${messageOf(error)}`); });
    void api<{ timeBlocks: TimeBlock[] }>(`/api/time-blocks?from=${weekStart}&to=${weekEnd}`)
      .then(({ timeBlocks }) => { if (live) setPlanned(plannedMinutes(timeBlocks)); }).catch(() => undefined);
    return () => { live = false; };
  }, [weekStart, weekEnd]);

  const done = todos.filter((todo) => todo.completed);
  const left = todos.filter((todo) => !todo.completed);
  const totals = useMemo(() => totalsByCategory(entries, dates, categories), [entries, dates, categories]);
  const inWeek = (goal: Goal, start: string, end: string) => goal.type === "WEEKLY" && (!goal.weekStartDate || goal.weekStartDate <= end) && (!goal.weekEndDate || goal.weekEndDate >= start);
  const weekGoals = goals.filter((goal) => inWeek(goal, weekStart, weekEnd));
  const newGoals = newWeeklyGoalTitles(notes.nextFocus, goals.filter((goal) => inWeek(goal, nextStart, nextEnd)));
  const dirty = saved !== null && (Object.keys(empty) as Array<keyof Notes>).some((key) => notes[key] !== saved[key]);

  const save = async () => {
    if (busy || !saved) return;
    setBusy(true);
    setMessage("");
    try {
      await api(`/api/weekly-reviews/${weekStart}`, { method: "PUT", ...jsonBody(notes) });
      setSaved(notes);
      let added = 0;
      for (const title of newGoals) {
        if (await onAddGoal({ title, type: "WEEKLY", weekStartDate: nextStart, weekEndDate: nextEnd, dueDate: nextEnd })) added += 1;
      }
      setMessage(added < newGoals.length ? `리뷰는 저장했지만 다음 주 목표 ${newGoals.length - added}개를 만들지 못했습니다. 다시 저장해 주세요.`
        : added ? `리뷰를 저장하고 다음 주 목표 ${added}개를 만들었습니다.` : "리뷰를 저장했습니다.");
    } catch (error) { setMessage(`저장하지 못했습니다. ${messageOf(error)}`); } finally { setBusy(false); }
  };

  const move = async (todo: Todo) => {
    if (moving) return;
    setMoving(todo.id);
    setMessage("");
    try { if (!await onMoveTodo(todo, nextStart)) setMessage("할 일을 옮기지 못했습니다."); } finally { setMoving(""); }
  };

  const field = (key: keyof Notes, label: string, placeholder: string) => (
    <label className="block text-sm text-ui-secondary">{label}
      <textarea className="field mt-1 min-h-20" value={notes[key]} maxLength={4000} placeholder={placeholder} disabled={!saved || busy}
        onChange={(event) => setNotes((current) => ({ ...current, [key]: event.target.value }))} />
    </label>
  );

  return (
    <Modal title={`주간 리뷰 · ${formatKoreanDate(weekStart, "M.d")} ~ ${formatKoreanDate(weekEnd, "M.d")}`} size="lg" portal onClose={() => { if (dirty) setConfirmClose(true); else onClose(); }}>
      <div className="space-y-5">
        <section aria-label="이번 주 결과" className="space-y-1.5 text-sm text-ui-secondary">
          <p>할 일 <strong className="text-ui-text">{done.length}개 완료</strong> · {left.length}개 남음{weekGoals.length ? ` · 목표 ${weekGoals.filter((goal) => goal.completed).length}/${weekGoals.length} 달성` : ""}</p>
          <p>측정 <strong className="text-ui-text">{entriesError ? "조회 실패" : loaded ? formatDuration(totalMs(totals)) : "조회 중…"}</strong>{planned ? ` · 계획 ${formatMinutes(planned)}` : ""}</p>
          {totals.length ? <p className="text-xs text-ui-muted">{totals.map((item) => `${item.name} ${formatDuration(item.ms)}`).join(" · ")}</p> : null}
        </section>
        {left.length ? (
          <section aria-labelledby="weekly-review-left">
            <h3 id="weekly-review-left" className="text-sm font-semibold text-ui-text">남은 할 일</h3>
            <ul className="mt-1 max-h-48 divide-y divide-ui-divider overflow-y-auto">
              {left.map((todo) => <li key={todo.id} className="flex items-center gap-3 py-1.5">
                <span className="min-w-0 flex-1 truncate text-sm" title={todo.title}>{todo.title}</span>
                <span className="shrink-0 text-xs tabular-nums text-ui-muted">{formatKoreanDate(todo.date, "M.d E")}</span>
                <button type="button" className="btn-secondary shrink-0 text-xs" disabled={Boolean(moving)} onClick={() => void move(todo)}>다음 주로</button>
              </li>)}
            </ul>
          </section>
        ) : null}
        <section className="grid gap-3 sm:grid-cols-2" aria-label="돌아보기">
          {field("wins", "잘된 점", "계속하고 싶은 것")}
          {field("blockers", "막힌 점", "시간이 더 걸렸거나 미룬 이유")}
        </section>
        {field("nextFocus", "다음 주 목표", "한 줄에 하나씩 적으면 다음 주 목표로 만듭니다")}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-ui-divider pt-3">
          {message ? <p role="status" className="mr-auto text-xs text-ui-secondary">{message}</p> : null}
          <button type="button" className="btn-primary" disabled={busy || !saved || (!dirty && !newGoals.length)} onClick={() => void save()}>
            {busy ? "저장 중…" : newGoals.length ? `저장하고 목표 ${newGoals.length}개 만들기` : "저장"}
          </button>
        </div>
      </div>
      <ConfirmDialog open={confirmClose} title="저장하지 않고 닫을까요?" description="방금 적은 리뷰 내용이 사라집니다." confirmLabel="닫기" tone="danger"
        onConfirm={onClose} onCancel={() => setConfirmClose(false)} />
    </Modal>
  );
}

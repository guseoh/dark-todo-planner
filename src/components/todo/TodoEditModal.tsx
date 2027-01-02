import { FormEvent, useEffect, useRef, useState } from "react";
import { addDays } from "date-fns";
import { ExternalLink } from "lucide-react";
import { parseDateKey, todayKey, toDateKey } from "../../lib/date";
import { resolveTodoScheduledDate } from "../../lib/todoScheduledDate";
import { openExternalLink } from "../../lib/externalUrl";
import type { Category } from "../../types/category";
import type { Milestone, Project } from "../../types/project";
import type { Todo, TodoPlanningState, TodoPriority, TodoWorkflowStatus } from "../../types/todo";
import { Modal } from "../common/Modal";
import { SmartTextarea } from "../editor/SmartTextarea";
import { duplicateTodoInput } from "../../lib/duplicateTodo";
import { ESTIMATE_ERROR, formatMinutes, parseEstimateInput } from "../../lib/estimate";
import { api, jsonBody } from "../../lib/api/client";
import { REMINDER_PAST_ERROR, reminderChanged, reminderDraft, reminderStatus } from "../../lib/todoReminder";
import { useTodoWorkflow } from "../../hooks/useTodoWorkflow";
import { TodoReminderField, useDesktopReminderState } from "./TodoReminderField";
import { useTodoQuickActions } from "./TodoQuickActionsContext";
import { TodoWorkflowPanel } from "./TodoWorkflowPanel";

const UNSCHEDULED_DATE = "9999-12-31";
const ESTIMATE_PRESETS = [15, 30, 60, 120];
const safeHttpHref = (value: string) => {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
};

type TodoEditModalProps = {
  todo: Todo | null;
  categories?: Category[];
  projects?: Project[];
  milestones?: Milestone[];
  subtasks?: Todo[];
  onAddSubtask?: (parent: Todo, title: string) => Promise<Todo | undefined> | Todo | undefined;
  onClose: () => void;
  onSave: (id: string, updates: Partial<Omit<Todo, "id" | "createdAt">>) => unknown | Promise<unknown>;
  presentation?: "modal" | "side-panel";
  onToggleSubtask?: (id: string) => void;
};

export function TodoEditModal({ todo, categories = [], projects = [], milestones = [], subtasks, onAddSubtask, onClose, onSave, presentation = "side-panel", onToggleSubtask }: TodoEditModalProps) {
  const actions = useTodoQuickActions();
  const [duplicating, setDuplicating] = useState(false);
  const [duplicateMessage, setDuplicateMessage] = useState("");
  const [title, setTitle] = useState("");
  const [memo, setMemo] = useState("");
  const [date, setDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [estimate, setEstimate] = useState("");
  const [blockReason, setBlockReason] = useState("");
  const [unblockCondition, setUnblockCondition] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("MEDIUM");
  const [categoryId, setCategoryId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [milestoneId, setMilestoneId] = useState("");
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [subtaskBusy, setSubtaskBusy] = useState(false);
  const [subtaskError, setSubtaskError] = useState("");
  const [planningState, setPlanningState] = useState<TodoPlanningState>("SCHEDULED");
  const [workflowStatus, setWorkflowStatus] = useState<TodoWorkflowStatus>("TODO");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [referenceLabel, setReferenceLabel] = useState("");
  const [referenceError, setReferenceError] = useState("");
  const [saving, setSaving] = useState(false);
  const workflowSource = useTodoWorkflow(todo?.id);
  const { workflow, loadError: workflowError, setReminder } = workflowSource;
  const desktopReminders = useDesktopReminderState();
  const discordConfigured = workflow?.reminderDeliveryConfigured !== false;
  const savedReminder = reminderDraft(workflow?.reminder ?? null, discordConfigured, desktopReminders);
  const [reminder, setReminderDraft] = useState(savedReminder);
  const [reminderError, setReminderError] = useState("");
  const reminderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!todo) return;
    setTitle(todo.title);
    setMemo(todo.memo || "");
    setDate(todo.date === UNSCHEDULED_DATE ? "" : todo.date);
    setDueDate(todo.dueDate || "");
    setEstimate(todo.estimateMinutes ? String(todo.estimateMinutes) : "");
    setBlockReason(todo.blockReason || "");
    setUnblockCondition(todo.unblockCondition || "");
    setPriority(todo.priority);
    setCategoryId(todo.categoryId || "");
    setProjectId(todo.projectId || "");
    setMilestoneId(todo.milestoneId || "");
    setSubtaskTitle("");
    setSubtaskError("");
    setPlanningState(todo.planningState || "SCHEDULED");
    setWorkflowStatus(todo.completed ? "DONE" : (todo.workflowStatus && todo.workflowStatus !== "DONE" ? todo.workflowStatus : "TODO"));
    setReferenceUrl(todo.referenceUrl || "");
    setReferenceLabel(todo.referenceLabel || "");
    setReferenceError("");
    setSaving(false);
    setDuplicateMessage("");
  }, [todo]);

  // Only a change of the saved reminder resets the field, so reloading dependencies keeps an unsaved time.
  useEffect(() => { setReminderDraft(savedReminder); setReminderError(""); }, [todo?.id, savedReminder.at, savedReminder.delivery]);

  if (!todo) return null;
  const referenceHref = safeHttpHref(referenceUrl);
  const today = todayKey();
  const tomorrow = toDateKey(addDays(parseDateKey(today), 1));
  const nextWeek = toDateKey(addDays(parseDateKey(today), 7));
  const parsedEstimate = parseEstimateInput(estimate);

  const duplicate = async () => {
    if (!actions?.addTodo || saving || duplicating || todo.archived) return;
    setDuplicating(true); setDuplicateMessage("");
    try {
      const input = duplicateTodoInput(todo);
      if (input.projectId && !projects.some(p => p.id === input.projectId && !p.archived)) input.projectId = undefined;
      if (input.categoryId && !categories.some(c => c.id === input.categoryId)) input.categoryId = undefined;
      const saved = await actions.addTodo(input);
      setDuplicateMessage(saved ? "원본은 그대로 두고 오늘에 새 Todo를 만들었습니다." : "복제 실패. 다시 시도하세요.");
    } catch { setDuplicateMessage("복제 실패. 다시 시도하세요."); }
    finally { setDuplicating(false); }
  };

  const moveToDayOffset = (days: number) => {
    setPlanningState("SCHEDULED");
    setDate(toDateKey(addDays(parseDateKey(todayKey()), days)));
  };

  const addSubtask = async () => {
    if (!todo || !onAddSubtask || !subtaskTitle.trim() || subtaskBusy) return;
    setSubtaskBusy(true);
    setSubtaskError("");
    try {
      const added = await onAddSubtask(todo, subtaskTitle.trim());
      if (added) setSubtaskTitle("");
      else setSubtaskError("하위 작업 추가에 실패했습니다. 다시 시도해 주세요.");
    } catch {
      setSubtaskError("하위 작업 저장에 실패했습니다. 입력은 유지됩니다.");
    } finally {
      setSubtaskBusy(false);
    }
  };

  const reminderUnavailable = todo.completed || todo.archived || workflowStatus === "DONE" ? "완료하거나 보관한 할 일에는 알림을 정할 수 없습니다."
    : workflowError ? "알림 정보를 불러오지 못해 지금은 바꿀 수 없습니다." : "";
  const failReminder = (message: string) => { setReminderError(message); reminderInputRef.current?.focus(); };
  const saveReminder = async () => {
    const remindAt = reminder.at ? new Date(reminder.at).toISOString() : null;
    await api(`/api/todos/${todo.id}/reminder`, { method: "PUT", ...jsonBody({ remindAt, deliveryMode: reminder.delivery }) });
    setReminder(remindAt ? { remindAt, status: "PENDING", sentAt: null, deliveryMode: reminder.delivery } : null);
  };

  const saveTodo = async () => {
    if (!title.trim() || saving || !parsedEstimate.valid) return;
    setReminderError("");
    const saveReminderToo = Boolean(workflow) && !reminderUnavailable && reminderChanged(reminder, savedReminder);
    // A half-typed date reads as empty, which would silently remove or skip the reminder.
    if (!reminderUnavailable && reminderInputRef.current?.validity.badInput) { failReminder("알림 날짜와 시각을 모두 입력하세요."); return; }
    if (saveReminderToo && reminder.at && new Date(reminder.at).getTime() <= Date.now()) { failReminder(REMINDER_PAST_ERROR); return; }
    setSaving(true);
    if (saveReminderToo) {
      // First, because saving the Todo can close this dialog and hide a failure.
      try { await saveReminder(); }
      catch (cause) {
        setSaving(false);
        failReminder(`알림을 저장하지 못했습니다. 다른 변경도 아직 저장하지 않았습니다. ${cause instanceof Error ? cause.message : ""}`.trim());
        return;
      }
    }
    setReferenceError("");
    try {
      const nextFields: Partial<Todo> = {
        title: title.trim(),
        memo: memo || undefined,
        categoryId: categoryId || undefined,
        projectId: projectId || undefined,
        ...(milestones.length || projectId !== (todo.projectId ?? "") ? { milestoneId: milestoneId || undefined } : {}),
        date: planningState === "SCHEDULED" ? resolveTodoScheduledDate(date, todo.date, todayKey()) : UNSCHEDULED_DATE,
        dueDate: dueDate || undefined,
        estimateMinutes: parsedEstimate.minutes,
        blockReason: blockReason.trim() || undefined,
        unblockCondition: unblockCondition.trim() || undefined,
        priority,
        completed: workflowStatus === "DONE",
        planningState,
        workflowStatus,
        referenceUrl: referenceUrl.trim() || undefined,
        referenceLabel: referenceUrl.trim() ? (referenceLabel.trim() || undefined) : undefined,
      };
      const updates = Object.fromEntries(Object.entries(nextFields)
        .filter(([key, value]) => value !== todo[key as keyof Todo]));
      if (!Object.keys(updates).length) { onClose(); return; }
      const saved = await onSave(todo.id, updates);
      if (!saved) {
        setReferenceError("Todo 저장에 실패했습니다. 입력 내용을 유지했으니 다시 시도해주세요.");
        return;
      }
      onClose();
    } catch (error) {
      setReferenceError(error instanceof Error ? error.message : "관련 링크를 저장하지 못했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const isSidePanel = presentation === "side-panel";

  return (
    <Modal
      title="할 일 상세"
      onClose={onClose}
      size={isSidePanel ? "md" : "lg"}
      placement={isSidePanel ? "right" : "center"}
      closeOnBackdrop={isSidePanel}
    >
      <form
        onSubmit={(event: FormEvent) => { event.preventDefault(); void saveTodo(); }}
        onKeyDown={(event) => { if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); void saveTodo(); } }}
        className="space-y-4"
      >
        <div className="space-y-2.5">
          <label className="block space-y-1 text-xs font-medium text-ui-muted">
            제목
            <input
              className="field text-[15px] font-medium text-ui-text"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="할 일 제목"
              data-modal-initial-focus
            />
          </label>
          <div className="todo-detail-quick-bar" role="group" aria-label="빠른 일정 이동">
            <button type="button" className="todo-detail-quick-chip" aria-pressed={planningState === "SCHEDULED" && date === today} onClick={() => moveToDayOffset(0)}>오늘</button>
            <button type="button" className="todo-detail-quick-chip" aria-pressed={planningState === "SCHEDULED" && date === tomorrow} onClick={() => moveToDayOffset(1)}>내일</button>
            <button type="button" className="todo-detail-quick-chip" aria-pressed={planningState === "SCHEDULED" && date === nextWeek} onClick={() => moveToDayOffset(7)}>+1주</button>
            <button type="button" className="todo-detail-quick-chip" aria-pressed={planningState === "SOMEDAY"} onClick={() => { setPlanningState("SOMEDAY"); setDate(""); }}>언젠가</button>
          </div>
        </div>

        <div className="grid gap-3 border-t border-ui-divider pt-3.5 sm:grid-cols-2">
          <label className="space-y-1 text-xs font-medium text-ui-muted">보관 위치<select className="field" value={planningState} onChange={(event) => setPlanningState(event.target.value as TodoPlanningState)}>{planningState === "INBOX" ? <option value="INBOX" disabled>미계획 (기존 데이터)</option> : null}<option value="SCHEDULED">일정</option><option value="SOMEDAY">언젠가</option><option value="WAITING">대기</option></select></label>
          <label className="space-y-1 text-xs font-medium text-ui-muted">작업 상태<select className="field" value={workflowStatus} onChange={(event) => setWorkflowStatus(event.target.value as TodoWorkflowStatus)} aria-describedby="todo-edit-status-help"><option value="TODO">시작 전</option><option value="IN_PROGRESS">진행 중</option><option value="BLOCKED">보류</option><option value="DONE">완료</option></select><span id="todo-edit-status-help" className="sr-only">완료를 고르면 할 일이 완료 처리됩니다.</span></label>

          {workflowStatus === "BLOCKED" || blockReason || unblockCondition ? (
            <div className="grid gap-3 rounded-lg border border-warning/30 bg-warning/[0.05] p-3 sm:col-span-2 sm:grid-cols-2">
              <label className="space-y-1 text-xs font-medium text-ui-secondary">보류 사유<textarea className="field min-h-20 resize-y" value={blockReason} onChange={(event) => setBlockReason(event.target.value)} maxLength={1000} placeholder="무엇 때문에 진행할 수 없나요?" /></label>
              <label className="space-y-1 text-xs font-medium text-ui-secondary">다시 진행할 조건<textarea className="field min-h-20 resize-y" value={unblockCondition} onChange={(event) => setUnblockCondition(event.target.value)} maxLength={1000} placeholder="어떤 일이 해결되면 시작할 수 있나요?" /></label>
            </div>
          ) : null}

          {planningState === "SCHEDULED" ? (
            <label className="space-y-1 text-xs font-medium text-ui-muted">실행일<input className="field" type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
          ) : (
            <div className="flex items-center rounded-md border border-ui-divider bg-ui-inset px-3 py-2 text-xs text-ui-muted">일정으로 옮길 때 실행일을 지정합니다.</div>
          )}
          <label className="space-y-1 text-xs font-medium text-ui-muted">마감일<input className="field" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>

          <div className="sm:col-span-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-xs font-medium text-ui-muted">예상 시간<input className="field w-20" type="text" inputMode="numeric" value={estimate}
                onChange={(event) => setEstimate(event.target.value)} placeholder="미입력" aria-label="예상 시간(분)"
                aria-invalid={!parsedEstimate.valid} aria-describedby={parsedEstimate.valid ? undefined : "todo-edit-estimate-error"} />분</label>
              <div className="todo-detail-quick-bar" role="group" aria-label="예상 시간 빠른 선택">
                {ESTIMATE_PRESETS.map((minutes) => <button key={minutes} type="button" className="todo-detail-quick-chip"
                  aria-pressed={parsedEstimate.minutes === minutes} onClick={() => setEstimate(String(minutes))}>{formatMinutes(minutes)}</button>)}
                {estimate ? <button type="button" className="todo-detail-quick-chip" onClick={() => setEstimate("")}>지우기</button> : null}
              </div>
            </div>
            {parsedEstimate.valid ? null : <p id="todo-edit-estimate-error" role="alert" className="mt-1 text-xs font-semibold text-danger">{ESTIMATE_ERROR}</p>}
          </div>
          <TodoReminderField inputRef={reminderInputRef} draft={reminder} onChange={(next) => { setReminderDraft(next); setReminderError(""); }}
            desktop={desktopReminders} discordConfigured={discordConfigured} loading={!workflow} unavailable={reminderUnavailable}
            status={reminderChanged(reminder, savedReminder) ? "" : reminderStatus(workflow?.reminder ?? null, Date.now())} error={reminderError} />

          <label className="space-y-1 text-xs font-medium text-ui-muted">우선순위<select className="field" value={priority} onChange={(event) => setPriority(event.target.value as TodoPriority)}><option value="LOW">낮음</option><option value="MEDIUM">보통</option><option value="HIGH">높음</option></select></label>
          <label className="space-y-1 text-xs font-medium text-ui-muted">카테고리<select className="field" value={categoryId} onChange={(event) => setCategoryId(event.target.value)}><option value="">미분류</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>

          {projects.length || projectId ? (
            <label className="space-y-1 text-xs font-medium text-ui-muted">프로젝트<select className="field" value={projectId} disabled={Boolean(todo.parentTodoId || subtasks?.length)} onChange={(event) => { setProjectId(event.target.value); setMilestoneId(""); }}><option value="">프로젝트 없음</option>{projects.filter((project) => !project.archived || project.id === projectId).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          ) : null}
          {milestones.length && projectId ? (
            <label className="space-y-1 text-xs font-medium text-ui-muted">
              마일스톤
              <select className="field" value={milestoneId} onChange={(event) => setMilestoneId(event.target.value)}>
                <option value="">미지정</option>
                {milestones.filter((item) => item.projectId === projectId).map((item) =>
                  <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
          ) : null}
        </div>

        <label className="block space-y-1 border-t border-ui-divider pt-3.5 text-xs font-medium text-ui-muted">
          메모
          <SmartTextarea className="field min-h-24 resize-y text-sm leading-6 text-ui-text" value={memo} maxLength={5000} placeholder="세부 메모나 체크리스트를 입력하세요"
            onChange={(value) => { if (value.length <= Math.max(5000, memo.length)) setMemo(value); }} />
        </label>

        {subtasks ? (
          <section className="border-t border-ui-divider pt-3.5" aria-label="하위 작업">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-ui-text">하위 작업</h3>
              <span className="text-xs tabular-nums text-ui-muted">{subtasks.filter(item => item.completed).length}/{subtasks.length} 완료</span>
            </div>
            {subtasks.length ? (
              <ul className="mt-2 space-y-1.5 text-xs text-ui-secondary">
                {subtasks.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    {onToggleSubtask ? <input type="checkbox" aria-label={`${item.title} 완료`} checked={item.completed} onChange={() => onToggleSubtask(item.id)} /> : null}
                    <span className={item.completed ? "line-through opacity-60" : ""}>{item.title}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {onAddSubtask ? (
              <div className="mt-2.5 flex gap-2">
                <input className="field min-w-0 flex-1 text-xs" value={subtaskTitle}
                  onChange={(event) => setSubtaskTitle(event.target.value)}
                  placeholder="하위 작업 추가 후 Enter" aria-label="하위 작업 제목"
                  onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); void addSubtask(); } }} />
                <button type="button" className="btn-secondary text-xs" disabled={subtaskBusy || !subtaskTitle.trim()} onClick={() => void addSubtask()}>
                  {subtaskBusy ? "추가 중" : "추가"}
                </button>
              </div>
            ) : null}
            {subtaskError ? <p role="alert" className="mt-1 text-xs text-danger">{subtaskError}</p> : null}
          </section>
        ) : null}

        <details open={Boolean(referenceUrl || referenceError)} className="rounded-lg border border-ui-divider bg-ui-inset/45 px-3 py-2.5">
          <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-ui-secondary">
            <span>관련 링크{referenceUrl ? " · 연결됨" : ""}</span>
            {referenceHref ? (
              <a href={referenceHref} target="_blank" rel="noreferrer" onClick={(event) => { event.stopPropagation(); openExternalLink(event); }} onAuxClick={openExternalLink} className="inline-flex items-center gap-1 text-ui-focus hover:underline">
                <ExternalLink size={12} />열기
              </a>
            ) : null}
          </summary>
          <div className="mt-2.5 grid gap-2 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <input className="field text-xs" value={referenceLabel} onChange={(event) => setReferenceLabel(event.target.value)} placeholder="링크 이름 (예: GitHub)" aria-label="관련 링크 이름" />
            <input className="field text-xs" type="url" value={referenceUrl} onChange={(event) => { setReferenceUrl(event.target.value); setReferenceError(""); }} placeholder="https://..." aria-label="관련 링크 URL" />
          </div>
          {referenceError ? <p className="mt-1.5 text-xs font-semibold text-danger" role="alert">{referenceError}</p> : null}
        </details>

        <TodoWorkflowPanel todo={todo} source={workflowSource} />

        {actions?.addTodo && !todo.archived ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary text-xs" disabled={saving || duplicating} onClick={() => void duplicate()}>
              {duplicating ? "복제 중…" : "오늘로 복제"}
            </button>
            <span role="status" className="text-xs text-ui-muted">{duplicateMessage}</span>
          </div>
        ) : null}

        <div className="todo-edit-footer sticky -bottom-4 z-10 -mx-5 mt-5 flex flex-col-reverse gap-2 border-t border-ui-divider bg-ui-surface px-5 pb-4 pt-3 sm:flex-row sm:items-center sm:justify-end">
          <span className="hidden text-xs text-ui-muted sm:mr-auto sm:inline">Ctrl+Enter로 저장</span>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>취소</button>
          <button type="submit" className="btn-primary" disabled={!title.trim() || saving || !parsedEstimate.valid}>{saving ? "저장 중..." : "저장"}</button>
        </div>
      </form>
    </Modal>
  );
}

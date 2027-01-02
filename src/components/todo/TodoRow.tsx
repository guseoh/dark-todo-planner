import { Archive, CalendarDays, CheckCircle2, ExternalLink, FileText, MoreHorizontal, Pencil, RotateCcw, SquarePen, Tag, Trash2 } from "lucide-react";
import { SelectField } from "../ui/SelectField";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatKoreanDate, getDdayLabel, getDaysPast, todayKey } from "../../lib/date";
import { formatMinutes } from "../../lib/estimate";
import { isDueSoon, isOverdueByDeadline } from "../../lib/todo";
import { openExternalLink } from "../../lib/externalUrl";
import { planningStateLabels, workflowStatusLabels } from "../../lib/todoLabels";
import type { Todo } from "../../types/todo";
import { PriorityBadge } from "./PriorityBadge";
import { getEntityColor } from "../../lib/entityColor";
import { useTodoQuickActions } from "./TodoQuickActionsContext";
import { QuickSnoozeMenu } from "./QuickSnoozeMenu";
import { TimerToggleButton } from "../timer/TimerToggleButton";
import { useTimeTracking } from "../timer/TimeTrackingContext";

type TodoRowProps = {
  todo: Todo;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onEdit: (todo: Todo) => void;
  onArchive?: (id: string) => void;
  onUnarchive?: (id: string) => void;
  showDate?: boolean;
  showCategoryBadge?: boolean;
  showCategoryMeta?: boolean;
  projectName?: string;
  leadingAction?: ReactNode;
  variant?: "default" | "today";
  dueSoonDays?: number;
  hideMediumPriority?: boolean;
  duplicateCandidate?: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  onSelect?: (id: string) => void;
};

const planningLabel = planningStateLabels;

export function TodoRow({
  todo,
  onToggle,
  onDelete,
  onEdit,
  onArchive,
  onUnarchive,
  showDate = true,
  showCategoryBadge = true,
  showCategoryMeta = false,
  projectName: fallbackProjectName,
  leadingAction,
  variant = "default",
  dueSoonDays = 3,
  hideMediumPriority = false,
  duplicateCandidate = false,
  selectionMode = false,
  selected = false,
  onSelect,
}: TodoRowProps) {
  // Deleting moves the item to the trash and shows an undo toast, so no blocking confirm.
  const handleDelete = () => onDelete(todo.id);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [inlineEdit, setInlineEdit] = useState(false);
  const [inlineBusy, setInlineBusy] = useState(false);
  const [inlineError, setInlineError] = useState("");
  const [inlineTitle, setInlineTitle] = useState("");
  const [inlinePriority, setInlinePriority] = useState(todo.priority);
  const [inlineCategory, setInlineCategory] = useState("");
  const [inlineProject, setInlineProject] = useState("");
  const rowRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        setMenuOpen(false);
        if (menuRef.current?.contains(document.activeElement)) menuRef.current.querySelector<HTMLElement>("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissEscape);
    };
  }, [menuOpen]);

  const actions = useTodoQuickActions();
  const timer = useTimeTracking();
  const beginInline = () => {
    setInlineTitle(todo.title); setInlinePriority(todo.priority); setInlineCategory(todo.categoryId ?? ""); setInlineProject(todo.projectId ?? ""); setInlineError(""); setInlineEdit(true); setMenuOpen(false);
  };
  const finishInline = () => { setInlineEdit(false); window.requestAnimationFrame(() => rowRef.current?.focus()); };
  const saveInline = async () => {
    if (!actions?.updateTodo || inlineBusy || !inlineTitle.trim()) return;
    setInlineBusy(true); setInlineError("");
    try {
      const updated = await actions.updateTodo(todo.id, { title: inlineTitle.trim(), priority: inlinePriority, categoryId: inlineCategory || undefined, projectId: inlineProject || undefined, ...(inlineProject !== (todo.projectId ?? "") ? { milestoneId: undefined } : {}) });
      if (updated) finishInline(); else setInlineError("변경을 저장하지 못했습니다. 입력은 유지됩니다.");
    } catch { setInlineError("저장 실패. 다시 시도하세요."); } finally { setInlineBusy(false); }
  };
  const project = actions?.projects.find(({ id }) => id === todo.projectId);
  const projectName = project?.name ?? fallbackProjectName;
  const today = todayKey();
  const scheduledDaysPast = !todo.completed && todo.planningState === "SCHEDULED" ? getDaysPast(todo.date, today) : 0;
  const overdue = isOverdueByDeadline(todo, today);
  const dueSoon = isDueSoon(todo, today, dueSoonDays);
  const dueDate = todo.dueDate && (variant !== "today" || (!todo.completed && (overdue || dueSoon))) ? todo.dueDate : undefined;
  const memoPreview = todo.memo?.trim().slice(0, 200);
  const estimate = variant === "today" && todo.estimateMinutes ? formatMinutes(todo.estimateMinutes) : "";
  const openOrSelect = () => selectionMode ? onSelect?.(todo.id) : onEdit(todo);
  const showMeta = (todo.priority !== "MEDIUM" || !hideMediumPriority)
    || (!todo.completed && (todo.workflowStatus === "IN_PROGRESS" || todo.workflowStatus === "BLOCKED"))
    || showCategoryBadge || (showCategoryMeta && Boolean(todo.category))
    || todo.planningState !== "SCHEDULED" || todo.archived || duplicateCandidate
    || Boolean(projectName) || (showDate && todo.planningState === "SCHEDULED")
    || Boolean(dueDate || todo.referenceUrl || memoPreview || estimate);

  return (
    <article ref={rowRef} data-todo-row={selectionMode ? undefined : todo.id} tabIndex={selectionMode ? undefined : -1}
      onKeyDown={(event) => {
        if (selectionMode || event.defaultPrevented || event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
        const key = event.key.toLowerCase();
        if (key === "x") onToggle(todo.id);
        else if (key === "t" && actions) void actions.snoozeTodo(todo, { type: "DATE", date: today });
        else if (key === "s" && timer && !timer.busy && !todo.completed && !todo.archived) void (timer.active?.todoId === todo.id ? timer.stop() : timer.start(todo.id));
        else if (key === "e") onEdit(todo);
        else if (key === "delete") onDelete(todo.id);
        else return;
        event.preventDefault();
      }}
      className={`todo-row ${variant === "today" ? "todo-row--today" : ""} group px-1 py-3 transition-colors sm:px-2 ${selected && selectionMode ? "bg-ui-selected" : "bg-transparent hover:bg-ui-hover"}`}>
      <div className="flex min-w-0 items-start gap-1.5 sm:gap-2">
        {leadingAction ? <div className="flex h-10 w-10 shrink-0 items-center justify-center">{leadingAction}</div> : null}
        {selectionMode ? (
          <label className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[4px] transition-colors hover:bg-ui-hover" title={selected ? "선택 해제" : "선택"}>
            <input type="checkbox" className="h-4 w-4 accent-accent-500" checked={selected} onChange={() => onSelect?.(todo.id)} aria-label={`"${todo.title}" 선택`} />
          </label>
        ) : (
          <button type="button" onClick={() => onToggle(todo.id)} className="todo-complete-button flex h-10 w-10 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus" aria-label={todo.completed ? `"${todo.title}" 미완료로 변경` : `"${todo.title}" 완료로 변경`} title={todo.completed ? "미완료로 변경" : "완료로 변경"}>
            <span className={`todo-row__check flex h-[19px] w-[19px] items-center justify-center rounded-full border ${todo.completed ? "todo-row__check--done border-success bg-success text-ink-950" : "border-ink-600 text-transparent group-hover:border-ink-400"}`} aria-hidden="true"><CheckCircle2 size={13} /></span>
          </button>
        )}

        <button type="button" className="todo-row__content min-w-0 flex-1 rounded-[4px] px-1 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus" onClick={openOrSelect} aria-pressed={selectionMode ? selected : undefined}>
          <h4 title={todo.title} className={`todo-row__title ${todo.completed ? "todo-row__title--completed" : ""} min-w-0 break-words text-[14.5px] font-medium leading-6 tracking-[-0.01em] text-ui-text ${todo.completed ? "text-ui-muted line-through" : ""}`}>{todo.title}</h4>
          {todo.memo ? <p className="todo-row__memo mt-0.5 line-clamp-2 whitespace-pre-wrap text-[12.5px] leading-5 text-ui-secondary">{todo.memo}</p> : null}
          {showMeta ? <div className="todo-row__meta mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 empty:hidden text-xs tabular-nums text-ui-secondary">
            {dueDate ? <span className={`todo-row__deadline shrink-0 font-medium ${overdue ? "text-danger" : dueSoon ? "text-warning" : "text-ink-400"}`}>마감 {formatKoreanDate(dueDate, "M/d")} · {overdue ? `${getDaysPast(dueDate, today)}일 지남` : getDdayLabel(dueDate)}</span> : null}
            {memoPreview ? <span className="todo-row__memo-icon hidden shrink-0 xl:inline-flex text-ui-muted" title={memoPreview} role="img" aria-label="메모 있음"><FileText size={12} aria-hidden="true" /></span> : null}
            {!(hideMediumPriority && todo.priority === "MEDIUM") ? <PriorityBadge priority={todo.priority} compact /> : null}
            {!todo.completed && (todo.workflowStatus === "IN_PROGRESS" || todo.workflowStatus === "BLOCKED") ? <span className={todo.workflowStatus === "BLOCKED" ? "font-medium text-danger" : "text-ink-300"}>{workflowStatusLabels[todo.workflowStatus]}</span> : null}
            {estimate ? <span className="shrink-0 tabular-nums">예상 {estimate}</span> : null}
            {showCategoryBadge ? <span>{todo.category?.name || "미분류"}</span> : null}
            {todo.planningState !== "SCHEDULED" ? <span>{planningLabel[todo.planningState]}</span> : null}
            {todo.archived ? <span>보관됨</span> : null}
            {duplicateCandidate ? <span className="font-medium text-warning">중복 후보</span> : null}
            {projectName ? <span className="inline-flex items-center gap-1 font-medium text-ui-secondary"><span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: getEntityColor(project, actions?.projects) }} aria-hidden="true" />{projectName}</span> : null}
            {showCategoryMeta && !showCategoryBadge && todo.category ? <span className="inline-flex items-center gap-1">{variant === "today" ? <Tag size={12} aria-hidden="true" /> : null}{todo.category.name}</span> : null}
            {showDate && todo.planningState === "SCHEDULED" ? <span className={`inline-flex items-center gap-1 ${scheduledDaysPast ? "text-danger" : ""}`}><CalendarDays size={12} />{formatKoreanDate(todo.date, "M월 d일 E")}{scheduledDaysPast ? ` · ${scheduledDaysPast}일 지남` : ""}</span> : null}
            {todo.referenceUrl ? <span className="inline-flex items-center gap-1 font-medium text-accent-300"><ExternalLink size={11} />{todo.referenceLabel || "관련 링크"}</span> : null}
          </div> : null}
        </button>

        {!selectionMode && variant === "today" ? (
          <div className="todo-row__actions flex shrink-0 items-center gap-0.5">
            <TimerToggleButton todo={todo} />
            <QuickSnoozeMenu todo={todo} />
            <details ref={menuRef} open={menuOpen} onToggle={(event) => setMenuOpen(event.currentTarget.open)} className="todo-row__more relative z-10 shrink-0">
              <summary className="ui-icon-button ui-icon-button--neutral h-8 w-8 cursor-pointer list-none" aria-label={`"${todo.title}" 더보기`} title="작업 메뉴">
                <MoreHorizontal size={16} />
              </summary>
              <div className="todo-row__menu absolute right-0 top-full z-40 mt-1 min-w-44 rounded-lg border border-ui-divider bg-ui-elevated p-1.5 shadow-xl" role="group" aria-label={`"${todo.title}" 작업 메뉴`}>
                <button type="button" className="todo-row__menu-action" onClick={() => { onEdit(todo); setMenuOpen(false); }} aria-label={`"${todo.title}" 수정`}>
                  <SquarePen size={14} />상세 편집
                </button>
                {!todo.archived && actions?.updateTodo ? (
                  <button type="button" className="todo-row__menu-action" onClick={beginInline} aria-label={`${todo.title} 인라인 수정`}>
                    <Pencil size={14} />빠른 수정
                  </button>
                ) : null}
                {todo.referenceUrl ? <a href={todo.referenceUrl} target="_blank" rel="noreferrer" onClick={openExternalLink} onAuxClick={openExternalLink} className="todo-row__menu-action" aria-label={`"${todo.title}" 관련 링크 열기`}><ExternalLink size={14} />관련 링크</a> : null}
                <button type="button" className="todo-row__menu-action ui-menu-action--danger text-danger hover:bg-danger/10" onClick={() => { handleDelete(); setMenuOpen(false); }} aria-label={`"${todo.title}" 휴지통으로 이동`} title="휴지통으로 이동">
                  <Trash2 size={14} />삭제
                </button>
              </div>
            </details>
          </div>
        ) : !selectionMode ? (
          <div className="todo-row__actions flex shrink-0 flex-wrap items-center justify-end gap-0.5">
            <TimerToggleButton todo={todo} />
            <QuickSnoozeMenu todo={todo} />
            {todo.referenceUrl ? <a href={todo.referenceUrl} target="_blank" rel="noreferrer" onClick={openExternalLink} onAuxClick={openExternalLink} className="icon-btn h-8 w-8" aria-label={`"${todo.title}" 관련 링크 열기`} title={todo.referenceLabel || "관련 링크 열기"}><ExternalLink size={13} /></a> : null}
            {todo.archived && onUnarchive ? <button type="button" className="icon-btn h-8 w-8" onClick={() => onUnarchive(todo.id)} aria-label={`"${todo.title}" 보관 해제`}><RotateCcw size={13} /></button> : null}
            {!todo.archived && todo.completed && onArchive ? <button type="button" className="icon-btn h-8 w-8" onClick={() => onArchive(todo.id)} aria-label={`"${todo.title}" Todo 보관`}><Archive size={13} /></button> : null}
            <button type="button" className="icon-btn h-8 w-8 hover:text-ui-text" onClick={() => onEdit(todo)} aria-label={`"${todo.title}" 수정`} title="상세 편집"><SquarePen size={13} /></button>
            <button type="button" className="icon-btn h-8 w-8 hover:text-danger focus-visible:text-danger" onClick={handleDelete} aria-label={`"${todo.title}" 휴지통으로 이동`} title="휴지통으로 이동"><Trash2 size={13} /></button>
          </div>
        ) : null}
      </div>
      {inlineEdit && !selectionMode ? <form className="ml-10 mt-2 flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void saveInline(); }} onKeyDown={event => { if (event.key === "Escape" && !inlineBusy && !event.nativeEvent.isComposing) { event.stopPropagation(); finishInline(); } if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}>
        <input className="field h-8 min-h-8 min-w-32 flex-1 text-xs" aria-label="제목 빠른 수정" value={inlineTitle} onChange={event => setInlineTitle(event.target.value)} autoFocus maxLength={200} disabled={inlineBusy} />
        <SelectField className="h-8 min-h-8 w-auto text-xs" aria-label="우선순위 빠른 수정" value={inlinePriority} onChange={event => setInlinePriority(event.target.value as Todo["priority"])} disabled={inlineBusy}><option value="LOW">낮음</option><option value="MEDIUM">보통</option><option value="HIGH">높음</option></SelectField>
        <SelectField className="h-8 min-h-8 w-auto text-xs" aria-label="카테고리 빠른 수정" value={inlineCategory} onChange={event => setInlineCategory(event.target.value)} disabled={inlineBusy}><option value="">미분류</option>{actions?.categories.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</SelectField>
        <SelectField className="h-8 min-h-8 w-auto text-xs" aria-label="프로젝트 빠른 수정" value={inlineProject} onChange={event => setInlineProject(event.target.value)} disabled={inlineBusy || Boolean(todo.parentTodoId)}><option value="">미지정</option>{actions?.projects.filter(item => !item.archived || item.id === todo.projectId).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</SelectField>
        <button type="submit" className="btn-primary ui-button--sm" disabled={inlineBusy || !inlineTitle.trim()}>저장</button>
        <button type="button" className="btn-secondary ui-button--sm" disabled={inlineBusy} onClick={finishInline}>취소</button>
        {inlineError ? <span role="alert" className="w-full text-xs text-danger">{inlineError}</span> : null}
      </form> : null}
    </article>
  );
}

import { useDismissibleDetails } from "../../hooks/useDismissibleDetails";
import { FormEvent, useEffect, useId, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { CalendarDays, Check, ChevronDown, Flag, FolderKanban, Plus, SlidersHorizontal, Tags, X } from "lucide-react";
import { addDays } from "date-fns";
import { parseDateKey, todayKey, toDateKey } from "../../lib/date";
import { ESTIMATE_ERROR, parseEstimateInput } from "../../lib/estimate";
import { parseQuickTodoDraft } from "../../lib/quickAdd";
import type { Category } from "../../types/category";
import type { Project } from "../../types/project";
import type { Todo, TodoInput, TodoPlanningState, TodoPriority } from "../../types/todo";
import { makeTodoTemplate, readTodoTemplates, TODO_TEMPLATE_KEY } from "../../lib/todoTemplates";
import { useSyncedWorkspaceItems } from "../../hooks/useSyncedWorkspaceItems";
import { TodoDetailFields } from "./TodoDetailFields";

const UNSCHEDULED_DATE = "9999-12-31";

type InlineMenuOption = { value: string; label: string };

function InlineSelectMenu({
  label, value, options, icon, menuRef, className = "", disabled = false, onOpen, onChange,
}: {
  label: string;
  value: string;
  options: InlineMenuOption[];
  icon: ReactNode;
  menuRef: RefObject<HTMLDetailsElement>;
  className?: string;
  disabled?: boolean;
  onOpen: (current: HTMLDetailsElement | null) => void;
  onChange: (value: string) => void;
}) {
  const currentLabel = value ? (options.find((option) => option.value === value)?.label ?? label)
    : (label === "카테고리" && options[0]?.label === "미분류" ? "카테고리" : (options[0]?.label ?? label));

  return (
    <details ref={menuRef} className={`todo-composer-chip-menu todo-composer-chip-menu--select ${className}`}
      data-composer-selection={label} data-selected-value={value}>
      <summary className="todo-composer-chip" aria-label={`${label} 선택`}
        aria-disabled={disabled} title={`${label}: ${currentLabel}`}
        onClick={(event) => {
          if (disabled) { event.preventDefault(); return; }
          onOpen(menuRef.current);
        }}>
        {icon}
        <span className="todo-composer-chip__value" title={currentLabel}>{currentLabel}</span>
        <ChevronDown size={12} className="todo-composer-chip__chevron" aria-hidden="true" />
      </summary>
      <div className="todo-composer-chip-menu__panel todo-composer-chip-menu__panel--options"
        role="group" aria-label={`${label} 선택 항목`}>
        {options.map((option) => (
          <button key={option.value} type="button"
            className="todo-composer-chip-menu__option"
            aria-pressed={option.value === value} disabled={disabled}
            onClick={() => {
              onChange(option.value);
              if (menuRef.current) {
                menuRef.current.open = false;
                menuRef.current.querySelector("summary")?.focus();
              }
            }}>
            <span className="todo-composer-chip-menu__option-label">{option.label}</span>
            <Check size={13} aria-hidden="true"
              className={option.value === value ? "todo-composer-chip-menu__check--visible" : "todo-composer-chip-menu__check"} />
          </button>
        ))}
      </div>
    </details>
  );
}


type TodoFormProps = {
  onAdd: (todo: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  defaultDate?: string;
  compact?: boolean;
  submitLabel?: string;
  categories?: Category[];
  projects?: Project[];
  defaultCategoryId?: string;
  defaultProjectId?: string;
  defaultPlanningState?: TodoPlanningState;
  showSyntaxHint?: boolean;
  lockCategory?: boolean;
  collapsible?: boolean;
  /** Display the inline composer immediately and retain it after adding a task. */
  alwaysOpen?: boolean;
  todayCompact?: boolean;
  onCancel?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  layout?: "inline" | "stacked";
};

export function TodoForm({
  onAdd,
  defaultDate,
  compact = false,
  submitLabel = "추가",
  categories = [],
  projects = [],
  defaultCategoryId = "",
  defaultProjectId = "",
  defaultPlanningState = "SCHEDULED",
  showSyntaxHint = true,
  lockCategory = false,
  collapsible = false,
  alwaysOpen = false,
  todayCompact = false,
  onCancel,
  placeholder,
  autoFocus = false,
  layout = "inline",
}: TodoFormProps) {
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const dateMenuRef = useRef<HTMLDetailsElement | null>(null);
  const priorityMenuRef = useRef<HTMLDetailsElement | null>(null);
  const projectMenuRef = useRef<HTMLDetailsElement | null>(null);
  const categoryMenuRef = useRef<HTMLDetailsElement | null>(null);
  const detailsId = useId();
  const [titleFocused, setTitleFocused] = useState(false);
  const [title, setTitleText] = useState("");
  // Recognized words the user chose to keep as plain title text. Retyping a word makes it recognizable again.
  const [keptWords, setKeptWords] = useState<string[]>([]);
  const setTitle = (next: string) => {
    setTitleText(next);
    setKeptWords((words) => words.filter((word) => next.includes(word)));
  };
  const [memo, setMemo] = useState("");
  const [date, setDate] = useState(defaultDate || todayKey());
  const [dueDate, setDueDate] = useState("");
  const [estimate, setEstimate] = useState("");
  const [priority, setPriority] = useState<TodoPriority>("MEDIUM");
  const [categoryId, setCategoryId] = useState(defaultCategoryId);
  const [projectId, setProjectId] = useState(defaultProjectId);
  const [planningState, setPlanningState] = useState<TodoPlanningState>(defaultPlanningState);
  const [showDetails, setShowDetails] = useState(!compact);
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(!collapsible || alwaysOpen);
  const [composing, setComposing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const { items: templates, error: templateError, refresh: refreshTemplates, change: changeTemplate } =
    useSyncedWorkspaceItems("/api/task-templates", TODO_TEMPLATE_KEY, () => readTodoTemplates(localStorage), expanded && showDetails);
  const [templateId, setTemplateId] = useState("");
  const [templateNotice, setTemplateNotice] = useState("");

  useEffect(() => { setDate(defaultDate || todayKey()); }, [defaultDate]);
  useEffect(() => { if (collapsible && expanded && !alwaysOpen) titleInputRef.current?.focus(); }, [collapsible, expanded, alwaysOpen]);
  useEffect(() => { setCategoryId(defaultCategoryId); }, [defaultCategoryId]);
  useEffect(() => { setProjectId(defaultProjectId); }, [defaultProjectId]);
  useEffect(() => { setPlanningState(defaultPlanningState); }, [defaultPlanningState]);
  useDismissibleDetails(dateMenuRef, expanded);
  useDismissibleDetails(priorityMenuRef, expanded);
  useDismissibleDetails(projectMenuRef, expanded);
  useDismissibleDetails(categoryMenuRef, expanded);

  const today = todayKey();
  const { todo: parsed, chips } = parseQuickTodoDraft(title, today, {
    categories: lockCategory ? [] : categories,
    projects,
    planningState,
  }, keptWords);

  const parsedEstimate = parseEstimateInput(estimate);
  const inheritedCategoryId = projects.find(project => project.id === (parsed.projectId ?? projectId))?.defaultCategoryId;
  const effectiveCategoryId = (lockCategory ? categoryId : (parsed.categoryId ?? categoryId)) || (categories.some(category => category.id === inheritedCategoryId) ? inheritedCategoryId : undefined);
  const defaultCategoryLabel = categories.find(category => category.id === inheritedCategoryId)?.name;
  const automaticCategoryLabel = defaultCategoryLabel ? `자동 · ${defaultCategoryLabel}` : "미분류";

  const saveTemplate = async () => {
    if (!parsed.title.trim()) return;
    const template = makeTodoTemplate(crypto.randomUUID(), { title: parsed.title, memo, priority: parsed.priority ?? priority, projectId: (parsed.projectId ?? projectId) || undefined, categoryId: lockCategory ? categoryId || undefined : (parsed.categoryId ?? categoryId) || undefined });
    if (await changeTemplate("PUT", template.id, template)) { setTemplateId(template.id); setTemplateNotice("템플릿을 서버에 저장했습니다."); }
  };
  const loadTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find(item => item.id === id);
    if (!template) return;
    setTitle(template.title); setMemo(template.memo); setPriority(template.priority);
    setDate(defaultDate || todayKey()); setDueDate(""); setEstimate(""); setPlanningState(defaultPlanningState);
    setProjectId(projects.some(item => item.id === template.projectId && !item.archived) ? template.projectId! : defaultProjectId);
    if (!lockCategory) setCategoryId(categories.some(item => item.id === template.categoryId) ? template.categoryId! : defaultCategoryId);
    setShowDetails(true); titleInputRef.current?.focus();
  };
  const reset = () => {
    setTemplateId("");
    setTemplateNotice("");
    setTitle("");
    setMemo("");
    setDate(defaultDate || todayKey());
    setDueDate("");
    setEstimate("");
    setPriority("MEDIUM");
    setCategoryId(defaultCategoryId);
    setProjectId(defaultProjectId);
    setPlanningState(defaultPlanningState);
    if (compact) setShowDetails(false);
  };

  const [addedElsewhere, setAddedElsewhere] = useState("");
  useEffect(() => {
    if (!addedElsewhere) return undefined;
    const timer = window.setTimeout(() => setAddedElsewhere(""), 8000);
    return () => window.clearTimeout(timer);
  }, [addedElsewhere]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || composing) return;
    if (!parsed.title) {
      titleInputRef.current?.focus();
      return;
    }

    if (!parsedEstimate.valid) { setShowDetails(true); return; }

    const nextPlanningState = parsed.planningState ?? planningState;
    const nextDate = parsed.date || date || defaultDate || todayKey();

    const input: TodoInput = {
      title: parsed.title,
      categoryId: effectiveCategoryId,
      projectId: (parsed.projectId ?? projectId) || undefined,
      memo,
      date: nextPlanningState === "SCHEDULED" ? nextDate : UNSCHEDULED_DATE,
      dueDate: parsed.dueDate || dueDate || undefined,
      estimateMinutes: parsed.estimateMinutes ?? parsedEstimate.minutes,
      plannedStart: parsed.plannedStart,
      planningState: nextPlanningState,
      priority: parsed.priority || priority,
    };
    setSaving(true);
    setSaveError("");
    try {
      const created = await onAdd(input);
      if (!created) {
        setSaveError("Todo 저장에 실패했습니다. 작성 중인 내용은 유지됩니다.");
        return;
      }
      // Today's composer only lists today's work: say where a differently dated item went.
      if (todayCompact && defaultDate) {
        const where = input.planningState === "SOMEDAY" ? "언젠가"
          : input.planningState === "WAITING" ? "대기"
            : input.date && input.date !== defaultDate ? `${Number(input.date.slice(5, 7))}월 ${Number(input.date.slice(8, 10))}일` : "";
        setAddedElsewhere(where ? `"${input.title}" 할 일을 ${where}에 추가했습니다. 오늘 목록에는 보이지 않습니다.` : "");
      }
      reset();
      if (collapsible && !alwaysOpen) setExpanded(false);
      else window.requestAnimationFrame(() => titleInputRef.current?.focus());
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Todo 저장 중 오류가 발생했습니다.");
    } finally {
      setSaving(false);
    }
  };

  const tomorrow = toDateKey(addDays(parseDateKey(today), 1));
  const dateLabel = planningState === "SOMEDAY" ? "언젠가"
    : planningState === "WAITING" ? "대기"
      : date === today ? "오늘" : date === tomorrow ? "내일"
        : date ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일` : "날짜 선택";
  const closeMenus = (except?: HTMLDetailsElement | null) => {
    [dateMenuRef, priorityMenuRef, projectMenuRef, categoryMenuRef].forEach((menu) => {
      if (menu.current && menu.current !== except) menu.current.open = false;
    });
  };
  const chooseDate = (nextDate: string) => {
    setDate(nextDate);
    setPlanningState("SCHEDULED");
    closeMenus();
  };
  const choosePlanning = (next: TodoPlanningState) => {
    setPlanningState(next);
    closeMenus();
  };
  const closeComposer = () => {
    setExpanded(false);
    setShowDetails(false);
    closeMenus();
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  if (collapsible && !expanded) {
    return (
      <button ref={triggerRef} type="button" className="todo-composer-trigger" onClick={() => setExpanded(true)}
        aria-label="할 일 추가" aria-expanded={false} data-todo-composer-trigger="true">
        <Plus size={17} aria-hidden="true" />
        <span>할 일 추가</span>
      </button>
    );
  }

  const hasTitle = Boolean(title.trim());

  return (
    <form onSubmit={handleSubmit} className={`todo-composer-form ${collapsible ? "todo-composer-form--inline" : ""} ${todayCompact ? "todo-composer-form--today-compact" : ""} ${layout === "stacked" ? "todo-composer-form--stacked" : ""}`}
      aria-label="Todo 빠른 추가"
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229 || composing)) {
          event.preventDefault();
          return;
        }
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !composing) {
          const openMenu = [dateMenuRef, priorityMenuRef, projectMenuRef, categoryMenuRef].find((menu) => menu.current?.open);
          if (openMenu?.current) {
            event.preventDefault();
            event.stopPropagation();
            closeMenus();
            openMenu.current.querySelector("summary")?.focus();
            return;
          }
        }
        if (event.key === "Escape" && onCancel && !saving && !event.nativeEvent.isComposing && !composing) {
          event.preventDefault();
          onCancel();
          return;
        }
        if (event.key === "Escape" && collapsible && !alwaysOpen && !saving && !event.nativeEvent.isComposing && !composing) {
          event.preventDefault();
          closeComposer();
        }
      }}>
      <div className="todo-composer-form__main">
        <div className="todo-composer-form__title flex items-center gap-2">
          {todayCompact ? <Plus size={16} className="shrink-0 text-ui-muted" aria-hidden="true" /> : null}
          <input
            ref={titleInputRef}
            data-quick-todo-input="true"
            className="todo-composer-form__input"
            value={title}
            onChange={(event) => { setTitle(event.target.value); if (saveError) setSaveError(""); }}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            autoFocus={autoFocus}
            onFocus={() => setTitleFocused(true)}
            onBlur={() => setTitleFocused(false)}
            placeholder={placeholder ?? (alwaysOpen ? "할 일을 입력하고 Enter (예: 내일 !high @프로젝트)" : collapsible ? "할 일 이름" : "무엇을 할 예정인가요?")}
            aria-label="Todo 제목"
          />
        </div>
        {collapsible ? (
          <button
            type="submit"
            className={`todo-composer-form__submit ${hasTitle ? "todo-composer-form__submit--active" : "todo-composer-form__submit--quiet"}`}
            disabled={saving || composing || !hasTitle}
            aria-label={submitLabel}
          >
            {saving ? "저장 중..." : submitLabel}
          </button>
        ) : null}
        {!lockCategory && !collapsible ? (
          <select className="todo-composer-form__category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} aria-label="카테고리 선택">
            <option value="">{automaticCategoryLabel}</option>
            {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select>
        ) : null}
        {!collapsible ? (
          <button type="submit" className={`${hasTitle ? "btn-primary" : "btn-secondary"} todo-composer-form__submit`} disabled={saving}>
            <Plus size={16} aria-hidden="true" />{saving ? "저장 중..." : submitLabel}
          </button>
        ) : null}
      </div>
      <div className={collapsible ? "todo-composer-form__meta-row" : "todo-composer-form__meta-row--standard"}>
      {collapsible ? (
        <div className="todo-composer-form__chips" role="group" aria-label="빠른 일정 및 분류">
          <details className="todo-composer-chip-menu todo-composer-chip-menu--date" ref={dateMenuRef}>
            <summary className="todo-composer-chip" aria-label="날짜 선택" title="실행 날짜 및 계획 상태 지정" onClick={() => closeMenus(dateMenuRef.current)}>
              <CalendarDays size={14} aria-hidden="true" />
              <span>{dateLabel}</span>
              <ChevronDown size={12} aria-hidden="true" />
            </summary>
            <div className="todo-composer-chip-menu__panel" role="group" aria-label="날짜 빠른 선택">
              <button type="button" onClick={() => chooseDate(today)}>오늘</button>
              <button type="button" onClick={() => chooseDate(tomorrow)}>내일</button>
              <button type="button" onClick={() => chooseDate(toDateKey(addDays(parseDateKey(today), 7)))}>다음 주</button>
              <label className="todo-composer-chip-menu__date">
                <span>직접 지정</span>
                <input type="date" value={date} aria-label="실행 날짜"
                  onChange={(event) => chooseDate(event.target.value || today)} disabled={saving} />
              </label>
              <div className="todo-composer-chip-menu__divider" />
              <button type="button" onClick={() => choosePlanning("SOMEDAY")}>언젠가</button>
              <button type="button" onClick={() => choosePlanning("WAITING")}>대기</button>
            </div>
          </details>
          {todayCompact ? (
            <div className="todo-priority-segment" role="group" aria-label="우선순위">
              {([
                { value: "LOW", label: "낮음" },
                { value: "MEDIUM", label: "보통" },
                { value: "HIGH", label: "높음" },
              ] as const).map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className="todo-priority-segment__btn"
                  data-priority={option.value}
                  aria-pressed={priority === option.value}
                  disabled={saving}
                  onClick={() => setPriority(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          ) : (
          <InlineSelectMenu label="우선순위" value={priority} menuRef={priorityMenuRef}
            icon={<Flag size={14} aria-hidden="true" />}
            className={priority === "HIGH" ? "todo-composer-chip-menu--urgent" : ""}
            options={[{ value: "LOW", label: "낮음" }, { value: "MEDIUM", label: "보통" }, { value: "HIGH", label: "높음" }]}
            disabled={saving} onOpen={closeMenus} onChange={(value) => setPriority(value as TodoPriority)} />
          )}
          <InlineSelectMenu label="프로젝트" value={projectId} menuRef={projectMenuRef}
            icon={<FolderKanban size={14} aria-hidden="true" />} className="todo-composer-chip-menu--project"
            options={[{ value: "", label: "프로젝트" }, ...projects
              .filter((project) => !project.archived || project.id === projectId)
              .map((project) => ({ value: project.id, label: project.name }))]}
            disabled={saving} onOpen={closeMenus} onChange={setProjectId} />
          <InlineSelectMenu label="카테고리" value={categoryId} menuRef={categoryMenuRef}
            icon={<Tags size={14} aria-hidden="true" />} className="todo-composer-chip-menu--category"
            options={[{ value: "", label: automaticCategoryLabel }, ...categories.map((category) => ({
              value: category.id, label: category.name,
            }))]}
            disabled={saving || lockCategory} onOpen={closeMenus} onChange={setCategoryId} />
        </div>
      ) : null}
      <div className={`todo-composer-form__footer ${collapsible ? "todo-composer-form__footer--inline" : ""}`}>
        <button type="button" className="todo-composer-form__toggle"
          onClick={() => { closeMenus(); setShowDetails((value) => !value); }} aria-expanded={showDetails} aria-controls={detailsId}>
          {collapsible ? <SlidersHorizontal size={14} aria-hidden="true" /> : <ChevronDown className={showDetails ? "rotate-180 transition-transform" : "transition-transform"} size={14} aria-hidden="true" />}
          {showDetails ? "상세 닫기" : "상세 옵션"}
        </button>
        {onCancel ? <button type="button" className="todo-composer-form__toggle" onClick={onCancel} disabled={saving}>취소</button> : null}
        {collapsible && !alwaysOpen ? (
          <div className="todo-composer-form__actions">
            <button type="button" className="todo-composer-form__toggle todo-composer-form__cancel" onClick={closeComposer} disabled={saving}>취소</button>
          </div>
        ) : !showDetails && !showSyntaxHint && !collapsible ? <span className="todo-composer-form__hint">Enter로 추가 · Esc로 닫기</span> : null}
      </div>
      </div>
      {chips.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="빠른 문법 적용">
          {chips.map(({ start, end, text, value }) => (
            <span key={start} className="todo-composer-token">
              <button type="button" aria-label={`${text} 인식 해제`} title="인식만 해제하고 단어는 제목에 남깁니다"
                onClick={() => { setKeptWords((words) => [...words, text]); titleInputRef.current?.focus(); }}>
                {text === value ? text : `${text} · ${value}`}
              </button>
              <button type="button" aria-label={`${text} 지우기`} title="제목에서 단어를 지웁니다"
                onClick={() => { setTitle(title.slice(0, start) + title.slice(end)); titleInputRef.current?.focus(); }}>
                <X size={12} aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
      {saveError ? <p role="alert" className="mt-2 text-xs font-semibold text-danger">{saveError}</p> : null}
      <p role="status" className={addedElsewhere ? "mt-2 text-xs text-ui-secondary" : "sr-only"}>{addedElsewhere}</p>
      {showSyntaxHint && titleFocused ? (
        <p className="todo-composer-form__syntax-hint mt-2 text-[11px] leading-5 text-ui-muted">
          빠른 문법: 내일 · 다음주 금요일 · 1/5 · 오후 3시 · 30분 · !high · @프로젝트 · +카테고리 · due:금요일 · 언젠가 / 대기
        </p>
      ) : null}
      <div id={detailsId} hidden={!showDetails}>
        {showDetails ? <div className="flex flex-wrap items-center gap-2 border-t border-ui-divider py-2">
          <select className="field min-h-8 w-auto text-xs" aria-label="Todo 템플릿" value={templateId} disabled={saving} onChange={event => loadTemplate(event.target.value)} onFocus={() => void refreshTemplates()}><option value="">템플릿 불러오기</option>{templates.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select>
          <button type="button" className="btn-secondary text-xs" disabled={saving || !parsed.title.trim()} onClick={saveTemplate}>템플릿 저장</button>
          <button type="button" className="btn-secondary text-xs" disabled={saving || !templateId} onClick={async () => {
            if (await changeTemplate("DELETE", templateId)) { setTemplateId(""); setTemplateNotice(""); }
          }}>삭제</button>
          {templateNotice ? <span role="status" className="text-xs text-ui-muted">{templateNotice}</span> : null}
          {templateError ? <span role="status" className="text-xs text-danger">{templateError}</span> : null}
        </div> : null}
        {showDetails ? (
          <TodoDetailFields
            date={date}
            dueDate={dueDate}
            priority={priority}
            categoryId={categoryId}
            projectId={projectId}
            planningState={planningState}
            estimate={estimate}
            estimateError={parsedEstimate.valid ? "" : ESTIMATE_ERROR}
            memo={memo}
            categories={categories}
            projects={projects}
            showCategory={!lockCategory}
            compact={collapsible}
            hideDueDate={false}
            onDateChange={setDate}
            onDueDateChange={setDueDate}
            onPriorityChange={setPriority}
            onCategoryChange={setCategoryId}
            onProjectChange={setProjectId}
            onPlanningStateChange={setPlanningState}
            onEstimateChange={setEstimate}
            onMemoChange={setMemo}
          />
        ) : null}
      </div>
    </form>
  );
}

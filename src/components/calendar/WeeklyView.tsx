import { WeeklyTimetable } from "./WeeklyTimetable";
import { WeeklyReviewModal } from "./WeeklyReviewModal";
import { UnscheduledCalendarTodos } from "./UnscheduledCalendarTodos";
import type { Project } from "../../types/project";
import { useEffect, useMemo, useState } from "react";
import { CalendarCheck2, ChevronDown, ChevronLeft, ChevronRight, Clock, Plus } from "lucide-react";
import { addWeeks } from "date-fns";
import { calculateRate, formatCompletionRate } from "../../lib/todo";
import { formatKoreanDate, getWeekDays, parseDateKey, toDateKey, todayKey } from "../../lib/date";
import type { Todo, TodoInput } from "../../types/todo";
import type { Category } from "../../types/category";
import type { Goal } from "../../types/goal";
import { GoalChecklist } from "../goal/GoalChecklist";
import { Modal } from "../common/Modal";
import { DayTimeline } from "../timer/DayTimeline";
import { InlineTodoAdd } from "../todo/InlineTodoAdd";
import { TodoEditModal } from "../todo/TodoEditModal";
import { TodoRow } from "../todo/TodoRow";

type WeeklyViewProps = {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  onReloadTodos: () => Promise<void>;
  todos?: Todo[];
  projects?: Project[];
  getTodosByDate: (date: string) => Todo[];
  onAdd: (todo: TodoInput) => Promise<Todo | undefined> | Todo | undefined;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdate: (id: string, updates: Partial<Omit<Todo, "id" | "createdAt">>) => Promise<Todo | undefined> | Todo | undefined | void;
  onAddGoal: (input: Partial<Goal> & { title: string }) => Promise<Goal | undefined>;
  onUpdateGoal: (id: string, updates: Partial<Omit<Goal, "id" | "createdAt">>) => Promise<Goal | undefined>;
  onToggleGoal: (id: string) => Promise<boolean>;
  onDeleteGoal: (id: string) => Promise<boolean>;
  categories?: Category[];
  goals?: Goal[];
};

const dayLabelTone = (index: number) => {
  if (index === 5) return "text-ink-400";
  if (index === 6) return "text-danger";
  return "text-ink-300";
};

export function WeeklyView({
  selectedDate,
  onSelectDate: setSelectedDate,
  onReloadTodos,
  todos = [],
  projects = [],
  getTodosByDate,
  onAdd,
  onToggle,
  onDelete,
  onUpdate,
  onAddGoal,
  onUpdateGoal,
  onToggleGoal,
  onDeleteGoal,
  categories = [],
  goals = [],
}: WeeklyViewProps) {
  // The 03:00 planner-day rollover triggers a rerender in App; derive visible
  // dates from the current planner day rather than freezing them at mount.
  const today = todayKey();
  const currentWeek = toDateKey(getWeekDays(parseDateKey(today))[0]);
  const weekDays = useMemo(
    () => getWeekDays(parseDateKey(selectedDate)),
    [selectedDate],
  );
  const weekDateKeys = useMemo(() => weekDays.map(toDateKey), [weekDays]);
  const weekStart = weekDateKeys[0];
  const weekEnd = weekDateKeys[6];
  const weekTodos = useMemo(() => weekDateKeys.flatMap((date) => getTodosByDate(date)), [weekDateKeys, getTodosByDate]);

  const moveWeek = (delta: number) => {
    const next = toDateKey(addWeeks(parseDateKey(weekStart), delta));
    setSelectedDate(next === currentWeek ? today : next);
  };
  const backToThisWeek = () => {
    setSelectedDate(today);
  };
  const [addingDate, setAddingDate] = useState<string | null>(null);
  const [editingTodo, setEditingTodo] = useState<Todo | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [showReview, setShowReview] = useState(false);
  const [showTimeline, setShowTimeline] = useState(false);

  const weekRate = calculateRate(weekTodos);
  const weekActiveCount = weekTodos.filter((todo) => !todo.completed).length;
  const weeklyGoals = goals.filter(
    (goal) =>
      goal.type === "WEEKLY" &&
      (!goal.weekStartDate || goal.weekStartDate <= weekEnd) &&
      (!goal.weekEndDate || goal.weekEndDate >= weekStart),
  );
  const completedWeeklyGoals = weeklyGoals.filter((goal) => goal.completed).length;
  const selectedTodos = getTodosByDate(selectedDate);
  const selectedActiveTodos = selectedTodos.filter((todo) => !todo.completed);
  const selectedCompletedTodos = selectedTodos.filter((todo) => todo.completed);

  const daySummaries = weekDays.map((day, index) => {
    const date = toDateKey(day);
    const dayTodos = getTodosByDate(date);
    const active = dayTodos.filter((todo) => !todo.completed).length;
    return {
      date,
      day,
      index,
      total: dayTodos.length,
      active,
      completed: dayTodos.length - active,
      high: dayTodos.filter((todo) => !todo.completed && todo.priority === "HIGH").length,
    };
  });

  useEffect(() => {
    setAddingDate(null);
    setShowCompleted(false);
  }, [selectedDate]);

  const schedule = async (todo: Todo, date: string) =>
    Boolean(await onUpdate(todo.id, { date, planningState: "SCHEDULED" }));

  return (
    <div className="weekly-workspace calendar-v4-week space-y-4 xl:space-y-0">
      <section className="calendar-v4-week-toolbar" aria-labelledby="week-summary-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 id="week-summary-title" className="text-base font-semibold text-ui-text">
              {weekStart === currentWeek ? "이번 주" : "선택한 주"} {formatKoreanDate(weekStart, "M.d")} ~ {formatKoreanDate(weekEnd, "M.d")}
            </h3>
            <p className="text-xs tabular-nums text-ui-secondary">
              {weekActiveCount}개 미완료 · {formatCompletionRate(weekTodos.length, weekRate)} 완료
            </p>
          </div>
          <div className="flex items-center gap-1.5" aria-label="주간 이동">
            <button type="button" className="btn-secondary min-h-9 px-2 text-xs" onClick={() => setShowReview(true)}>주간 리뷰</button>
            <button type="button" className="icon-btn min-h-9 min-w-9" onClick={() => moveWeek(-1)} aria-label="이전 주"><ChevronLeft size={17} /></button>
            <button type="button" className="icon-btn min-h-9 min-w-9" onClick={() => moveWeek(1)} aria-label="다음 주"><ChevronRight size={17} /></button>
            <button type="button" className="btn-secondary min-h-9 px-2 text-xs" onClick={backToThisWeek}>오늘</button>
          </div>
        </div>
      </section>
      <section className="space-y-3 xl:hidden" aria-labelledby="week-days-title">
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <CalendarCheck2 size={17} className="text-accent-300" />
              <h3 id="week-days-title" className="text-sm font-bold text-ink-100">7일 흐름</h3>
            </div>
            <p className="mt-1 text-xs text-ink-500">날짜를 선택하면 아래에서 해당 날짜의 할 일을 관리할 수 있습니다.</p>
          </div>
        </div>

        <div className="calendar-v4-week-scroll"><div className="weekly-days-grid calendar-v4-week-days grid min-w-[560px] grid-cols-7 gap-1">
          {daySummaries.map(({ date, day, index, active, completed }) => {
            const selected = date === selectedDate;
            const isToday = date === today;
            return (
              <button
                key={date}
                type="button"
                className={`weekly-day calendar-v4-week-day min-w-0 rounded-md border border-ui-divider px-2.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ui-focus ${
                  selected
                    ? "bg-ui-selected text-ui-text"
                    : "bg-transparent hover:bg-ui-hover"
                }`}
                onClick={() => setSelectedDate(date)}
                aria-pressed={selected}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-xs font-bold ${selected ? "text-ink-100" : dayLabelTone(index)}`}>{formatKoreanDate(day, "E요일")}</span>
                  {isToday ? <span className="border-b border-ui-focus text-xs font-medium text-ui-secondary">오늘</span> : null}
                </div>
                <p className="mt-0.5 text-xs tabular-nums text-ink-500">{formatKoreanDate(day, "M월 d일")}</p>
                <div className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-xs tabular-nums">
                  <span className={active ? "font-bold text-warning" : "text-ink-600"}>미완료 {active}</span>
                  <span className="text-ink-500">완료 {completed}</span>

                </div>
              </button>
            );
          })}
        </div></div>
      </section>

      <WeeklyTimetable dates={weekDateKeys} selectedDate={selectedDate} todos={todos} projects={projects}
        onSelect={setSelectedDate} onOpenTodo={setEditingTodo} onSchedule={schedule} onReloadTodos={onReloadTodos} />
      <section className="app-card calendar-week-right py-4" aria-labelledby="selected-day-title">
        <UnscheduledCalendarTodos todos={todos} onAssign={(todo) => schedule(todo, selectedDate)} />
        <div className="calendar-week-right__heading flex flex-col gap-3 border-b border-ui-divider pb-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 id="selected-day-title" className="text-base font-bold text-ink-100">{formatKoreanDate(selectedDate, "M월 d일 EEEE")}</h3>
            <p className="mt-0.5 text-xs tabular-nums text-ink-500">미완료 {selectedActiveTodos.length}개 · 완료 {selectedCompletedTodos.length}개</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setAddingDate((current) => current === selectedDate ? null : selectedDate)}
            >
              <Plus size={15} />{addingDate === selectedDate ? "추가 닫기" : "이 날짜에 추가"}
            </button>
            <button type="button" className="btn-secondary text-xs" onClick={() => setShowTimeline(true)}>
              <Clock size={15} />하루 타임라인
            </button>
          </div>
        </div>

        {addingDate === selectedDate ? (
          <div className="mt-3">
            <InlineTodoAdd
              defaultDate={selectedDate}
              layout="inline"
              placeholder="선택한 날짜에 할 일 추가"
              onAdd={onAdd}
              onCancel={() => setAddingDate(null)}
            />
          </div>
        ) : null}

        <div className="mt-3 space-y-1.5">
          {selectedActiveTodos.length ? (
            selectedActiveTodos.map((todo) => (
              <TodoRow
                key={todo.id}
                todo={todo}
                onToggle={onToggle}
                onDelete={onDelete}
                onEdit={setEditingTodo}
                showDate={false}
                showCategoryBadge={false}
                showCategoryMeta
                hideMediumPriority
              />
            ))
          ) : (
            <div className="border-t border-ui-divider px-2 py-6 text-left">
              <p className="text-sm font-semibold text-ink-400">미완료 할 일이 없습니다.</p>
              <p className="mt-1 text-xs text-ink-600">다른 날짜를 선택하거나 새 할 일을 추가할 수 있습니다.</p>
            </div>
          )}
        </div>

        {selectedCompletedTodos.length ? (
          <div className="mt-3 border-t border-ink-700/50 pt-2.5">
            <button
              type="button"
              className="flex min-h-9 w-full items-center justify-between rounded-md px-2 text-left text-xs font-semibold text-ink-400 transition hover:bg-ink-900/70 hover:text-ink-200"
              onClick={() => setShowCompleted((value) => !value)}
              aria-expanded={showCompleted}
            >
              <span>완료 {selectedCompletedTodos.length}개</span>
              <ChevronDown size={14} className={`transition-transform ${showCompleted ? "rotate-180" : ""}`} aria-hidden="true" />
            </button>
            {showCompleted ? (
              <div className="mt-1.5 space-y-1.5">
                {selectedCompletedTodos.map((todo) => (
                  <TodoRow
                    key={todo.id}
                    todo={todo}
                    onToggle={onToggle}
                    onDelete={onDelete}
                    onEdit={setEditingTodo}
                    showDate={false}
                    showCategoryBadge={false}
                    showCategoryMeta
                    hideMediumPriority
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <details className="calendar-v4-week-goals">
        <summary className="flex min-h-9 cursor-pointer items-center justify-between gap-2 text-sm font-semibold text-ui-secondary">
          <span>이번 주 목표 {completedWeeklyGoals}/{weeklyGoals.length}{weeklyGoals[0] ? ` · ${weeklyGoals[0].title}` : ""}</span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="mt-3">
<div className="w-full">
        <GoalChecklist
          title={weekStart === currentWeek ? "이번 주 목표" : "선택한 주 목표"}
          goals={weeklyGoals}
          type="WEEKLY"
          addDefaults={{ weekStartDate: weekStart, weekEndDate: weekEnd, dueDate: weekEnd }}
          placeholder="이번 주에 끝낼 핵심 목표"
          emptyTitle="이번 주 목표가 없습니다."
          onAdd={onAddGoal}
          onUpdate={onUpdateGoal}
          onToggle={onToggleGoal}
          onDelete={onDeleteGoal}
        />
      </div>
        </div>
      </details>

      {showReview ? <WeeklyReviewModal dates={weekDateKeys} todos={weekTodos} goals={goals} categories={categories}
        onMoveTodo={schedule} onAddGoal={onAddGoal} onClose={() => setShowReview(false)} /> : null}
      {showTimeline ? (
        <Modal portal title={`${formatKoreanDate(selectedDate, "M월 d일")} 하루 타임라인`} description="새벽 3시부터 다음 날 새벽 3시까지 측정한 시간을 카테고리별로 보여줍니다." size="lg" closeOnBackdrop onClose={() => setShowTimeline(false)}>
          <DayTimeline date={selectedDate} categories={categories} todos={todos} />
        </Modal>
      ) : null}

      <TodoEditModal
        todo={editingTodo}
        categories={categories}
        projects={projects}
        onClose={() => setEditingTodo(null)}
        onSave={onUpdate}
      />
    </div>
  );
}

import type { Category } from "../../types/category";
import type { Project } from "../../types/project";
import type { TodoPlanningState, TodoPriority } from "../../types/todo";
import { MarkdownEditor } from "../editor/MarkdownEditor";
import { SelectField } from "../ui/SelectField";

type TodoDetailFieldsProps = {
  date: string;
  dueDate: string;
  priority: TodoPriority;
  categoryId: string;
  projectId: string;
  planningState: TodoPlanningState;
  estimate: string;
  estimateError?: string;
  memo: string;
  categories: Category[];
  projects?: Project[];
  showCategory?: boolean;
  /** With the quick chips visible, only what the chips cannot set (due date, memo) is shown, in one compact row. */
  compact?: boolean;
  hideDueDate?: boolean;
  onDateChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onPriorityChange: (value: TodoPriority) => void;
  onCategoryChange: (value: string) => void;
  onProjectChange: (value: string) => void;
  onPlanningStateChange: (value: TodoPlanningState) => void;
  onEstimateChange: (value: string) => void;
  onMemoChange: (value: string) => void;
};

export function TodoDetailFields({
  date,
  dueDate,
  priority,
  categoryId,
  projectId,
  planningState,
  estimate,
  estimateError = "",
  memo,
  categories,
  projects = [],
  showCategory = true,
  compact = false,
  hideDueDate = false,
  onDateChange,
  onDueDateChange,
  onPriorityChange,
  onCategoryChange,
  onProjectChange,
  onPlanningStateChange,
  onEstimateChange,
  onMemoChange,
}: TodoDetailFieldsProps) {
  const estimateField = (
    <label className="todo-composer-details__field todo-composer-details__field--estimate">예상 시간(분)
      <input className="field" type="text" inputMode="numeric" value={estimate} placeholder="미입력"
        aria-invalid={Boolean(estimateError)} onChange={(event) => onEstimateChange(event.target.value)} />
      {estimateError ? <span role="alert" className="text-xs font-semibold text-danger">{estimateError}</span> : null}
    </label>
  );
  if (compact) {
    return (
      <div className={`todo-composer-details todo-composer-details--compact ${hideDueDate ? "todo-composer-details--memo-only" : ""}`} role="group" aria-label="Todo 상세 옵션">
        {!hideDueDate ? <label className="todo-composer-details__field todo-composer-details__field--due">마감일
          <input className="field" type="date" value={dueDate} onChange={(event) => onDueDateChange(event.target.value)} />
        </label> : null}
        {estimateField}
        <label className="todo-composer-details__field todo-composer-details__field--memo">메모
          <textarea className="field" rows={1} value={memo} maxLength={2000} aria-label="Todo 메모"
            placeholder="필요한 내용만 간단히 기록하세요" onChange={(event) => onMemoChange(event.target.value)} />
        </label>
      </div>
    );
  }
  return (
    <div className="todo-composer-details" role="group" aria-label="Todo 상세 옵션">
      <fieldset className="todo-composer-details__group">
        <legend className="todo-composer-details__legend">일정</legend>
        <div className="todo-composer-details__grid">
          {planningState === "SCHEDULED" ? (
            <label className="todo-composer-details__field">실행일
              <input className="field" type="date" value={date} onChange={(event) => onDateChange(event.target.value)} />
            </label>
          ) : (
            <div className="todo-composer-details__note"><span>실행일 없음</span><p>일정으로 옮길 때 날짜를 지정합니다.</p></div>
          )}
          {!hideDueDate ? <label className="todo-composer-details__field">마감일
            <input className="field" type="date" value={dueDate} onChange={(event) => onDueDateChange(event.target.value)} />
          </label> : null}
          {estimateField}
        </div>
      </fieldset>
      <fieldset className="todo-composer-details__group">
        <legend className="todo-composer-details__legend">분류</legend>
        <div className="todo-composer-details__grid">
          <label className="todo-composer-details__field">보관 위치
            <SelectField wrapperClassName="w-full" value={planningState} onChange={(event) => onPlanningStateChange(event.target.value as TodoPlanningState)}>
              <option value="SCHEDULED">일정</option><option value="SOMEDAY">언젠가</option><option value="WAITING">대기</option>
            </SelectField>
          </label>
          <label className="todo-composer-details__field">프로젝트
            <SelectField wrapperClassName="w-full" value={projectId} onChange={(event) => onProjectChange(event.target.value)}>
              <option value="">프로젝트 없음</option>
              {projects.filter((project) => !project.archived).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </SelectField>
          </label>
          <label className="todo-composer-details__field">우선순위
            <SelectField wrapperClassName="w-full" value={priority} onChange={(event) => onPriorityChange(event.target.value as TodoPriority)}>
              <option value="LOW">낮음</option><option value="MEDIUM">보통</option><option value="HIGH">높음</option>
            </SelectField>
          </label>
          {showCategory ? (
            <label className="todo-composer-details__field">카테고리
              <SelectField wrapperClassName="w-full" value={categoryId} onChange={(event) => onCategoryChange(event.target.value)}>
                <option value="">미분류</option>
                {categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
              </SelectField>
            </label>
          ) : null}
        </div>
      </fieldset>
      <fieldset className="todo-composer-details__group todo-composer-details__group--memo">
        <legend className="todo-composer-details__legend">메모</legend>
        <MarkdownEditor value={memo} onChange={onMemoChange} aria-label="Todo 메모" placeholder="필요한 내용만 간단히 기록하세요" />
      </fieldset>
    </div>
  );
}

import { addDays } from "date-fns";
import { PLANNER_DAY_START_HOUR, parseDateKey, toDateKey } from "./date";
import { MAX_ESTIMATE_MINUTES, formatMinutes } from "./estimate";
import type { TodoPlanningState, TodoPriority } from "../types/todo";

export type QuickTodoReference = {
  id: string;
  name: string;
};

export type QuickTodoContext = {
  categories?: QuickTodoReference[];
  projects?: QuickTodoReference[];
  /** Where the form currently files the Todo, when the text itself does not say. */
  planningState?: TodoPlanningState;
};

export type QuickTodoTokens = {
  title: string;
  date?: string;
  dueDate?: string;
  /** "HH:mm" on the timetable of `date` (or of the form's date). */
  plannedStart?: string;
  estimateMinutes?: number;
  priority?: TodoPriority;
  planningState?: TodoPlanningState;
  categoryId?: string;
  projectId?: string;
};

const priorityTokens: Array<[RegExp, TodoPriority]> = [
  [/!(?:high|높음)(?=\s|$)/gi, "HIGH"],
  [/!(?:medium|보통)(?=\s|$)/gi, "MEDIUM"],
  [/!(?:low|낮음)(?=\s|$)/gi, "LOW"],
];

const planningTokens: Array<[RegExp, TodoPlanningState]> = [
  [/(?:^|\s)(?:someday|언젠가)(?=\s|$)/gi, "SOMEDAY"],
  [/(?:^|\s)(?:waiting|대기)(?=\s|$)/gi, "WAITING"],
];

const normalizeWhitespace = (value: string) => value.replace(/\s+/g, " ").trim();
const normalizeReferenceName = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase();

/** Title text whose recognition is off: matches no pattern, and is restored in the saved title. */
const KEPT = "\uE000";

const WEEKDAYS = "월화수목금토일";
const DATE_WORD = "오늘|내일|모레";
const CALENDAR_DATE = `(?:(?:다다음|다음|이번)\\s?주\\s?)?[${WEEKDAYS}]요일|\\d{1,2}/\\d{1,2}|\\d{1,2}월\\s?\\d{1,2}일`;
const DATE_EXPRESSION = `\\d{4}-\\d{2}-\\d{2}|${DATE_WORD}|${CALENDAR_DATE}`;
/** "매주 금요일", "지난주 금요일", "첫째 금요일": a weekday described by the word before it is not the coming one. */
const QUALIFIED_WEEKDAY = /(?:지난|저번|이번|다음|매|첫|마지막|째|주|\d월|\d일)\s*$/;
/** "금요일 전까지", "오후 3시 이후": a boundary, not the moment itself. */
const BOUNDARY_AFTER = /^\s*(?:마다|전|전에|전까지|이전|이후|까지|부터)(?=\s|$)/;
/** "30분 전", "1시간 이내": relative to something else, not how long the work takes. */
const NOT_A_LENGTH_AFTER = /^\s*(?:전|뒤|후|이후|이내|안|이상|이하|정도|마다|단위|남|넘|일찍|늦)/;

/** A date only when it can mean one day; anything ambiguous stays in the title. */
const resolveDate = (value: string, plannerToday: string): string | undefined => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const today = parseDateKey(plannerToday);
  const word = ["오늘", "내일", "모레"].indexOf(value);
  if (word >= 0) return toDateKey(addDays(today, word));

  const weekday = value.match(new RegExp(`^(?:(다다음|다음|이번)\\s?주\\s?)?([${WEEKDAYS}])요일$`));
  if (weekday) {
    const todayIndex = (today.getDay() + 6) % 7; // weeks start on Monday, as in the calendar
    const ahead = WEEKDAYS.indexOf(weekday[2]) - todayIndex;
    // "금요일" typed on a Friday could be today or next week.
    if (!weekday[1]) return ahead === 0 ? undefined : toDateKey(addDays(today, (ahead + 7) % 7));
    const offset = ahead + { 이번: 0, 다음: 7, 다다음: 14 }[weekday[1] as "이번" | "다음" | "다다음"];
    return offset < 0 ? undefined : toDateKey(addDays(today, offset));
  }

  const monthDay = value.match(/^(\d{1,2})(?:\/|월\s?)(\d{1,2})일?$/);
  if (!monthDay) return undefined;
  const inYear = (year: number) => {
    const key = `${year}-${monthDay[1].padStart(2, "0")}-${monthDay[2].padStart(2, "0")}`;
    const date = parseDateKey(key);
    return !Number.isNaN(date.getTime()) && toDateKey(date) === key ? key : undefined;
  };
  const thisYear = inYear(today.getFullYear());
  if (thisYear && thisYear >= plannerToday) return thisYear;
  // "1/5" in December is next month, but "1/5" on January 10 is more likely a past date or a fraction.
  const nextYear = inYear(today.getFullYear() + 1);
  return nextYear && nextYear <= toDateKey(addDays(today, 183)) ? nextYear : undefined;
};

/** "HH:mm" when the half of the day is clear. Times before 03:00 belong to the previous planner day, so they are left alone. */
const resolveTime = (match: RegExpMatchArray): string | undefined => {
  const [, meridiem, hourText, minuteText, half, colonMinute] = match;
  let hour = Number(hourText);
  const minute = half ? 30 : Number(minuteText ?? colonMinute ?? 0);
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    hour = hour % 12 + (meridiem === "오후" ? 12 : 0);
  } else if (colonMinute ? hourText.length < 2 : hour < 13) return undefined;
  const total = hour * 60 + minute;
  if (minute > 59 || total < PLANNER_DAY_START_HOUR * 60 || total > 23 * 60 + 45) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

const resolveLength = (match: RegExpMatchArray): number | undefined => {
  const [, hours, extraMinutes, half, minutesOnly] = match;
  if (extraMinutes && Number(extraMinutes) > 59) return undefined;
  const minutes = Number(hours ?? 0) * 60 + (half ? 30 : Number(extraMinutes ?? minutesOnly ?? 0));
  return minutes >= 1 && minutes <= MAX_ESTIMATE_MINUTES ? minutes : undefined;
};

/** `text` is exactly what the user typed, so the form can switch off one recognition by passing it back in `ignored`. */
export type QuickTodoChip = { start: number; end: number; text: string; value: string };

export function parseQuickTodoDraft(raw: string, plannerToday: string, context: QuickTodoContext = {}, ignored: readonly string[] = []) {
  // Same length as `raw` throughout, so match positions are positions in the input.
  let source = raw;
  const chips: QuickTodoChip[] = [];
  const range = (match: RegExpMatchArray) => {
    const text = match[0].trim();
    const start = match.index! + match[0].indexOf(text);
    return { start, end: start + text.length, text };
  };
  const overwrite = (match: RegExpMatchArray, character: string) => {
    const { start, end } = range(match);
    source = source.slice(0, start) + character.repeat(end - start) + source.slice(end);
  };
  const keep = (match: RegExpMatchArray) => overwrite(match, KEPT);
  const take = (match: RegExpMatchArray, value: string) => {
    chips.push({ ...range(match), value });
    overwrite(match, " ");
  };
  const scan = (pattern: RegExp) => [...source.matchAll(pattern)].filter((match) => {
    if (!ignored.includes(match[0].trim())) return true;
    keep(match);
    return false;
  });
  const before = (match: RegExpMatchArray) => source.slice(0, range(match).start);
  const after = (match: RegExpMatchArray) => source.slice(range(match).end);

  const takeReference = (pattern: RegExp, items: QuickTodoReference[] = []) => {
    if (!items.length) return undefined;
    for (const match of scan(pattern)) {
      const name = normalizeReferenceName(match[1] || match[2] || "");
      const item = items.find((entry) => normalizeReferenceName(entry.name) === name);
      if (!item) continue;
      take(match, item.name);
      return item.id;
    }
    return undefined;
  };
  const projectId = takeReference(/(?:^|\s)@\{([^}]+)\}(?=\s|$)|(?:^|\s)@([^\s@{}]+)(?=\s|$)/g, context.projects);
  const categoryId = takeReference(/(?:^|\s)\+\{([^}]+)\}(?=\s|$)|(?:^|\s)\+([^\s+{}]+)(?=\s|$)/g, context.categories);

  let priority: TodoPriority | undefined;
  for (const [pattern, value] of priorityTokens) {
    for (const match of scan(pattern)) {
      priority = value;
      take(match, { HIGH: "높음", MEDIUM: "보통", LOW: "낮음" }[value]);
    }
  }

  let planningState: TodoPlanningState | undefined;
  for (const [pattern, value] of planningTokens) {
    for (const match of scan(pattern)) {
      planningState = value;
      take(match, value === "SOMEDAY" ? "언젠가" : "대기");
    }
  }

  const takeExplicitDate = (prefix: string) => {
    const match = scan(new RegExp(`(?:${prefix})(${DATE_EXPRESSION})(?=\\s|$)`, "gi"))[0];
    const value = match && resolveDate(match[1], plannerToday);
    if (value) take(match, value);
    return value;
  };
  const dueDate = takeExplicitDate("due:|마감:");
  let date = takeExplicitDate("date:|일정:");
  if (!date) {
    const word = scan(new RegExp(`(?:^|\\s)(${DATE_WORD})(?=\\s|$)`, "g"))[0];
    if (word) {
      date = resolveDate(word[1], plannerToday);
      take(word, date!);
    } else {
      const found = scan(new RegExp(`(?<=^|\\s)(${CALENDAR_DATE})에?(?=\\s|$)`, "g")).filter((match) =>
        !BOUNDARY_AFTER.test(after(match)) && !(/^[월화수목금토일]요일/.test(match[1]) && QUALIFIED_WEEKDAY.test(before(match))));
      // Two dates in one title are content ("월요일 화요일 발표"), not a schedule.
      if (found.length === 1) {
        date = resolveDate(found[0][1], plannerToday);
        if (date) take(found[0], date);
      }
    }
  }
  if (date) planningState = "SCHEDULED";

  // A time needs a day on the timetable; without one it would be dropped silently, so it stays in the title.
  const schedulable = (planningState ?? context.planningState ?? "SCHEDULED") === "SCHEDULED";
  const times = scan(/(?<=^|\s)(?:(오전|오후)\s?)?(\d{1,2})(?:시(?:\s?(\d{1,2})분|\s?(반))?|:(\d{2}))에?(?=\s|$)/g);
  const plannedStart = schedulable && times.length === 1 && !BOUNDARY_AFTER.test(after(times[0])) ? resolveTime(times[0]) : undefined;
  if (plannedStart) take(times[0], `시간표 ${plannedStart}`);
  // "3시 30분" that was not applied must not turn into a 30-minute estimate.
  else times.forEach(keep);

  const lengths = scan(/(?<=^|\s)(?:(\d{1,2})시간(?:\s?(\d{1,2})분|\s?(반))?|(\d{1,4})분)(?:간|\s?동안)?(?=\s|$)/g);
  const estimateMinutes = lengths.length === 1 && !NOT_A_LENGTH_AFTER.test(after(lengths[0])) ? resolveLength(lengths[0]) : undefined;
  if (estimateMinutes) take(lengths[0], `예상 ${formatMinutes(estimateMinutes)}`);

  const result: QuickTodoTokens = {
    title: normalizeWhitespace([...Array(source.length).keys()].map((index) => source[index] === KEPT ? raw[index] : source[index]).join("")),
  };
  if (date) result.date = date;
  if (dueDate) result.dueDate = dueDate;
  if (plannedStart) result.plannedStart = plannedStart;
  if (estimateMinutes) result.estimateMinutes = estimateMinutes;
  if (priority) result.priority = priority;
  if (planningState) result.planningState = planningState;
  if (categoryId) result.categoryId = categoryId;
  if (projectId) result.projectId = projectId;
  return { todo: result, chips: chips.sort((a, b) => a.start - b.start) };
}

export function parseQuickTodoTitle(raw: string, plannerToday: string, context: QuickTodoContext = {}): QuickTodoTokens {
  return parseQuickTodoDraft(raw, plannerToday, context).todo;
}

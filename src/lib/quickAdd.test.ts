import { describe, expect, it } from "vitest";
import { parseQuickTodoDraft, parseQuickTodoTitle } from "./quickAdd";

const context = {
  projects: [
    { id: "project-pawcycle", name: "PawCycle" },
    { id: "project-board", name: "Large Scale Board" },
  ],
  categories: [
    { id: "category-backend", name: "백엔드" },
    { id: "category-study", name: "공부 기록" },
  ],
};

describe("parseQuickTodoTitle", () => {
  it("extracts date, priority and deadline tokens", () => {
    expect(parseQuickTodoTitle("내일 JPA 정리 !high due:2026-08-20", "2026-08-16")).toEqual({
      title: "JPA 정리",
      date: "2026-08-17",
      dueDate: "2026-08-20",
      priority: "HIGH",
      planningState: "SCHEDULED",
    });
  });

  it("retains old Inbox keywords as plain titles instead of creating new INBOX records", () => {
    expect(parseQuickTodoTitle("inbox 아이디어", "2026-08-16")).toEqual({ title: "inbox 아이디어" });
    expect(parseQuickTodoTitle("수신함 메모", "2026-08-16")).toEqual({ title: "수신함 메모" });
  });

  it("supports Korean planning tokens and priority", () => {
    expect(parseQuickTodoTitle("언젠가 책 읽기 !low", "2026-08-16")).toEqual({
      title: "책 읽기",
      priority: "LOW",
      planningState: "SOMEDAY",
    });
  });

  it("resolves project and category tokens from the current planner context", () => {
    expect(parseQuickTodoTitle("로그인 구현 @pawcycle +백엔드 !high", "2026-08-16", context)).toEqual({
      title: "로그인 구현",
      priority: "HIGH",
      categoryId: "category-backend",
      projectId: "project-pawcycle",
    });
  });

  it("supports braced names with spaces", () => {
    expect(parseQuickTodoTitle("성능 회고 @{Large Scale Board} +{공부 기록}", "2026-08-16", context)).toEqual({
      title: "성능 회고",
      categoryId: "category-study",
      projectId: "project-board",
    });
  });

  it("supports explicit schedule dates and relative deadline values", () => {
    expect(parseQuickTodoTitle("배포 확인 date:2026-08-19 due:내일", "2026-08-16")).toEqual({
      title: "배포 확인",
      date: "2026-08-19",
      dueDate: "2026-08-17",
      planningState: "SCHEDULED",
    });
  });

  it("keeps retired tag, estimate and repeat tokens as plain title text", () => {
    expect(parseQuickTodoTitle("JPA 정리 #공부 45m repeat:weekly", "2026-08-16")).toEqual({
      title: "JPA 정리 #공부 45m repeat:weekly",
    });
  });

  it("keeps unknown project and category tokens in the title instead of discarding them", () => {
    expect(parseQuickTodoTitle("문서 정리 @Unknown +기타", "2026-08-16", context)).toEqual({
      title: "문서 정리 @Unknown +기타",
    });
  });
});

// 2027-01-02 is a Saturday; weeks start on Monday.
const SATURDAY = "2027-01-02";
const parse = (text: string, ignored: string[] = [], today = SATURDAY) => parseQuickTodoDraft(text, today, {}, ignored).todo;

describe("Korean dates, times and lengths", () => {
  it("splits one sentence into date, time, estimate and title", () => {
    expect(parse("다음주 금요일 오후 3시 치과 30분")).toEqual({
      title: "치과", date: "2027-01-08", plannedStart: "15:00", estimateMinutes: 30, planningState: "SCHEDULED",
    });
  });

  it.each([
    ["화요일 회의", "2027-01-05"],
    ["금요일에 회의", "2027-01-08"],
    ["이번 주 일요일 회의", "2027-01-03"],
    ["다음 주 월요일 회의", "2027-01-04"],
    ["다다음주 월요일 회의", "2027-01-11"],
    ["1/5 회의", "2027-01-05"],
    ["1월 5일 회의", "2027-01-05"],
  ])("reads %s as %s", (text, date) => {
    expect(parse(text)).toEqual({ title: "회의", date, planningState: "SCHEDULED" });
  });

  it("rolls a date into next year only when it is near", () => {
    expect(parse("1/5 회의", [], "2026-12-20").date).toBe("2027-01-05");
    expect(parse("1/5 회의", [], "2027-01-10")).toEqual({ title: "1/5 회의" });
  });

  it.each([
    "토요일 모임", "이번주 금요일 회의록", "지난주 금요일 회의록", "매주 금요일 회의", "다음 금요일 회의", "월요일 화요일 발표",
    "금요일까지 보고서", "금요일 전까지 보고서", "24/7 모니터링", "2/30 점검", "다음주 발표 준비",
    "3시 회의", "3시 30분 회의", "3:30 회의", "오전 1시 배포", "오후 3시 이후 연락", "오후 2시 오후 4시 비교", "1:1 미팅",
    "회의 30분 전 자료 확인", "1시간 이내 답장", "30분 운동 1시간 독서", "0분 테스트", "25시간 정리",
  ])("leaves ambiguous text alone: %s", (text) => {
    expect(parse(text)).toEqual({ title: text });
  });

  it.each([
    ["오전 10시 회의", "10:00"], ["오후 12시 회의", "12:00"], ["오후 3시 반 회의", "15:30"], ["오후 3시 30분 회의", "15:30"],
    ["15시에 회의", "15:00"], ["09:30 회의", "09:30"],
  ])("reads the time in %s", (text, plannedStart) => {
    expect(parse(text)).toEqual({ title: "회의", plannedStart });
  });

  it.each([["30분 회의", 30], ["1시간 회의", 60], ["1시간 30분 회의", 90], ["1시간반 회의", 90], ["90분간 회의", 90]])("reads the length in %s", (text, estimateMinutes) => {
    expect(parse(text)).toEqual({ title: "회의", estimateMinutes });
  });

  it("accepts the same dates after due: without touching the scheduled date", () => {
    expect(parse("보고서 due:다음주 금요일")).toEqual({ title: "보고서", dueDate: "2027-01-08" });
    expect(parse("화요일 보고서 마감:1/8")).toEqual({ title: "보고서", date: "2027-01-05", dueDate: "2027-01-08", planningState: "SCHEDULED" });
  });

  it("keeps a time in the title when the Todo has no day", () => {
    expect(parse("언젠가 오후 3시 30분 산책")).toEqual({ title: "오후 3시 30분 산책", planningState: "SOMEDAY" });
    expect(parseQuickTodoDraft("오후 3시 산책", SATURDAY, { planningState: "WAITING" }).todo).toEqual({ title: "오후 3시 산책" });
  });
});

describe("switching off recognition", () => {
  it("keeps the word in the title", () => {
    expect(parse("내일 발표 준비하기", ["내일"])).toEqual({ title: "내일 발표 준비하기" });
    expect(parse("화요일 오후 3시 30분 회의", ["오후 3시 30분"])).toEqual({ title: "오후 3시 30분 회의", date: "2027-01-05", planningState: "SCHEDULED" });
    expect(parse("급함 !high", ["!high"])).toEqual({ title: "급함 !high" });
  });

  it("does not affect other recognitions that contain the same word", () => {
    expect(parse("내일 발표 due:내일", ["내일"])).toEqual({ title: "내일 발표", dueDate: "2027-01-03" });
  });
});

describe("parseQuickTodoDraft", () => {
  it("maps displayed chips to removable ranges in the original input", () => {
    const input = "  내일 문서 @{Large Scale Board} +{공부 기록} !high due:모레";
    const draft = parseQuickTodoDraft(input, "2026-08-16", context);
    expect(draft.chips.map(({ start, end }) => input.slice(start, end)))
      .toEqual(["내일", "@{Large Scale Board}", "+{공부 기록}", "!high", "due:모레"]);
    const { start, end } = draft.chips[1];
    expect(parseQuickTodoDraft(input.slice(0, start) + input.slice(end), "2026-08-16", context).todo)
      .toEqual({ ...draft.todo, projectId: undefined });
  });
});

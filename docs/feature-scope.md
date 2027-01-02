# 기능 범위와 활성 상태 (2026-10-08)

이 문서는 **실제로 연결된 React 화면과 Worker 라우트**를 기준으로 유지하는 기능을 정리합니다. 파일·테이블이 존재한다고 활성 기능인 것은 아닙니다. 최종 기준은 `src/components/layout/Sidebar.tsx`, `src/components/app/AppContent.tsx`, `worker/index.ts`입니다.

## 1. 현재 활성 — 유지

| 기능 | 접근 및 구현 | 결정 |
| --- | --- | --- |
| 오늘 | 메뉴 `today`, `TodayPage` | 핵심 실행 화면, 유지 |
| Inbox | 메뉴 `inbox`, `InboxPage`, `planningState=INBOX` | 빠른 수집과 일정 분류에 필요; 2단계에서 다시 연결 |
| 주간 / 월간 | 메뉴 `week` / `month` | 유지; 화면 통합 여부는 UX 단계에서 평가 |
| 프로젝트 및 Kanban | 메뉴 `projects` | 유지; 마일스톤·결정 기록은 보조 기능 |
| 전체 Todo | 메뉴 `all` | 검색·필터·일괄 수정·Someday/Waiting 항목 접근 가능 |
| 메모 / 낙서장 | 메뉴 `memo` / `scratchpad` | 양쪽 모두 유지, 사용 빈도에 따라 후속 통합 검토 |
| 휴지통 | 메뉴 `trash` | 복원 경로와 데이터 보존을 위해 유지 |
| 설정 | 메뉴 `settings` | Routine, PWA, ICS, JSON 백업·복원, Discord 일괄 설정 유지 |
| 시간 측정 | `TimeTrackingContext`, `HeaderTimer`, `DayTimeline`, `WeeklyTimetable`, `worker/routes/timeTracking.ts` | Todo의 ▶ 버튼(또는 S)으로 측정을 시작하면 그 Todo의 카테고리로 시간이 쌓인다. Todo 없이 카테고리(Today 카테고리 탭의 측정 버튼)나 프로젝트(프로젝트 헤더 측정 버튼) 전체를 측정할 수도 있고, 헤더의 "측정" 메뉴에서 바로 고를 수 있다(`POST /api/timer/start`가 `todoId`, `categoryId`, `projectId`를 받는다). 진행 중 타이머는 `active_timers` 한 행, 끝난 기록은 `focus_sessions`(FOCUS)에 새벽 3시(KST) 경계로 나눠 저장한다. 하루 타임라인과 주간 캘린더에서 계획과 실제를 함께 본다. 포모도로는 제공하지 않는다. |
| 하루 회고 | `DayCloseModal`, `worker/routes/reflections.ts` | `오늘 정리`(할 일이 없으면 `하루 회고`)에서 완료 수·측정 시간을 보고 한 줄 회고를 남긴다. 기존 `reflections`(DAILY)에 저장하고 하루 타임라인에도 표시한다. |
| 자리 비움 확인 | `IdleTimePrompt`, `src/lib/idleTime.ts`, `desktop_idle_seconds` | 기본 꺼짐. 측정 중 10분 이상 입력이 없다가 돌아오면 `빼고 계속 / 그때 끝내기 / 그대로`를 묻는다. 마지막 입력 시각만 읽고 기록을 자동으로 고치지 않는다. |
| 주간 리뷰 | `WeeklyReviewModal`, `worker/routes/weeklyReviews.ts` | 주간 캘린더의 `주간 리뷰`. 완료·남은 일·계획·측정을 보고, 남은 일을 다음 주로 옮기고, 적은 줄을 다음 주 목표로 만든다. 기존 `weekly_reviews` 테이블을 쓰며 옛 `lessons` 값은 건드리지 않는다. |
| 루틴 반복 | `RoutinePanel`, `worker/routineSchedule.ts` | 매주·격주·매월(짧은 달은 말일)과 일시 정지. 일시 정지는 자동 실행만 멈추며, 멈춘 동안의 할 일을 나중에 몰아서 만들지 않는다. |
| 외부 캘린더 | `ExternalCalendarCard`, `useExternalEvents`, `worker/externalCalendar.ts` | iCal 주소(최대 5개)를 주간 시간표에 읽기 전용으로 겹친다. 주소는 `SESSION_SECRET`에서 만든 키로 암호화하며, 이 값을 바꾸면 다시 등록해야 한다. 일정은 서버나 디스크에 저장하지 않는다. |
| AI 도구 연결 | `ApiTokenCard`, `worker/routes/mcp.ts`, `worker/mcpProtocol.ts` | `/api/mcp`에서 오늘 할 일 읽기와 추가만 제공한다. 토큰은 이 경로에서만 통하고, 만료되며, 폐기할 수 있다. 수정·삭제는 제공하지 않는다. |
| Todo 오프라인 큐 | `src/lib/offlineTodoQueue.ts`, `/api/offline/todos/:id` | 부분 오프라인 동기화 유지; 전체 오프라인 앱이라고 소개하지 않음 |

공통 API는 `worker/index.ts`에서 등록된 Todo, 프로젝트, 메모, 캘린더, 설정, Routine, 낙서장, 휴지통, 백업 라우트입니다.

## 2. 정리된 비활성 코드 (2026-11-16)

화면에 연결되지 않았던 코드는 아래처럼 정리했다. **D1 테이블, 백업 형식, 기존 데이터는 그대로 보존한다.**

| 영역 | 정리 내용 | 남겨 둔 것 |
| --- | --- | --- |
| 계획·주간 리뷰·저장된 보기·템플릿 | `PlanningHubPage`, `PlanningPage`, `usePlanning`, 미등록 `planningRoutes` 삭제 | `/api/daily-plans`(오늘의 집중 순서), `weekly_reviews`(2027-01-02에 주간 리뷰로 다시 사용)·`saved_views`·`task_templates` 테이블과 백업 |
| Focus Timer(포모도로) | `TimePlanningPanel`, `useTimePlanning`, 미등록 `timeRoutes`(`/focus-sessions`, `/timer-settings`) 삭제 | `timer_settings` 테이블과 백업. `focus_sessions`는 시간 측정이 재사용 |
| Insights | `InsightsPage`, `lib/insights` 삭제 | - |
| 미사용 컴포넌트·유틸 | `GoalCard`, `TodoList`, `TodoItem`, `TodoDeleteNoticeModal`, `SmartViewSidebarSection`, `SmartViewDirectPanel`, `lib/id`, `lib/storage`, `lib/storageKeys`, `lib/shareTarget`, 미사용 `types/*` 삭제 | - |
| 개별 Todo 리마인더 | 사용 중(비활성 아님) | 할 일 편집 창에서 예약한다. Discord는 5분 Cron(`runDueTodoReminders`), Windows는 실행 중인 앱이 1분마다 확인해 표시한다. 전달이 확인되지 않은 지난 알림은 상단 종 메뉴에 최근 7일치를 모은다 |

오늘의 집중 순서와 주간 캘린더 시간표에는 `/api/daily-plans`와 `/api/time-blocks`를 사용한다. 반복 할 일은 `4b5ea3d`에서 의도적으로 제거되어 다시 넣지 않았다. 격주·매월 반복은 루틴 안에서만 제공한다.

외부 캘린더 주소와 연결 토큰은 JSON 백업에 넣지 않는다. 복원한 뒤에는 기존 등록이 그대로 남고, 새 D1에서는 다시 등록한다.

## 3. 레거시 API/자료 — 즉시 삭제하지 않음

| 항목 | 실제 상태 | 보존 판단 |
| --- | --- | --- |
| Topic / Music Link | `worker/routes/library.ts`가 `app.route`에 등록되지만 현재 UI 없음 | 외부 연동 사용 여부를 모르는 상태이므로 API·기존 DB 데이터 보존; 새로운 핵심 기능으로 홍보하지 않음 |
| Notion 동기화 / Workers AI 학습 가이드 | 현재 React 진입점·Worker 라우트에서 사용 가능한 연동 흐름 확인 안 됨 | README의 제공 기능 목록에서 제외; 관련 과거 스키마가 있다면 삭제하지 않음 |
| `/api/migrate/local-storage` | 기존 클라이언트 자료 이동용 호환 API가 활성 | 과거 데이터 사용자를 고려해 유지 |
| 이전 UI 검토 문서 | `docs/ui-ux-review.md` | 당시 설계 기록으로 유지하고 이 문서로 현재 상태를 구분 |

## 4. 단계별 정리 원칙

- **이번 2단계:** Inbox 접근 복원, 활성 화면 간 내비게이션 계약 테스트, README·운영 문서 현실화. D1 migration·테이블·레코드 제거 없음.
- **3단계 UX:** 모바일 5탭 내비게이션, 검색 결과 직접 열기, Today 빈 상태, 주간 목표 카드가 반영되었습니다. 후속 UX에서 URL 히스토리 탐색, 키보드 검색, 프로젝트·설정 탭, 보조 글씨 대비 개선 및 320/390/768/1280px 브라우저 레이아웃 검증을 추가했습니다. 메모/낙서장은 목적이 달라 통합하지 않습니다.
- **기능 삭제 제안 전:** Production 백업 → 호출·데이터 참조 분석 → Preview E2E → 영향 범위 검증 순서가 필요합니다. 단순히 페이지가 메뉴에 없다는 이유로 API·DB 테이블을 삭제하지 않습니다.
- **복구 전 주의:** JSON 전체 복원은 **병합이 아니라 기존 데이터 대체**이며 [D1 백업 가이드](runbook/d1-backup-restore.md)대로 별도 백업 및 Preview 테스트가 필요합니다.

## 5. 현재 배포 계약

- PR: 타입 검사, Vitest, Build/Wrangler dry-run, Production 의존성 Audit.
- `main` push: 위 검사 통과 시 GitHub Actions가 Production D1 migration → Worker deploy → health check를 자동 실행.
- Preview 브라우저 E2E는 현재 필수 CI 게이트가 **아님**. [배포 Runbook](runbook/deploy-rollback.md)을 참고하세요.

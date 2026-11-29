# Discord 일일 리포트 Runbook

Production Worker는 기존 5분 간격 cron(`*/5 * * * *`, UTC)을 사용해 개별 Todo 예약 알림과 일일 리포트를 독립적으로 처리합니다. 일일 리포트는 설정한 KST 시각의 5분 단위 슬롯에서만 발송합니다. 기본값은 21:00이며, 하루 기준은 오전 3시입니다. Preview에는 cron이 없습니다.

## 준비 및 설정

마이그레이션 0023 적용 후 기존 Webhook Secret을 유지합니다. 신규 등록이 필요한 경우 개인 Discord 채널에서 만든 Webhook을 터미널 입력으로만 설정합니다.

```bash
npx wrangler secret put DISCORD_WEBHOOK_URL --env production
```

비밀값은 UI, 문서, 파일, 로그에 기록하지 않습니다. 설정 → 자동화 · 알림 → Discord 일일 리포트에서 발송 시각(5분 단위) 및 대상(오늘 예정 미완료, 마감 초과, 마감 임박)을 변경합니다. 미완료 대상이 없는 날에도 발송하는 선택은 기본 꺼짐이며 세 대상이 모두 꺼져 있으면 정기 발송하지 않습니다.

## 리포트

- 오늘 예정 Todo의 완료/전체 및 완료율(보관된 오늘 완료 작업 포함, 예정 외 상태 제외). 완료 일자 통계가 아니라 발송 시점의 오늘 일정 상태입니다.
- 프로젝트·카테고리별 오늘 예정 작업의 완료/전체(최대 5그룹), 설정된 알림 대상 제목 최대 5개 및 나머지 개수.
- 오늘 측정 시간과 목표 달성률. 저장된 FOCUS 기록 및 12시간 상한·오전 3시 분할을 적용한 진행 중 타이머 포함.
- Embed 필드 길이 제한, 사용자 입력 Markdown/mention 이스케이프 및 allowed_mentions 비활성화.

미리보기는 저장된 설정과 현재 데이터를 조회할 뿐 발송하지 않습니다. 테스트 버튼은 확인 후 실제 작업 제목과 시간 정보를 동일 Webhook으로 발송합니다. 테스트는 별도 provider(`discord-test`)로 planner date마다 한 번 제한됩니다. QA fixture는 외부 발송하지 않습니다.

## 중복 및 실패

기존 `notification_send_records`의 planner date/provider 고유 제약을 유지합니다. 정기 및 테스트 claim은 분리합니다. 명확한 HTTP 거절(예: 429)은 claim을 제거합니다. 네트워크 오류·타임아웃·HTTP 408/5xx처럼 전달 여부가 불확실한 경우 `delivery-unknown`으로 claim을 유지합니다. Discord 수락 후 기록 실패도 claim을 유지합니다. 정기 cron은 해당 시각 슬롯 외 자동 재시도하지 않습니다. 발송 시각 변경은 이미 발송된 planner date에 두 번째 정기 리포트를 만들지 않습니다. 개별 Todo 예약 발송은 기존 경로를 유지합니다.

Webhook 누락 시 건너뛰고, 실패 로그와 응답에는 Secret 및 Discord 응답 본문을 노출하지 않습니다.

## 확인

`npm ci`, `npm run typecheck`, `npm test`, `npm run build`, 로컬 API·D1 회귀 검증 및 `npm audit --omit=dev`를 수행합니다. 운영 Webhook 테스트는 사용자가 명시적으로 확인한 경우에만 수행합니다. 최종 Windows QA에서 설정 저장, 미리보기, 테스트 발송, 실제 예정 시각의 단일 리포트를 확인합니다. main 병합 시 기존 Production Worker/D1 배포 정책이 적용됩니다.

# Plotto 원격 UT 시스템 (feature/ut)

기존 Plotto 사용자 UI(`test/kakao-plus-dial` 최신본 + 로컬 PostHog Wizard 작업), 기존 UT 퀘스트 패널(plotto-ut-preview), 기존 UT 백오피스(plotto-admin)를 하나로 합친 원격 UT 시스템입니다.
**main 브랜치와 기존 Production 배포는 바꾸지 않습니다.** 이 브랜치는 별도 Vercel 프로젝트 `plotto-ut` 에서만 배포합니다.

## 1. 통합 구조

```
참여자 브라우저 (plotto-ut 도메인, VITE_UT_MODE=1)
 ├─ 셸(index.html) ── UT 패널(src/ut/UtHost.tsx): 동의 · 태스크 · 평가 · 설문
 │    ├─ 앱 화면(iframe, 기존 UI 그대로): 클릭 · 화면 이동 · 저장 상태를 셸이 읽음
 │    ├─ 성공 조건 판정(src/ut/criteria.ts): 앱이 저장한 상태 + 화면 신호로만 판정
 │    └─ 이벤트 1건 = event_id 1개 ─┬─▶ PostHog (행동 분석 · Session Replay)
 │                                  └─▶ 대기열(localStorage) ─▶ POST /api/ut/events ─▶ UT 저장소(Supabase)
 │                                        실패 시 지수 백오프 재전송, 서버는 event_id 로 중복 무시
 └─ /admin 백오피스 (기존 디자인) ── 4초마다 GET /api/admin/events(증분) ── 관리자 쿠키 필요
                                    30초마다 GET /api/admin/posthog (PostHog 수집 건수 비교)
```

- **기준 저장소**: UT 진행 상태와 결과의 기준은 Supabase `ut_event_log`(이벤트 원장)입니다. 백오피스의 모든 수치는 이 원장에서 `shared/ut/aggregate.ts` 로 계산합니다. PostHog 는 행동 분석과 Session Replay 용이고, 같은 `ut_event_id` 로 원장과 맞춰 볼 수 있습니다.
- **실시간 방식**: 별도 실시간 인프라가 없어 4초 간격 증분 조회를 택했습니다(마지막 수신 시각 이후, 10초 겹쳐 조회 후 event_id 로 병합). 화면에 마지막 갱신 시각·동기화 상태·새로고침 버튼이 있습니다.
- **수집 범위**: `VITE_UT_MODE=1` 빌드에서만 수집 코드가 실행됩니다. 동의 전에는 PostHog 초기화도, 이벤트 생성도 하지 않습니다. 모든 PostHog 이벤트에 `environment=ut` 가 붙어 일반 서비스 데이터와 구분됩니다.
- **PostHog 중복 초기화 방지**: Wizard 의 `src/posthog.ts` 는 iframe 에서 초기화하지 않도록 바꿨고, 셸에서 동의 후 한 번만 초기화합니다. Wizard 가 넣은 앱 이벤트(`plan_revision_saved`, `document_shared`, `session_suggestion_confirmed`, `feedback_delivery_confirmed`)는 셸로 전달되어 `ut_app_event` 로 기록됩니다.
- **개인정보**: 익명 참여자 ID(`P-XXXXXXXX`)만 사용하고 카카오 계정 식별자는 PostHog 에 연결하지 않습니다. Replay 는 모든 입력란을 가립니다. 서술형 응답의 이메일·전화번호·주민번호 형태는 브라우저와 서버에서 두 번 가립니다.

## 2. 변경 파일

| 구분 | 파일 | 내용 |
|---|---|---|
| 공통 정의 | `shared/ut/tasks.ts` | 태스크 8개(ID·버전·참여자 문구·시작 상태·성공 조건 ID·추가 질문), 난이도·설문 |
| | `shared/ut/taskMeta.ts` | 팀 내부용: 검증 목적·성공 조건·이해 평가 기준·측정 항목·불일치. **참여자 번들에 포함되지 않음**(관리자 API로만 전달) |
| | `shared/ut/events.ts` | 이벤트 이름·공통 속성·서버 검증·개인정보 마스킹 |
| | `shared/ut/aggregate.ts` | 원장 → 참여자 상태·태스크 결과·전체 지표 |
| 참여자 화면 | `src/ut/*` | UT 패널(UtHost), 이벤트 전송(tracker), 진행 상태(store), 앱 상태 읽기(appState), 성공 판정(criteria), 시작 상태 복구(startState), 화면 신호(mark), 스타일(ut.css: 기존 패널 스타일 재사용) |
| | `src/shell.tsx` | UT 빌드에서만 UT 패널을 지연 로드 |
| | `src/posthog.ts` | Wizard 연동 정리(iframe 초기화 제거, 앱 이벤트 → 셸 전달) |
| | `src/demo/SessionSuggestion.tsx`, `src/modules/briefing/DocFlow.tsx`, `src/modules/classification/App.tsx` | Wizard 가 로컬에 넣은 이벤트 호출을 그대로 옮김 |
| | `src/modules/briefing/messages/AiChat.tsx`, `src/modules/session/App.tsx` | 화면 변화 없는 UT 신호 1줄씩(작업 대화 열림, 세션 보드 열림) |
| 서버 | `api/ut/events.ts` | 이벤트 수집(링크 키 검증, 형식 검증, 중복 무시, 마스킹, 속도 제한) |
| | `api/admin/auth.ts`, `events.ts`, `tasks.ts`, `posthog.ts` | 관리자 로그인, 원장 조회, 태스크 정의+메타, PostHog 수집 확인 |
| | `api/_lib/*` | 저장소(Supabase REST / 로컬 파일), 관리자 인증(서명 쿠키), HTTP 도우미 |
| 백오피스 | `admin/index.html`, `admin/main.ts`, `admin/style.css`, `admin/live.css` | 기존 백오피스 레이아웃·스타일 그대로, 더미 데이터 제거 후 실데이터 연결 |
| 설정 | `vite.config.ts`, `vercel.json`, `tsconfig.json`, `package.json`, `.gitignore` | admin 빌드 입력, /admin 경로, API 함수, 스크립트(`build:ut`, `ut:dev`, `check:ut`), posthog-js·tsx |
| 문서 | `docs/ut/README.md`, `docs/ut/setup.sql`, `.env.ut.example` | 이 문서, 저장소 SQL, 환경변수 예시 |
| 도구 | `scripts/ut-dev-server.ts`, `scripts/check-ut-tasks.ts` | 로컬 확인 서버, 태스크 정의 짝 검사 |

## 3. 태스크 정의서 (task_set_version `ut-2026-12-v1`)

공통 시나리오: 참여자는 마케팅 공모전 프로젝트에서 기획을 담당하는 서연이며, 유진·태훈과 기획안 및 발표 자료를 준비하고 있습니다.
참여자에게는 태스크 본문만 보입니다. 성공 조건·정답은 백오피스(관리자)에서만 보입니다.

| ID | 제목 | 시작 상태 (맞지 않으면 복구 후 `ut_state_reset` 기록) | 실제 성공 조건 (앱 상태로 판정) | 서술형 이해 평가 |
|---|---|---|---|---|
| T01 | 서비스 초기 진입 | 앱 기록 없음, 온보딩 첫 화면 | 온보딩을 마치고 앱 홈 진입 | 헷갈린 점(선택) |
| T02 | 부재중 변경 사항 파악 | 온보딩 완료, 의견 미확인 | 문서 검토에서 수정 의견 1개 이상 확인 | 바뀐 내용(목표·타깃·기능) |
| T03 | 업무 상태 변경 | 검토 완료 전(이미 했으면 시작 시 충족으로 기록) | 문서 검토의 "저장하기/수정 끝내기"로 완료 기록 | 남은 업무 |
| T04 | 업무 공유 | 수정 완료·공유 전 | 공유하기 완료(받는 사람 기록, 유진·태훈 기준) | 받는 사람과 이유 |
| T05 | 중단된 업무 재개 | 공유 완료 | "AI 서비스 시장 현황 분석" 작업 대화가 열림 | 찾은 위치(선택) |
| T06 | AI 개입 및 판단 | T05와 같음 | AI 대화가 공동세션 제안 단계 도달 | 도움받을 사람(태훈)과 이유 |
| T07 | 협업 참여 | 공동세션 제안 상태 | 예약 후 공동세션 보드 열림 | 정한 일정(선택) |
| T08 | 협업 결과 활용 | 공동세션 종료 상태, 홈 | 다이얼 Extra "브리핑 보기"로 결과 확인 | 결정 사항 1개 + 할 일 |

모든 태스크는 필수이며, 종료 후 난이도(1 매우 어려움 ~ 5 매우 쉬움)와 추가 질문을 묻습니다. 전체 종료 후 설문 S1~S4(쉬움·AI 신뢰 1~5, 어려웠던 점·도움된 기능 서술)를 묻습니다.
문구·시작 상태·성공 조건을 바꾸면 `tasks.ts` 와 `taskMeta.ts` 의 version 과 `TASK_SET_VERSION` 을 함께 올리세요(`npm run check:ut` 가 짝을 검사합니다).

### 구현과 태스크 문구의 불일치 (문장·기능은 임의로 바꾸지 않았습니다. 팀 확인 필요)

1. **T01 로그인**: 현재 로그인 화면에는 카카오 로그인만 있습니다. 참여자가 본인 카카오 계정으로 실제 로그인해야 온보딩을 이어갈 수 있어 익명 원격 UT와 충돌합니다. 로그인 없이 진입하는 경로를 추가할지 결정이 필요합니다. 카카오 로그인을 쓴다면 plotto-ut 도메인을 Supabase Redirect URL에 등록해야 합니다.
2. **T01 프로젝트 이름**: 온보딩 "마케팅 프로젝트", 시나리오 "마케팅 공모전", 프로젝트 화면 기본값 "AI분석프로젝트"로 화면마다 다릅니다.
3. **T02 회의 날짜**: 태스크는 "9월 25일 회의"인데, 브리핑 Now 카드와 문서 검토 출처는 "10월 14일 회의 / 10.14 회의록"입니다(메시지 탭 대화만 9월 25일).
4. **T03 완료 반영 방법**: 업무 상태를 바꾸는 별도 버튼은 없고 문서 검토의 "저장하기 → 수정 끝내기"가 그 역할을 합니다.
5. **T04 파일 이름**: 공유 화면 카드가 저장 후에도 "10.11 1차 기획안.docx · V1 · 샘플 버전이에요"로 보여 "최종 기획안"과 다릅니다. 정답 받는 사람(유진·태훈)은 시나리오 데이터 기준입니다.
6. **T05 작업 이름**: 태스크의 "기업분석 보고서"는 다이얼 Extra 제목이고, 열리는 작업 대화 제목은 "AI 서비스 시장 현황 분석"입니다.
7. **노션 원문**: 노션 페이지(최신 UT 태스크 설계)는 이 작업 환경에서 열 수 없어, 요청서에 붙여 주신 태스크 문구를 그대로 썼습니다. 노션의 수행 후 질문·성공 조건이 다르면 `taskMeta.ts` 와 `tasks.ts` 를 맞추고 버전을 올려야 합니다.

### 시뮬레이션 기능과 실제 데이터 기반 기능

| 기능 | 구분 |
|---|---|
| AI 작업 대화 응답(T05·T06) | 시뮬레이션: `messages/mockAi.ts` 의 정해진 응답 |
| AI 기획안 수정 제안, 브리핑 카드 문구 | 시뮬레이션: `public/demo/plotto/scenario.json` 예시 데이터 |
| 공동세션 예약 메시지·세션 화면 | 시뮬레이션: 실제 메시지 전송·통화 없음 |
| 세션 결과(결정 사항·다음 할 일, T08) | 시뮬레이션: `demoScenario.ts` DEMO_SESSION_RESULT |
| 참여자 행동·태스크 진행·성공 판정·응답·설문 | 실제 수집 데이터 |
| 백오피스 수치·Replay 링크 | 실제 수집 데이터(없으면 빈 상태) |

## 4. 이벤트 정의서

모든 이벤트 공통 속성: `event_id`(PostHog 에서는 `ut_event_id`), `participant_id`, `ut_session_id`, `task_id`, `task_version`, `task_set_version`, `test_mode`(task/free), `build_version`(커밋 SHA 7자리), `occurred_at`, `seq`, `screen`, `device`, `posthog_session_id`. PostHog 에는 `environment=ut` 가 함께 붙습니다.

| 이벤트 | 시점 | 주요 속성 |
|---|---|---|
| `ut_consent_given` | 참여 동의 | link_mode, has_link_key, viewport |
| `ut_started` | 시작하기 | mode, tasks(ID@버전 목록) |
| `ut_task_started` | 태스크 시작 | order, start_state, required |
| `ut_state_reset` | 시작 상태 확인·복구 | forced(참여자 상태를 강제로 바꿨는지), changes, navigated |
| `ut_task_goal_reached` | **실제 성공 조건 충족** | goal, pre_satisfied, elapsed_ms, detail(받는 사람 등) |
| `ut_task_submitted` | **참여자가 완료 버튼을 누름** | duration_ms, goal_reached, hints |
| `ut_task_skipped` | 건너뛰기/테스트 종료 | duration_ms, goal_reached, reason |
| `ut_hint_requested` | 도움 요청 | count / note(막힌 지점 메모, follow_up=true) |
| `ut_task_feedback` | 난이도·추가 질문 | difficulty, question_id, answer, outcome |
| `ut_survey_submitted` | 사후 설문 | survey_version, answers |
| `ut_completed` | 테스트 종료 | tasks_submitted, tasks_skipped, goals_reached |
| `ut_abandoned` | 종료 전에 페이지를 떠남(최선 노력) | reason, phase |
| `ut_screen_viewed` | 앱 화면 이동(flow 또는 온보딩 단계) | screen, entry |
| `ut_click` | 앱 화면 클릭 | label(버튼 이름 40자, 입력란은 종류만), tag, x, y(0~1) |
| `ut_rage_click` | 같은 대상 1초 안 3회 | label, count |
| `ut_app_event` | 앱 기능 이벤트·화면 신호 | name, props |
| `ut_heartbeat` | 20초마다(접속 중 표시) | 저장소 전용, PostHog 로 보내지 않음 |

완료 버튼(`ut_task_submitted`)과 실제 성공(`ut_task_goal_reached`)은 따로 기록되고, 백오피스에 "완료 버튼을 눌렀지만 조건 미충족" 인원이 따로 표시됩니다. 내용 이해는 서술형 응답으로 평가합니다.

## 5. 환경변수와 배포 설정

`.env.ut.example` 참고. **모두 plotto-ut Vercel 프로젝트에만** 넣습니다.

### 5-1. UT 저장소 (Supabase)
1. UT 전용 Supabase 프로젝트를 만드는 것을 권장합니다(서비스 데이터와 분리).
2. SQL Editor 에서 `docs/ut/setup.sql` 실행.
3. Project Settings → API 의 URL 과 `service_role` 키를 `UT_SUPABASE_URL`, `UT_SUPABASE_SERVICE_ROLE_KEY` 로 설정(서버 전용, 프론트엔드에 넣지 않음).

### 5-2. 새 Vercel 프로젝트 `plotto-ut`
1. Vercel → Add New → Project → 같은 GitHub 저장소 `standardawnn/plotto` 를 다시 Import, 이름 `plotto-ut`.
2. Framework Preset: Other. Build Command `npm run build`, Output Directory `dist`, Install Command `npm ci` (vercel.json 과 동일).
3. Production Branch 를 **`feature/ut`** 로 지정(Settings → Environments → Production → Branch Tracking, 화면에 따라 Settings → Git → Production Branch). (기존 Plotto 프로젝트의 Production Branch(main)는 그대로 둡니다.)
4. Settings → Environment Variables 에 `.env.ut.example` 의 값을 Production(과 필요하면 Preview)에 입력. `VITE_UT_MODE=1` 이 없으면 UT 기능이 꺼집니다.
5. Settings → Git → Ignored Build Step 에 `if [ "$VERCEL_GIT_COMMIT_REF" != "feature/ut" ]; then exit 0; else exit 1; fi` 를 넣으면 다른 브랜치 push 로 plotto-ut 가 빌드되지 않습니다(선택).
6. 기존 Plotto 프로젝트에는 Ignored Build Step 에 `[ "$VERCEL_GIT_COMMIT_REF" = "feature/ut" ] && exit 0 || exit 1` 를 넣어 feature/ut push 로 Preview 가 생기지 않게 할 수 있습니다(선택. Preview 는 Production 에 영향을 주지 않지만 혼동을 줄임).
7. PostHog: 프로젝트 778176 → Settings → Session Replay 켜짐 확인, Authorized URLs 에 plotto-ut 도메인 추가. `POSTHOG_PERSONAL_API_KEY` 는 Query Read 권한만 준 키를 권장합니다.

### 5-3. 링크와 관리자 접속
- 참여 링크(태스크 UT): `https://<plotto-ut 도메인>/?k=<UT_LINK_KEYS 중 하나>`
- 참여 링크(자유 사용 UT): `https://<plotto-ut 도메인>/?k=<키>&mode=free`
- 같은 기기에서 새 참여자로 다시 시작(진행자용): 링크 끝에 `&ut-reset=1`
- 백오피스: `https://<plotto-ut 도메인>/admin` → `UT_ADMIN_PASSWORD` 로 로그인(12시간 유지, 5회 틀리면 5분 잠김). 모든 `/api/admin/*` 는 서명된 HttpOnly 쿠키가 없으면 401.

### 5-4. 로컬 확인
```
npm ci
npm run build:ut     # VITE_UT_MODE=1 빌드
npm run ut:dev       # http://localhost:4180/?k=local-key , /admin (비밀번호 local-admin), 기록은 .ut-data/events.json
```

## 6. 검증 결과 (로컬, 2026-12-03)

- 참여자(모바일 402×874)와 관리자(데스크톱) 브라우저를 동시에 띄워 T01~T08 진행. 8개 태스크 모두 실제 성공 조건 충족이 기록되고, 백오피스가 새로고침 없이 4초 안에 현재 태스크·경과 시간·진행률·현재 화면·마지막 활동을 갱신함.
- T01 의 카카오 로그인 단계만 자동화에서 로그인 이후 화면으로 넘겼습니다(실제 OAuth 는 계정이 필요).
- T08 시작 시 세션이 끝나지 않은 상태라 "공동세션 종료 상태로 설정" 강제 복구가 `ut_state_reset(forced=true)` 로 기록됨.
- 같은 이벤트 재전송 → `inserted 0, duplicates 2`. 알 수 없는 이벤트 → 거부. 잘못된 링크 키 → 403. 로그인 없이 `/api/admin/events` → 401. 틀린 비밀번호 → 거부.
- 설문 응답의 전화번호가 `[전화번호]` 로 가려져 저장됨.
- 자유 사용 모드: 동의 → 시작 → 마치기 → 설문 → 완료 기록.
- `npm run typecheck`, `npm run check:demo`, `npm run check:ut`, 일반 빌드(`npm run build`)·UT 빌드(`npm run build:ut`) 통과. 일반 빌드에는 UT 패널과 posthog-js 가 들어가지 않음(동작 없음).
- 내부 메타(성공 조건·정답 기준) 문자열이 참여자·관리자 JS 번들에 포함되지 않음을 확인.

### 배포 후 확인할 것 (이 작업 환경에서는 PostHog·Vercel 에 접속할 수 없어 미확인)
- PostHog 에 `ut_*` 이벤트가 `ut_event_id` 와 함께 들어오는지(MCP 또는 백오피스의 PostHog/저장소 건수).
- Session Replay 에서 iframe 안 앱 화면이 녹화되는지, 입력란이 가려지는지.
- Vercel 함수(`api/*.ts`, ESM)의 빌드·실행.
- 실제 iPhone/Android 에서 패널이 하단 메뉴를 가리지 않는지.


## 오인 성공(False Success) 판정

참여자의 완료 응답(주관)과 앱 상태 기반 성공 조건(실제)을 분리해 기록합니다. 참여자에게는 정답·판정이 노출되지 않습니다.

| 판정 | 조건 |
|---|---|
| 성공(success) | 응답 시점에 성공 조건 충족 + 완료로 응답 |
| 오인 성공(false_success) | 완료로 응답했지만 조건 미충족(유사 화면·잘못된 대상, 조건을 충족했다가 벗어난 경우 포함) |
| 성공 미인지(unaware_success) | 조건은 충족했지만 건너뛰기/미완료로 응답 |
| 실패(failure) | 조건 미충족 + 완료 응답 없음 |
| 복귀(recovered) | 잘못된 화면·대상 접근 후 정답 경로로 돌아와 성공 |

- 판정은 서버에서 이벤트 수집 시 `ut_task_verdict`(결정적 UUID, 중복 없음)로 파생되어 원장에 저장되고, `POSTHOG_PROJECT_KEY`/`VITE_POSTHOG_KEY` 설정 시 PostHog로 같은 `ut_event_id`로 전달됩니다. 클라이언트가 보낸 서버 전용 이벤트는 거부됩니다.
- 추가 이벤트: `ut_location`(화면 이동), `ut_wrong_target`(유사·잘못된 대상 접근), `ut_task_check`(응답 시점 성공 조건 재확인), `ut_task_verdict`.
- 서술형 답변은 화면 접근 여부(성공 조건)와 답변 정확도(`answer_status`: correct/partial/incorrect/empty)를 별도로 기록하며, 정답 키워드는 서버에만 있습니다.
- 백오피스: 판정 배지, 이동 경로, 마지막 화면, 응답 시점 화면, 근거(evidence/reasons), 필터. CSV에 verdict, recovered, claim, wrong_targets, path, evidence, answer_* 등이 포함됩니다.
- 태스크별 성공 조건: `shared/ut/taskMeta.ts`의 successCriteria 참고(T01 마케팅 공모전 홈+마케팅 프로젝트 선택, T02 수정 의견 ≥1 검토, T03 정리 완료+다음 업무 확인, T04 유진·태훈 모두 공유, T05 시장 현황 AI 대화, T06 공동세션 제안 도달+제안 시트 확인, T07 시간·참여자·세션 방 확인, T08 브리핑 확인+세션 종료).

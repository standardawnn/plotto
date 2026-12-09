# Plotto 원격 UT 시스템 (feature/ut)

기존 Plotto 사용자 UI(`test/kakao-plus-dial` 최신본 + 로컬 PostHog Wizard 작업), 기존 UT 퀘스트 패널(plotto-ut-preview), 기존 UT 백오피스(plotto-admin)를 하나로 합친 원격 UT 시스템입니다.
**main 브랜치와 기존 Production 배포는 바꾸지 않습니다.** 이 브랜치는 별도 Vercel 프로젝트 `plotto-ut` 에서만 배포합니다.


## 0. v2 최종 개편 요약 (2026-12-04, task_set_version `ut-2026-12-v2`)

> 아래 1~6장 중 "태스크 정의서(3장)"는 **v1(8개)** 기준의 이력입니다. 현재 배포 기준은 이 장과 `shared/ut/tasks.ts`(v2, 6개)입니다. v1·v2 기록은 `task_set_version` 으로 항상 분리 집계하며 섞지 않습니다.

### 참여 흐름
동의(데이터) → 화면 재생 동의(선택) → 화면 녹화 동의(선택, 데스크톱·플래그 켠 경우만) → 테스트 안내 → **준비 단계**(테스트용 로그인 → 프로젝트 선택·홈 도착, 결과 지표 제외, 막히면 "자동으로 준비해 주세요") → T01~T06 → 사후 설문 → **서버 저장 확인** 화면(저장 확인 전에는 "저장했어요"라고 하지 않음).

### 참여 유형 (서버가 결정)
링크 키 뒤에 `:pilot`/`:development` 를 붙입니다(`UT_LINK_KEYS=키,키2:pilot,키3:development`, 기본 research). 참여자 화면은 유형을 보내지 않으며 서버가 `ut_session_meta` 로 기록합니다. 백오피스에서 관리자가 유형을 바꾸면(사유 필수) `ut_admin_override` 이벤트가 **덧붙여지고** 원본은 유지됩니다. 기본 집계는 Research 만, Pilot 포함/전체 보기는 필터로 선택합니다.

### v2 태스크 (참여자 문구는 요청서 그대로)
| ID | 제목 | 실제 성공 조건(부분 조건) | 서술형 |
|---|---|---|---|
| T01 | 부재중 변경 사항 파악 | 수정 제안 비교에서 의견 확인(changes_viewed) | 달라진 내용 1가지 |
| T02 | 업무 상태 변경 및 공유 | 검토 완료 기록(status_completed) + 유진·태훈 공유(plan_shared) | — |
| T03 | 중단된 업무 재개 | 기업분석 보고서 작업 열림(report_opened) | — |
| T04 | 업무 중 어려움 해결 | AI 제안 발견(support_discovered) + 제안 시트 3초 이상 확인(support_viewed) | 찾은 정보·도움 |
| T05 | 협업 참여 | 협업 대상 선택(partner_selected) + 일정 설정(schedule_set) + 세션 화면 진입(session_entered) | — |
| T06 | 협업 결과 활용 | 세션 결과 확인(result_checked) | 결정 내용·할 일 |

판정(9종): 정상 성공 · 부분 성공 · 오인 성공(완료로 응답했으나 미충족) · 성공 미인지(충족했으나 완료 아님) · 실패 · 중단 · 판단 불가(기록 순번 공백 등) · 진행 중 · 미시작. 판정은 서버가 이벤트 수집 시 `ut_task_verdict`(결정적 ID, 중복 없음)로 원장에 덧붙입니다. 같은 태스크 재시도는 `attempt_no` 로 구분하고 최초 시도와 재시도를 따로 집계합니다. 연구자는 시도별로 최종 판정·답변 정확도(사유 필수)·메모·문제 유형·심각도를 이력으로 추가하며(`ut_review`), 백오피스에서 "자동 판정 / 연구자 최종 판정" 기준을 전환해 볼 수 있습니다.

### 지표 · CSV
백오피스 "결과 요약"과 CSV 는 `shared/ut/metrics.ts` 하나로 계산하며 모든 비율에 분자/분모를 표시합니다(분모 0 이면 "—(n=0)"). 판정 불가·중단·진행 중은 성공/실패로 환산하지 않고 분모에서 뺍니다. 정의서는 백오피스 "내보내기 · 지표 정의" 와 `METRIC_DEFINITIONS` 참고. Agentic AI 9단계 퍼널(조건 발생→제안→발견→확인→수용→일정→세션→결과→후속 업무)에서 **시뮬레이션 단계는 별도 표시**합니다. CSV 6종: 참여자 요약 / 태스크 시도·판정 / 이벤트 원본 / 응답·설문 / 연구자 평가 / 태스크 집계(수식 주입 방지, UTF-8 BOM, 비밀값·서명 URL 미포함).

### 화면 녹화 (P2, 기본 꺼짐)
- 켜는 조건: 빌드 `VITE_UT_RECORDING=1` **그리고** 서버 `UT_RECORDING_ENABLED=1`. 데스크톱 브라우저만(iOS/Android 는 `getDisplayMedia` 미지원 → 지원 안 함으로 기록하고 녹화 없이 진행).
- 동의 + 브라우저의 화면 공유 허용 **이후에만** 시작. 오디오·마이크·카메라 수집 안 함(`audio:false`). 브라우저의 "공유 중지"로 언제든 멈출 수 있고 멈춰도 테스트는 계속됩니다.
- 60초 구간(약 0.4MB/분, 300kbps) → 브라우저 IndexedDB → 서버가 발급한 **구간별 단일 경로 서명 업로드 URL** 로 업로드 → 서버 `complete` 확인 후에만 로컬 사본 삭제. 링크 키만으로는 무제한 업로드가 안 됩니다(구간 8MB·세션 150MB·전체 800MB·구간 수 상한, 동의 이벤트 확인).
- 영상은 비공개 버킷 `ut-recordings`. 공개 URL·영구 토큰 없음. 관리자만 600초짜리 서명 읽기 URL 을 받으며 백오피스 화면 밖으로 내보내지 않습니다.
- **삭제**: 백오피스에서 세션 단위 삭제와 "기간 지난 영상 삭제(보관 30일 기준)" 버튼이 실제로 파일과 메타를 지웁니다. **자동 삭제(크론)는 구현하지 않았습니다.** 동의 문구도 "자동 삭제"라고 하지 않고 "연구팀이 30일 안에 직접 삭제하는 것을 운영 기준으로 한다"고 안내합니다. 운영 절차(누가 언제 삭제하는지)는 팀이 정해야 합니다.
- Supabase 무료 플랜 기준: 저장 1GB(파일당 최대 50MB, 버킷 제한은 8MB로 설정), 전송 5GB/월. 15분 테스트 1건 ≈ 6MB → 약 150건 분량. 저장 한도를 넘으면 업로드가 거부되며 UT 핵심 기록에는 영향이 없습니다. 서명 업로드 URL 은 발급 후 2시간 유효하고, 서명 읽기 URL 은 개별 폐기가 불가능해 TTL 이 지나면 만료됩니다(즉시 차단이 필요하면 JWT 서명 키 교체).

### 태스크 전환과 화면 새로고침 (2026-12-05 점검)
- 원인: 태스크를 시작할 때마다 시작 상태 확인 뒤 **무조건 앱 iframe 을 다시 열었습니다**(브라우저 전체 새로고침이 아니라 iframe 문서 재로딩). 셸·UT 패널·참여자 ID·세션·녹화는 유지되고 앱 화면만 처음부터 다시 그려져 "전체 새로고침"처럼 보였습니다.
- 수정: 앱의 저장값을 실제로 바꿔야 할 때(강제 시작 상태 복구)와 재시도, 앱이 열려 있지 않을 때만 앱을 다시 엽니다. 정상 수행 후 상태가 다음 태스크 시작 상태와 같으면 화면을 그대로 둡니다. 다시 열 때는 앱 화면을 잠깐 흐리게 했다가 복귀하고 "앱 상태를 맞췄어요" 안내를 보여 줍니다. `ut_task_started` 에 `app_reopened`, `start_screen` 이 기록됩니다.
- 정상 수행 기준으로도 T01→T02(T02 는 의견 3개를 모두 확인한 상태에서 시작), T05→T06(T06 은 세션 종료 상태에서 시작)은 앱 상태를 바꿔야 해서 앱이 한 번 다시 열립니다. 앱이 상태를 메모리에 들고 있어 저장값만 바꿔서는 반영되지 않기 때문이며, 앱 코드를 바꾸지 않는 범위에서 줄일 수 없었습니다.

### 보안 요약
- `service_role` 키는 서버(Vercel 서버 환경변수)에만 있고 프론트엔드 번들에 없음(빌드 산출물 검사). 일반 빌드에는 UT 패널·수집 코드·내부 메타(성공 조건·정답 기준 설명)가 들어가지 않고, UT 빌드의 정적 JS 에도 내부 메타 문구는 없습니다(관리자 API 로만 전달).
- 알려진 한계: ① 서술형 답변의 정답 키워드(`answerCheck.ts`)는 백오피스 계산을 위해 관리자 JS 번들에 포함됩니다(참여자 번들에는 없음). 이 키워드는 앱 화면에 이미 보이는 시나리오 데이터에서 가져온 값입니다. ② 관리자 쿠키는 서버에서 개별 폐기할 수 없어 로그아웃은 쿠키 삭제 방식이며, 전체 무효화는 `UT_ADMIN_SECRET` 변경으로 합니다(비밀번호 변경도 무효화). ③ 로그인 시도 제한은 함수 인스턴스 메모리 기준이라 분산 환경에서는 완전하지 않습니다 → Vercel Firewall 에서 `/api/admin/auth` 에 Rate Limit 규칙을 추가하세요. ④ 참여자 링크 키는 비밀이 아니므로 이벤트 수집에는 크기·속도·형식 제한이 있지만 키 유출 시 키를 교체해야 합니다.

### 이번 작업에서 실제로 확인한 것 / 못 한 것
확인(이 작업 환경, **로컬 개발 서버 + 실제 Chromium**): 타입 검사·`check:ut`·`check:demo`, 일반 빌드/UT 빌드 비교, T01 시나리오(정상 성공 · 잘못된 AI 대화로 오인 성공 · 충족 후 건너뛰기 = 성공 미인지)의 판정, 준비 단계 → T01 시작 흐름, 동의 3단계(모바일 에뮬레이션에서는 녹화 단계 생략), 데스크톱 Chromium 의 실제 화면 공유(가짜 캡처 소스) 녹화 → 60초 구간 업로드 → 서버 확인 → 백오피스 서명 URL 읽기·변조 시 403·삭제, 관리자 로그인/401/로그아웃/CSV 6종/연구자 평가·유형 변경 API, 백오피스 전 화면 렌더(콘솔 오류 없음).
**미확인(표시하지 마세요)**: 실제 Supabase(테이블 마이그레이션, Storage 서명 업로드의 FormData 형식, 무료 플랜 한도 동작), 실제 PostHog(이벤트 수신·판정 이벤트 전달·Session Replay), 실제 Vercel 배포(함수 12개 제한 내 11개 사용), 실제 iPhone/Android 기기(모바일은 에뮬레이션만), T02~T06 의 전 시나리오 자동 실행(요청서의 상세 시나리오 중 T01 만 브라우저로 자동화, 나머지는 판정 로직 단위 검증 + 수동 확인 필요), 재접속·강제 시작 복구의 실브라우저 반복 검증.

### 배포 순서 (클릭 단위)
**A. Supabase (UT 전용 프로젝트)**
1. supabase.com → 프로젝트 선택(없으면 New project, 기존 서비스 프로젝트와 분리 권장).
2. 이미 `setup.sql` 을 실행한 프로젝트면 왼쪽 **SQL Editor → New query** 에 `docs/ut/migrations/2026-12-v2-upgrade.sql` 전체를 붙여넣고 **Run**(기존 데이터 유지, 여러 번 실행해도 안전). 새 프로젝트면 `docs/ut/setup.sql` 실행 후 같은 마이그레이션도 실행.
3. **Storage** 에 `ut-recordings` 버킷이 **Private** 으로 보이는지 확인.
4. **Project Settings → API** 에서 Project URL 과 `service_role` 키를 복사(채팅·커밋에 붙이지 마세요).
**B. Vercel (`plotto-ut` 프로젝트만, 기존 Plotto 프로젝트는 건드리지 않음)**
1. Settings → Environment Variables 에 `.env.ut.example` 의 값을 입력: `VITE_UT_MODE=1`, `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST`, `UT_LINK_KEYS`(예: `ut-2026-12-a,ut-2026-12-pilot:pilot`), `UT_SUPABASE_URL`, `UT_SUPABASE_SERVICE_ROLE_KEY`, `UT_ADMIN_PASSWORD`, `UT_ADMIN_SECRET`(32자 이상 무작위), `POSTHOG_PROJECT_KEY`, `POSTHOG_PROJECT_ID=778176`, (선택) `POSTHOG_PERSONAL_API_KEY`. 녹화는 처음에는 `VITE_UT_RECORDING=0`, `UT_RECORDING_ENABLED=0` 으로 두고 핵심 UT 가 안정된 뒤 둘 다 1 로 바꿔 재배포.
2. Settings → Git → Production Branch 가 `feature/ut` 인지 확인 → Deployments → Redeploy.
3. Firewall → Rate Limit 규칙으로 `/api/admin/auth` 를 분당 10회 정도로 제한(권장).
**C. PostHog (프로젝트 778176)**
1. Settings → Session Replay 켜짐, Authorized URLs 에 plotto-ut 도메인 추가.
2. 배포 후 참여 링크로 시험 세션 1건을 돌리고(Development 키 사용: `ut-dev-only:development`), Activity 에서 `ut_*` 이벤트와 `ut_task_verdict` 가 들어오는지, Replay 가 앱 화면을 녹화하는지 확인.
**D. 배포 후 확인 체크리스트**: `/admin` 로그인 → 시험 세션이 "Development"로 보이고 기본 집계에서 빠지는지 → CSV 6종 다운로드 → (녹화를 켠 경우) 데스크톱 Chrome 에서 녹화 → 60초 후 "화면 녹화" 화면에 구간이 생기는지 → 보기·삭제 동작 → 시험 기록이 Research 집계에 섞이지 않았는지.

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

## 3. (이력) v1 태스크 정의서 — task_set_version `ut-2026-12-v1`, 8개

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
2. SQL Editor 에서 새 프로젝트면 `docs/ut/setup.sql`, 이미 운영 중이면 `docs/ut/migrations/2026-12-v2-upgrade.sql` 만 실행(기존 데이터 유지).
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

## 연구자 가이드·e2e (2026-12-05)
- `docs/ut/RESEARCHER_GUIDE.md`: 태스크별 정답 경로·버튼명·성공 조건·오인 화면(캡처는 `docs/ut/guide/`).
- `scripts/e2e/real_run.py`: T01~T06을 실제 클릭으로 끝까지 수행하는 로컬 e2e(건너뛰기 없음).
- T02 문항을 "저장해 마무리 + 공유"로 수정(판정과 일치). 코드·task_set_version 은 그대로(`ut-2026-12-v2`) — 문구 수정 근거는 `shared/ut/tasks.ts` 주석.

## 모바일 진단 패널 (Development 링크 전용)
- `UT_LINK_KEYS` 에서 `:development` 로 지정한 링크 키(`/?k=<키>`)로 접속했을 때만 화면 왼쪽 위에 `DIAG <빌드>` 버튼이 나타납니다. 연구·파일럿 링크에서는 그려지지 않고, 서버(`/api/ut/verify` 의 `diag`)가 true/false 만 답합니다.
- 패널: 셸·iframe 의 innerHeight / clientHeight / visualViewport / safe-area / 단위별(vh·svh·lvh·dvh) 실제 px, 앱 화면 아래 끝 좌표, 하단 CTA 위치와 가려짐 여부, 보이는 영역을 넘는 고정 요소, 주소창·도구막대 변화 기록. `복사` 로 텍스트를 가져갈 수 있고, `경계선 켜기` 로 앱 화면 끝(빨강)과 보이는 영역 끝(파랑)을 그립니다.
- 앱 화면 높이는 `index.html` 이 계산한 `--app-h`(px)를 씁니다. 홈 화면 앱(독립 실행)만 `100lvh` 입니다.


## 태스크 전환: 하나의 업무 시나리오로 이어서 진행

UT 는 한 사람이 업무를 이어서 하는 하나의 시나리오다. 태스크가 바뀌어도 앱 화면·스크롤·열어 둔 문서·검토 상태·AI 대화·업무 완료 상태를 지우거나 다시 쓰지 않고 안내 문항만 바꾼다(`src/ut/startState.ts`, `UtHost.startTask`).

| 전환 | 방식 | 앱 상태 |
|---|---|---|
| (준비) → T01 | strict | 홈에서 시작. 검토 기록이 남아 있으면 시작 상태로 복구 |
| T01 → T02 | continue | 열어 둔 기획안 비교 화면·검토 상태 그대로 (앱의 "저장하기"는 검토를 덜 해도 눌린다) |
| T02 → T03 | continue | 공유를 마친 화면 그대로. 사용자가 직접 중단된 보고서 작업을 찾는다 |
| T03 → T04 | continue | 열어 둔 AI 서비스 시장 현황 분석 대화 그대로 |
| T04 → T05 | scenario | 공동세션이 끝나고 업무를 다시 시작하는 상황. 세션 종료 상태 하나만 가정하고 홈에서 시작 |

- **앞 태스크를 실패·일부만 해도** 다음 태스크를 그대로 수행할 수 있어 상태를 만들어 주지 않는다. 사용자가 하지 않은 행동(검토·저장·공유·제안·예약)을 대신 하지 않는다.
- **T05 의 세션 종료**: 이미 세션을 마쳐 앱이 종료를 기록했으면 아무것도 만들지 않고 홈만 연다. 아직이면 `sessionFinished` 하나만 쓰고(주제·시간은 사용자가 정한 값 유지, 비어 있으면 기본값), `ut_state_reset`(`reason: scenario_transition`, `forced: true`, `simulated: [...]`)로 기록한다.
- **다시 시도**: 시작 상태를 통째로 복구한다(공정한 재시도, `reason: retry`).
- **이어받은 화면은 방문으로 세지 않는다**: 앞 태스크에서 열어 둔 화면(예: AI 제안 시트)이 새 태스크 시작 시 떠 있어도 `ut_location` 에 `carried: true` 로만 남고 판정 근거(위치 기록)에는 들어가지 않는다.
- **이벤트**: `ut_task_started` 에 `start_mode`(strict/continue/scenario/retry), `carried_loc`, `simulated`, `kept`(이어받은 앱 상태 요약)가 들어간다.
- **잘못된 경로 복구**: 태스크 중 앱 화면이 `mobile.html` 이 아닌 곳(온보딩·빈 화면 등)에 4초 넘게 머물면 홈으로 복귀하고 `ut_state_reset`(`reason: route_recovery`, `forced: false`)로 남긴다.
- 확인: `scripts/e2e/continuity_run.py [normal|fail|exit]` (최초 접속 → 설문까지 한 세션, 전환 전후 iframe reload·주소·검토 상태 비교), `scripts/e2e/reconnect_run.py` (새로고침·새 탭 재접속·잘못된 경로).


## T04 경로 B(프로젝트 > 이어서 하기 > AI 개입 > 공동세션 제안) 응답·확인 규칙

- **진행 상태는 전송 시각 기준으로 저장**한다(`sessionStorage plotto-intervention-progress-v1`: `sentAt`, `navigatedAt`). 화면은 타이머가 아니라 `지금 − sentAt` 으로 만들어서,
  응답 도중 나갔다 들어와도 처음부터 다시 재생하지 않고 나가 있던 시간만큼 이어서 보인다.
- 연출 시간: 질문 입력 약 0.9초 + 분석 1.0초 + 답변 약 1.2초 + 추천 0.3초 + 말풍선 2개(0.9초 간격) + 이동 대기 1.0초 = 전송 후 약 5.3초(이전 약 14초).
- 응답을 만드는 동안 입력창·보내기·음성 버튼이 잠기고 "AI가 응답하는 중이에요..." 및 단계별 생성 중 문구가 보인다. 전송은 한 번만 처리한다(Enter·연타·키보드 보내기 모두).
- 제안 화면으로 넘어간 뒤(`navigatedAt`) 다시 들어오면 완성된 대화를 그대로 보여 주고 자동 이동하지 않는다(뒤로가기 갇힘 방지). 직접 이동 버튼 "공동세션 제안 보기"만 있다.
- **판정**: 경로 B 의 `support_discovered/viewed` 는 제안 패널이 실제로 펼쳐질 때 앱이 보내는 `proposal_revealed` 부터 `proposal_hidden`(패널 닫음·탭 가려짐)·화면 이동까지의 시간으로 센다.
  화면에 도착했거나 자동으로 이동해 온 것만으로는 발견·확인으로 보지 않는다. 확인: `npm run check:ut`(`scripts/check-ut-proposal-judge.ts`).
- 브리핑 AI 대화(경로 A)도 응답 중에는 같은 질문을 다시 보내지 못하고, 응답 도중 나갔다 돌아와도 도착한 제안 시트를 한 번 열어 준다(`plotto-ai-proposal-unseen:<task>`).
- e2e: `python3 scripts/e2e/intervention_run.py`(첫 진입·중복 전송·이탈·재진입·완료 후 재진입·T04 완료→T05).

## 공동세션 알림 이후 재진입(바로 입장)

- 공동세션을 예약한 뒤(`sessionReserved`, 아직 `sessionFinished` 아님)에는 알림·다이얼 카드를 거치지 않고 바로 세션 방으로 들어간다.
  - 홈 상단 배너 "공동세션에 바로 들어갈 수 있어요" 와 프로젝트 화면의 "이어서 하기" 가 `go('session', '', 'session')`(= `flow=session#session`)로 직행한다. 다이얼 Extra 의 "공동세션 하러가기"도 같다.
  - 예약 전 "이어서 하기"는 기존처럼 AI 개입으로 간다. 세션이 끝나면(`sessionFinished`) 배너는 사라진다.
- 세션 방에 들어가면 `session_room_opened` 신호가 기록되어 T04 의 `session_entered` 로 판정된다(판정 기준은 그대로).
- e2e: `python3 scripts/e2e/session_reentry_run.py`

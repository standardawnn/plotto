/**
 * UT v2 태스크 공통 정의 (참여자 화면 · 서버 API · 백오피스 · PostHog 이벤트가 같은 ID와 버전을 참조한다).
 *
 * 이 파일은 참여자 번들에도 들어간다. 그래서 참여자에게 보여 줄 문구와 화면이 판정에 쓰는 조건 ID만 둔다.
 * 팀 내부용 검증 목적·성공 조건 설명·정답 기준은 shared/ut/taskMeta.ts 에 있고, 관리자 인증을 거친 API로만 전달된다.
 *
 * 버전 규칙
 *  - UT 버전(UT_VERSION): 태스크 구성이 바뀌면 올린다. v1 = 8개 태스크(ut-2026-12-v1), v2 = 6개 태스크(ut-2026-12-v2), v3 = 5개 태스크(ut-2026-12-v3).
 *    같은 T01 이라도 v1 과 v2 는 의미가 다르므로 절대 합쳐 집계하지 않는다(모든 집계는 task_set_version 으로 먼저 나눈다).
 *  - 참여자 문구, 시작 상태, 성공 조건 중 하나라도 바꾸면 해당 태스크의 version 을 올리고 TASK_SET_VERSION 도 올린다.
 *  - v1 정의는 shared/ut/tasks.v1.ts 에 보존되어 있다(이미 수집된 기록 해석용).
 *  - ut-2026-12-v2.1(2026-12-06): TASK 03~05 참여자 문구 확정본 적용(T03·T04·T05 version 3). 구성·순서·시작 상태·성공 조건은 같다.
 *    이전 문구(ut-2026-12-v2)는 shared/ut/tasks.v2.ts 에 보존하고, 그 기록은 그 세트로 따로 조회·집계한다.
 *  - ut-2026-12-v3(2026-12-07): 5개 태스크. v2.1 의 TASK 04(업무 중 어려움 해결)와 TASK 05(협업 참여)를 하나의 TASK 04 로 합치고
 *    (도움 요청 → 태훈과 일정 예약 → 세션 입장, 서술형 문항 새로 작성), v2.1 의 TASK 06(협업 결과 활용)을 TASK 05 로 옮겼다.
 *    v2.1(6개) 정의는 shared/ut/tasks.v2_1.ts 에 보존한다. v3 의 T05 는 v2.1 의 T05 와 다른 태스크이므로 세트로 나눠 해석한다.
 */
export const UT_VERSION = 'v3';
export const TASK_SET_VERSION = 'ut-2026-12-v3';

/** 시작 상태. shell 이 태스크를 시작할 때 이 상태를 확인하고, 맞지 않으면 복구한 뒤 ut_state_reset 으로 기록한다. */
export type StartStateId =
  | 'fresh_install'         // 앱 기록이 없는 처음 상태(준비 단계 시작)
  | 'home_after_onboarding' // 온보딩을 마치고 홈. 기획안 검토 기록 없음
  | 'plan_reviewable'       // 홈. 기획안 검토 완료·공유 전
  | 'report_resumable'      // 기획안 검토 완료 + 공유 완료. 기업분석 보고서를 이어서 할 수 있는 상태
  | 'session_proposed'      // AI 가 공동세션을 제안한 상태
  | 'session_finished';     // 공동세션을 마친 상태

/** 실제 성공 조건. 앱이 저장한 상태 또는 화면 이동으로만 판정한다(완료 버튼과 무관). */
export type GoalId =
  | 'meeting_changes_viewed'
  | 'status_and_share'
  | 'report_resumed'
  | 'support_found'
  | 'session_booked_and_entered'
  | 'support_to_session'      // v3 TASK 04: support_found + session_booked_and_entered 를 한 태스크에서
  | 'session_result_checked';

/** 한 태스크 성공 조건을 이루는 부분 조건 ID(참여자 번들에는 ID 만 있다. 설명은 taskMeta). 일부만 충족하면 부분 성공. */
export const GOAL_PARTS: Record<GoalId, readonly string[]> = {
  meeting_changes_viewed: ['changes_viewed'],
  status_and_share: ['status_completed', 'plan_shared'],
  report_resumed: ['report_opened'],
  support_found: ['support_discovered', 'support_viewed'],
  session_booked_and_entered: ['partner_selected', 'schedule_set', 'session_entered'],
  support_to_session: ['support_discovered', 'support_viewed', 'partner_selected', 'schedule_set', 'session_entered'],
  session_result_checked: ['result_checked'],
};

export type UtTask = {
  id: string;            // 'T01' … 'T05'(v3). 같은 ID 라도 세트가 다르면 다른 태스크
  version: number;
  order: number;
  title: string;         // 참여자에게 보이는 제목 (TASK 이름)
  prompt: string;        // 참여자에게 보이는 본문
  required: boolean;
  startState: StartStateId;
  goal: GoalId;
  /** 태스크 종료 후 서술형 질문. 없으면(null) 난이도 평가만 한다. */
  followUp: { id: string; question: string; required: boolean } | null;
};

export const SCENARIO_INTRO =
  '참여자는 마케팅 공모전 프로젝트에서 기획을 담당하는 서연이며, 유진과 태훈과 함께 기획안 및 발표 자료를 준비하고 있어요.';

export const UT_TASKS: readonly UtTask[] = [
  {
    id: 'T01', version: 2, order: 1, title: '부재중 변경 사항 파악', required: true,
    // 문구 수정 근거(2026-12-04): 앱의 변경 비교 화면·회의록은 "10.14 회의록"이라 날짜를 앱 데이터에 맞춤. docs/ut/README.md 참고.
    prompt: '지난 10월 14일 팀 회의에 참석하지 못했습니다. 회의 이후 기획안에서 달라진 내용을 확인해 주세요.',
    startState: 'home_after_onboarding', goal: 'meeting_changes_viewed',
    followUp: { id: 'T01-q1', question: '기획안에서 달라진 내용 한 가지를 적어주세요.', required: true },
  },
  {
    id: 'T02', version: 2, order: 2, title: '업무 상태 변경 및 공유', required: true,
    // 문구 수정 근거(2026-12-05): 판정은 "수정본 저장으로 업무 완료 처리" + "저장한 버전 공유"인데 기존 문구는 저장을 말하지 않아 실제 행동과 어긋났다. 행동(저장·공유)만 말하고 화면·버튼은 알리지 않는다.
    prompt: '기획안 검토와 수정을 모두 마쳤습니다. 수정한 기획안을 저장해 작업을 마무리하고, 팀원이 수정된 기획안을 확인할 수 있도록 공유해 주세요.',
    startState: 'plan_reviewable', goal: 'status_and_share',
    followUp: null,
  },
  {
    id: 'T03', version: 3, order: 3, title: '중단된 업무 재개', required: true,
    prompt: '기획안을 준비하느라 잠시 멈췄던 AI 서비스 시장 현황 분석을 이어가려고 합니다. 이전에 진행하던 분석 작업을 찾아 다시 열어 주세요.',
    startState: 'report_resumable', goal: 'report_resumed',
    followUp: null,
  },
  {
    // v3(2026-12-07): v2.1 의 TASK 04(업무 중 어려움 해결)·TASK 05(협업 참여)를 합침. 도움 요청부터 세션 입장까지 한 태스크
    id: 'T04', version: 4, order: 4, title: '어려움 해결과 협업 참여', required: true,
    prompt: '태훈이 조사한 AI 서비스 사례만으로는 기획안에 어떤 내용을 넣을지 판단하기 어렵습니다. 플로토에 도움을 요청한 뒤, 태훈과 함께 자료를 검토할 시간을 잡고 예약한 세션에 들어가 주세요.',
    startState: 'report_resumable', goal: 'support_to_session',
    followUp: { id: 'T04-q2', question: '플로토는 왜 태훈과 함께 이야기하자고 했나요?', required: true },
  },
  {
    // v3(2026-12-07): v2.1 의 TASK 06 과 같은 내용(문구·시작 상태·성공 조건·서술형 문항 동일)을 5번째로 옮김
    id: 'T05', version: 4, order: 5, title: '협업 결과 활용', required: true,
    prompt: '방금 들어간 세션에서 팀원과 논의를 마쳤다고 가정해 주세요. 논의 결과를 확인하고 보고서 작성을 이어갈 준비를 해주세요.',
    startState: 'session_finished', goal: 'session_result_checked',
    followUp: { id: 'T05-q1', question: '팀에서 결정한 내용과 앞으로 본인이 해야 할 일을 각각 한 가지씩 적어주세요.', required: true },
  },
];

export const DIFFICULTY_QUESTION = '이 태스크는 얼마나 쉬웠나요?';
export const DIFFICULTY_LABELS = ['매우 어려움', '어려움', '보통', '쉬움', '매우 쉬움'] as const; // 1~5

/** 서술형 필수 문항에서 답을 못 찾았을 때 고를 수 있는 응답(정답으로 오해되지 않게 별도 표시). */
export const DONT_KNOW_ANSWER = '모르겠어요 / 찾지 못했어요';

/** 최종 사후 설문(모든 태스크 종료 후). 태스크 성공률·수행 시간 집계에 포함하지 않는다. */
export const SCALE_LABELS = ['전혀 그렇지 않다', '그렇지 않다', '보통이다', '그렇다', '매우 그렇다'] as const;
export const NA_VALUE = 'na';          // 판단하기 어려움 / 해당 없음(경험하지 못함)
export const NA_LABEL = '판단하기 어려움 / 해당 없음';
export const SURVEY = [
  { id: 'S1', kind: 'scale', question: '부재중 발생한 변경 사항이 본인의 업무에 어떤 영향을 주는지 이해하기 쉬웠나요?', required: true, na: true },
  { id: 'S2', kind: 'scale', question: 'AI가 제안한 정보가 현재 업무에 도움이 된다고 느꼈나요?', required: true, na: true },
  { id: 'S3', kind: 'scale', question: 'AI가 추천한 협업 대상이 적절하다고 느꼈나요?', required: true, na: true },
  { id: 'S4', kind: 'scale', question: 'AI의 협업 제안을 신뢰할 수 있었나요?', required: true, na: true },
  { id: 'S5', kind: 'scale', question: '실제 팀 프로젝트에서 Plotto를 사용할 의향이 있나요?', required: true, na: true },
  { id: 'S6', kind: 'text', question: '실제 팀 프로젝트에서 Plotto를 사용하고 싶거나 사용하고 싶지 않은 이유는 무엇인가요?', required: false, na: false },
  { id: 'S7', kind: 'text', question: '서비스를 이용하면서 가장 이해하기 어려웠거나 불편했던 부분은 무엇인가요?', required: false, na: false },
] as const;
export const SURVEY_VERSION = 2;

/** 동의 문구 버전. 문구가 바뀌면 올린다(동의 시점의 문구 버전이 이벤트에 저장된다). */
export const CONSENT_VERSION = 'consent-2026-12-v2';
/** 화면 녹화 보관 기간 제안값(일). 운영 설정(서버 UT_RECORDING_RETENTION_DAYS)과 일치해야 안내할 수 있다. */
export const RECORDING_RETENTION_DAYS_DEFAULT = 30;

export const taskById = (id: string | null | undefined) => UT_TASKS.find(t => t.id === id) ?? null;

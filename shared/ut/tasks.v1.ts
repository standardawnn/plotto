/**
 * [보존용: UT v1(8개 태스크) 정의. 이미 수집된 v1 기록을 해석·집계하는 데만 쓴다. 참여자 번들에는 들어가지 않는다.]
 * UT 태스크 공통 정의 (참여자 화면 · 서버 API · 백오피스 · PostHog 이벤트가 같은 ID와 버전을 참조한다).
 *
 * 이 파일은 참여자 번들에도 들어간다. 그래서 참여자에게 보여 줄 문구와 화면이 판정에 쓰는 조건 ID만 둔다.
 * 팀 내부용 검증 목적·성공 조건 설명·정답 기준은 shared/ut/taskMeta.ts 에 있고, 관리자 인증을 거친 API로만 전달된다.
 *
 * 버전 규칙: 참여자 문구, 시작 상태, 성공 조건 중 하나라도 바꾸면 해당 태스크의 version 을 올리고
 * TASK_SET_VERSION 도 올린다. 과거 결과는 기록 당시의 task_version 으로 평가된다.
 */
export const TASK_SET_VERSION_V1 = 'ut-2026-12-v1';

/** 시작 상태. shell 이 태스크를 시작할 때 이 상태를 확인하고, 맞지 않으면 복구한 뒤 ut_state_reset 으로 기록한다. */
export type StartStateIdV1 =
  | 'fresh_install'        // 앱 기록이 없는 처음 상태, 온보딩 첫 화면
  | 'home_after_onboarding'// 온보딩을 마치고 홈(브리핑)
  | 'plan_reviewable'      // 홈, 기획안 검토 완료 전
  | 'plan_completed'       // 기획안 검토(수정) 완료, 공유 전
  | 'plan_shared'          // 기획안 공유 완료
  | 'report_resumable'     // 기업분석 보고서를 이어서 할 수 있는 상태 (공유 완료)
  | 'session_proposed'     // AI 가 공동세션을 제안한 상태
  | 'session_finished';    // 공동세션을 마친 상태

/** 실제 성공 조건. 앱이 저장한 상태 또는 화면 이동으로만 판정한다(완료 버튼과 무관). */
export type GoalIdV1 =
  | 'app_home_entered'
  | 'meeting_changes_viewed'
  | 'revision_completed'
  | 'plan_shared'
  | 'report_resumed'
  | 'session_proposed'
  | 'session_room_entered'
  | 'session_briefing_checked';

export type UtTaskV1 = {
  id: string;            // 'T01' … 'T08'
  version: number;
  order: number;
  title: string;         // 참여자에게 보이는 제목 (TASK 이름)
  prompt: string;        // 참여자에게 보이는 본문. 노션 확정본 그대로
  required: boolean;
  startState: StartStateIdV1;
  goal: GoalIdV1;
  /** 태스크 종료 후 추가 질문(서술형). 난이도 평가는 모든 태스크에 공통으로 묻는다. */
  followUp: { id: string; question: string; required: boolean };
};

export const SCENARIO_INTRO_V1 =
  '참여자는 마케팅 공모전 프로젝트에서 기획을 담당하는 서연이며, 유진과 태훈과 함께 기획안 및 발표 자료를 준비하고 있어요.';

export const UT_TASKS_V1: readonly UtTaskV1[] = [
  {
    id: 'T01', version: 1, order: 1, title: '서비스 초기 진입', required: true,
    prompt: 'Plotto를 처음 이용합니다. 현재 연결할 Notion이나 Figma 계정은 없습니다. 앱에서 제공하는 프로젝트 데이터를 이용해 마케팅 공모전 프로젝트에 들어가 주세요.',
    startState: 'fresh_install', goal: 'app_home_entered',
    followUp: { id: 'T01-q1', question: '프로젝트에 들어가는 과정에서 헷갈렸던 점이 있었나요?', required: false },
  },
  {
    id: 'T02', version: 1, order: 2, title: '부재중 변경 사항 파악', required: true,
    prompt: '지난 9월 25일 팀 회의에 참석하지 못했습니다. 회의 이후 기존 기획안에서 어떤 내용이 변경되었는지 찾아주세요.',
    startState: 'home_after_onboarding', goal: 'meeting_changes_viewed',
    followUp: { id: 'T02-q1', question: '회의 이후 기획안에서 어떤 내용이 바뀌었나요? 찾은 내용을 적어 주세요.', required: true },
  },
  {
    id: 'T03', version: 1, order: 3, title: '업무 상태 변경', required: true,
    prompt: '변경된 기획안을 검토했고 수정도 모두 마쳤습니다. 기획안 검토 업무가 끝났다는 것을 앱에 반영하고, 이후 어떤 업무가 남아 있는지 확인해 주세요.',
    startState: 'plan_reviewable', goal: 'revision_completed',
    followUp: { id: 'T03-q1', question: '기획안 검토를 마친 뒤 남아 있는 업무는 무엇이었나요?', required: true },
  },
  {
    id: 'T04', version: 1, order: 4, title: '업무 공유', required: true,
    prompt: '최종 기획안이 완성되었습니다. 변경된 기획안 내용을 전달해야 하는 팀원이 누구인지 확인하고 해당 팀원에게 기획안을 공유해 주세요.',
    startState: 'plan_completed', goal: 'plan_shared',
    followUp: { id: 'T04-q1', question: '누구에게 공유했나요? 그 팀원을 고른 이유도 적어 주세요.', required: true },
  },
  {
    id: 'T05', version: 1, order: 5, title: '중단된 업무 재개', required: true,
    prompt: '기획안을 공유했습니다. 이제 앞서 작성하다 중단한 기업분석 보고서를 마저 작성하려고 합니다. 이전에 작업하던 내용을 다시 열어 주세요.',
    startState: 'report_resumable', goal: 'report_resumed',
    followUp: { id: 'T05-q1', question: '이전에 작업하던 내용은 어디에서 찾았나요?', required: false },
  },
  {
    id: 'T06', version: 1, order: 6, title: 'AI 개입 및 판단', required: true,
    prompt: '기업분석 보고서에 넣을 협업 과정의 AI 서비스 활용 사례를 정리하다가 어려움을 겪고 있습니다. 제공되는 정보를 살펴보고, 누구의 도움을 받을 수 있는지와 그 이유를 확인해 주세요.',
    startState: 'report_resumable', goal: 'session_proposed',
    followUp: { id: 'T06-q1', question: '누구의 도움을 받을 수 있나요? 그 이유는 무엇인가요?', required: true },
  },
  {
    id: 'T07', version: 1, order: 7, title: '협업 참여', required: true,
    prompt: '관련 자료를 조사한 팀원과 보고서 내용을 논의하기로 했습니다. 논의 일정을 정하고 팀원과 함께 자료를 검토할 수 있는 화면까지 이동해 주세요.',
    startState: 'session_proposed', goal: 'session_room_entered',
    followUp: { id: 'T07-q1', question: '논의 일정은 언제로 정했나요?', required: false },
  },
  {
    id: 'T08', version: 1, order: 8, title: '협업 결과 활용', required: true,
    prompt: '팀원과의 논의를 마쳤지만 세부 내용을 모두 기억하지 못하는 상황입니다. 논의에서 결정된 내용 1가지와 앞으로 본인이 수행해야 할 업무를 찾아주세요.',
    startState: 'session_finished', goal: 'session_briefing_checked',
    followUp: { id: 'T08-q1', question: '논의에서 결정된 내용 1가지와 앞으로 해야 할 업무를 적어 주세요.', required: true },
  },
];

export const DIFFICULTY_QUESTION_V1 = '이 태스크는 얼마나 쉬웠나요?';
export const DIFFICULTY_LABELS_V1 = ['매우 어려움', '어려움', '보통', '쉬움', '매우 쉬움'] as const; // 1~5

/** 전체 테스트 종료 후 설문. */
export const SURVEY_V1 = [
  { id: 'S1', kind: 'scale', question: '전반적으로 Plotto를 사용하기 쉬웠나요?', required: true },
  { id: 'S2', kind: 'scale', question: 'AI가 제안한 내용을 믿고 따를 수 있었나요?', required: true },
  { id: 'S3', kind: 'text', question: '가장 헷갈리거나 어려웠던 점은 무엇이었나요?', required: false },
  { id: 'S4', kind: 'text', question: '가장 도움이 되었던 기능은 무엇이었나요?', required: false },
] as const;
export const SURVEY_VERSION_V1 = 1;



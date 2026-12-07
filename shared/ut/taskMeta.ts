/**
 * 팀 내부용 태스크 메타데이터(현재 세트 ut-2026-12-v3). v2 계열(6개 태스크) 메타는 taskMeta.v2.ts 에 보존되어 있다.
 * 이 파일의 TASK_META 는 참여자 번들에 넣지 않는다(서버 API·백오피스·문서에서만 import).
 * 각 항목은 tasks.ts 의 같은 id·version 과 짝을 이룬다. scripts/check-ut-tasks.ts 가 짝이 맞는지 검사한다.
 *
 * 성공 판정에 쓰는 식별자는 모두 소스코드·앱 데이터에서 확인한 값이다:
 *  - 앱 상태 키: plotto-demo:v1:marketing:seoyeon:review:plan-v1:plan-v2 (reviewed[]·applied[]·completedAt),
 *    ...:activity (shares[]·sessions[]), ...:doc:marketing-plan (저장한 기획안 버전), sessionStorage plotto-journey / plotto-work-status-v1 /
 *    plotto-session-participants-v1, localStorage plotto-messages-v1
 *  - 파일: plan-v1(10.11 1차 기획안) · plan-v2(plotto 수정 기획안) · plan-v3(마케팅 기획안_최종 예시) · 저장본 saved-marketing-plan-vN
 *  - 사람: yujin(유진), taehun(태훈) / 세션 참여자 선택값 tae·yu
 *  - AI 대화: market(AI 서비스 시장 현황 분석 ← 기업분석 보고서 작업), review·target·direction(유사하지만 다른 대화)
 */
import { TASK_META_V2 } from './taskMeta.v2.js';

export type CompletionType =
  | 'view_then_answer'    // 목표 내용을 확인한 뒤 별도 응답을 제출(어느 화면에서 제출해도 됨)
  | 'state_persistent'    // 필요한 행동·상태 변화를 이미 했다면 다른 화면에서 종료해도 됨
  | 'hold_screen';        // 완료 시점에 특정 화면을 유지해야 함(v2 에는 없음. v1 T01 만 해당)

export type TaskPart = { id: string; label: string };

export type TaskMeta = {
  id: string;
  version: number;
  purpose: string;                 // 검증 목적
  target: string;                  // 실제 목표 대상(문서·데이터·사람)
  targetScreen: string;            // 목표 화면
  requiredActions: string;         // 필요한 행동
  stateChange: string;             // 실제 상태 변화(앱 저장값)
  holdCondition: string;           // 완료 시 유지되어야 하는 조건
  completionType: CompletionType;
  /** true 면 응답 시점에 조건이 풀려 있으면(예: 다른 프로젝트 홈으로 이동) 오인 성공으로 본다. */
  holdAtClaim: boolean;
  startStateDetail: string;        // 시작 상태 설명
  successCriteria: string;         // 실제 성공 조건 요약(완료 버튼과 무관)
  parts: TaskPart[];               // 부분 조건. 일부만 충족하면 부분 성공
  validAlternatives: string[];     // 정답 경로 외에 성공으로 인정하는 대체 경로
  wrongTargets: string[];          // 성공으로 오인하기 쉬운 유사 화면·잘못된 대상(접근하면 ut_wrong_target 으로 기록)
  answerCriteria: string;          // 서술형 답변으로 따로 평가하는 이해 기준
  metrics: string[];               // 측정 항목
  mismatches: string[];            // 현재 구현과 태스크 문구의 불일치(문구를 임의로 고치지 않고 기록)
  simulated: string[];             // 시뮬레이션(실제 앱 상태가 아니라 화면 이동·미리 정한 응답)인 부분
  limits: string[];                // 자동 판정의 한계
};

const v2 = (id: string) => { const m = TASK_META_V2.find(x => x.id === id); if (!m) throw new Error(`taskMeta.v2 에 ${id} 없음`); return m; };

/** 현재 세트(ut-2026-12-v3, 5개 태스크) 메타. T01~T03 은 v2 와 같고, T04 는 v2 의 T04·T05 를 합쳤고, T05 는 v2 의 T06 이다. */
export const TASK_META: readonly TaskMeta[] = [
  v2('T01'),
  v2('T02'),
  v2('T03'),
  {
    id: 'T04', version: 4, // v3(2026-12-07): v2 의 T04(업무 중 어려움 해결) + T05(협업 참여)를 한 태스크로 합침
    purpose: 'AI 개입(정보 부족 → 공동세션 제안)을 발견해 확인하고, 이어서 조사한 팀원(태훈)과 일정을 정해 세션에 들어가는지(제안 발견부터 협업 참여까지 한 흐름)',
    target: "AI 작업 대화 'market'의 공동세션 제안(태훈이 조사한 자료의 원문 출처 확인, 대표 사례 선정) → 세션 상대 태훈(선택값 tae), 일정(journey.sessionTime), 공동세션 보드 화면",
    targetScreen: 'AI 대화 · AI 서비스 시장 현황 분석 → 공동세션 제안 시트(ai:market:proposal 또는 flow:proposal) → 예약(상대·일정) → 공동세션 화면(session_room_opened)',
    requiredActions: '시장 현황 분석 대화에서 보완 방법을 물어 AI 제안에 도달하고 제안 시트를 확인 + 상대로 태훈 선택 + 일정 예약 + 공동세션 화면 진입',
    stateChange: 'work.sessionProposed = true, 제안 시트 열람(위치), plotto-session-participants-v1.ids = [tae](또는 세션 기록 참여자에 태훈만), journey.sessionTime, 세션 화면 진입 신호(session_room_opened)',
    holdCondition: '없음(제안 확인·예약·진입이 기록되면 이후 다른 화면에서 응답해도 됨)',
    completionType: 'state_persistent', holdAtClaim: false,
    startStateDetail: "T03 과 같은 상태(기획안 공유 완료, 'AI 서비스 시장 현황 분석' 대화를 이어 갈 수 있음). 공동세션 제안은 시작 상태에 없다(참여자가 플로토에 도움을 요청해야 제안이 나온다)",
    successCriteria: '제안 발견(support_discovered)·제안 확인(support_viewed)·대상(partner_selected: 태훈만, 유진 미포함)·일정(schedule_set)·진입(session_entered) 다섯 가지를 모두 충족하면 성공, 일부만 충족하면 부분 성공. 각 조건의 판정 방법은 v2 의 T04(제안)·T05(예약·진입)와 같다.',
    parts: [
      { id: 'support_discovered', label: 'AI 제안(공동세션) 발견' },
      { id: 'support_viewed', label: '제안 시트 내용 확인' },
      { id: 'partner_selected', label: '협업 대상으로 태훈 선택(유진 미포함)' },
      { id: 'schedule_set', label: '논의 일정 설정' },
      { id: 'session_entered', label: '공동세션 화면 진입' },
    ],
    validAlternatives: ['대화에서 직접 질문 → 제안 도달 → 제안 시트에서 바로 예약', '프로젝트 화면 > AI 개입 > 공동세션 제안 화면에서 예약', '다른 경로(팀원 프로필 → 공동세션 → 예약)로 들어가도 상대가 태훈이고 일정·진입이 기록되면 예약·진입 조건은 충족'],
    wrongTargets: ["다른 AI 대화(수정 기획안 검토·타깃 분석·서비스 방향)에서 질문", '팀 대화방에서 팀원에게 직접 질문', '시장 현황 분석 대화를 열었지만 제안까지 이어가지 않음', '공동세션 알림 화면(예약 없이 진입)', '유진(또는 유진·태훈 함께)을 세션 상대로 선택'],
    answerCriteria: "서술형 '플로토는 왜 태훈과 함께 이야기하자고 했나요?': 태훈이 사례·자료를 조사한 사람이라는 점 + 보완할 점(조사된 사례가 협업 과정까지 이어지는 사례가 부족함, 원문 출처가 비어 있음, 기획안·PPT에 넣을 대표 사례를 골라야 함) 두 부분을 각각 평가. 근거: mockAi.ts '보완 방법' 응답, scenario.json mockSuggestions.session.reason",
    metrics: ['수행 시간', '보낸 메시지 수', 'AI 제안 도달·확인 시각', '제안 시트 열람', '예약 단계별 이동', '상대 선택', '일정 설정·세션 진입 각각 기록', '부분 성공 여부', '탐색 오류'],
    mismatches: [
      "'AI가 업무 중 어려움을 감지해 개입'하는 기능은 구현되어 있지 않다. 실제로는 참여자가 AI 대화에서 보완 방법을 물으면 미리 정한 응답이 공동세션을 제안한다(mockAi.ts). 이 태스크는 '참여자가 도움을 요청해 제안을 받고 그 제안대로 협업에 참여하는 흐름'을 검증한다.",
      "문항이 상대를 '태훈'으로 직접 알려 주므로, v2 의 T05(상대를 스스로 찾음)와 달리 '조사한 팀원 식별'은 검증하지 않는다. 대상 판정은 문항대로 태훈 선택 여부만 본다.",
      '메시지는 실제로 전송되지 않는 로컬 데모, 세션 화면은 시뮬레이션이다.',
    ],
    simulated: ['AI 응답·제안은 실제 모델 추론이 아니라 키워드 규칙에 따른 미리 정한 시뮬레이션(mockAi.ts)', '공동세션은 실제 화상·채팅 세션이 아닌 시뮬레이션 화면'],
    limits: ['제안 시트를 열었다는 사실은 알 수 있지만 제안 이유를 이해했는지는 서술형 답변으로 평가', '세션 화면 진입은 UT 신호(session_room_opened)로 확인하며 실제 논의 여부는 알 수 없음'],
  },
  { ...v2('T06'), id: 'T05', version: 4 }, // v3(2026-12-07): v2 의 T06(협업 결과 활용)을 5번째로. 내용·성공 조건·서술형 기준 동일
];
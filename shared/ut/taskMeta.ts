/**
 * 팀 내부용 v2 태스크 메타데이터. 참여자 번들에 넣지 않는다(서버 API·백오피스·문서에서만 import).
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

export const TASK_META: readonly TaskMeta[] = [
  {
    id: 'T01', version: 2,
    purpose: '부재 중 생긴 변경(회의 → 기획안 수정)을 앱의 브리핑·문서 검토에서 찾아내는지',
    target: "프로젝트 '마케팅 공모전'의 기획안 수정 제안(10.11 1차 기획안 plan-v1 → plotto 수정 기획안 plan-v2). 출처: 10.14 회의록",
    targetScreen: '다이얼 Now 카드 → 문서 검토(수정 제안 비교, 서비스 목표·핵심 타깃·핵심 기능)',
    requiredActions: '수정 제안 비교 화면에서 의견 1개 이상 확인',
    stateChange: 'review.reviewed[i] = true (앱이 저장하는 확인 기록)',
    holdCondition: '없음(한 번 확인한 기록은 유지됨. 다른 화면에서 응답해도 됨)',
    completionType: 'view_then_answer', holdAtClaim: false,
    startStateDetail: '온보딩 완료, 홈. 기획안 검토 기록 없음(있으면 시작 시 초기화하고 ut_state_reset 으로 기록)',
    successCriteria: '문서 검토(수정 제안 비교)에서 수정 의견을 1개 이상 실제로 확인(review.reviewed). 확인한 개수(1~3)는 별도 기록. Before 카드·AI 대화·팀 대화를 본 것만으로는 성공이 아니다. 서술형 답변의 정확도는 접근 성공과 별도로 평가한다.',
    parts: [{ id: 'changes_viewed', label: '수정 제안 비교 화면에서 의견 확인' }],
    validAlternatives: ['홈의 기획안 업무 시트(HomeSheets)에서 수정 제안을 열어 확인(같은 review 상태를 씀)', 'Now 카드 → 문서 검토'],
    wrongTargets: [
      "'수정 기획안 검토' AI 대화(회의를 언급하지만 변경 비교 화면이 아님)", '다른 AI 대화(공모전 타깃 분석·서비스 방향 설정)',
      '팀 대화방(회의 이야기만 있음)', 'Before 카드(회의 전 상황)',
    ],
    answerCriteria: '서비스 목표(선택 이유·비교 결과 활용), 핵심 타깃(주간 콘텐츠 계획 전 참고 사례를 모으는 상황), 핵심 기능(추천 이유·원문 출처 확인 후 보드 저장) 중 한 가지 이상을 plan-v1 대비 변경점으로 설명',
    metrics: ['수행 시간', '확인한 의견 수(1~3)', '올바른 기능 최초 발견 시간', '첫 클릭', 'Before/Now 카드 탐색 경로', '탐색 오류'],
    mismatches: [
      "태스크 원문은 '9월 25일 회의'였으나 앱의 변경 비교 화면·회의록·다이얼은 '10.14 회의록'(2026-10-14)임 → 문구를 '10월 14일'로 맞춤(실제 데이터에 맞춘 단순 수정, 근거: scenario.json files[meeting-1014], revisionData.ts).",
      "메시지 탭의 '수정 기획안 검토' AI 대화·팀 대화는 여전히 '9월 25일 회의'라고 표시됨(앱 콘텐츠, 이번 작업에서 수정하지 않음 → 참여자가 날짜 불일치를 볼 수 있어 해석 시 고려. 수정안: messages/data.ts 3곳을 '10월 14일'로).",
      '실제 변경은 plan-v1→plan-v2 입니다. 공유 화면 카드는 수정 저장 뒤에도 "10.11 1차 기획안.docx · V1"로 표시됨(T02 참고).',
    ],
    simulated: ['수정 제안(plan-v2)과 비교 화면은 scenario.json 에 미리 들어 있는 시연 데이터이며 실제 AI 생성물이 아님'],
    limits: ['화면을 "봤는지"는 확인 클릭(review.reviewed)으로만 알 수 있고 읽었는지·이해했는지는 서술형 답변으로 보완', '두 파일을 직접 열어 비교하는 경로는 파일 단위 위치를 알 수 없어 자동 판정되지 않음(연구자 평가로 보완)'],
  },
  {
    id: 'T02', version: 2,
    purpose: '검토 업무를 끝냈다는 상태를 앱에 반영하고(수정 끝내기) 변경된 기획안을 올바른 팀원에게 공유하는지',
    target: "기획안 검토 업무 'review-plan'(기획안 수정하기)의 완료 상태, 수정 저장본(saved-marketing-plan-vN, 없으면 plan-v2)의 공유 대상 유진·태훈(scenario.json tasks[review-plan].shareCandidateIds)",
    targetScreen: '문서 검토(수정 끝내기) → 정리 완료 → 기획안 공유 화면(공유 추천 팀원)',
    requiredActions: "문서 검토에서 '수정 끝내기'로 완료 처리 + 유진·태훈에게 기획안 공유 확정",
    stateChange: 'review.completedAt 기록(상태) + activity.shares 에 유진·태훈 공유 기록(공유)',
    holdCondition: '없음(두 상태는 저장되어 유지됨. 홈 등 다른 화면에서 응답해도 됨)',
    completionType: 'state_persistent', holdAtClaim: false,
    startStateDetail: '홈, 기획안 검토 완료 전·공유 전. 앞 태스크에서 이미 완료했다면 해당 부분 조건은 시작 시 이미 충족(pre_satisfied)으로 기록',
    successCriteria: "상태(status_completed): 수정 끝내기로 완료 시각 기록. 공유(plan_shared): 유진·태훈 두 사람 모두에게 공유 확정 + 수정 저장본이 있으면 그 저장본. 둘 다 충족하면 성공, 하나만 충족하면 부분 성공(참여자가 완료로 응답해도 부분 성공+완료 응답으로 따로 기록).",
    parts: [
      { id: 'status_completed', label: '업무 완료 상태 반영(수정 끝내기)' },
      { id: 'plan_shared', label: '유진·태훈에게 수정 기획안 공유' },
    ],
    validAlternatives: ['공유를 먼저 하고 나중에 완료 처리해도 둘 다 충족하면 성공', '문서 검토 → 정리 완료 화면 → 공유로 이어지는 경로 외에 홈 업무 시트에서 같은 동작을 해도 동일 상태를 씀'],
    wrongTargets: [
      "'수정 기획안 검토' AI 대화(상태를 바꾸는 화면이 아님)", '팀 대화방에서 메시지로 전달(공유 기록이 아님)',
      '유진 또는 태훈 한 명에게만 공유', '수정 저장본이 아닌 파일(수정 전 기획안) 공유',
    ],
    answerCriteria: '없음(별도 응답 없음, 행동 데이터로만 판정)',
    metrics: ['수행 시간', '완료 반영까지 클릭 수', '공유 받는 사람 선택', '부분 성공 여부', '탐색 오류'],
    mismatches: [
      "(해소 2026-12-05) T02 문구를 '수정한 기획안을 저장해 작업을 마무리하고 … 공유'로 바꿔 판정(저장으로 업무 완료 처리·저장본 공유)과 일치시킴.",
      '공유 화면의 파일 카드가 수정 저장 뒤에도 "10.11 1차 기획안.docx · V1 · 샘플 버전이에요"로 표시됨. 문항의 "수정된 기획안"과 이름이 달라 혼동 가능(앱 콘텐츠, 수정하지 않음).',
      '정답 공유 대상은 시나리오 데이터 shareCandidateIds(유진·태훈) 기준. 노션 정답과 다르면 이 메타를 고치고 버전을 올려야 함.',
    ],
    simulated: ['공유는 이 앱의 로컬 데모 기록(activity.shares)이며 실제 메시지·알림이 가지 않음'],
    limits: ['공유 확정은 기록되지만 받는 사람이 실제로 볼 수 있는지는 확인할 수 없음'],
  },
  {
    id: 'T03', version: 3, // v3(2026-12-06): 참여자 문구만 개정. 성공 조건 동일(ut-2026-12-v2 기록은 v2 로 같은 메타를 쓴다)
    purpose: '중단된 업무(기업분석 보고서 작성)를 다시 찾아 여는지',
    target: "다이얼 Extra '기업분석 보고서 작성'이 이어 가는 AI 작업 대화 'market'(AI 서비스 시장 현황 분석, 컨텍스트: 태훈님이 전달한 자료 2개)",
    targetScreen: "AI 대화 · AI 서비스 시장 현황 분석(msgRoute ai:market). 진입 경로: 다이얼 Extra '이어서 하기' 또는 메시지 탭의 작업 목록",
    requiredActions: '해당 작업 대화를 다시 엶',
    stateChange: '앱 상태 변화 없음(화면 이동 신호: ai_task_opened task=market, 위치 ai:market)',
    holdCondition: '없음(한 번 열었으면 이후 다른 화면에서 응답해도 됨)',
    completionType: 'state_persistent', holdAtClaim: false,
    startStateDetail: '기획안 검토·공유 완료 상태. 공유 기록이 없으면 유진·태훈 공유 상태로 복구(forced 로 기록)',
    successCriteria: "'AI 서비스 시장 현황 분석' 작업 대화(id market)를 다시 엶(위치 ai:market 또는 ai_task_opened task=market). 유사한 다른 AI 대화(review·target·direction)나 다른 화면은 성공이 아니다.",
    parts: [{ id: 'report_opened', label: "'AI 서비스 시장 현황 분석' 작업 대화 열기" }],
    validAlternatives: ['다이얼 Extra → 이어서 하기', '메시지 탭 → 작업 목록 → AI 서비스 시장 현황 분석'],
    wrongTargets: ["'수정 기획안 검토' AI 대화", "'공모전 타깃 분석' AI 대화", "'서비스 방향 설정' AI 대화", '홈의 다른 업무 시트(레퍼런스·원문 출처 업무)'],
    answerCriteria: '없음(별도 응답 없음)',
    metrics: ['수행 시간', '진입 경로(다이얼/메시지 탭)', '올바른 기능 최초 발견 시간', '첫 클릭', '탐색 오류'],
    mismatches: [
      "앱에는 '기업분석 보고서' 문서 파일이 없다. '기업분석 보고서 작성'은 다이얼 Extra 카드 제목이고, 이어 열리는 것은 AI 작업 대화 'AI 서비스 시장 현황 분석'(id market)이다. v2 문항의 '이전에 작업하던 보고서를 열어주세요'는 실제로는 작업 대화를 여는 동작으로 시뮬레이션된다. 문서 ID·파일 ID 기반 판정은 불가능해 대화 id(market)로 판정한다 → 검증 목적(보고서 문서 열기)과 앱 기능(작업 대화 재개)이 다르므로 별도 보고 사항.",
    ],
    simulated: ['보고서 본문 문서는 없고 AI 작업 대화만 있음(미리 정한 응답, mockAi.ts)'],
    limits: ['대화를 열었다는 사실만 알 수 있고 참여자가 그것을 "보고서"로 인식했는지는 알 수 없음'],
  },
  {
    id: 'T04', version: 3, // v3(2026-12-06): 참여자 문구만 개정. 성공 조건 동일
    purpose: 'AI 개입(업무 중 어려움 감지 → 관련 정보·협업 제안)을 발견하고 내용을 확인하는지',
    target: "AI 작업 대화 'market'에서 AI 가 제시하는 공동세션 제안(태훈이 조사한 자료의 원문 출처 확인, 대표 사례 선정)과 제안 시트",
    targetScreen: 'AI 대화 · AI 서비스 시장 현황 분석 → 공동세션 제안 시트(msgRoute ai:market, aiSheet 열림)',
    requiredActions: '시장 현황 분석 대화에서 정보 부족을 이어 묻거나 보완 방법을 물어 AI 제안에 도달하고(proposal stage) 제안 시트를 확인',
    stateChange: 'work.sessionProposed = true (AI 대화가 제안 단계에 도달할 때 앱이 기록) + 제안 시트 열람(위치 ai:market:proposal)',
    holdCondition: '없음',
    completionType: 'view_then_answer', holdAtClaim: false,
    startStateDetail: 'T03 과 같은 상태(기획안 공유 완료). AI 대화를 이미 진행했다면 그대로 이어감',
    successCriteria: "제안 발견(support_discovered): 시장 현황 분석 대화가 공동세션 제안에 도달(work.sessionProposed). 제안 확인(support_viewed): 제안 시트(도움받을 팀원 안내)를 열어 봄. 둘 다 충족하면 성공, 하나만 충족하면 부분 성공. 일반 팀 대화나 다른 AI 대화에서 찾은 정보는 성공이 아니다.",
    parts: [
      { id: 'support_discovered', label: 'AI 제안(공동세션) 발견' },
      { id: 'support_viewed', label: '제안 시트 내용 확인' },
    ],
    validAlternatives: ['대화에서 직접 질문 → 제안 도달', '대화에 이미 도달한 제안 화면을 다시 열어 확인'],
    wrongTargets: ["다른 AI 대화(수정 기획안 검토·타깃 분석·서비스 방향)에서 질문", '팀 대화방에서 팀원에게 직접 질문', '시장 현황 분석 대화를 열었지만 제안까지 이어가지 않음'],
    answerCriteria: '찾은 정보(태훈이 전달한 조사 자료의 사례·원문 출처 미확인, 공동세션 제안)와 작업에 주는 도움(사례 보완·원문 출처 확인·보고서 작성)을 각각 평가',
    metrics: ['수행 시간', '보낸 메시지 수', 'AI 제안 도달·확인 시각', '제안 시트 열람', '탐색 오류'],
    mismatches: [
      "'AI가 업무 중 어려움을 감지해 개입'하는 기능은 구현되어 있지 않다. 실제로는 참여자가 AI 대화에서 질문(보완 방법 등)하면 미리 정한 응답이 공동세션을 제안한다(mockAi.ts, proposeSession). 따라서 이 태스크는 'AI 의 자발적 개입 감지'가 아니라 '참여자가 AI 대화로 보완을 요청해 제안을 받는 흐름'을 검증한다 → 검증 목적이 달라지므로 문구를 바꾸지 않고 별도 보고.",
    ],
    simulated: ['AI 응답·제안은 실제 모델 추론이 아니라 키워드 규칙에 따른 미리 정한 시뮬레이션(mockAi.ts)'],
    limits: ['제안 시트를 열었다는 사실은 알 수 있지만 내용을 이해했는지는 서술형 답변·사후 설문으로 보완', '제안을 보고도 필요 없다고 판단한 경우와 못 본 경우는 이벤트만으로 구분되지 않음(제안 시트 열람 여부로 발견/미발견을 나눔)'],
  },
  {
    id: 'T05', version: 3, // v3(2026-12-06): 참여자 문구만 개정. 성공 조건 동일
    purpose: '자료를 조사한 팀원(태훈)과 공동세션 일정을 정하고 세션 화면에 들어가는지',
    target: "공동세션 상대 태훈(조사 자료 제공자, 선택값 tae), 일정(journey.sessionTime), 공동세션 보드 화면(session 모듈)",
    targetScreen: '공동세션 제안 → 예약(상대·일정) → 공동세션 화면(session_room_opened)',
    requiredActions: '상대로 태훈 선택 + 일정 설정(예약) + 공동세션 화면 진입',
    stateChange: 'plotto-session-participants-v1.ids = [tae], journey.sessionTime 기록, 세션 화면 진입 신호(session_room_opened)',
    holdCondition: '없음(예약과 진입이 기록되면 이후 다른 화면에서 응답해도 됨)',
    completionType: 'state_persistent', holdAtClaim: false,
    startStateDetail: 'AI 가 공동세션을 제안한 상태. 제안 기록이 없으면 제안 상태로 복구',
    successCriteria: '대상(partner_selected): 세션 상대에 태훈만(유진 미포함). 일정(schedule_set): 예약한 일정 기록. 진입(session_entered): 공동세션 화면에 들어감. 세 가지 모두 충족하면 성공, 일부만 충족하면 부분 성공. 알림 화면만 본 경우·예약 없이 진입·유진을 고른 경우는 해당 조건 미충족.',
    parts: [
      { id: 'partner_selected', label: '협업 대상으로 태훈 선택(유진 미포함)' },
      { id: 'schedule_set', label: '논의 일정 설정' },
      { id: 'session_entered', label: '공동세션 화면 진입' },
    ],
    validAlternatives: ['AI 제안 시트에서 바로 예약', '다른 경로(유진 프로필 → 공동세션 → 예약)로 들어가도 상대가 태훈이고 일정·진입이 기록되면 성공'],
    wrongTargets: ['공동세션 알림 화면(예약 없이 진입)', '유진(또는 유진·태훈 함께)을 세션 상대로 선택', '잘못된 시간·메시지만 작성하고 세션 진입 없이 종료'],
    answerCriteria: '없음(별도 응답 없음, 행동 데이터로만 판정)',
    metrics: ['수행 시간', '예약 단계별 이동', '상대 선택', '일정 설정·세션 진입 각각 기록', '탐색 오류'],
    mismatches: ['메시지는 실제로 전송되지 않는 로컬 데모, 세션 화면은 시뮬레이션이다. 지정된 세션은 시나리오의 단일 세션(AI 서비스 사례와 원문 출처 검토)이라 "잘못된 세션" 구분은 상대(유진 선택)·예약 없는 진입으로만 가능하다.'],
    simulated: ['공동세션은 실제 화상·채팅 세션이 아닌 시뮬레이션 화면'],
    limits: ['세션 화면 진입은 UT 신호(session_room_opened)로 확인하며 실제 논의 여부는 알 수 없음'],
  },
  {
    id: 'T06', version: 2,
    purpose: '공동세션 결과(결정 사항·본인의 후속 업무)를 브리핑에서 다시 찾아 활용하는지',
    target: '다이얼 Extra 카드의 세션 결과 브리핑(DEMO_SESSION_RESULT: 결정 사항, 다음 할 일). 세션 종료 상태에서만 표시',
    targetScreen: "홈 브리핑 다이얼 Extra 카드 → '브리핑 보기'(결과 화면)",
    requiredActions: '세션 종료 상태에서 Extra 카드의 브리핑 보기로 결과 확인',
    stateChange: 'work.briefingChecked = true',
    holdCondition: '없음',
    completionType: 'view_then_answer', holdAtClaim: false,
    startStateDetail: '공동세션을 마친 상태. 마치지 않았다면 세션 종료 상태로 복구하고 홈으로 이동(forced 로 기록)',
    successCriteria: "세션 종료 상태에서 Extra 카드의 '브리핑 보기'로 세션 결과를 확인(work.briefingChecked). Before/Now/Next 카드·팀 대화·AI 대화를 본 것은 성공이 아니다. 결정 사항과 후속 업무는 한 화면에 함께 표시되므로 화면 확인은 하나의 조건이고, 두 내용의 정확도는 서술형 답변에서 각각 평가한다.",
    parts: [{ id: 'result_checked', label: '세션 결과 브리핑 확인(결정 사항·다음 할 일 표시)' }],
    validAlternatives: ['Extra 카드 → 브리핑 보기 외에 세션 결과가 표시되는 다른 화면은 구현되어 있지 않음'],
    wrongTargets: ['Before/Now/Next 카드', '팀 대화방', 'AI 대화(AI 서비스 시장 현황 분석)'],
    answerCriteria: '결정 사항: 기업별 AI 협업 서비스 사례를 중심으로 분석. 후속 업무(서연): 논의한 내용을 기업분석 보고서에 반영. 두 내용을 각각 평가',
    metrics: ['수행 시간', '브리핑 확인 여부', '올바른 기능 최초 발견 시간', '첫 클릭', '탐색 오류'],
    mismatches: ["세션 결과 문구는 데모 값(demoScenario.ts DEMO_SESSION_RESULT)이며 실제 세션 기록 기반이 아니다. '본인의 후속 업무'는 DEMO_SESSION_RESULT.nextAction 한 가지이고 사람별 분리 데이터가 아니다."],
    simulated: ['세션 결과는 고정된 데모 값'],
    limits: ['결과 브리핑을 열었는지만 알 수 있음. 읽고 이해했는지는 서술형 답변으로 평가'],
  },
];
